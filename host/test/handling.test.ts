/**
 * Headless handling envelope for the arcade car (Phase C item 3). These are not "feel" checks —
 * final tuning needs a browser — but they lock in the measurable shape (accel, top speed, turn
 * radius, anti-roll, braking) so tuning can't silently regress. Logs actual values to the test
 * output for the docs.
 */
import assert from "node:assert/strict";
import test from "node:test";

import RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";

import { createPlayerInput, type PlayerInput } from "../src/input/player_input";
import { Vehicle } from "../src/physics/vehicle";
import { defaultTuning } from "../src/physics/vehicle_tuning";

await RAPIER.init();
const DT = 1 / 60;
const GROUND_HALF = 5000; // large enough that the car never reaches the edge

function makeWorld(): RAPIER.World {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(GROUND_HALF, 0.5, GROUND_HALF)
      .setTranslation(0, -0.5, 0)
      .setFriction(1.0),
    ground
  );
  return world;
}

function makeVehicle(): { world: RAPIER.World; vehicle: Vehicle } {
  const world = makeWorld();
  const vehicle = new Vehicle(world, defaultTuning(), { x: 0, y: 1, z: 0 });
  const input = createPlayerInput();
  for (let i = 0; i < 120; i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
  return { world, vehicle };
}

function drive(vehicle: Vehicle, world: RAPIER.World, input: PlayerInput, frames: number): void {
  for (let i = 0; i < frames; i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
}

function upRollDeg(vehicle: Vehicle): number {
  const r = vehicle.rotation();
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w));
  return (Math.acos(Math.min(1, Math.max(-1, up.y))) * 180) / Math.PI;
}

