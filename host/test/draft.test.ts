import assert from "node:assert/strict";
import test from "node:test";

import { draftStrength, defaultDraftConfig } from "../src/gameplay/draft";

const BACK = { forwardX: 0, forwardZ: -1 };

test("draftStrength is full when tucked right behind a same-direction car", () => {
  const cars = [
    { x: 0, z: 0, ...BACK },
    { x: 0, z: -2, ...BACK },
  ];
  const strength = draftStrength(cars, [30, 30]);
  assert.equal(strength[0] > 0.8, true, "follower drafts the car ahead");
  assert.equal(strength[1], 0, "the car ahead gets no draft");
});

test("draftStrength ignores a car behind or out of the cone", () => {
  const behind = draftStrength(
    [
      { x: 0, z: 0, ...BACK },
      { x: 0, z: 6, ...BACK },
    ],
    [30, 30]
  );
  assert.equal(behind[0], 0);

  const sideways = draftStrength(
    [
      { x: 0, z: 0, ...BACK },
      { x: 10, z: -3, ...BACK },
    ],
    [30, 30]
  );
  assert.equal(sideways[0], 0, "outside the 14° cone");
});

test("draftStrength fades with distance and needs speed", () => {
  const config = defaultDraftConfig();
  const near = draftStrength([{ x: 0, z: 0, ...BACK }, { x: 0, z: -2, ...BACK }], [30, 30], config)[0];
  const far = draftStrength([{ x: 0, z: 0, ...BACK }, { x: 0, z: -11, ...BACK }], [30, 30], config)[0];
  assert.equal(near > far, true);
  const stopped = draftStrength([{ x: 0, z: 0, ...BACK }, { x: 0, z: -2, ...BACK }], [1, 1], config)[0];
  assert.equal(stopped, 0, "a stationary car does not draft");
});
