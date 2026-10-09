/**
 * Headless verification of the real OSM track *physics* (no GPU needed): the collision GLB
 * loads into Rapier trimeshes, every `track.json` spawn sits on the road, and the car settles
 * and drives without falling through or snagging. Rendering still needs a browser.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import {
  buildTrack,
  extractCollisionMeshes,
  type TrackMetadata,
} from "../src/content/track_loader";
import { createPlayerInput } from "../src/input/player_input";
import { Vehicle } from "../src/physics/vehicle";
import { defaultTuning } from "../src/physics/vehicle_tuning";

await RAPIER.init();

const TRACK_ID = process.env.TRACK_ID ?? "banja_luka";
const CONTENT = new URL(`../content/${TRACK_ID}/`, import.meta.url);
const FIXED_DT = 1 / 60;

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

function parseGlb(buffer: ArrayBuffer): Promise<THREE.Object3D> {
  const loader = new GLTFLoader();
  return new Promise((resolve, reject) => {
    loader.parse(buffer, "", (gltf) => resolve(gltf.scene), reject);
  });
}

const meta = JSON.parse(readFileSync(new URL("track.json", CONTENT), "utf8")) as TrackMetadata;
const collisionScene = await parseGlb(
  toArrayBuffer(readFileSync(new URL("track_collision.glb", CONTENT)))
);
const track = buildTrack(meta, new THREE.Group(), extractCollisionMeshes(collisionScene));

function makeTrackWorld(): RAPIER.World {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED_DT;
  track.addColliders(world);
  return world;
}

function spawnVehicle(world: RAPIER.World, index: number): Vehicle {
  const spawn = track.spawnPoints[index];
  return new Vehicle(world, defaultTuning(), spawn.position, (spawn.yawDeg * Math.PI) / 180);
}

test("banja_luka metadata and collision GLB parse", () => {
  assert.equal(meta.format, 1);
  assert.ok(track.name.length > 0, "track name");
  assert.ok(track.spawnPoints.length >= 4, `spawnPoints=${track.spawnPoints.length}`);
  assert.ok(extractCollisionMeshes(collisionScene).length >= 1, "at least one collision mesh");
});

test("collision GLB builds Rapier trimeshes", () => {
  const meshes = extractCollisionMeshes(collisionScene);
  const triangles = meshes.reduce((sum, mesh) => sum + mesh.indices.length / 3, 0);
  const started = performance.now();
  const world = makeTrackWorld();
  const buildMs = performance.now() - started;
  assert.equal(world.colliders.len(), meshes.length, "one collider per collision mesh");
  // Informational: this lands in the test log for the Phase C "trimesh build time" item.
  console.log(
    `[track] collision meshes=${meshes.length} triangles=${triangles} ` +
      `trimesh build=${buildMs.toFixed(1)} ms`
  );
});

test("every spawn point sits on the collision mesh", () => {
  const world = makeTrackWorld();
  world.step(); // populate the query pipeline (broad-phase) before ray casts
  for (const [index, spawn] of track.spawnPoints.entries()) {
    const ray = new RAPIER.Ray(
      { x: spawn.position.x, y: spawn.position.y + 3, z: spawn.position.z },
      { x: 0, y: -1, z: 0 }
    );
    const hit = world.castRay(ray, 10, true);
    assert.ok(hit, `spawn ${index} has no ground below it (${spawn.position.x}, ${spawn.position.z})`);
  }
});

test("vehicle settles on its wheels at every spawn point", () => {
  for (const [index, spawn] of track.spawnPoints.entries()) {
    const world = makeTrackWorld();
    const vehicle = spawnVehicle(world, index);
    const input = createPlayerInput();
    for (let i = 0; i < 180; i += 1) {
      vehicle.update(FIXED_DT, input);
      world.step();
    }
    const position = vehicle.position();
    assert.ok(
      position.y > -5 && position.y < spawn.position.y + 3,
      `spawn ${index} settled at y=${position.y.toFixed(2)}`
    );
    assert.ok(vehicle.groundedWheels() >= 1, `spawn ${index} grounded=${vehicle.groundedWheels()}`);
  }
});

test("vehicle drives off the spawn under throttle without falling through", () => {
  const world = makeTrackWorld();
  const vehicle = spawnVehicle(world, 0);
  const input = createPlayerInput();
  for (let i = 0; i < 120; i += 1) {
    vehicle.update(FIXED_DT, input);
    world.step();
  }
  input.throttle = 1;
  for (let i = 0; i < 240; i += 1) {
    vehicle.update(FIXED_DT, input);
    world.step();
  }
  assert.ok(vehicle.speedKmh() > 20, `speed=${vehicle.speedKmh().toFixed(1)} km/h`);
  assert.ok(vehicle.groundedWheels() >= 1, `grounded=${vehicle.groundedWheels()}`);
  assert.ok(vehicle.position().y > -5, `fell through, y=${vehicle.position().y.toFixed(2)}`);
});
