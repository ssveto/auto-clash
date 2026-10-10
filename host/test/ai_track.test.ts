/**
 * Headless AI + pursuit integration on a **real circuit** (no GPU):
 *
 *  1. a rival driven only by `AiDriver` follows the OSM centreline for 30 s and must keep moving,
 *     stay upright and stay on the road;
 *  2. a pursuit cop (boosted, `copPlan` + `AiDriver`) closes on a fleeing player and the `Pursuit`
 *     governor engages — the core "catch & slow" loop.
 *
 * Uses `suzuka` (long straights, so a cop can actually run a player down). Skipped when the track
 * has not been built (`content/` is git-ignored).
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
import { AiDriver, defaultAiConfig, racerAiConfig } from "../src/gameplay/ai_driver";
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
    const position = vehicle.position();
    const forward = vehicle.forward();
    const input = driver.drive(
      {
        x: position.x,
        z: position.z,
        forwardX: forward.x,
        forwardZ: forward.z,
        speedMs: vehicle.speedMs(),
      },
      FIXED_DT
    );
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

test(`a pursuit cop closes on a fleeing player and engages (${TRACK_ID})`, { skip: SKIP }, async () => {
  const track = await loadTrack();
  const path = track.aiPath.points;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED_DT;
  track.addColliders(world);

  const spawn = track.spawnPoints[0];
  const player = new Vehicle(world, defaultTuning(), spawn.position, (spawn.yawDeg * Math.PI) / 180);

  // Place the cop ~50 m back along the centreline, facing the same way (a point behind the grid).
  let startIndex = 0;
  let bestDistance = Infinity;
  path.forEach((point, i) => {
    const d = (point.x - spawn.position.x) ** 2 + (point.z - spawn.position.z) ** 2;
    if (d < bestDistance) {
      bestDistance = d;
      startIndex = i;
    }
  });
  const copIndex = ((startIndex - 5) % path.length + path.length) % path.length;
  const copPoint = path[copIndex];
  const next = path[(copIndex + 1) % path.length];
  const yaw = Math.atan2(-(next.x - copPoint.x), -(next.z - copPoint.z));
  const cop = new Vehicle(world, defaultTuning(), { x: copPoint.x, y: spawn.position.y, z: copPoint.z }, yaw);

  const playerDriver = new AiDriver(path, { ...racerAiConfig(), closed: track.aiPath.closed });
  const copDriver = new AiDriver(path, { ...defaultAiConfig(), closed: track.aiPath.closed });
  const pursuit = new Pursuit(1, { ...defaultPursuitConfig(), startGraceSeconds: 0 });

  let engaged = false;
  let minGap = Infinity;
  const frames = 60 * 60;
  for (let i = 0; i < frames && !engaged; i += 1) {
    const pp = player.position();
    const pf = player.forward();
    const pInput = playerDriver.drive(
      { x: pp.x, z: pp.z, forwardX: pf.x, forwardZ: pf.z, speedMs: player.speedMs() },
      FIXED_DT
    );

    const cp = cop.position();
    const cf = cop.forward();
    const plan = copPlan(cp, [{ x: pp.x, z: pp.z, forwardX: pf.x, forwardZ: pf.z, speedMs: player.speedMs() }], () => pursuit.isEngaged(0), {
      patrolRangeM: 70,
      engageSpeedKph: 120,
    });
    if (!plan.patrol && plan.distance > 8) {
      cop.applyBoost(0.2);
    }
    const cInput = copDriver.drive(
      { x: cp.x, z: cp.z, forwardX: cf.x, forwardZ: cf.z, speedMs: cop.speedMs() },
      FIXED_DT,
      plan.target
    );

    player.update(FIXED_DT, pInput);
    cop.update(FIXED_DT, cInput);
    world.step();

    const gap = Math.hypot(player.position().x - cop.position().x, player.position().z - cop.position().z);
    minGap = Math.min(minGap, gap);
    const update = pursuit.update(
      FIXED_DT,
      [
        {
          x: player.position().x,
          z: player.position().z,
          forwardX: pf.x,
          forwardZ: pf.z,
          speedKph: player.speedKmh(),
        },
      ],
      [{ x: cop.position().x, z: cop.position().z }]
    );
    for (const slow of update.slows) {
      player.applySlow(slow.scale, slow.duration);
    }
    engaged = pursuit.isEngaged(0);
  }

  console.log(`[pursuit] ${TRACK_ID}: engaged=${engaged} minGap=${minGap.toFixed(1)} m`);
  assert.ok(engaged, `the cop never closed within the governor radius (min gap ${minGap.toFixed(1)} m)`);
});
