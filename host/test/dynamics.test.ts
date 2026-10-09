/**
 * Dynamics regressions for the custom raycast vehicle. These lock in the fixes that replaced
 * Rapier's built-in vehicle controller: a stable (non-bouncing) suspension, no phantom launch at
 * high speed, and a nitro top-speed boost that stays grounded.
 */
import assert from "node:assert/strict";
import test from "node:test";

import RAPIER from "@dimforge/rapier3d-compat";

import { createPlayerInput } from "../src/input/player_input";
import { Vehicle } from "../src/physics/vehicle";
import { defaultTuning } from "../src/physics/vehicle_tuning";

await RAPIER.init();
const DT = 1 / 60;
const GROUND_HALF = 5000;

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
  for (let i = 0; i < 180; i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
  return { world, vehicle };
}

test("suspension settles to a stable ride height (no bounce)", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  let minY = Infinity;
  let maxY = -Infinity;
  let maxVy = 0;
  for (let i = 0; i < 120; i += 1) {
    vehicle.update(DT, input);
    world.step();
    const y = vehicle.position().y;
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    maxVy = Math.max(maxVy, Math.abs(vehicle.body.linvel().y));
  }
  console.log(
    `[dynamics] rideY=${vehicle.position().y.toFixed(3)} bob=${(maxY - minY).toFixed(3)} ` +
      `maxVy=${maxVy.toFixed(3)}`
  );
  assert.ok(maxY - minY < 0.03, `suspension bounces: ${(maxY - minY).toFixed(3)} m`);
  assert.ok(maxVy < 0.1, `vertical jitter: ${maxVy.toFixed(3)} m/s`);
  assert.equal(vehicle.groundedWheels(), 4, "not all wheels grounded at rest");
});

test("a long high-speed run stays grounded (no phantom suspension launch)", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  let minGrounded = 4;
  let maxY = 0;
  for (let i = 0; i < 60 * 14; i += 1) {
    vehicle.update(DT, input);
    world.step();
    if (i > 120) {
      minGrounded = Math.min(minGrounded, vehicle.groundedWheels());
      maxY = Math.max(maxY, vehicle.position().y);
    }
  }
  console.log(
    `[dynamics] top=${vehicle.speedKmh().toFixed(0)}km/h minGrounded=${minGrounded} ` +
      `maxY=${maxY.toFixed(2)}`
  );
  assert.ok(minGrounded >= 1, `left the ground at speed (minGrounded=${minGrounded})`);
  assert.ok(maxY < 1.5, `launched into the air (maxY=${maxY.toFixed(2)})`);
});

test("nitro raises top speed and stays stable", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  for (let i = 0; i < 60 * 12; i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
  const normal = vehicle.speedKmh();
  input.nitro = true;
  for (let i = 0; i < 60 * 12; i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
  const boosted = vehicle.speedKmh();
  console.log(`[dynamics] normal=${normal.toFixed(0)} nitro=${boosted.toFixed(0)} km/h`);
  assert.ok(
    boosted > normal + 6,
    `nitro did not raise top speed: ${normal.toFixed(0)} -> ${boosted.toFixed(0)}`
  );
  assert.ok(vehicle.groundedWheels() >= 1, "airborne under nitro");
});

test("service brakes stop the car quickly", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  while (vehicle.speedKmh() < 100) {
    vehicle.update(DT, input);
    world.step();
  }
  input.throttle = 0;
  input.brake = 1;
  const start = vehicle.position();
  for (let i = 0; i < 60 * 10 && vehicle.speedKmh() > 2; i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
  const end = vehicle.position();
  const distance = Math.hypot(end.x - start.x, end.z - start.z);
  console.log(`[dynamics] brake 100->0 = ${distance.toFixed(1)} m`);
  assert.ok(distance < 35, `braking too weak: ${distance.toFixed(1)} m`);
  assert.ok(distance > 15, `braking unrealistically strong: ${distance.toFixed(1)} m`);
});

test("the car still steers while braking (friction is reserved for steering)", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  while (vehicle.speedKmh() < 80) {
    vehicle.update(DT, input);
    world.step();
  }
  input.throttle = 0;
  input.brake = 1;
  input.steer = 1;
  let maxOmega = 0;
  for (let i = 0; i < 60 * 2; i += 1) {
    vehicle.update(DT, input);
    world.step();
    maxOmega = Math.max(maxOmega, Math.abs(vehicle.body.angvel().y));
  }
  console.log(`[dynamics] brake+steer max yaw rate = ${maxOmega.toFixed(2)} rad/s`);
  assert.ok(maxOmega > 0.5, `plowed straight under braking (yaw ${maxOmega.toFixed(2)})`);
});

