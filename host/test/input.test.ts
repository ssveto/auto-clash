/**
 * Input seam: the phone `input` packet carries the optional `use` (action/item) flag, and stale
 * packets (lower `t`) are dropped. Runs in Node — PhoneInputSource is DOM-free.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createPlayerInput } from "../src/input/player_input";
import { PhoneInputSource } from "../src/input/phone_input_source";

test("phone input carries the use flag onto PlayerInput", () => {
  const source = new PhoneInputSource();
  const input = createPlayerInput();

  assert.equal(
    source.setFromMessage({ t: 10, steer: 0.5, throttle: 1, brake: 0, handbrake: false, nitro: false, use: true }),
    true
  );
  source.update(input, 0);
  assert.equal(input.use, true);
  assert.equal(input.steer, 0.5);

  source.setFromMessage({ t: 20, steer: 0, throttle: 0, brake: 0, handbrake: false, nitro: false, use: false });
  source.update(input, 0);
  assert.equal(input.use, false);
});

test("a stale packet is dropped and the action flag is not replayed", () => {
  const source = new PhoneInputSource();
  const input = createPlayerInput();

  source.setFromMessage({ t: 100, use: true });
  assert.equal(source.setFromMessage({ t: 50, use: false }), false);
  source.update(input, 0);
  assert.equal(input.use, true, "stale packet must not clear the held action");
});

test("an input packet without the use field defaults to false", () => {
  const source = new PhoneInputSource();
  const input = createPlayerInput();

  source.setFromMessage({ t: 1, steer: 0, throttle: 1, brake: 0 });
  source.update(input, 0);
  assert.equal(input.use, false);
});
