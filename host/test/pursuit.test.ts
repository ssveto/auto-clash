/**
 * Pursuit rules, reworked to "catch & slow": a speeding player near a cop is engaged and governed
 * (slowed), a cop alongside drags grip and can pit-nudge, slowing back down disengages, the start
 * grace prevents a spawn-time engagement, and a pinned player gets "caught" feedback (no freeze).
 */
import assert from "node:assert/strict";
import test from "node:test";

import { defaultPursuitConfig, copPlan, Pursuit, type PursuitPlayer } from "../src/gameplay/pursuit";

const DT = 1 / 60;

const player = (speedKph: number): PursuitPlayer => ({
  x: 0,
  z: 0,
  forwardX: 0,
  forwardZ: -1,
  speedKph,
});

test("engages a speeding player near a cop and applies the speed governor", () => {
  const pursuit = new Pursuit(1, { ...defaultPursuitConfig(), startGraceSeconds: 0 });
  let slows = 0;
  for (let i = 0; i < 30; i += 1) {
    slows += pursuit.update(DT, [player(140)], [{ x: 5, z: 0 }]).slows.length;
  }
  assert.ok(pursuit.isEngaged(0), "engaged while speeding near a cop");
  assert.ok(slows > 0, "governor slows the player");
  assert.ok(pursuit.heatOf(0) > 0, "heat/threat builds while governed");
});

test("disengages once the player slows below the disengage speed", () => {
  const pursuit = new Pursuit(1, { ...defaultPursuitConfig(), startGraceSeconds: 0 });
  pursuit.update(DT, [player(140)], [{ x: 5, z: 0 }]);
  assert.equal(pursuit.isEngaged(0), true);
  pursuit.update(DT, [player(90)], [{ x: 5, z: 0 }]);
  assert.equal(pursuit.isEngaged(0), false, "police let go below 100 km/h");
  // The re-engage cooldown stops the governor flickering back on the very next step.
  const after = pursuit.update(DT, [player(150)], [{ x: 5, z: 0 }]);
  assert.equal(pursuit.isEngaged(0), false, "cooldown blocks instant re-engagement");
  assert.equal(after.slows.length, 0);
});

test("no heat during the start grace (no spawn-time engagement)", () => {
  const pursuit = new Pursuit(1); // default 3 s grace
  let slows = 0;
  for (let i = 0; i < 60; i += 1) {
    slows += pursuit.update(DT, [player(160)], [{ x: 2, z: 0 }]).slows.length;
  }
  assert.equal(slows, 0, "no governor during the grace");
  assert.equal(pursuit.heatOf(0), 0, "no heat during the grace");
  assert.equal(pursuit.isEngaged(0), false);
});

test("side drag and a pit nudge while a cop is alongside", () => {
  const pursuit = new Pursuit(1, { ...defaultPursuitConfig(), startGraceSeconds: 0 });
  const update = pursuit.update(DT, [player(140)], [{ x: 3, z: 0 }]);
  assert.ok(update.drags.length > 0, "grip cut while alongside");
  assert.ok(update.nudges.length > 0, "pit nudge toward the player's side");
});

test("caught feedback when pinned slow next to a cop", () => {
  const pursuit = new Pursuit(1);
  let caught = 0;
  for (let i = 0; i < 200; i += 1) {
    caught += pursuit.update(DT, [player(10)], [{ x: 3, z: 0 }]).caught.length;
  }
  assert.equal(caught, 1, "one caught event after the hold time");
});

const copPlayer = (speedKph: number) => ({
  x: 0,
  z: 0,
  forwardX: 0,
  forwardZ: -1,
  speedMs: speedKph / 3.6,
});
const OPTIONS = { patrolRangeM: 70, engageSpeedKph: 120 };

test("cop tactics: patrol when the player is slow, intercept/side/chase when engaged", () => {
  const slow = copPlan({ x: 5, z: 0 }, [copPlayer(60)], () => false, OPTIONS);
  assert.equal(slow.patrol, true, "eases off (hazards) when the player is slow and close");
  assert.equal(slow.target, undefined);

  const behind = copPlan({ x: 0, z: 5 }, [copPlayer(150)], () => true, OPTIONS);
  assert.equal(behind.patrol, false);
  assert.ok(behind.target && Math.abs(behind.target.x) < 0.5 && behind.target.z > -1, "chases from behind");

  const ahead = copPlan({ x: 0, z: -5 }, [copPlayer(150)], () => true, OPTIONS);
  assert.ok(ahead.target && ahead.target.z < -5, "intercepts from ahead");

  const side = copPlan({ x: 4, z: 0 }, [copPlayer(150)], () => true, OPTIONS);
  assert.ok(side.target && side.target.x > 1, "pulls alongside for the side drag");
});
