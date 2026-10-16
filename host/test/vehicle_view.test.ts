/**
 * The car's visual (`render/vehicle_view.ts`): the body/light meshes, the wheels that follow the
 * physics `wheelVisual`, the fake contact shadow, and the police siren/hazard states. Previously
 * untested — it is pure transform mapping, so it runs in Node with a stubbed 2D canvas (the shadow
 * texture) and a real Rapier body for the car.
 */
import assert from "node:assert/strict";
import test from "node:test";

import RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";

import { Vehicle } from "../src/physics/vehicle.js";
import { defaultTuning } from "../src/physics/vehicle_tuning.js";
import { PLAYER_COLORS, VehicleView } from "../src/render/vehicle_view.js";

/** The shadow texture needs a 2D canvas; Node has none (and three never uploads without a GPU). */
function installCanvasStub(): void {
  const context = {
    fillStyle: "",
    fillRect(): void {},
    createRadialGradient: () => ({ addColorStop(): void {} }),
  };
  (globalThis as Record<string, unknown>).document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => context }),
  };
}

await RAPIER.init();
installCanvasStub();

function makeCar(): { vehicle: Vehicle; world: RAPIER.World } {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0), ground);
  const vehicle = new Vehicle(world, defaultTuning(), { x: 3, y: 1, z: -2 }, Math.PI / 2);
  return { vehicle, world };
}

test("VehicleView builds body, wheels and shadow, and follows the car", () => {
  const { vehicle, world } = makeCar();
  const view = new VehicleView(vehicle, defaultTuning(), PLAYER_COLORS[1]);
  const scene = new THREE.Scene();
  view.addTo(scene);
  assert.equal(scene.children.length, 2, "the car group and the shadow");

  view.sync();
  // The group sits on the car (the shadow is separate so it can stay flat on the ground).
  assert.deepEqual(
    [view.group.position.x, view.group.position.y, view.group.position.z],
    [3, 1, -2]
  );
  assert.ok(Math.abs(view.group.quaternion.y - Math.sin(Math.PI / 4)) < 1e-6, "yaw applied");

  // Four wheels, each at its suspension position with spin + steer from the physics.
  const wheels = view.group.children.filter(
    (child): child is THREE.Mesh => (child as THREE.Mesh).isMesh === true
  );
  assert.ok(wheels.length >= 4, `at least four wheel meshes (got ${wheels.length})`);
  for (let i = 0; i < 4; i += 1) {
    const visual = vehicle.wheelVisual(i);
    const mesh = wheels[wheels.length - 4 + i];
    assert.ok(Math.abs(mesh.position.x - visual.localPosition.x) < 1e-6, `wheel ${i} x`);
    assert.ok(Math.abs(mesh.position.z - visual.localPosition.z) < 1e-6, `wheel ${i} z`);
  }

  // The shadow is grounded below the car, and fades with wheel contact.
  assert.ok(view.shadow.position.y < view.group.position.y, "shadow sits below the body");
  assert.equal(view.shadow.visible, true);
  world.free();
});

test("VehicleView setVisible hides the body *and* the shadow (a parked cop)", () => {
  const { vehicle, world } = makeCar();
  const view = new VehicleView(vehicle, defaultTuning(), PLAYER_COLORS[0]);
  view.sync();
  view.setVisible(false);
  assert.equal(view.group.visible, false);
  assert.equal(view.shadow.visible, false);
  view.setVisible(true);
  assert.equal(view.group.visible, true);
  assert.equal(view.shadow.visible, true);
  world.free();
});

test("a siren view carries two light materials and toggles the hazard blink safely", () => {
  const { vehicle, world } = makeCar();
  const view = new VehicleView(vehicle, defaultTuning(), PLAYER_COLORS[3], { siren: true });
  // Normal siren: alternating red/blue intensities, red on the left.
  view.setHazard(false);
  view.sync(0.25);
  const left = (view.group.children as THREE.Mesh[]).find(
    (mesh) => (mesh.material as THREE.MeshStandardMaterial).emissive?.getHex() === 0xff2020
  );
  assert.ok(left !== undefined, "the red half of the bar exists");
  // Hazards: both halves blink amber (a disengaging cop) and never throw at any phase.
  view.setHazard(true);
  for (const phase of [0, 0.4, 0.9, 1.3, 17.2]) {
    assert.doesNotThrow(() => view.sync(phase));
  }
  assert.equal((left.material as THREE.MeshStandardMaterial).emissive.getHex(), 0xffb020);
  world.free();
});
