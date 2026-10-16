import assert from "node:assert/strict";
import test from "node:test";

import { Race, type PlayerSnapshot, type RaceCheckpoint } from "../src/race/race";
import type { Vec3 } from "../src/physics/vehicle_tuning";

const DT = 1 / 60;

// A square loop: cp0 is the start/finish line.
const CPS: RaceCheckpoint[] = [
  { position: { x: 0, y: 0, z: 0 }, width: 20 }, // cp0 start/finish (incoming from cp3, -Z)
  { position: { x: 100, y: 0, z: 0 }, width: 20 }, // cp1 (+X)
  { position: { x: 100, y: 0, z: 100 }, width: 20 }, // cp2 (+Z)
  { position: { x: 0, y: 0, z: 100 }, width: 20 }, // cp3 (-X)
];

const snapshots = (positions: Vec3[]): PlayerSnapshot[] =>
  positions.map((position) => ({ position }));

/** Unit gate forward = direction arriving at checkpoint `index` (same rule as the Race). */
function forward(index: number): Vec3 {
  const here = CPS[index].position;
  const previous = CPS[(index - 1 + CPS.length) % CPS.length].position;
  const dx = here.x - previous.x;
  const dz = here.z - previous.z;
  const length = Math.hypot(dx, dz);
  return { x: dx / length, y: 0, z: dz / length };
}

function at(index: number, along: number, lateral = 0): Vec3 {
  const f = forward(index);
  const c = CPS[index].position;
  return {
    x: c.x + f.x * along - f.z * lateral,
    y: 0,
    z: c.z + f.z * along + f.x * lateral,
  };
}

/** Teleport `player` from just before gate `gate` to just past it (a valid crossing). */
function cross(
  race: Race,
  positions: Vec3[],
  player: number,
  gate: number,
  lateral = 0
): void {
  positions[player] = at(gate, -8, lateral);
  race.update(DT, snapshots(positions));
  positions[player] = at(gate, 8, lateral);
  race.update(DT, snapshots(positions));
}

function startRacing(race: Race, positions: Vec3[]): void {
  race.update(DT, snapshots(positions)); // countdownSeconds 0 -> first tick goes green
  assert.equal(race.phase, "racing");
}

test("requires at least two checkpoints and one player", () => {
  assert.throws(() => new Race({ checkpoints: [CPS[0]], lapCount: 1, playerCount: 1 }));
  assert.throws(() => new Race({ checkpoints: CPS, lapCount: 1, playerCount: 0 }));
});

test("starts in the waiting lobby and only counts down after begin()", () => {
  const race = new Race({
    checkpoints: CPS,
    lapCount: 1,
    playerCount: 2,
    countdownSeconds: 0,
    waitingForPlayers: true,
  });
  const positions = [CPS[0].position, CPS[1].position];
  assert.equal(race.phase, "waiting");
  for (let i = 0; i < 180; i += 1) {
    race.update(DT, snapshots(positions));
  }
  assert.equal(race.phase, "waiting", "the lobby never times out on its own");
  assert.equal(race.raceTime, 0);

  race.begin();
  assert.equal(race.phase, "countdown");
  race.update(DT, snapshots(positions)); // countdownSeconds 0 -> green on the next tick
  assert.equal(race.phase, "racing");
});

test("counts down before going green", () => {
  const positions: Vec3[] = [CPS[0].position, CPS[0].position];
  const race = new Race({ checkpoints: CPS, lapCount: 2, playerCount: 2, countdownSeconds: 3 });
  assert.equal(race.phase, "countdown");
  race.update(1, snapshots(positions));
  assert.equal(race.phase, "countdown");
  assert.equal(race.countdownRemaining, 2);
  race.update(2, snapshots(positions));
  assert.equal(race.phase, "racing");
  assert.equal(race.countdownRemaining, 0);
});

test("passing the gates in order completes a lap", () => {
  const positions: Vec3[] = [CPS[0].position, CPS[0].position];
  const race = new Race({ checkpoints: CPS, lapCount: 3, playerCount: 2, countdownSeconds: 0 });
  startRacing(race, positions);
  for (const gate of [1, 2, 3]) {
    cross(race, positions, 0, gate);
  }
  assert.equal(race.progress()[0].lap, 1, "still on lap 1 before the line");
  cross(race, positions, 0, 0);
  const p = race.progress()[0];
  assert.equal(p.lap, 2, "lap counted after crossing the start/finish");
  assert.equal(p.nextCheckpoint, 1, "next gate resets to 1");
});

