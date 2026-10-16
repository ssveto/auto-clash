/**
 * `TrackProjector` (D135): the windowed, coherence-aware projection used on the sim critical path.
 * It must agree with the pure `projectToTrack`/`trackLength` it caches, and must recover from a
 * teleport (pooled-cop deploy) via its global-scan fallback.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  TrackProjector,
  projectToTrack,
  trackLength,
} from "../src/race/track_position.js";

/** A wavy closed loop: ~400 m, enough segments that a windowed search matters. */
function loop(): Array<{ x: number; z: number }> {
  const points: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < 200; i += 1) {
    const angle = (i / 200) * Math.PI * 2;
    const radius = 60 + 15 * Math.sin(angle * 3);
    points.push({ x: Math.cos(angle) * radius, z: Math.sin(angle) * radius });
  }
  return points;
}

test("TrackProjector.length matches trackLength", () => {
  const points = loop();
  assert.equal(new TrackProjector(points, true).length, trackLength(points, true));
  assert.equal(
    new TrackProjector(points, false).length,
    trackLength(points, false),
    "open paths measure one fewer segment"
  );
});

test("TrackProjector returns the true nearest point when hinted along the path", () => {
  const points = loop();
  const projector = new TrackProjector(points, true);
  let hint = -1;
  for (let i = 0; i < points.length; i += 1) {
    // Sample a point slightly off the centreline so the projection is interior to a segment.
    const p = points[i];
    const x = p.x + 0.4;
    const z = p.z - 0.3;
    const windowed = projector.project(x, z, hint);
    const exact = projectToTrack(points, true, x, z);
    assert.ok(windowed !== null && exact !== null);
    assert.equal(windowed.index, exact.index, `index at ${i}`);
    assert.ok(
      Math.abs(windowed.distance - exact.distance) < 1e-6,
      `distance at ${i}: ${windowed.distance} vs ${exact.distance}`
    );
    assert.ok(
      Math.hypot(windowed.x - exact.x, windowed.z - exact.z) < 1e-6,
      `projected point at ${i}`
    );
    hint = windowed.index;
  }
});

test("TrackProjector falls back to a global scan after a jump", () => {
  const points = loop();
  const projector = new TrackProjector(points, true);
  const started = projector.project(points[0].x, points[0].z, -1);
  assert.equal(started?.index, 0);

  // Teleport to the far side of the loop: the window around index 0 is useless.
  const far = 100;
  const landed = projector.project(points[far].x, points[far].z, started!.index);
  assert.equal(landed?.index, far);
});

test("TrackProjector copes with a degenerate path", () => {
  const projector = new TrackProjector([], true);
  assert.equal(projector.project(0, 0, -1), null);
  assert.equal(projector.project(0, 0, 3), null);
  assert.equal(projector.length, 0);
  assert.equal(new TrackProjector([{ x: 1, z: 1 }], true).length, 0);
});
