/**
 * `parseTrackMetadata` (CONTENT_FORMAT.md §3/§5): a hand-edited or converter-broken `track.json`
 * must degrade — malformed entries dropped — instead of crashing the host with a raw TypeError
 * (the previous code cast the payload with `as TrackMetadata`).
 */
import assert from "node:assert/strict";
import test from "node:test";

import { parseTrackMetadata } from "../src/content/track_loader.js";

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 1,
    name: "Test Circuit",
    lapCount: 3,
    spawnPoints: [{ pos: [1, 0, 2], yawDeg: 90 }],
    checkpoints: [
      { pos: [0, 0, 0], yawDeg: 0, width: 10 },
      { pos: [10, 0, 0], yawDeg: 0, width: 12 },
    ],
    aiPath: { closed: true, points: [{ pos: [0, 0, 0] }, { pos: [5, 0, 5] }] },
    ...overrides,
  };
}

test("parseTrackMetadata reads a well-formed sidecar", () => {
  const meta = parseTrackMetadata(payload());
  assert.ok(meta !== null);
  assert.equal(meta.name, "Test Circuit");
  assert.equal(meta.lapCount, 3);
  assert.deepEqual(meta.spawnPoints, [{ pos: [1, 0, 2], yawDeg: 90 }]);
  assert.equal(meta.checkpoints.length, 2);
  assert.equal(meta.checkpoints[1].width, 12);
  assert.equal(meta.aiPath.closed, true);
  assert.equal(meta.aiPath.points.length, 2);
});

test("parseTrackMetadata returns null only for a non-object payload", () => {
  assert.equal(parseTrackMetadata(null), null);
  assert.equal(parseTrackMetadata("nope"), null);
  assert.equal(parseTrackMetadata([1, 2, 3]), null);
});

test("parseTrackMetadata skips malformed entries instead of throwing", () => {
  const meta = parseTrackMetadata(
    payload({
      spawnPoints: [{ pos: [1, 0, 2], yawDeg: 0 }, { pos: [1, 2] }, { nope: true }, null],
      checkpoints: [
        { pos: [0, 0, 0], width: 10 },
        { pos: "not a triple", width: 10 },
        { pos: [1, 1, Number.NaN], width: 10 },
      ],
      aiPath: { closed: "yes", points: [{ pos: [0, 0, 0] }, { pos: [1, 2] }, 7] },
      lapCount: 0,
    })
  );
  assert.ok(meta !== null);
  assert.equal(meta.spawnPoints.length, 1, "only the valid spawn survives");
  assert.equal(meta.checkpoints.length, 1, "only the valid checkpoint survives");
  assert.equal(meta.aiPath.points.length, 1, "only the valid path point survives");
  assert.equal(meta.aiPath.closed, false, "a non-boolean `closed` is not trusted");
  assert.equal(meta.lapCount, 1, "a lap count below 1 falls back to 1");
});

test("parseTrackMetadata defaults a bogus gate width and tolerates missing arrays", () => {
  const meta = parseTrackMetadata(
    payload({
      checkpoints: [
        { pos: [0, 0, 0], width: 0 },
        { pos: [10, 0, 0], width: "wide" },
      ],
      spawnPoints: undefined,
      aiPath: undefined,
      name: "",
    })
  );
  assert.ok(meta !== null);
  assert.deepEqual(meta.spawnPoints, [], "a missing spawn list yields an empty one");
  assert.deepEqual(meta.aiPath.points, []);
  assert.equal(meta.aiPath.closed, false);
  assert.equal(meta.name, "");
  for (const checkpoint of meta.checkpoints) {
    assert.ok(checkpoint.width > 0, "a non-positive width falls back to a usable default");
  }
});
