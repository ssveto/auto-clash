import assert from "node:assert/strict";
import test from "node:test";

import { configFromLocation, defaultConfig, isGameMode, isQualityPreset, isTimeOfDay } from "../src/config";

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

test("defaultConfig is the power preset: medium quality, adaptive scale on", () => {
  const config = defaultConfig();
  assert.equal(config.quality, "medium");
  assert.equal(config.adaptive, true);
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
    assert.equal(configFromLocation().quality, "medium");
  });
  withSearch("?quality=ultra", () => {
    assert.equal(configFromLocation().quality, "medium");
  });
  withSearch("?quality=", () => {
    assert.equal(configFromLocation().quality, "medium");
  });
});

test("configFromLocation parses ?adaptive= (default on, 0 disables)", () => {
  withSearch("", () => {
    assert.equal(configFromLocation().adaptive, true);
  });
  withSearch("?adaptive=1", () => {
    assert.equal(configFromLocation().adaptive, true);
  });
  withSearch("?adaptive=0", () => {
    assert.equal(configFromLocation().adaptive, false);
  });
});

test("isQualityPreset accepts only the three presets", () => {
  assert.equal(isQualityPreset("low"), true);
  assert.equal(isQualityPreset("medium"), true);
  assert.equal(isQualityPreset("high"), true);
  assert.equal(isQualityPreset("ultra"), false);
  assert.equal(isQualityPreset(""), false);
});

test("defaultConfig is a daytime look", () => {
  assert.equal(defaultConfig().timeOfDay, "day");
});

test("configFromLocation parses ?time= and falls back on a bad value", () => {
  withSearch("?time=dusk", () => {
    assert.equal(configFromLocation().timeOfDay, "dusk");
  });
  withSearch("?time=night", () => {
    assert.equal(configFromLocation().timeOfDay, "day");
  });
  withSearch("", () => {
    assert.equal(configFromLocation().timeOfDay, "day");
  });
});

test("isTimeOfDay accepts only day and dusk", () => {
  assert.equal(isTimeOfDay("day"), true);
  assert.equal(isTimeOfDay("dusk"), true);
  assert.equal(isTimeOfDay("night"), false);
  assert.equal(isTimeOfDay(""), false);
});

test("defaultConfig is the classic race mode", () => {
  assert.equal(defaultConfig().gameMode, "race");
});

test("configFromLocation parses ?mode= and falls back on a bad value", () => {
  withSearch("?mode=combat", () => {
    assert.equal(configFromLocation().gameMode, "combat");
  });
  withSearch("?mode=pursuit", () => {
    assert.equal(configFromLocation().gameMode, "pursuit");
  });
  withSearch("?mode=deathmatch", () => {
    assert.equal(configFromLocation().gameMode, "race");
  });
  withSearch("", () => {
    assert.equal(configFromLocation().gameMode, "race");
  });
});

test("isGameMode accepts only the three modes", () => {
  assert.equal(isGameMode("race"), true);
  assert.equal(isGameMode("combat"), true);
  assert.equal(isGameMode("pursuit"), true);
  assert.equal(isGameMode("drift"), false);
  assert.equal(isGameMode(""), false);
});

test("configFromLocation parses ?join= for the QR/link origin", () => {
  withSearch("", () => {
    assert.equal(configFromLocation().joinOrigin, "");
  });
  withSearch("?join=https://quiet-otter.trycloudflare.com", () => {
    assert.equal(configFromLocation().joinOrigin, "https://quiet-otter.trycloudflare.com");
  });
});

test("defaultConfig has no AI rivals and hazards on", () => {
  const config = defaultConfig();
  assert.equal(config.aiRivals, 0);
  assert.equal(config.hazards, true);
});

test("configFromLocation parses ?ai= (0..3) and falls back on a bad value", () => {
  withSearch("?ai=2", () => {
    assert.equal(configFromLocation().aiRivals, 2);
  });
  withSearch("?ai=0", () => {
    assert.equal(configFromLocation().aiRivals, 0);
  });
  withSearch("?ai=9", () => {
    assert.equal(configFromLocation().aiRivals, 0);
  });
  withSearch("?ai=one", () => {
    assert.equal(configFromLocation().aiRivals, 0);
  });
});

test("configFromLocation parses ?hazards= (default on, 0 disables)", () => {
  withSearch("", () => {
    assert.equal(configFromLocation().hazards, true);
  });
  withSearch("?hazards=1", () => {
    assert.equal(configFromLocation().hazards, true);
  });
  withSearch("?hazards=0", () => {
    assert.equal(configFromLocation().hazards, false);
  });
});

test("configFromLocation accepts a safe ?track= and rejects a traversing one", () => {
  withSearch("?track=suzuka", () => {
    const config = configFromLocation();
    assert.equal(config.trackId, "suzuka");
    assert.equal(config.trackPath, "suzuka");
  });
  withSearch("?track=../../secret", () => {
    const config = configFromLocation();
    assert.equal(config.trackId, "", "traversing track id degrades to the arena");
    assert.equal(config.trackPath, "");
  });
  withSearch("?track=.env", () => {
    assert.equal(configFromLocation().trackId, "", "dotfile track id is rejected");
  });
});
