import assert from "node:assert/strict";
import test from "node:test";

import RAPIER from "@dimforge/rapier3d-compat";

import { createPlayerInput } from "../src/input/player_input";
import { Vehicle } from "../src/physics/vehicle";
import { defaultTuning } from "../src/physics/vehicle_tuning";

await RAPIER.init();

function makeWorld(): RAPIER.World {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 60;
  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(200, 0.5, 200).setTranslation(0, -0.5, 0),
    ground
  );
  return world;
}

test("vehicle settles on the ground on its wheels", () => {
  const world = makeWorld();
  const vehicle = new Vehicle(world, defaultTuning(), { x: 0, y: 1, z: 0 });
  const input = createPlayerInput();
  for (let i = 0; i < 180; i += 1) {
    vehicle.update(1 / 60, input);
    world.step();
  }
  const position = vehicle.position();
  assert.ok(position.y > 0 && position.y < 3, `unexpected y=${position.y}`);
  assert.ok(vehicle.groundedWheels() >= 1, `grounded=${vehicle.groundedWheels()}`);
});

test("vehicle accelerates under throttle", () => {
  const world = makeWorld();
  const vehicle = new Vehicle(world, defaultTuning(), { x: 0, y: 1, z: 0 });
  const input = createPlayerInput();
  for (let i = 0; i < 60; i += 1) {
    vehicle.update(1 / 60, input);
    world.step();
  }
  input.throttle = 1;
  for (let i = 0; i < 240; i += 1) {
    vehicle.update(1 / 60, input);
    world.step();
  }
  assert.ok(vehicle.speedKmh() > 5, `speed=${vehicle.speedKmh().toFixed(1)} km/h`);
});

test("throttle drives forward (-Z) and steer +1 turns right", () => {
  const world = makeWorld();
  const vehicle = new Vehicle(world, defaultTuning(), { x: 0, y: 1, z: 0 });
  const input = createPlayerInput();
  for (let i = 0; i < 60; i += 1) {
    vehicle.update(1 / 60, input);
    world.step();
  }
  input.throttle = 1;
  for (let i = 0; i < 120; i += 1) {
    vehicle.update(1 / 60, input);
    world.step();
  }
  assert.ok(vehicle.body.linvel().z < -1, `expected -Z motion, got vz=${vehicle.body.linvel().z}`);

  input.steer = 1;
  for (let i = 0; i < 60; i += 1) {
    vehicle.update(1 / 60, input);
    world.step();
  }
  assert.ok(vehicle.body.angvel().y < 0, `expected right turn, got wy=${vehicle.body.angvel().y}`);
});

test("setEnabled parks a pooled car out of the simulation and placeAt re-arms it", () => {
  const world = makeWorld();
  const vehicle = new Vehicle(world, defaultTuning(), { x: 0, y: 1, z: 0 });
  const input = createPlayerInput();

  // Park it: disabled bodies are not simulated, and enabling clears any leftover motion.
  vehicle.setEnabled(false);
  assert.equal(vehicle.isEnabled(), false);
  const parked = vehicle.position();
  for (let i = 0; i < 60; i += 1) {
    world.step();
  }
  assert.ok(Math.hypot(vehicle.position().x - parked.x, vehicle.position().z - parked.z) < 1e-6);

  // Deploy: teleport + clear motion + enable, then it settles and drives again.
  vehicle.placeAt({ x: 10, y: 1, z: 0 }, 0);
  vehicle.setEnabled(true);
  assert.equal(vehicle.isEnabled(), true);
  assert.equal(vehicle.speedMs(), 0);
  input.throttle = 1;
  for (let i = 0; i < 180; i += 1) {
    vehicle.update(1 / 60, input);
    world.step();
  }
  const position = vehicle.position();
  assert.ok(position.z < -1, `re-deployed car did not drive: z=${position.z.toFixed(2)}`);
});
