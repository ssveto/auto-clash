import assert from "node:assert/strict";
import test from "node:test";

import { hudLines, type FrameMetrics } from "../src/ui/hud";

function metrics(overrides: Partial<FrameMetrics> = {}): FrameMetrics {
  return {
    fps: 60,
    frameMs: 16.7,
    drawCalls: 42,
    triangles: 185000,
    colliders: 3,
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
  assert.match(lines[0], /^FPS\s+60\s+frame 16\.7 ms$/);
  assert.match(lines[1], /draws\s+42\s+tris\s+185k\s+colliders\s+3/);
  assert.equal(lines[2], "views 3.1 3.0 2.9 3.1 ms");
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
