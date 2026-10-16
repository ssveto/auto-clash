/**
 * Headless coverage for the visual layers that were previously untested: the effect pulses, the
 * combat item instancing (pads / shots / slicks / shields) and the chase camera. All of these are
 * state → instance-matrix / transform mapping, so they run in Node with three's CPU objects — no GPU
 * and no DOM needed.
 */
import assert from "node:assert/strict";
import test from "node:test";

import * as THREE from "three";

import { ChaseCamera } from "../src/render/chase_camera.js";
import { EffectView } from "../src/render/effects.js";
import { ItemView } from "../src/render/item_view.js";
import { Items } from "../src/gameplay/items.js";
import type { Vehicle } from "../src/physics/vehicle.js";
import { defaultTuning } from "../src/physics/vehicle_tuning.js";

function instanced(scene: THREE.Scene): THREE.InstancedMesh[] {
  return scene.children.filter(
    (child): child is THREE.InstancedMesh => (child as THREE.InstancedMesh).isInstancedMesh === true
  );
}

/** Uniform scale of instance `i` (0 = hidden slot). */
function scaleOf(mesh: THREE.InstancedMesh, i: number): number {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(i, matrix);
  return new THREE.Vector3().setFromMatrixScale(matrix).x;
}

function positionOf(mesh: THREE.InstancedMesh, i: number): THREE.Vector3 {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(i, matrix);
  return new THREE.Vector3().setFromMatrixPosition(matrix);
}

test("EffectView draws only live pulses and hides the rest of the pool", () => {
  const scene = new THREE.Scene();
  const view = new EffectView(scene, 3);
  const [mesh] = instanced(scene);
  assert.ok(mesh !== undefined);
  assert.equal(mesh.count, 3);

  view.spawn(5, 7, 0xff8a00, 0.4);
  view.sync();
  assert.ok(scaleOf(mesh, 0) > 0, "the live pulse is drawn");
  assert.equal(scaleOf(mesh, 1), 0, "unused slots are scaled away");
  const at = positionOf(mesh, 0);
  assert.equal(at.x, 5);
  assert.equal(at.z, 7);

  // Age it out: the slot collapses, and nothing throws with an empty pool.
  view.update(1);
  view.sync();
  assert.equal(scaleOf(mesh, 0), 0);
  view.update(0.1);
  view.sync();
});

test("EffectView caps the pool at its instance count instead of overflowing", () => {
  const scene = new THREE.Scene();
  const view = new EffectView(scene, 2);
  for (let i = 0; i < 10; i += 1) {
    view.spawn(i, 0, 0x37c871, 5);
  }
  view.sync();
  const [mesh] = instanced(scene);
  // Both slots hold a live pulse (the older ones were dropped), and nothing threw.
  assert.ok(scaleOf(mesh, 0) > 0 && scaleOf(mesh, 1) > 0);
});

