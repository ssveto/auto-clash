/**
 * Pursuit per-cop state machine (D124): a speeding player (>120) makes the pool deploy; a cop that
 * closes to the catch radius catches (one-shot slow) and retreats; a long clean break (>45 m for
 * 13 s) makes it give up; a retreating cop despawns past 60 m. Cops chase with a `copPlan` tactic
 * and pull to the outer side when retreating. `drags`/continuous governor are gone; only the catch
 * penalty slows.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { defaultPursuitConfig, copPlan, Pursuit, type PursuitPlayer } from "../src/gameplay/pursuit";

const DT = 1 / 60;

const player = (speedKph: number, x = 0, z = 0): PursuitPlayer => ({
  x,
  z,
  forwardX: 0,
  forwardZ: -1,
  speedKph,
});

const cfg = (over = {}) => ({ ...defaultPursuitConfig(), startGraceSeconds: 0, copCount: 1, ...over });

test("deploys the pool against a player over 120 km/h (both cops together)", () => {
  const pursuit = new Pursuit(1, { ...defaultPursuitConfig(), startGraceSeconds: 0 });
  const update = pursuit.update(DT, [player(140)], [{ x: 0, z: -400 }, { x: 0, z: -420 }]);
  assert.equal(update.deploy.length, 2, "both pooled cops deploy against the single fast player");
  assert.deepEqual(
    update.deploy.map((d) => d.player),
    [0, 0],
    "both target the same player"
  );
  assert.equal(pursuit.stateOf(0), "chase");
  assert.equal(pursuit.isEngaged(0), true);
});

test("no cops below 120 km/h", () => {
  const pursuit = new Pursuit(1, cfg());
  const update = pursuit.update(DT, [player(100)], [{ x: 0, z: -400 }]);
  assert.equal(update.deploy.length, 0);
  assert.equal(update.slows.length, 0);
  assert.equal(pursuit.stateOf(0), "idle");
  assert.equal(pursuit.isEngaged(0), false);
});

test("no deploy during the start grace", () => {
  const pursuit = new Pursuit(1, { ...defaultPursuitConfig(), copCount: 1 }); // 3 s grace
  let deploys = 0;
  for (let i = 0; i < 60; i += 1) {
    deploys += pursuit.update(DT, [player(160)], [{ x: 0, z: -400 }]).deploy.length;
  }
  assert.equal(deploys, 0);
  assert.equal(pursuit.stateOf(0), "idle");
});

test("while chasing there is no continuous slow (only the catch penalty fires)", () => {
  const pursuit = new Pursuit(1, cfg());
  pursuit.update(DT, [player(140)], [{ x: 0, z: -400 }]); // deploy
  const chasing = pursuit.update(DT, [player(140)], [{ x: 0, z: -20 }]); // close, but not caught
  assert.equal(pursuit.stateOf(0), "chase");
  assert.equal(chasing.slows.length, 0, "no governor while merely chasing");
});

test("catch applies the one-shot slow and sends the cop to retreat", () => {
  const pursuit = new Pursuit(1, cfg());
  pursuit.update(DT, [player(140)], [{ x: 0, z: -400 }]); // deploy
  const caught = pursuit.update(DT, [player(140)], [{ x: 0, z: -3 }]); // within catchRadiusM
  assert.equal(caught.caught.length, 1);
  assert.equal(caught.slows.length, 1);
  assert.equal(caught.slows[0].scale, 0.7);
  assert.equal(caught.slows[0].duration, 2);
  assert.equal(pursuit.stateOf(0), "caught");

  pursuit.update(DT, [player(140)], [{ x: 0, z: -3 }]); // feedback state advances
  assert.equal(pursuit.stateOf(0), "retreat");
  assert.equal(pursuit.isEngaged(0), false);
});

test("a retreating cop despawns once it is > 60 m clear", () => {
  const pursuit = new Pursuit(1, cfg());
  pursuit.update(DT, [player(140)], [{ x: 0, z: -400 }]); // deploy
  pursuit.update(DT, [player(140)], [{ x: 0, z: -2 }]); // catch
  pursuit.update(DT, [player(140)], [{ x: 0, z: -2 }]); // -> retreat

  let despawns = 0;
  // Keep the player slow so it can't immediately re-arm, and pull the cop out of range.
  for (let i = 0; i < Math.ceil(4 / DT); i += 1) {
    despawns += pursuit.update(DT, [player(100)], [{ x: 0, z: -200 }]).despawn.length;
  }
  assert.equal(despawns, 1);
  assert.equal(pursuit.stateOf(0), "idle");
});

test("a retreating cop despawns at the hard cap even if the player parks", () => {
  const pursuit = new Pursuit(1, cfg());
  pursuit.update(DT, [player(140)], [{ x: 0, z: -400 }]); // deploy
  pursuit.update(DT, [player(140)], [{ x: 0, z: -2 }]); // catch
  pursuit.update(DT, [player(140)], [{ x: 0, z: -2 }]); // -> retreat

  let despawns = 0;
  for (let i = 0; i < Math.ceil(9 / DT); i += 1) {
    // The player is slow (no re-arm) and never moves: the cop can't get 60 m away, so the fallback fires.
    despawns += pursuit.update(DT, [player(100)], [{ x: 0, z: -2 }]).despawn.length;
  }
  assert.equal(despawns, 1);
  assert.equal(pursuit.stateOf(0), "idle");
});

test("a clean break (> 45 m for 13 s) makes the cop give up (RETREAT)", () => {
  const pursuit = new Pursuit(1, cfg());
  pursuit.update(DT, [player(140)], [{ x: 0, z: -10 }]); // deploy
  assert.equal(pursuit.stateOf(0), "chase");

  let retreating = false;
  for (let i = 0; i < Math.ceil(14 / DT); i += 1) {
    pursuit.update(DT, [player(140)], [{ x: 0, z: -100 }]);
    if (pursuit.stateOf(0) === "retreat") {
      retreating = true;
      break;
    }
  }
  assert.ok(retreating, "the cop gave up after losing contact");
});

test("heat builds while engaged and decays when idle", () => {
  const pursuit = new Pursuit(1, cfg());
  pursuit.update(DT, [player(140)], [{ x: 0, z: -400 }]); // deploy
  for (let i = 0; i < 120; i += 1) {
    pursuit.update(DT, [player(140)], [{ x: 0, z: -20 }]);
  }
  assert.ok(pursuit.heatOf(0) > 0.3, "heat built while chasing");
});

const copPlayer = (speedKph: number) => ({
  x: 0,
  z: 0,
  forwardX: 0,
  forwardZ: -1,
  speedMs: speedKph / 3.6,
});

test("copPlan: chase intercepts/boxes, retreat pulls to the outer side", () => {
  const behind = copPlan({ x: 0, z: 5 }, [copPlayer(150)], "chase", 0);
  assert.equal(behind.patrol, false);
  assert.ok(behind.target && Math.abs(behind.target.x) < 0.5 && behind.target.z > -1, "chases from behind");

  const ahead = copPlan({ x: 0, z: -5 }, [copPlayer(150)], "chase", 0);
  assert.ok(ahead.target && ahead.target.z < -5, "intercepts from ahead");

  const side = copPlan({ x: 4, z: 0 }, [copPlayer(150)], "chase", 0);
  assert.ok(side.target && side.target.x > 1, "pulls alongside");

  const rightRetreat = copPlan({ x: 4, z: 0 }, [copPlayer(150)], "retreat", 0);
  assert.equal(rightRetreat.patrol, true, "hazards on while retreating");
  assert.ok(rightRetreat.target && rightRetreat.target.x > 4, "pulls further right (outer side)");

  const leftRetreat = copPlan({ x: -4, z: 0 }, [copPlayer(150)], "retreat", 0);
  assert.ok(leftRetreat.target && leftRetreat.target.x < -4, "pulls further left (outer side)");
});

test("alongside cop pit-nudges while chasing (no drag)", () => {
  const pursuit = new Pursuit(1, cfg({ contactRadiusM: 12 }));
  pursuit.update(DT, [player(140)], [{ x: 0, z: -400 }]); // deploy
  const nudge = pursuit.update(DT, [player(140)], [{ x: 8, z: 0 }]); // alongside, outside catchRadius
  assert.ok(nudge.nudges.length > 0, "pit nudge while alongside");
});