/** Angle between travel direction and the car's nose (0 = gripping, large = sliding). */
function slipAngleDeg(vehicle: Vehicle): number {
  const velocity = vehicle.body.linvel();
  const speed = Math.hypot(velocity.x, velocity.z);
  if (speed < 0.5) return 0;
  const r = vehicle.rotation();
  const forward = { x: -2 * (r.w * r.y + r.x * r.z), z: -1 + 2 * (r.x * r.x + r.y * r.y) };
  const length = Math.hypot(forward.x, forward.z);
  const dot = (forward.x * velocity.x + forward.z * velocity.z) / (length * speed);
  return (Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI;
}

test("hard throttle/lift cornering does not spin out", () => {
  const scenarios = [
    { label: "throttle+turn", throttle: 1, brake: 0 },
    { label: "lift+turn", throttle: 0, brake: 0 },
  ];
  for (const scenario of scenarios) {
    const { world, vehicle } = makeVehicle();
    const input = createPlayerInput();
    input.throttle = 1;
    while (vehicle.speedKmh() < 100) {
      vehicle.update(DT, input);
      world.step();
    }
    input.throttle = scenario.throttle;
    input.brake = scenario.brake;
    input.steer = 1;
    let maxSlip = 0;
    for (let i = 0; i < 60 * 3; i += 1) {
      vehicle.update(DT, input);
      world.step();
      // Ignore the tail below ~20 km/h, where the car has stopped and the slip angle is meaningless.
      if (vehicle.speedKmh() > 20) {
        maxSlip = Math.max(maxSlip, slipAngleDeg(vehicle));
      }
    }
    console.log(`[dynamics] ${scenario.label} maxSlip=${maxSlip.toFixed(0)}deg`);
    assert.ok(maxSlip < 35, `${scenario.label} spun out: slip ${maxSlip.toFixed(0)}deg`);
    assert.ok(vehicle.groundedWheels() >= 1, `${scenario.label} left the ground`);
  }
});

test("brake+turn induces a controllable drift that recovers", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  while (vehicle.speedKmh() < 100) {
    vehicle.update(DT, input);
    world.step();
  }
  // Brake into the turn: the rear steps out into a drift.
  input.throttle = 0;
  input.brake = 1;
  input.steer = 1;
  let driftSlip = 0;
  for (let i = 0; i < 60 * 2; i += 1) {
    vehicle.update(DT, input);
    world.step();
    if (vehicle.speedKmh() > 20) {
      driftSlip = Math.max(driftSlip, slipAngleDeg(vehicle));
    }
  }
  // Off the brake, still steering: the drift should settle instead of becoming a spin.
  input.brake = 0;
  for (let i = 0; i < 60 * 2; i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
  const recovered = slipAngleDeg(vehicle);
  console.log(
    `[dynamics] brake-drift slip=${driftSlip.toFixed(0)} recovered=${recovered.toFixed(0)}deg`
  );
  assert.ok(driftSlip > 15, `brake+turn did not drift: ${driftSlip.toFixed(0)}deg`);
  assert.ok(driftSlip < 65, `brake+turn spun out: ${driftSlip.toFixed(0)}deg`);
  assert.ok(recovered < 25, `drift did not recover: ${recovered.toFixed(0)}deg`);
});

test("a drift can be sustained with counter-steer", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  while (vehicle.speedKmh() < 100) {
    vehicle.update(DT, input);
    world.step();
  }
  input.throttle = 0;
  input.brake = 1;
  input.steer = 1; // initiate the drift
  for (let i = 0; i < Math.round(60 * 1.2); i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
  input.steer = -1; // counter-steer to hold it
  let minSlip = Infinity;
  let maxSlip = 0;
  let frames = 0;
  for (let i = 0; i < Math.round(60 * 1.2); i += 1) {
    vehicle.update(DT, input);
    world.step();
    if (vehicle.speedKmh() > 40) {
      const slip = slipAngleDeg(vehicle);
      minSlip = Math.min(minSlip, slip);
      maxSlip = Math.max(maxSlip, slip);
      frames += 1;
    }
  }
  console.log(
    `[dynamics] sustained drift slip ${minSlip.toFixed(0)}-${maxSlip.toFixed(0)}deg over ${frames} frames`
  );
  assert.ok(frames > 10, "drift ended too quickly to hold");
  assert.ok(minSlip > 20, `drift not sustained: minSlip ${minSlip.toFixed(0)}deg`);
  assert.ok(maxSlip < 65, `sustained drift spun: ${maxSlip.toFixed(0)}deg`);
});

test("pressing the throttle ends a drift", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  while (vehicle.speedKmh() < 100) {
    vehicle.update(DT, input);
    world.step();
  }
  input.throttle = 0;
  input.brake = 1;
  input.steer = 1;
  for (let i = 0; i < Math.round(60 * 1.2); i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
  const drifting = slipAngleDeg(vehicle);
  input.brake = 0;
  input.throttle = 1; // press the gas: the rear should hook up
  for (let i = 0; i < 60 * 0.5; i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
  const gripped = slipAngleDeg(vehicle);
  console.log(
    `[dynamics] throttle ends drift: ${drifting.toFixed(0)} -> ${gripped.toFixed(0)}deg`
  );
  assert.ok(drifting > 25, `did not drift first: ${drifting.toFixed(0)}deg`);
  assert.ok(gripped < 18, `throttle did not end the drift: ${gripped.toFixed(0)}deg`);
});

/** Slip while travelling forwards (spin metric); ignores the reversing/parked tail. */
function spinSlipDeg(vehicle: Vehicle): number {
  if (vehicle.forwardSpeed() < 2) return 0;
  return slipAngleDeg(vehicle);
}

test("the car cannot spin out (slip is hard-capped by the governor)", () => {
  type Driver = (input: ReturnType<typeof createPlayerInput>, i: number) => void;
  const scenarios: Array<{ label: string; driver: Driver }> = [
    {
      label: "brake+turn",
      driver: (input) => {
        input.throttle = 0;
        input.brake = 1;
        input.steer = 1;
      },
    },
    {
      label: "handbrake+turn",
      driver: (input) => {
        input.throttle = 0;
        input.handbrake = true;
        input.steer = 1;
      },
    },
    {
      label: "throttle+turn",
      driver: (input) => {
        input.throttle = 1;
        input.steer = 1;
      },
    },
    {
      label: "brake+handbrake+turn",
      driver: (input) => {
        input.brake = 1;
        input.handbrake = true;
        input.steer = 1;
      },
    },
    {
      label: "slalom",
      driver: (input, i) => {
        input.throttle = 1;
        input.steer = Math.floor(i / 24) % 2 === 0 ? 1 : -1;
      },
    },
  ];
  const cap = defaultTuning().maxSlipDeg;
  for (const scenario of scenarios) {
    const { world, vehicle } = makeVehicle();
    const input = createPlayerInput();
    input.throttle = 1;
    for (let i = 0; i < 60 * 20 && vehicle.speedKmh() < 150; i += 1) {
      vehicle.update(DT, input);
      world.step();
    }
    let maxSlip = 0;
    for (let i = 0; i < 60 * 4; i += 1) {
      scenario.driver(input, i);
      vehicle.update(DT, input);
      world.step();
      maxSlip = Math.max(maxSlip, spinSlipDeg(vehicle));
      assert.ok(vehicle.groundedWheels() >= 1, `${scenario.label} left the ground`);
    }
    console.log(`[dynamics] ${scenario.label} maxSpinSlip=${maxSlip.toFixed(0)}deg (cap ${cap})`);
    assert.ok(maxSlip < cap + 10, `${scenario.label} spun out: slip ${maxSlip.toFixed(0)}deg`);
  }
});
