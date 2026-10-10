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

test("hard throttle/lift cornering slides but does not spin out", () => {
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
    assert.ok(maxSlip < 70, `${scenario.label} spun out: slip ${maxSlip.toFixed(0)}deg`);
    assert.ok(vehicle.groundedWheels() >= 1, `${scenario.label} left the ground`);
  }
});

test("braking into a turn at 100 km/h keeps the car planted", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  while (vehicle.speedKmh() < 100) {
    vehicle.update(DT, input);
    world.step();
  }
  // Brake hard into the turn: the car must stay planted (heavy), not slide.
  input.throttle = 0;
  input.brake = 1;
  input.steer = 1;
  let slip = 0;
  for (let i = 0; i < 60 * 1.5; i += 1) {
    vehicle.update(DT, input);
    world.step();
    if (vehicle.speedKmh() > 15) {
      slip = Math.max(slip, slipAngleDeg(vehicle));
    }
  }
  console.log(`[dynamics] brake+turn at 100 km/h: max slip ${slip.toFixed(1)}deg`);
  assert.ok(slip < 12, `braking into a turn broke the car loose: ${slip.toFixed(1)}deg`);
  assert.ok(vehicle.groundedWheels() >= 3, "braking into a turn lifted the car");
  assert.ok(vehicle.groundedWheels() >= 3, "braking into a turn lifted the car");
});

test("handbrake + steer starts a slide that ends when the steering does", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  while (vehicle.speedKmh() < 100) {
    vehicle.update(DT, input);
    world.step();
  }
  input.throttle = 0;
  input.handbrake = true;
  input.steer = 1;
  let driftSlip = 0;
  for (let i = 0; i < 60 * 1.2; i += 1) {
    vehicle.update(DT, input);
    world.step();
    if (vehicle.speedKmh() > 20) {
      driftSlip = Math.max(driftSlip, slipAngleDeg(vehicle));
    }
  }
  // Let go of the steering and the handbrake: the fade should regrip the car within about two seconds.
  input.handbrake = false;
  input.steer = 0;
  let regripFrames = -1;
  for (let i = 0; i < 60 * 3; i += 1) {
    vehicle.update(DT, input);
    world.step();
    if (regripFrames < 0 && slipAngleDeg(vehicle) < 10) {
      regripFrames = i;
    }
  }
  const regripSeconds = regripFrames / 60;
  console.log(
    `[dynamics] handbrake drift slip=${driftSlip.toFixed(0)} regrip<10deg in ${regripSeconds.toFixed(2)} s`
  );
  assert.ok(driftSlip > 15, `handbrake+turn did not drift: ${driftSlip.toFixed(0)}deg`);
  assert.ok(driftSlip < 70, `handbrake+turn spun out: ${driftSlip.toFixed(0)}deg`);
  assert.ok(regripFrames >= 0 && regripSeconds < 2.0, `drift did not regrip after steering: ${regripSeconds.toFixed(2)} s`);
});

test("steering into a drift turns the nose that way, without frame-to-frame jitter", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  while (vehicle.speedKmh() < 80) {
    vehicle.update(DT, input);
    world.step();
  }
  input.throttle = 0;
  input.handbrake = true; // handbrake + steer starts the slide
  input.steer = 1;
  let previous = 0;
  let maxJump = 0;
  let maxYaw = 0;
  for (let i = 0; i < 60 * 2; i += 1) {
    vehicle.update(DT, input);
    world.step();
    const slip = slipAngleDeg(vehicle);
    if (i > 30) {
      maxJump = Math.max(maxJump, Math.abs(slip - previous));
    }
    previous = slip;
    maxYaw = Math.min(maxYaw, vehicle.body.angvel().y);
  }
  console.log(`[dynamics] drift jitter: max slip step ${maxJump.toFixed(2)}deg`);
  assert.ok(maxYaw < -0.5, `nose did not turn into the steer: yaw ${maxYaw.toFixed(2)} rad/s`);
  assert.ok(maxJump < 3, `slip jitters between frames: ${maxJump.toFixed(2)}deg per step`);
});

