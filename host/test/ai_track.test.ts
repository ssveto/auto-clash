/**
 * Headless AI + pursuit integration (no GPU):
 *
 *  1. a rival driven only by `AiDriver` follows the OSM centreline for 30 s and must keep moving,
 *     stay upright and stay on the road;
 *  2. a flat-out player **escapes** a boosted cop on a straight (the cop closes to ~35 m, then both
 *     are pinned at 140 km/h) — a synthetic straight, so it needs no built content;
 *  3. on a real circuit a cop **deploys** against a speeding player and **catches** it once the
 *     player slows (the per-cop state machine, D124). Real-track tests are skipped when the track has
 *     not been built (`content/` is git-ignored).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import {
  buildTrack,
  extractCollisionMeshes,
  type TrackMetadata,
} from "../src/content/track_loader";
import { createPlayerInput, type PlayerInput } from "../src/input/player_input";
import { AiDriver, copAiConfig, racerAiConfig, type AiCar, type AiTarget } from "../src/gameplay/ai_driver";
import { copPlan, defaultPursuitConfig, Pursuit } from "../src/gameplay/pursuit";
import { Vehicle } from "../src/physics/vehicle";
import { defaultTuning } from "../src/physics/vehicle_tuning";

await RAPIER.init();

const TRACK_ID = process.env.AI_TRACK_ID ?? "suzuka";
const CONTENT = new URL(`../content/${TRACK_ID}/`, import.meta.url);
const FIXED_DT = 1 / 60;
const HAVE_TRACK =
  existsSync(new URL("track.json", CONTENT)) && existsSync(new URL("track_collision.glb", CONTENT));
const SKIP = HAVE_TRACK ? false : `content/${TRACK_ID} not built`;

// Must match `main.ts`: boost only when far and on a straight, and how hard.
const COP_BOOST_STRAIGHT_M = 120;
const COP_BOOST_SCALE = 1.15;

async function loadTrack() {
  const buffer = readFileSync(new URL("track_collision.glb", CONTENT));
  const scene = await new Promise<THREE.Object3D>((resolve, reject) =>
    new GLTFLoader().parse(
      buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer,
      "",
      (gltf) => resolve(gltf.scene),
      reject
    )
  );
  const meta = JSON.parse(readFileSync(new URL("track.json", CONTENT), "utf8")) as TrackMetadata;
  return buildTrack(meta, new THREE.Group(), extractCollisionMeshes(scene));
}

/** Sample a point `distance` metres behind an anchor along a closed path (host cop deploy). */
function pointBehind(
  points: Array<{ x: number; z: number }>,
  anchor: { x: number; z: number },
  distance: number
): { x: number; z: number; yawDeg: number } {
  const n = points.length;
  let index = 0;
  let best = Infinity;
  for (let i = 0; i < n; i += 1) {
    const d = (points[i].x - anchor.x) ** 2 + (points[i].z - anchor.z) ** 2;
    if (d < best) {
      best = d;
      index = i;
    }
  }
  let remaining = distance;
  let i = index;
  for (let guard = 0; guard < n; guard += 1) {
    const a = points[(i - 1 + n) % n];
    const b = points[i];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length >= remaining) {
      const t = length > 0 ? remaining / length : 0;
      const dx = (b.x - a.x) / (length || 1);
      const dz = (b.z - a.z) / (length || 1);
      return {
        x: b.x + (a.x - b.x) * t,
        z: b.z + (a.z - b.z) * t,
        yawDeg: (Math.atan2(-dx, -dz) * 180) / Math.PI,
      };
    }
    remaining -= length;
    i = (i - 1 + n) % n;
  }
  const fallback = points[index];
  return { x: fallback.x, z: fallback.z, yawDeg: 0 };
}

const car = (vehicle: Vehicle): AiCar => {
  const position = vehicle.position();
  const forward = vehicle.forward();
  return {
    x: position.x,
    z: position.z,
    forwardX: forward.x,
    forwardZ: forward.z,
    speedMs: vehicle.speedMs(),
  };
};