test("ignores out-of-order, wrong-direction and wide crossings", () => {
  const positions: Vec3[] = [CPS[0].position];
  const race = new Race({ checkpoints: CPS, lapCount: 2, playerCount: 1, countdownSeconds: 0 });
  startRacing(race, positions);

  cross(race, positions, 0, 2); // gate 2 while gate 1 is expected
  assert.equal(race.progress()[0].nextCheckpoint, 1, "out-of-order gate ignored");

  // Cross gate 1 backwards (past -> before).
  positions[0] = at(1, 8);
  race.update(DT, snapshots(positions));
  positions[0] = at(1, -8);
  race.update(DT, snapshots(positions));
  assert.equal(race.progress()[0].nextCheckpoint, 1, "wrong-direction crossing ignored");

  cross(race, positions, 0, 1, 40); // 40 m off the 20 m-wide gate
  assert.equal(race.progress()[0].nextCheckpoint, 1, "wide crossing ignored");

  cross(race, positions, 0, 1); // a real crossing still works
  assert.equal(race.progress()[0].nextCheckpoint, 2, "valid crossing advances");
});

test("standings rank by laps then checkpoint progress", () => {
  const positions: Vec3[] = [CPS[0].position, CPS[0].position];
  const race = new Race({ checkpoints: CPS, lapCount: 3, playerCount: 2, countdownSeconds: 0 });
  startRacing(race, positions);
  cross(race, positions, 0, 1);
  assert.deepEqual(race.standings(), [0, 1], "player 0 ahead after one gate");

  cross(race, positions, 1, 1);
  cross(race, positions, 1, 2);
  assert.deepEqual(race.standings(), [1, 0], "player 1 ahead after two gates");
  assert.deepEqual(
    race.progress().map((p) => p.position),
    [2, 1],
    "1-based positions follow standings"
  );
});

test("records lap times and keeps the best", () => {
  const positions: Vec3[] = [CPS[0].position];
  const race = new Race({ checkpoints: CPS, lapCount: 3, playerCount: 1, countdownSeconds: 0 });
  startRacing(race, positions);
  const lap = (): void => {
    for (const gate of [1, 2, 3, 0]) {
      cross(race, positions, 0, gate);
    }
  };
  lap();
  const first = race.progress()[0];
  assert.equal(first.bestLapTime !== null, true);
  assert.equal(first.lastLapTime, first.bestLapTime);
  race.update(5, snapshots(positions)); // idle 5 s before the next lap
  lap();
  const second = race.progress()[0];
  assert.equal((second.lastLapTime as number) > (second.bestLapTime as number), true);
  assert.equal(second.bestLapTime, first.bestLapTime, "the faster first lap stays the best");
});

test("finishes after lapCount and records finish order", () => {
  const positions: Vec3[] = [CPS[0].position, CPS[0].position];
  const race = new Race({ checkpoints: CPS, lapCount: 2, playerCount: 2, countdownSeconds: 0 });
  startRacing(race, positions);

  const lap = (player: number): void => {
    for (const gate of [1, 2, 3, 0]) {
      cross(race, positions, player, gate);
    }
  };
  lap(0);
  lap(0); // player 0 finishes first
  assert.equal(race.progress()[0].finished, true);
  assert.deepEqual(race.results(), [0]);
  assert.equal(race.phase, "racing", "race continues while others are out");

  lap(1);
  lap(1);
  assert.equal(race.phase, "finished");
  assert.deepEqual(race.results(), [0, 1]);
  const times = race.progress().map((p) => p.finishTime);
  assert.ok((times[1] as number) > (times[0] as number), "later finisher has a later time");
});

test("ranks() agrees with progress() standings and reuses one buffer", () => {
  const race = new Race({ checkpoints: CPS, lapCount: 2, playerCount: 3, countdownSeconds: 0 });
  const positions = [CPS[0].position, CPS[1].position, CPS[2].position];
  startRacing(race, positions);

  // Player 1 leads (a gate ahead), player 2 is still on the line.
  cross(race, positions, 1, 1);
  const fromRanks = race.ranks();
  const fromProgress = race.progress().map((entry) => entry.position);
  assert.deepEqual([...fromRanks], fromProgress, "ranks match the reported positions");
  assert.equal(fromRanks[1], 1, "the player who passed a gate leads");

  // The buffer is reused (documented), and the values are rewritten in place: each call refreshes
  // it, so call it once per step (as the director does) rather than holding a stale copy.
  const again = race.ranks();
  assert.equal(again, fromRanks, "the same buffer is returned");
  // Player 2 pulls two gates ahead of player 1 — the lead follows.
  cross(race, positions, 2, 1);
  cross(race, positions, 2, 2);
  assert.equal(race.ranks()[2], 1, "the lead follows the new leader");
  assert.equal(race.ranks()[1], 2, "the previous leader drops to second");
  assert.deepEqual([...race.ranks()], race.progress().map((entry) => entry.position));

  // A finisher outranks everyone still racing.
  const lap = (player: number): void => {
    for (const gate of [1, 2, 3, 0, 1, 2, 3, 0]) {
      cross(race, positions, player, gate);
    }
  };
  lap(0);
  assert.equal(race.progress()[0].finished, true);
  assert.equal(race.ranks()[0], 1, "a finished car is ranked first");
  assert.equal(race.standings()[0], 0);
});
