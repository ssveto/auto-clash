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
  type CollisionMesh,
  type TrackMetadata,
} from "../src/content/track_loader";
import { createPlayerInput } from "../src/input/player_input";
import { Vehicle } from "../src/physics/vehicle";
import { defaultTuning } from "../src/physics/vehicle_tuning";

await RAPIER.init();

const TRACK_ID = process.env.TRACK_ID ?? "race_track";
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

/** The building collider (`col_wall*`) — not the largest mesh, since a sparse circuit can have a
 *  bigger road mesh than its buildings. */
function buildingCollider(meshes: CollisionMesh[]): CollisionMesh | undefined {
  return meshes.find((mesh) => mesh.name.startsWith("col_wall"));
}

/** The track-side barrier collider (`col_wall_barriers`) emitted by the OSM converter. */
function barrierCollider(meshes: CollisionMesh[]): CollisionMesh | undefined {
  return meshes.find((mesh) => mesh.name.startsWith("col_wall_barriers"));
}

test(`${TRACK_ID} metadata and collision GLB parse`, () => {
  assert.equal(meta.format, 1);
  assert.ok(track.name.length > 0, "track name");
  assert.ok(track.spawnPoints.length >= 4, `spawnPoints=${track.spawnPoints.length}`);
  // road + off-ground + buildings (col_wall*)
  assert.ok(
    extractCollisionMeshes(collisionScene).length >= 3,
    "expected road + ground + building collision meshes"
  );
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

test("building collision geometry is queryable by physics", () => {
  const meshes = extractCollisionMeshes(collisionScene);
  const buildings = buildingCollider(meshes);
  assert.ok(buildings, "no building (col_wall*) collider in the track");
  const world = makeTrackWorld();
  world.step(); // populate the query pipeline

  const vertex = (i: number): THREE.Vector3 =>
    new THREE.Vector3(
      buildings.positions[i * 3],
      buildings.positions[i * 3 + 1],
      buildings.positions[i * 3 + 2]
    );
  const a = vertex(buildings.indices[0]);
  const b = vertex(buildings.indices[1]);
  const c = vertex(buildings.indices[2]);
  const normal = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
  const centroid = a.clone().add(b).add(c).multiplyScalar(1 / 3);
  const origin = centroid.clone().addScaledVector(normal, 2);
  const ray = new RAPIER.Ray(
    { x: origin.x, y: origin.y, z: origin.z },
    { x: -normal.x, y: -normal.y, z: -normal.z }
  );
  const hit = world.castRay(ray, 4, true);
  assert.ok(hit, "a ray aimed at a building triangle did not hit the collision mesh");
});

test("a moving body is blocked by a building wall", () => {
  const meshes = extractCollisionMeshes(collisionScene);
  const buildings = buildingCollider(meshes);
  assert.ok(buildings, "no building (col_wall*) collider in the track");
  const positions = buildings.positions;
  const indices = buildings.indices;
  const vertex = (i: number): THREE.Vector3 =>
    new THREE.Vector3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);

  const vertexCount = positions.length / 3;
  const centre = new THREE.Vector3();
  for (let i = 0; i < vertexCount; i += 1) {
    centre.add(vertex(i));
  }
  centre.multiplyScalar(1 / vertexCount);

  // Find a vertical wall triangle and its outward horizontal normal.
  let wall: { point: THREE.Vector3; normal: THREE.Vector3 } | null = null;
  for (let t = 0; t + 2 < indices.length && wall === null; t += 3) {
    const a = vertex(indices[t]);
    const b = vertex(indices[t + 1]);
    const c = vertex(indices[t + 2]);
    const span = Math.max(a.y, b.y, c.y) - Math.min(a.y, b.y, c.y);
    if (span < 1.5) continue; // sides are vertical; caps are flat
    const normal = new THREE.Vector3()
      .subVectors(b, a)
      .cross(new THREE.Vector3().subVectors(c, a))
      .normalize();
    if (Math.abs(normal.y) > 0.5) continue; // want a vertical wall, not a roof
    const point = a.clone().add(b).add(c).multiplyScalar(1 / 3);
    const outward = new THREE.Vector3(point.x - centre.x, 0, point.z - centre.z).normalize();
    if (normal.dot(outward) < 0.5) continue;
    wall = { point, normal };
  }
  assert.ok(wall, "no vertical building wall triangle found");

  // Zero-gravity world with only the buildings collider: fire a ball at the wall.
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  world.timestep = FIXED_DT;
  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.trimesh(positions, indices), fixed);
  const start = wall.point.clone().addScaledVector(wall.normal, 4);
  const ball = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(start.x, start.y, start.z)
      .setCcdEnabled(true)
  );
  world.createCollider(RAPIER.ColliderDesc.ball(0.5), ball);
  ball.setLinvel({ x: -wall.normal.x * 12, y: 0, z: -wall.normal.z * 12 }, true);
  for (let i = 0; i < 120; i += 1) {
    world.step();
  }
  const p = ball.translation();
  const signed = (p.x - wall.point.x) * wall.normal.x + (p.z - wall.point.z) * wall.normal.z;
  assert.ok(signed > -1, `ball passed through the building wall (signed=${signed.toFixed(2)})`);
});

test("a moving body is blocked by a track barrier", () => {
  const barriers = barrierCollider(extractCollisionMeshes(collisionScene));
  assert.ok(barriers, "no col_wall_barriers collider in the track");
  const positions = barriers.positions;
  const indices = barriers.indices;
  const vertex = (i: number): THREE.Vector3 =>
    new THREE.Vector3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);

  // A barrier wall is a vertical face ~1 m tall (the top cap is flat).
  let wall: { point: THREE.Vector3; normal: THREE.Vector3 } | null = null;
  for (let t = 0; t + 2 < indices.length && wall === null; t += 3) {
    const a = vertex(indices[t]);
    const b = vertex(indices[t + 1]);
    const c = vertex(indices[t + 2]);
    const span = Math.max(a.y, b.y, c.y) - Math.min(a.y, b.y, c.y);
    if (span < 0.4) continue; // skip the flat top cap
    const normal = new THREE.Vector3()
      .subVectors(b, a)
      .cross(new THREE.Vector3().subVectors(c, a))
      .normalize();
    if (Math.abs(normal.y) > 0.5) continue;
    wall = { point: a.clone().add(b).add(c).multiplyScalar(1 / 3), normal };
  }
  assert.ok(wall, "no vertical barrier wall triangle found");

  // Zero-gravity world with only the barriers collider: fire a ball at the wall.
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  world.timestep = FIXED_DT;
  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.trimesh(positions, indices), fixed);
  const start = wall.point.clone().addScaledVector(wall.normal, 4);
  const ball = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(start.x, start.y, start.z)
      .setCcdEnabled(true)
  );
  world.createCollider(RAPIER.ColliderDesc.ball(0.5), ball);
  ball.setLinvel({ x: -wall.normal.x * 12, y: 0, z: -wall.normal.z * 12 }, true);
  for (let i = 0; i < 120; i += 1) {
    world.step();
  }
  const p = ball.translation();
  const signed = (p.x - wall.point.x) * wall.normal.x + (p.z - wall.point.z) * wall.normal.z;
  assert.ok(signed > -1, `ball passed through the barrier wall (signed=${signed.toFixed(2)})`);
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
