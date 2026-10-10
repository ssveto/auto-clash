import assert from "node:assert/strict";
import test from "node:test";

import { hazardSpotsFromPath, Obstacles, defaultHazardConfig } from "../src/gameplay/obstacles";

const SQUARE = {
  closed: true,
  points: [
    { x: 0, z: 0 },
    { x: 40, z: 0 },
    { x: 40, z: 40 },
    { x: 0, z: 40 },
  ],
};

test("hazardSpotsFromPath is deterministic for a seed and places spots along the loop", () => {
  const a = hazardSpotsFromPath(SQUARE, 30, 123);
  const b = hazardSpotsFromPath(SQUARE, 30, 123);
  assert.deepEqual(a, b);
  assert.equal(a.length > 0, true);
  for (const spot of a) {
    assert.equal(spot.arc > 0 && spot.arc < 160, true);
    assert.equal(spot.type === "cone" || spot.type === "construction", true);
    assert.equal(Number.isFinite(spot.yaw), true);
    assert.equal(spot.y, 0);
  }
});

test("hazardSpotsFromPath samples the centreline ground height", () => {
  const ramp = {
    closed: false,
    points: [
      { x: 0, z: 0, y: 2 },
      { x: 0, z: 200, y: 12 },
    ],
  };
  const spots = hazardSpotsFromPath(ramp, 20, 7);
  assert.equal(spots.length > 0, true);
  for (const spot of spots) {
    // Linear ramp: y grows with the arc distance along the centreline.
    assert.equal(spot.y > 2 && spot.y < 12, true);
  }
});

test("hazardSpotsFromPath degrades gracefully", () => {
  assert.deepEqual(hazardSpotsFromPath({ closed: true, points: [] }, 30, 1), []);
  assert.deepEqual(hazardSpotsFromPath(SQUARE, 0, 1), []);
  assert.deepEqual(hazardSpotsFromPath({ closed: true, points: [{ x: 0, z: 0 }] }, 30, 1), []);
});

test("a hazard only appears once the leader is within the lead distance", () => {
  const obstacles = new Obstacles(
    [{ x: 0, z: 0, y: 0, yaw: 0, arc: 100, type: "cone", radius: 1.2 }],
    400
  );
  // Leader far behind: the hazard 100 m ahead is within the 150 m reveal distance.
  const near = obstacles.update(0.1, 0, []);
  assert.equal(near.spawns.length, 1);
  assert.equal(obstacles.list[0].active, true);
  // It does not spawn twice.
  assert.equal(obstacles.update(0.1, 0, []).spawns.length, 0);
});

test("a hazard stays hidden until the leader gets close", () => {
  const obstacles = new Obstacles(
    [{ x: 0, z: 0, y: 0, yaw: 0, arc: 100, type: "cone", radius: 1.2 }],
    400
  );
  // Leader at 300: the hazard is 200 m ahead (100 - 300 wraps to +200) — too far.
  assert.equal(obstacles.update(0.1, 300, []).spawns.length, 0);
});

test("a car on an active hazard takes a hit, rate-limited by the cooldown", () => {
  const obstacles = new Obstacles(
    [{ x: 0, z: 0, y: 0, yaw: 0, arc: 5, type: "cone", radius: 1.2 }],
    400,
    { ...defaultHazardConfig(), hitCooldownSeconds: 2 }
  );
  obstacles.update(0.1, 0, []); // reveal it
  const hit = obstacles.update(0.1, 0, [{ x: 0.2, z: 0.2 }]);
  assert.deepEqual(hit.hits, [{ player: 0, id: 0, type: "cone" }]);
  // Immediately again: cooldown blocks it.
  assert.equal(obstacles.update(0.1, 0, [{ x: 0.2, z: 0.2 }]).hits.length, 0);
  // After the cooldown elapses it can hit again.
  assert.equal(obstacles.update(2.1, 0, [{ x: 0.2, z: 0.2 }]).hits.length, 1);
});

test("a car passing beside a hazard (not touching) is not hit", () => {
  // A cone cluster sits 2.6 m off the racing line; a car keeping to the road must not trigger a hit.
  const obstacles = new Obstacles(
    [{ x: 2.6, z: 0, y: 0, yaw: 0, arc: 5, type: "cone", radius: 0.45 }],
    400
  );
  obstacles.update(0.1, 0, []); // reveal it
  assert.equal(obstacles.update(0.1, 0, [{ x: 0.2, z: 0 }]).hits.length, 0);
  // Driving into it does register a hit.
  assert.equal(obstacles.update(0.1, 0, [{ x: 2.5, z: 0 }]).hits.length, 1);
});
