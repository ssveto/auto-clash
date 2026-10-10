import assert from "node:assert/strict";
import test from "node:test";

import { phoneStatusText } from "../src/gameplay/phone_status";

test("phone status shows lap, then the item or HEAT", () => {
  assert.equal(phoneStatusText(2, 4, null, 0), "Lap 2/4");
  assert.equal(phoneStatusText(2, 4, "shield", 0), "Lap 2/4 · SHIELD");
  assert.equal(phoneStatusText(1, 3, null, 0.62), "Lap 1/3 · HEAT 62%");
  // An item wins over heat, and the line stays within the 40-char contract.
  assert.equal(phoneStatusText(9, 9, "oil", 0.9), "Lap 9/9 · OIL");
  assert.ok(phoneStatusText(9, 9, "shield", 0.9).length <= 40);
});
