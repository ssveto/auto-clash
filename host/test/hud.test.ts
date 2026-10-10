import assert from "node:assert/strict";
import test from "node:test";

import { bannerText, hudLines, type FrameMetrics, type RaceView } from "../src/ui/hud";

function metrics(overrides: Partial<FrameMetrics> = {}): FrameMetrics {
  return {
    fps: 60,
    frameMs: 16.7,
    frameP95Ms: 17.1,
    frameMaxMs: 33.4,
    drawCalls: 42,
    triangles: 185000,
    colliders: 3,
    simMs: 0.8,
    viewMs: [3.1, 3.0, 2.9, 3.1],
    ...overrides,
  };
}

test("hudLines renders frame stats, view timings and player readouts", () => {
  const lines = hudLines(
    [
      { speedKmh: 120, groundedWheels: 4 },
      { speedKmh: 0, groundedWheels: 3 },
    ],
    metrics()
  );
  assert.equal(lines.length, 5);
  assert.match(lines[0], /^FPS\s+60\s+frame 16\.7 ms\s+p95 17\.1\s+max 33\.4$/);
  assert.match(lines[1], /draws\s+42\s+tris\s+185k\s+colliders\s+3/);
  assert.equal(lines[2], "sim 0.8 ms   render 12.1 ms   views 3.1 3.0 2.9 3.1");
  assert.match(lines[3], /P1\s+120 km\/h\s+wheels 4\/4/);
  assert.match(lines[4], /P2\s+0 km\/h\s+wheels 3\/4/);
});

test("hudLines omits the views line when nothing rendered", () => {
  const lines = hudLines([], metrics({ viewMs: [] }));
  assert.equal(lines.length, 2);
});

test("hudLines formats sub-thousand triangle counts plainly", () => {
  const lines = hudLines([], metrics({ triangles: 284 }));
  assert.match(lines[1], /tris\s+284\s/);
});

function race(overrides: Partial<RaceView> = {}): RaceView {
  return {
    phase: "racing",
    countdown: 0,
    raceTime: 5,
    progress: [
      { position: 1, lap: 2, laps: 3, finished: false },
      { position: 2, lap: 1, laps: 3, finished: false },
    ],
    ...overrides,
  };
}

test("hudLines adds race position and lap per player", () => {
  const lines = hudLines(
    [
      { speedKmh: 120, groundedWheels: 4 },
      { speedKmh: 80, groundedWheels: 4 },
    ],
    metrics(),
    race()
  );
  assert.match(lines[3], /P1\s+pos 1\/2\s+lap 2\/3\s+120 km\/h\s+wheels 4\/4/);
  assert.match(lines[4], /P2\s+pos 2\/2\s+lap 1\/3\s+80 km\/h\s+wheels 4\/4/);
});

test("bannerText shows countdown, GO, finish, and nothing mid-race", () => {
  assert.equal(bannerText(undefined), "");
  assert.equal(bannerText(race({ phase: "waiting", ready: 1, total: 3 })), "WAITING FOR PLAYERS 1/3");
  assert.equal(bannerText(race({ phase: "countdown", countdown: 2.3 })), "3");
  assert.equal(bannerText(race({ phase: "racing", raceTime: 0.5 })), "GO");
  assert.equal(bannerText(race({ phase: "racing", raceTime: 5 })), "");
  assert.equal(bannerText(race({ phase: "finished" })), "FINISHED");
});