/** Angle between travel direction and the car's nose (0 = gripping, large = sliding). */
function slipAngleDeg(vehicle: Vehicle): number {
  const velocity = vehicle.body.linvel();
  const speed = Math.hypot(velocity.x, velocity.z);
  if (speed < 0.5) return 0;
  const r = vehicle.rotation();
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(
    new THREE.Quaternion(r.x, r.y, r.z, r.w)
  );
  const dot = (forward.x * velocity.x + forward.z * velocity.z) / speed;
  return (Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI;
}

function timeTo100(): { seconds: number; topKmh: number } {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  let seconds = Infinity;
  let top = 0;
  for (let i = 0; i < 60 * 30; i += 1) {
    vehicle.update(DT, input);
    world.step();
    const kmh = vehicle.speedKmh();
    top = Math.max(top, kmh);
    if (seconds === Infinity && kmh >= 100) seconds = (i + 1) * DT;
  }
  return { seconds, topKmh: top };
}

function turnRadiusAt(speedKmh: number): number {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  const target = speedKmh / 3.6;
  let radius = Infinity;
  for (let i = 0; i < 60 * 12; i += 1) {
    const speed = vehicle.speedMs();
    input.throttle = speed < target ? 1 : 0;
    input.brake = speed > target * 1.1 ? 0.3 : 0;
    input.steer = 1;
    vehicle.update(DT, input);
    world.step();
    if (i > 60 * 6) {
      const omega = Math.abs(vehicle.body.angvel().y);
      if (omega > 1e-3) radius = vehicle.speedMs() / omega;
    }
  }
  return radius;
}

function brakeDistanceFrom(speedKmh: number): number {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  while (vehicle.speedKmh() < speedKmh) {
    vehicle.update(DT, input);
    world.step();
  }
  input.throttle = 0;
  input.brake = 1;
  const start = vehicle.position();
  for (let i = 0; i < 60 * 20 && vehicle.speedKmh() > 5; i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
  const end = vehicle.position();
  return Math.hypot(end.x - start.x, end.z - start.z);
}

test("handling envelope: acceleration, top speed, cornering, braking", () => {
  const accel = timeTo100();
  const radius = turnRadiusAt(50);
  const brake = brakeDistanceFrom(100);

  console.log(
    `[handling] 0-100=${accel.seconds.toFixed(2)}s top=${accel.topKmh.toFixed(0)}km/h ` +
      `r@50=${radius.toFixed(1)}m brake100=${brake.toFixed(1)}m`
  );

  assert.ok(
    accel.seconds > 3.5 && accel.seconds < 5.5,
    `0-100 out of arcade range: ${accel.seconds.toFixed(2)}s`
  );
  assert.ok(
    accel.topKmh > defaultTuning().maxSpeed * 3.6 - 8,
    `top speed too low: ${accel.topKmh.toFixed(0)}km/h`
  );
  assert.ok(
    accel.topKmh < defaultTuning().maxSpeed * 3.6 * 1.05,
    `exceeds maxSpeed: ${accel.topKmh.toFixed(0)}km/h`
  );
  assert.ok(radius > 5 && radius < 16, `turn radius out of range: ${radius.toFixed(1)}m`);
  assert.ok(brake > 15 && brake < 60, `brake distance out of range: ${brake.toFixed(1)}m`);
});

test("a live tune change reaches a car that is already running (Lab sliders)", () => {
  // The Driving Lab's handling panel mutates the *shared* `VehicleTuning` object while the car is
  // running; the vehicle must read the new values on its next step, with no restart. Braking is the
  // clearest signal: half the brake force has to cost noticeably more distance.
  const brakeTail = (mutate?: (t: ReturnType<typeof defaultTuning>) => void): number => {
    const world = makeWorld();
    const tuning = defaultTuning();
    const vehicle = new Vehicle(world, tuning, { x: 0, y: 1, z: 0 });
    const input = createPlayerInput();
    input.throttle = 1;
    drive(vehicle, world, input, 240);
    input.throttle = 0;
    input.brake = 1;
    while (vehicle.speedKmh() > 50) {
      vehicle.update(DT, input);
      world.step();
    }
    const middle = vehicle.position();
    mutate?.(tuning);
    for (let i = 0; i < 60 * 20 && vehicle.speedKmh() > 2; i += 1) {
      vehicle.update(DT, input);
      world.step();
    }
    const end = vehicle.position();
    return Math.hypot(end.x - middle.x, end.z - middle.z);
  };

  const control = brakeTail();
  const softened = brakeTail((t) => {
    t.brakeForce = defaultTuning().brakeForce * 0.5;
  });
  console.log(
    `[handling] live tune: last 50 km/h takes ${control.toFixed(1)} m at full brake, ` +
      `${softened.toFixed(1)} m after halving brakeForce mid-stop`
  );
  assert.ok(
    softened > control * 1.2,
    `live change ignored: ${control.toFixed(1)} vs ${softened.toFixed(1)} m`
  );
});

test("nitro briefly exceeds the cap, then bleeds back", () => {
  const tuning = defaultTuning();
  const capKmh = tuning.maxSpeed * 3.6;
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  drive(vehicle, world, input, 60 * 12);
  assert.ok(vehicle.speedKmh() <= capKmh + 3, `over cap without nitro: ${vehicle.speedKmh().toFixed(0)}`);

  input.nitro = true;
  drive(vehicle, world, input, 60 * 12);
  const boosted = vehicle.speedKmh();
  console.log(`[handling] nitro top=${boosted.toFixed(0)}km/h (cap ${capKmh.toFixed(0)})`);
  assert.ok(boosted > capKmh + 12, `nitro did not raise the cap: ${boosted.toFixed(0)}`);
  assert.ok(
    boosted <= tuning.nitroMaxSpeed * 3.6 * 1.05,
    `nitro overshot: ${boosted.toFixed(0)}`
  );

  input.nitro = false;
  drive(vehicle, world, input, 60 * 10);
  assert.ok(vehicle.speedKmh() <= capKmh + 3, `did not bleed back: ${vehicle.speedKmh().toFixed(0)}`);
});

test("the nitro item's applyBoost raises the cap, then expires", () => {
  const tuning = defaultTuning();
  const capKmh = tuning.maxSpeed * 3.6;
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  drive(vehicle, world, input, 60 * 12);
  assert.equal(vehicle.isBoosting(), false, "not boosting without the item");

  vehicle.applyBoost(6); // as the host does when the nitro pickup is used
  assert.equal(vehicle.isBoosting(), true);
  drive(vehicle, world, input, 60 * 6);
  const boosted = vehicle.speedKmh();
  console.log(`[handling] item nitro top=${boosted.toFixed(0)}km/h (cap ${capKmh.toFixed(0)})`);
  assert.ok(boosted > capKmh + 12, `applyBoost did not raise the cap: ${boosted.toFixed(0)}`);

  drive(vehicle, world, input, 60 * 10);
  assert.equal(vehicle.isBoosting(), false, "the boost expired");
  assert.ok(vehicle.speedKmh() <= capKmh + 3, `did not bleed back: ${vehicle.speedKmh().toFixed(0)}`);
});

test("police speed governor caps the car, then releases", () => {
  const tuning = defaultTuning();
  const capKmh = tuning.maxSpeed * 3.6;
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  drive(vehicle, world, input, 60 * 12);
  assert.ok(vehicle.speedKmh() > capKmh - 6, "did not reach top speed first");

  // Police hold the governor on for 5 s of full throttle.
  for (let i = 0; i < 60 * 5; i += 1) {
    vehicle.applySlow(0.7, 0.25);
    vehicle.update(DT, input);
    world.step();
  }
  const governed = vehicle.speedKmh();
  console.log(`[handling] governor top=${governed.toFixed(0)}km/h (cap ${capKmh.toFixed(0)})`);
  assert.equal(vehicle.isSlowed(), true);
  assert.ok(governed <= capKmh * 0.7 + 4, `governor did not cap the car: ${governed.toFixed(0)}`);
  assert.ok(governed > 55, `governor stopped the car: ${governed.toFixed(0)}`);

  // Released: the car climbs back toward the cap.
  drive(vehicle, world, input, 60 * 10);
  assert.equal(vehicle.isSlowed(), false);
  assert.ok(vehicle.speedKmh() > capKmh - 6, `did not recover: ${vehicle.speedKmh().toFixed(0)}`);
});

test("anti-flip: hard high-speed turn stays upright and grounded", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  drive(vehicle, world, input, 60 * 6);

  input.steer = 1;
  let maxRoll = 0;
  for (let i = 0; i < 60 * 6; i += 1) {
    vehicle.update(DT, input);
    world.step();
    maxRoll = Math.max(maxRoll, upRollDeg(vehicle));
  }
  console.log(`[handling] hard-turn max roll=${maxRoll.toFixed(1)}deg`);
  assert.ok(maxRoll < 45, `rolled over: ${maxRoll.toFixed(1)}deg`);
  assert.ok(vehicle.groundedWheels() >= 1, "left the ground in a hard turn");
});

test("releasing the throttle slows the car", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  drive(vehicle, world, input, 60 * 4);
  const before = vehicle.speedKmh();
  input.throttle = 0;
  drive(vehicle, world, input, 60 * 2);
  const after = vehicle.speedKmh();
  console.log(`[handling] coast 2s: ${before.toFixed(0)} -> ${after.toFixed(0)} km/h`);
  assert.ok(
    after < before - 3,
    `car did not slow while coasting: ${before.toFixed(0)} -> ${after.toFixed(0)} km/h`
  );
  assert.ok(
    after > before - 30,
    `car slowed too hard while coasting: ${before.toFixed(0)} -> ${after.toFixed(0)} km/h`
  );
});

