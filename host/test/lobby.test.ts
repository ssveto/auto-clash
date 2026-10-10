import assert from "node:assert/strict";
import test from "node:test";

import { lobbySlots } from "../src/ui/lobby";

test("lobbySlots renders one row per configured slot with joined players inline", () => {
  const rows = lobbySlots(3, [
    { slot: 0, name: "Ana", ready: true },
    { slot: 2, name: "Cy", ready: false },
  ]);
  assert.deepEqual(rows, [
    { slot: 1, name: "Ana", state: "ready" },
    { slot: 2, name: "Waiting for a phone…", state: "empty" },
    { slot: 3, name: "Cy", state: "waiting" },
  ]);
});

test("lobbySlots falls back to a default name for a blank join name", () => {
  const rows = lobbySlots(1, [{ slot: 0, name: "", ready: false }]);
  assert.deepEqual(rows, [{ slot: 1, name: "Player 1", state: "waiting" }]);
});
