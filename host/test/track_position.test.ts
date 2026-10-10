import assert from "node:assert/strict";
import test from "node:test";

import { gapSeconds, projectToTrack, trackLength } from "../src/race/track_position";

const SQUARE = {
  closed: true,
  points: [
    { x: 0, z: 0 },
    { x: 10, z: 0 },
    { x: 10, z: 10 },
    { x: 0, z: 10 },
  ],
};

test("trackLength sums the closed loop", () => {
  assert.equal(trackLength(SQUARE.points, true), 40);
  assert.equal(trackLength(SQUARE.points, false), 30);
  assert.equal(trackLength([{ x: 0, z: 0 }], true), 0);
});

test("projectToTrack returns the nearest point and its arc distance", () => {
  const projection = projectToTrack(SQUARE.points, true, 5, -1);
  assert.notEqual(projection, null);
  assert.equal(projection?.distance, 5);
  assert.equal(projection?.index, 0);
  assert.equal(projection?.x, 5);
  assert.equal(projection?.z, 0);
});

test("projectToTrack returns null for a degenerate path", () => {
  assert.equal(projectToTrack([], true, 0, 0), null);
  assert.equal(projectToTrack([{ x: 0, z: 0 }], true, 0, 0), null);
});

test("gapSeconds reports the time behind the leader at a reference speed", () => {
  assert.deepEqual(gapSeconds([100, 90, 50], 10), [0, 1, 5]);
  // A zero/negative reference speed is clamped so gaps never divide by zero.
  assert.deepEqual(gapSeconds([100, 50], 0), [0, 50]);
});