test("ordinary cornering at 50 km/h keeps full grip (no ice)", () => {
  for (const steer of [0.5, 1]) {
    const { world, vehicle } = makeVehicle();
    const input = createPlayerInput();
    input.throttle = 1;
    while (vehicle.speedKmh() < 50) {
      vehicle.update(DT, input);
      world.step();
    }
    input.throttle = 0; // coast at ~50 km/h while turning
    input.steer = steer;
    let maxSlip = 0;
    for (let i = 0; i < 60 * 2; i += 1) {
      vehicle.update(DT, input);
      world.step();
      maxSlip = Math.max(maxSlip, slipAngleDeg(vehicle));
    }
    console.log(`[dynamics] 50 km/h steer ${steer}: max slip ${maxSlip.toFixed(1)}deg`);
    assert.ok(maxSlip < 12, `steer ${steer} at 50 km/h slid like ice: ${maxSlip.toFixed(1)}deg`);
  }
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
  input.handbrake = true;
  input.steer = 1; // initiate the drift
  for (let i = 0; i < Math.round(60 * 1.2); i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
  input.handbrake = false;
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
  // Steering away targets ~15deg of slide: wider arc, but the slide is held, not cancelled.
  assert.ok(minSlip > 12, `drift not sustained: minSlip ${minSlip.toFixed(0)}deg`);
  // Entry overshoot peaks near 46deg (the controller settles 25-35deg); the 60deg cap is the backstop.
  assert.ok(maxSlip < 50, `sustained drift spun: ${maxSlip.toFixed(0)}deg`);
});

test("the throttle does not end a drift (power slide)", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  while (vehicle.speedKmh() < 100) {
    vehicle.update(DT, input);
    world.step();
  }
  input.throttle = 0;
  input.handbrake = true;
  input.steer = 1;
  for (let i = 0; i < Math.round(60 * 1.2); i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
  const drifting = slipAngleDeg(vehicle);
  input.handbrake = false;
  input.throttle = 1; // gas while still steering: the slide should carry on
  for (let i = 0; i < 60 * 0.5; i += 1) {
    vehicle.update(DT, input);
    world.step();
  }
  const sliding = slipAngleDeg(vehicle);
  console.log(
    `[dynamics] throttle keeps drift: ${drifting.toFixed(0)} -> ${sliding.toFixed(0)}deg`
  );
  assert.ok(drifting > 25, `did not drift first: ${drifting.toFixed(0)}deg`);
  assert.ok(sliding > 25, `throttle ended the drift: ${sliding.toFixed(0)}deg`);
});

test("a drift keeps most of its speed (drift speed assist)", () => {
  const { world, vehicle } = makeVehicle();
  const input = createPlayerInput();
  input.throttle = 1;
  while (vehicle.speedKmh() < 100) {
    vehicle.update(DT, input);
    world.step();
  }
  input.throttle = 0;
  input.handbrake = true; // handbrake + steer starts the slide without service braking
  input.steer = 1;
  const start = vehicle.speedKmh();
  let maxSlip = 0;
  for (let i = 0; i < 60 * 2; i += 1) {
    vehicle.update(DT, input);
    world.step();
    maxSlip = Math.max(maxSlip, slipAngleDeg(vehicle));
  }
  const kept = vehicle.speedKmh() / start;
  console.log(`[dynamics] 2 s drift: ${start.toFixed(0)} -> ${vehicle.speedKmh().toFixed(0)} km/h (${(kept * 100).toFixed(0)}%)`);
  assert.ok(maxSlip > 20, `did not drift: ${maxSlip.toFixed(0)}deg`);
  assert.ok(kept > 0.85, `drift scrubbed too much speed: kept ${(kept * 100).toFixed(0)}%`);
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

test("an oil-slick grip cut makes the car slide (slip angle grows)", () => {
  const run = (gripCut: boolean): number => {
    const { world, vehicle } = makeVehicle();
    const input = createPlayerInput();
    input.throttle = 1;
    for (let i = 0; i < 60 * 4; i += 1) {
      vehicle.update(DT, input);
      world.step();
    }
    input.throttle = 0.6;
    input.steer = 1;
    let maxSlip = 0;
    for (let i = 0; i < 60 * 2; i += 1) {
      if (gripCut) vehicle.applyGripScale(0.35, 1);
      vehicle.update(DT, input);
      world.step();
      maxSlip = Math.max(maxSlip, slipAngleDeg(vehicle));
    }
    return maxSlip;
  };
  const full = run(false);
  const cut = run(true);
  console.log(`[dynamics] grip slip: full=${full.toFixed(1)} cut=${cut.toFixed(1)} deg`);
  assert.ok(cut > full + 5, `grip cut did not increase slip: ${full.toFixed(1)} -> ${cut.toFixed(1)}`);
});