test("holding brake from rest reverses to a useful speed without stalling", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.brake = 1;
  drive(vehicle, world, input, 60 * 2);
  assert.ok(
    vehicle.forwardSpeed() < -3,
    `reverse too slow after 2s: ${vehicle.forwardSpeed().toFixed(1)} m/s`
  );
  drive(vehicle, world, input, 60 * 2);
  assert.ok(
    vehicle.forwardSpeed() < -6,
    `reverse stalled: ${vehicle.forwardSpeed().toFixed(1)} m/s`
  );
});

test("braking from speed rolls into reverse without oscillating at zero", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  drive(vehicle, world, input, 60 * 4);
  assert.ok(vehicle.forwardSpeed() > 5, "did not get up to speed");
  input.throttle = 0;
  input.brake = 1;
  let reversed = false;
  for (let i = 0; i < 60 * 5 && !reversed; i += 1) {
    vehicle.update(DT, input);
    world.step();
    if (vehicle.forwardSpeed() < -2) reversed = true;
  }
  assert.ok(reversed, "never engaged reverse after braking to a stop");
});

test("handbrake produces a controllable slide (no spin-out, stays grounded)", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  drive(vehicle, world, input, 60 * 5);

  input.handbrake = true;
  input.steer = 1;
  let maxSlip = 0;
  for (let i = 0; i < Math.round(60 * 0.6); i += 1) {
    vehicle.update(DT, input);
    world.step();
    maxSlip = Math.max(maxSlip, slipAngleDeg(vehicle));
  }
  console.log(`[handling] handbrake max slip=${maxSlip.toFixed(1)}deg`);
  assert.ok(maxSlip > 5, `no drift: slip only ${maxSlip.toFixed(1)}deg`);
  assert.ok(maxSlip < 90, `spun out: slip ${maxSlip.toFixed(1)}deg`);
  assert.ok(vehicle.groundedWheels() >= 1, "handbrake made the car airborne");
});
