import assert from "node:assert/strict";
import test from "node:test";

import { configFromLocation, defaultConfig, isQualityPreset } from "../src/config";

/** Run `body` with a stubbed `location.search`, restoring the real global afterwards. */
function withSearch(search: string, body: () => void): void {
  const previous = globalThis.location;
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: { search, protocol: "http:", host: "localhost:8443" },
  });
  try {
    body();
  } finally {
    Object.defineProperty(globalThis, "location", { configurable: true, value: previous });
  }
}

test("defaultConfig defaults to the high quality preset", () => {
  const config = defaultConfig();
  assert.equal(config.quality, "high");
  assert.equal(config.playerCount, 4);
  assert.equal(config.renderScale, 1);
});

test("configFromLocation parses a valid ?quality= preset", () => {
  withSearch("?quality=low", () => {
    assert.equal(configFromLocation().quality, "low");
  });
  withSearch("?quality=medium&players=2", () => {
    const config = configFromLocation();
    assert.equal(config.quality, "medium");
    assert.equal(config.playerCount, 2);
  });
});

test("configFromLocation falls back to the default for a missing or invalid preset", () => {
  withSearch("", () => {
    assert.equal(configFromLocation().quality, "high");
  });
  withSearch("?quality=ultra", () => {
    assert.equal(configFromLocation().quality, "high");
  });
  withSearch("?quality=", () => {
    assert.equal(configFromLocation().quality, "high");
  });
});

test("isQualityPreset accepts only the three presets", () => {
  assert.equal(isQualityPreset("low"), true);
  assert.equal(isQualityPreset("medium"), true);
  assert.equal(isQualityPreset("high"), true);
  assert.equal(isQualityPreset("ultra"), false);
  assert.equal(isQualityPreset(""), false);
});
