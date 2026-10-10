import assert from "node:assert/strict";
import test from "node:test";

import { isSafeContentPath } from "../src/content/content_path";

test("isSafeContentPath accepts normal ids and one-level paths", () => {
  assert.equal(isSafeContentPath("race_track"), true);
  assert.equal(isSafeContentPath("suzuka"), true);
  assert.equal(isSafeContentPath("city-linas_01"), true);
  assert.equal(isSafeContentPath("city/linas"), true);
});

test("isSafeContentPath rejects empty, absolute and traversing values", () => {
  assert.equal(isSafeContentPath(""), false);
  assert.equal(isSafeContentPath("/etc"), false);
  assert.equal(isSafeContentPath("../secret"), false);
  assert.equal(isSafeContentPath(".."), false);
  assert.equal(isSafeContentPath("a/../../b"), false);
  assert.equal(isSafeContentPath("a//b"), false);
  assert.equal(isSafeContentPath("."), false);
});

test("isSafeContentPath rejects dotfiles and unusual characters", () => {
  assert.equal(isSafeContentPath(".env"), false);
  assert.equal(isSafeContentPath("a/.hidden"), false);
  assert.equal(isSafeContentPath("..\\..\\win"), false);
  assert.equal(isSafeContentPath("tracks?x=1"), false);
  assert.equal(isSafeContentPath("tr ack"), false);
});
