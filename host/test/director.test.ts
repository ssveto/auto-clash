/**
 * GameDirector: it owns the Race and dispatches per mode. These tests pin the seam, the null-race
 * (arena) path and the Combat/Pursuit layers' gating and events.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { createGameDirector } from "../src/gameplay/director";
import { Race } from "../src/race/race";

const CPS = [
  { position: { x: 0, y: 0, z: 0 }, width: 20 },
  { position: { x: 100, y: 0, z: 0 }, width: 20 },
];

const frame = (speedKph = 0, use = false) => ({
  position: { x: 0, y: 0, z: 0 },
  forward: { x: 0, y: 0, z: -1 },
  speedKph,
  use,
});

test("director exposes the mode and drives the race", () => {
  const race = new Race({ checkpoints: CPS, lapCount: 1, playerCount: 1, countdownSeconds: 0 });
  const director = createGameDirector("race", race);
  assert.equal(director.mode, "race");
  assert.equal(director.race, race);

  director.update(1 / 60, [frame()]);
  assert.equal(race.phase, "racing", "the director advances the underlying race");
});

test("director keeps the mode it was built with", () => {
  const race = new Race({ checkpoints: CPS, lapCount: 1, playerCount: 1 });
  assert.equal(createGameDirector("combat", race).mode, "combat");
  assert.equal(createGameDirector("pursuit", race).mode, "pursuit");
});

test("director tolerates a null race (the free-drive arena)", () => {
  const director = createGameDirector("race", null);
  assert.equal(director.race, null);
  assert.doesNotThrow(() => director.update(1 / 60, []));
});

test("only Combat builds an items layer", () => {
  const race = new Race({ checkpoints: CPS, lapCount: 1, playerCount: 1 });
  assert.notEqual(createGameDirector("combat", race, { pickupPads: [{ x: 0, z: 0 }] }).items, null);
  assert.equal(createGameDirector("race", race).items, null);
  assert.equal(createGameDirector("pursuit", race).items, null);
});

test("items stay idle until the race is green", () => {
  const race = new Race({ checkpoints: CPS, lapCount: 1, playerCount: 1 }); // 3 s countdown
  const director = createGameDirector("combat", race, {
    pickupPads: [{ x: 0, z: 0 }],
    playerCount: 1,
  });
  const sample = frame();

  assert.equal(director.update(0.1, [sample]).pickups.length, 0, "no pickups during the countdown");
  let pickups = 0;
  for (let i = 0; i < 40; i += 1) {
    pickups += director.update(0.1, [sample]).pickups.length;
  }
  assert.equal(race.phase, "racing");
  assert.equal(pickups, 1, "the pad is collected once racing");
});

test("only Pursuit builds a pursuit layer, and a speeding player is governed", () => {
  const race = new Race({ checkpoints: CPS, lapCount: 1, playerCount: 1, countdownSeconds: 0 });
  const director = createGameDirector("pursuit", race, { playerCount: 1 });
  assert.notEqual(director.pursuit, null);
  assert.equal(createGameDirector("race", race).pursuit, null);

  const sped = frame(150);
  const cop = [{ x: 3, z: 0 }];
  let slows = 0;
  for (let i = 0; i < 220; i += 1) {
    slows += director.update(1 / 60, [sped], cop).slows.length;
  }
  assert.ok(slows > 0, "the police governor slows the speeding player");
  assert.equal(director.isEngaged(0), true);
});
