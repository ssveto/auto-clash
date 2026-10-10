import assert from "node:assert/strict";
import test from "node:test";

import { parseTrackPreview } from "../src/content/track_path";
import { computeTrackBounds, projectPoint } from "../src/ui/track_map";

test("parseTrackPreview reads name, laps and the aiPath centreline", () => {
  const preview = parseTrackPreview({
    format: 1,
    name: "Banja Luka",
    lapCount: 3,
    aiPath: {
      closed: true,
      points: [
        { pos: [0, 0, 0] },
        { pos: [10, 0, 4] },
        { pos: [0, 0, 8] },
      ],
    },
  });
  assert.notEqual(preview, null);
  assert.equal(preview?.name, "Banja Luka");
  assert.equal(preview?.lapCount, 3);
  assert.deepEqual(preview?.path, {
    closed: true,
    points: [
      { x: 0, z: 0, y: 0 },
      { x: 10, z: 4, y: 0 },
      { x: 0, z: 8, y: 0 },
    ],
  });
});

test("parseTrackPreview skips malformed points and caps laps at >= 1", () => {
  const preview = parseTrackPreview({
    name: 7,
    lapCount: 0,
    aiPath: {
      points: [
        { pos: [0, 0, 0] },
        { pos: [1, 0, 1] },
        { pos: "nope" },
        { pos: [2] },
        { pos: [Number.NaN, 0, 1] },
        null,
      ],
    },
  });
  assert.equal(preview?.name, "");
  assert.equal(preview?.lapCount, 1);
  assert.equal(preview?.path.closed, false);
  assert.deepEqual(preview?.path.points, [
    { x: 0, z: 0, y: 0 },
    { x: 1, z: 1, y: 0 },
  ]);
});

test("parseTrackPreview returns null for unusable payloads", () => {
  assert.equal(parseTrackPreview(null), null);
  assert.equal(parseTrackPreview({}), null);
  assert.equal(parseTrackPreview({ aiPath: {} }), null);
  assert.equal(parseTrackPreview({ aiPath: { points: [] } }), null);
  assert.equal(parseTrackPreview({ aiPath: { points: [{ pos: [0, 0, 0] }] } }), null);
});

test("computeTrackBounds fits the widest axis and centres with the pad", () => {
  const bounds = computeTrackBounds(
    { closed: true, points: [{ x: 0, z: 0 }, { x: 10, z: 20 }] },
    100
  );
  assert.notEqual(bounds, null);
  assert.equal(bounds?.minX, 0);
  assert.equal(bounds?.minZ, 0);
  assert.equal(bounds?.pad, 12);
  // span = 20 → scale = (100 - 24) / 20 = 3.8
  assert.equal(bounds?.scale, 3.8);
  const projected = projectPoint(bounds!, { x: 5, z: 10 });
  assert.deepEqual(projected, { x: 12 + 5 * 3.8, y: 12 + 10 * 3.8 });
});

test("computeTrackBounds returns null for an empty or missing centreline", () => {
  assert.equal(computeTrackBounds(undefined, 100), null);
  assert.equal(computeTrackBounds({ closed: false, points: [{ x: 0, z: 0 }] }, 100), null);
});
