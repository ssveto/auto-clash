import assert from "node:assert/strict";
import test from "node:test";

import { AdaptiveScale } from "../src/render/adaptive_scale";

/** Feed `count` frames of `frameMs` and return the final scale. */
function run(adaptive: AdaptiveScale, frameMs: number, count: number): number {
  let scale = adaptive.value;
  for (let i = 0; i < count; i += 1) {
    scale = adaptive.update(frameMs);
  }
  return scale;
}

test("sustained misses trim the scale down to the floor", () => {
  const adaptive = new AdaptiveScale(1);
  assert.equal(run(adaptive, 40, 600), 0.5);
});

test("a clean window restores the scale back up to the requested ceiling", () => {
  const adaptive = new AdaptiveScale(0.8);
  run(adaptive, 40, 600); // miss storm -> trim to the floor
  assert.ok(adaptive.value < 0.8);
  assert.equal(run(adaptive, 8, 600), 0.8); // clean -> restore
});

test("does not exceed the requested start even with headroom", () => {
  const adaptive = new AdaptiveScale(0.75);
  assert.equal(run(adaptive, 8, 600), 0.75);
});

test("a solid 60 fps window keeps the scale at the ceiling", () => {
  const adaptive = new AdaptiveScale(1);
  assert.equal(run(adaptive, 16.7, 600), 1);
});

test("a single dropped frame does not trim (transient tolerance)", () => {
  const adaptive = new AdaptiveScale(1, { window: 30, cooldownFrames: 30 });
  // 29 clean frames + one 40 ms spike: 1/30 misses, below the trim fraction.
  for (let i = 0; i < 29; i += 1) adaptive.update(16.7);
  adaptive.update(40);
  for (let i = 0; i < 5; i += 1) adaptive.update(16.7);
  assert.equal(adaptive.value, 1);
});

test("respects the cooldown between adjustments", () => {
  const adaptive = new AdaptiveScale(1, { window: 10, cooldownFrames: 50, step: 0.1 });
  // 50 miss frames: exactly one decision fires (needs window + cooldown).
  assert.equal(run(adaptive, 40, 50), 0.9);
});

test("non-finite frame times are ignored", () => {
  const adaptive = new AdaptiveScale(1);
  assert.equal(adaptive.update(Number.NaN), 1);
  assert.equal(adaptive.update(0), 1);
});

test("recovers from a sustained overload back to the ceiling", () => {
  const adaptive = new AdaptiveScale(1);
  run(adaptive, 33.3, 600); // sustained missed vsync -> trim
  assert.ok(adaptive.value < 1);
  assert.equal(run(adaptive, 16.7, 600), 1); // solid 60 again -> restore
});