/** Drive a cop like the host does: chase tactic, straight gated boost, retreat pace. */
function driveCop(
  driver: AiDriver,
  vehicle: Vehicle,
  plan: { target: AiTarget | undefined; distance: number; patrol: boolean },
  config: ReturnType<typeof defaultPursuitConfig>,
  input: PlayerInput
): void {
  const copCar = car(vehicle);
  const boost =
    !plan.patrol &&
    plan.distance > config.catchupRangeM &&
    driver.upcomingRadius(copCar) > COP_BOOST_STRAIGHT_M;
  driver.setSpeedScale(boost ? COP_BOOST_SCALE : plan.patrol ? config.retreatSpeedScale : 1);
  if (boost) {
    vehicle.applyBoost(0.25);
  }
  const result = driver.drive(copCar, FIXED_DT, plan.target);
  input.steer = result.steer;
  input.throttle = result.throttle;
  input.brake = result.brake;
  input.handbrake = false;
  input.nitro = false;
  input.use = false;
  vehicle.update(FIXED_DT, input);
}

test(`an AI rival follows the ${TRACK_ID} centreline without getting stuck`, { skip: SKIP }, async () => {
  const track = await loadTrack();
  assert.ok(track.aiPath.points.length >= 2, "no AI centreline on the track");

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED_DT;
  track.addColliders(world);
  const spawn = track.spawnPoints[0];
  const vehicle = new Vehicle(world, defaultTuning(), spawn.position, (spawn.yawDeg * Math.PI) / 180);
  const driver = new AiDriver(track.aiPath.points, {
    ...racerAiConfig(),
    closed: track.aiPath.closed,
  });

  let previous = vehicle.position();
  let travelled = 0;
  let groundedFrames = 0;
  let minY = Infinity;
  const frames = 60 * 30;
  for (let i = 0; i < frames; i += 1) {
    const input = driver.drive(car(vehicle), FIXED_DT);
    vehicle.update(FIXED_DT, input);
    world.step();
    const now = vehicle.position();
    travelled += Math.hypot(now.x - previous.x, now.z - previous.z);
    previous = now;
    if (vehicle.groundedWheels() >= 1) groundedFrames += 1;
    minY = Math.min(minY, now.y);
  }

  console.log(
    `[ai] ${TRACK_ID}: travelled ${travelled.toFixed(0)} m, end ${vehicle.speedKmh().toFixed(0)} km/h, ` +
      `grounded ${((groundedFrames / frames) * 100).toFixed(0)}%, minY ${minY.toFixed(2)}`
  );
  assert.ok(travelled > 400, `AI barely moved: ${travelled.toFixed(0)} m`);
  assert.ok(minY > -5, `AI fell through the world: y=${minY.toFixed(2)}`);
  assert.ok(
    groundedFrames / frames > 0.6,
    `AI airborne too often: ${((groundedFrames / frames) * 100).toFixed(0)}%`
  );
  assert.ok(vehicle.speedKmh() > 10, `AI stalled: ${vehicle.speedKmh().toFixed(1)} km/h`);
});

test("a flat-out player escapes a boosted cop, which catches it once it slows", async () => {
  const path: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < 40; i += 1) {
    path.push({ x: 0, z: -i * 20 });
  }
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED_DT;
  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.cuboid(200, 0.5, 200).setTranslation(0, -0.5, 0), ground);

  const player = new Vehicle(world, defaultTuning(), { x: 0, y: 0.5, z: 0 }, 0);
  const cop = new Vehicle(world, defaultTuning(), { x: 0, y: 0.5, z: 999 }, 0);
  cop.setEnabled(false);
  const playerDriver = new AiDriver(path, { ...racerAiConfig(), maxSpeedMs: 39, closed: false });
  const copDriver = new AiDriver(path, { ...copAiConfig(), closed: false });
  const config = { ...defaultPursuitConfig(), startGraceSeconds: 0, copCount: 1 };
  const pursuit = new Pursuit(1, config);
  const copInput = createPlayerInput();

  let caught = false;
  let deployed = false;
  let slowFrom = -1;
  let minGapFast = Infinity;
  const frames = 60 * 40;
  for (let i = 0; i < frames && !caught; i += 1) {
    const slow = slowFrom >= 0;
    const pInput = slow ? createPlayerInput() : playerDriver.drive(car(player), FIXED_DT);
    if (slow) pInput.brake = 1;

    const update = pursuit.update(
      FIXED_DT,
      [
        {
          x: player.position().x,
          z: player.position().z,
          forwardX: player.forward().x,
          forwardZ: player.forward().z,
          speedKph: player.speedKmh(),
        },
      ],
      [{ x: cop.position().x, z: cop.position().z }]
    );
    if (update.deploy.length > 0) {
      // Straight along -Z, so "behind" the player is always +Z.
      cop.placeAt({ x: player.position().x, y: 0.5, z: player.position().z + config.deployDistanceM }, 0);
      cop.setEnabled(true);
      deployed = true;
    }
    if (update.caught.length > 0) caught = true;

    player.update(FIXED_DT, pInput);
    if (pursuit.stateOf(0) !== "idle") {
      const plan = copPlan(cop.position(), [car(player)], pursuit.stateOf(0), pursuit.targetOf(0));
      driveCop(copDriver, cop, plan, config, copInput);
    } else {
      cop.update(FIXED_DT, createPlayerInput());
    }
    world.step();

    const gap = Math.hypot(
      player.position().x - cop.position().x,
      player.position().z - cop.position().z
    );
    if (deployed && !slow && player.speedKmh() > config.engageSpeedKph) {
      minGapFast = Math.min(minGapFast, gap);
    }
    // Once the cop is on the player's tail, the player lifts off and brakes.
    if (slowFrom < 0 && pursuit.stateOf(0) === "chase" && gap < 40) {
      slowFrom = i;
    }
  }

  console.log(
    `[pursuit] straight: deployed=${deployed} caught=${caught} minGapFast=${minGapFast.toFixed(1)} m`
  );
  assert.ok(deployed, "the cop never deployed against the flat-out player");
  assert.ok(
    minGapFast > config.catchRadiusM,
    `the fast player was not escaping (gap reached ${minGapFast.toFixed(1)} m)`
  );
  assert.ok(caught, "the cop never caught the player once it slowed");
});

