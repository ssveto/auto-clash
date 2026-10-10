/**
 * AI driver (pure-pursuit) — police and rival racers. Runs in Node; asserts the steering sign, the
 * straight-line throttle, the grip-limited corner braking, separation from a car ahead and the
 * reverse-out recovery that keep the AI on the track.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { AiDriver } from "../src/gameplay/ai_driver";

const DT = 1 / 60;

// A straight path heading -Z.
const STRAIGHT = [
  { x: 0, z: 0 },
  { x: 0, z: -20 },
  { x: 0, z: -40 },
  { x: 0, z: -60 },
  { x: 0, z: -80 },
];

const car = (speedMs: number) => ({ x: 0, z: 0, forwardX: 0, forwardZ: -1, speedMs });

function circle(radius: number, count = 48): Array<{ x: number; z: number }> {
  const points: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < count; i += 1) {
    const a = (i / count) * Math.PI * 2;
    points.push({ x: Math.cos(a) * radius, z: Math.sin(a) * radius });
  }
  return points;
}

test("drives forward along a straight path", () => {
  const driver = new AiDriver(STRAIGHT);
  const input = driver.drive(car(0), DT);
  assert.ok(input.throttle > 0, "throttle on");
  assert.ok(Math.abs(input.steer) < 0.2, `steer ~0 on a straight: ${input.steer}`);
});

test("steers right for a target on the right, left for one on the left", () => {
  const right = new AiDriver(STRAIGHT).drive(car(10), DT, { x: 20, z: -20 });
  const left = new AiDriver(STRAIGHT).drive(car(10), DT, { x: -20, z: -20 });
  assert.ok(right.steer > 0, `steer right: ${right.steer}`);
  assert.ok(left.steer < 0, `steer left: ${left.steer}`);
});

test("brakes into a sharp corner and accelerates when slow", () => {
  const corner = [
    { x: 0, z: 0 },
    { x: 0, z: -20 },
    { x: 20, z: -20 },
    { x: 40, z: -20 },
    { x: 40, z: 0 },
  ];
  const driver = new AiDriver(corner);
  const fast = driver.drive(car(40), DT);
  const slow = driver.drive(car(5), DT);
  assert.ok(fast.brake > 0, `brakes into the corner: ${fast.brake}`);
  assert.ok(slow.throttle > 0, "accelerates when slow");
});

test("grip-limited corner speed: tight radius brakes, gentle radius does not", () => {
  const tight = new AiDriver(circle(15));
  const gentle = new AiDriver(circle(120));
  const tightInput = tight.drive({ x: 15, z: 0, forwardX: 0, forwardZ: 1, speedMs: 30 }, DT);
  const gentleInput = gentle.drive({ x: 120, z: 0, forwardX: 0, forwardZ: 1, speedMs: 20 }, DT);
  assert.ok(tightInput.brake > 0, `slows for the tight corner: ${tightInput.brake}`);
  assert.ok(gentleInput.throttle > 0, "keeps pace on the gentle curve");
});

test("steers away from a car ahead and does not ram a slower one", () => {
  const driver = new AiDriver(STRAIGHT);
  const offset = driver.drive(car(20), DT, undefined, [{ x: 1, z: -6, speedMs: 20 }]);
  assert.ok(offset.steer < 0, `steers away from the car on the right: ${offset.steer}`);
  const ahead = driver.drive(car(30), DT, undefined, [{ x: 0, z: -6, speedMs: 5 }]);
  assert.ok(ahead.brake > 0, `brakes for a slower car directly ahead: ${ahead.brake}`);
});

test("reverses out when stuck below the stuck speed", () => {
  const driver = new AiDriver(STRAIGHT);
  let input = driver.drive(car(0), DT);
  for (let i = 0; i < 100; i += 1) {
    input = driver.drive(car(0), DT);
  }
  assert.ok(input.brake > 0, "reversing out of the jam");
  assert.equal(input.throttle, 0, "not driving forward while stuck");
});