test("ItemView maps pads, shots, slicks and shields from the items state", () => {
  const scene = new THREE.Scene();
  const items = new Items([{ x: 10, z: 0 }, { x: 20, z: 0 }], 2);
  const view = new ItemView(scene, items.pads.length, 2);
  const [pads, shots, slicks] = instanced(scene);
  assert.ok(pads !== undefined && shots !== undefined && slicks !== undefined);

  view.sync(items, [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 1 }]);
  assert.ok(scaleOf(pads, 0) > 0, "an armed pad is drawn");
  assert.equal(positionOf(pads, 0).x, 10);
  assert.equal(scaleOf(shots, 0), 0, "no projectiles yet");

  // A pad taken goes dark; a projectile and a slick appear.
  items.pads[0].active = false;
  items.projectiles.push({ x: 3, z: 4, dirX: 0, dirZ: -1, speed: 0, owner: 0, life: 1 });
  items.slicks.push({ x: -3, z: -4, owner: 0, life: 1 });
  view.sync(items, [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 1 }]);
  assert.equal(scaleOf(pads, 0), 0, "a dark pad is hidden");
  assert.ok(scaleOf(shots, 0) > 0, "a projectile is drawn");
  assert.equal(positionOf(shots, 0).x, 3);
  assert.ok(scaleOf(slicks, 0) > 0, "a slick is drawn");
  assert.equal(positionOf(slicks, 0).z, -4);

  // Shields: one mesh per player, visible only while the shield is active. Drive that through the
  // public flow (stand on a pad, take the item, press use) rather than reaching into item state.
  const shields = scene.children.filter(
    (child): child is THREE.Mesh => (child as THREE.Mesh).isMesh === true && !(child as THREE.InstancedMesh).isInstancedMesh
  );
  assert.equal(shields.length, 2);
  assert.equal(shields[0].visible, false);

  // The deterministic item order starts with the shield, so the pick-up is a shield.
  const pad = items.pads[1];
  const onPad = { x: pad.x, z: pad.z, forwardX: 0, forwardZ: -1, use: false };
  const other = { x: 1, z: 1, forwardX: 0, forwardZ: -1, use: false };
  items.update(1 / 60, [onPad, other]);
  assert.equal(items.heldItem(0), "shield", "the first pickup is a shield");
  items.update(1 / 60, [{ ...onPad, use: true }, other]);
  assert.equal(items.hasShield(0), true, "using it raises the shield");

  view.sync(items, [{ x: 2, y: 0.5, z: 3 }, { x: 1, y: 0, z: 1 }]);
  assert.equal(shields[0].visible, true, "an active shield is shown");
  assert.equal(shields[0].position.x, 2);
  assert.equal(shields[0].position.z, 3);
  assert.equal(shields[0].position.y, 0.9, "the bubble floats above the car");
  assert.equal(shields[1].visible, false);
});

test("ChaseCamera sits behind and above the car and opens the FOV with speed", () => {
  const camera = new ChaseCamera({ distance: 7, height: 2.6, lookHeight: 0.9, baseFov: 72, speedFov: 6, maxSpeed: 50 });
  // A stub car: identity rotation (forward = -Z) at the origin, travelling 25 m/s.
  let speed = 0;
  const vehicle = {
    rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }),
    position: () => ({ x: 0, y: 1, z: 0 }),
    speedMs: () => speed,
  } as unknown as Vehicle;

  camera.update(vehicle, 1);
  // Forward is -Z, so "behind" is +Z: the camera is at +distance on Z, +height on Y.
  assert.ok(Math.abs(camera.camera.position.z - 7) < 1e-6, `z ${camera.camera.position.z}`);
  assert.ok(Math.abs(camera.camera.position.y - 3.6) < 1e-6, `y ${camera.camera.position.y}`);
  assert.equal(camera.camera.fov, 72, "at rest the FOV is exactly the base FOV");

  /** Settle the FOV at a given speed and return it. */
  const settle = (speedMs: number): number => {
    speed = speedMs;
    for (let i = 0; i < 300; i += 1) {
      camera.update(vehicle, 1 / 60);
    }
    return camera.camera.fov;
  };

  // Half the reference top speed adds half of `speedFov`; the cap adds all of it.
  assert.ok(Math.abs(settle(25) - 75) < 0.01, `half-speed fov ${camera.camera.fov}`);
  assert.ok(Math.abs(settle(50) - 78) < 0.01, `top-speed fov ${camera.camera.fov}`);
  // Above the reference speed it saturates instead of growing without bound.
  assert.ok(Math.abs(settle(120) - 78) < 0.01, `overspeed fov ${camera.camera.fov}`);
});

test("defaultTuning is what the views are built from (sanity: no NaN dimensions)", () => {
  const tuning = defaultTuning();
  for (const value of [tuning.wheelRadius, tuning.wheelWidth, tuning.bodySize.x, tuning.bodySize.z]) {
    assert.ok(Number.isFinite(value) && value > 0);
  }
});