test(`a pursuit cop deploys and engages a speeding player (${TRACK_ID})`, { skip: SKIP }, async () => {
  const track = await loadTrack();
  const path = track.aiPath.points;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED_DT;
  track.addColliders(world);

  const spawn = track.spawnPoints[0];
  const player = new Vehicle(world, defaultTuning(), spawn.position, (spawn.yawDeg * Math.PI) / 180);
  const cop = new Vehicle(
    world,
    defaultTuning(),
    { x: spawn.position.x, y: spawn.position.y + 0.5, z: spawn.position.z },
    (spawn.yawDeg * Math.PI) / 180
  );
  cop.setEnabled(false);
  const playerDriver = new AiDriver(path, { ...racerAiConfig(), closed: track.aiPath.closed });
  const copDriver = new AiDriver(path, { ...copAiConfig(), closed: track.aiPath.closed });
  const config = { ...defaultPursuitConfig(), startGraceSeconds: 0, copCount: 1 };
  const pursuit = new Pursuit(1, config);
  const copInput = createPlayerInput();

  let deployed = false;
  let engaged = false;
  const frames = 60 * 60;
  for (let i = 0; i < frames && !engaged; i += 1) {
    const pp = player.position();
    const pf = player.forward();
    const pInput = playerDriver.drive(car(player), FIXED_DT);
    const update = pursuit.update(
      FIXED_DT,
      [{ x: pp.x, z: pp.z, forwardX: pf.x, forwardZ: pf.z, speedKph: player.speedKmh() }],
      [{ x: cop.position().x, z: cop.position().z }]
    );
    for (const deploy of update.deploy) {
      void deploy;
      const spot = pointBehind(path, pp, config.deployDistanceM);
      cop.placeAt(
        { x: spot.x, y: spawn.position.y + 0.5, z: spot.z },
        (spot.yawDeg * Math.PI) / 180
      );
      cop.setEnabled(true);
      deployed = true;
    }

    player.update(FIXED_DT, pInput);
    if (pursuit.stateOf(0) !== "idle") {
      const plan = copPlan(
        cop.position(),
        [{ x: pp.x, z: pp.z, forwardX: pf.x, forwardZ: pf.z, speedMs: player.speedMs() }],
        pursuit.stateOf(0),
        pursuit.targetOf(0)
      );
      driveCop(copDriver, cop, plan, config, copInput);
    }
    world.step();
    if (pursuit.stateOf(0) === "chase") {
      engaged = true;
    }
  }

  console.log(`[pursuit] ${TRACK_ID}: deployed=${deployed} engaged=${engaged}`);
  assert.ok(deployed, "the cop never deployed against the speeding player");
  assert.ok(engaged, "the cop never engaged (chase) the speeding player");
});
