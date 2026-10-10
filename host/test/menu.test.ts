import assert from "node:assert/strict";
import test from "node:test";

import { parseManifest } from "../src/content/manifest";
import { defaultConfig } from "../src/config";
import { selectionToConfig } from "../src/ui/menu";

test("parseManifest reads valid CONTENT_FORMAT track entries", () => {
  const tracks = parseManifest({
    format: 1,
    tracks: [
      { id: "banja_luka", path: "banja_luka", name: "Banja Luka" },
      { id: "oval", name: "Oval" },
    ],
  });
  assert.deepEqual(tracks, [
    { id: "banja_luka", path: "banja_luka", name: "Banja Luka" },
    { id: "oval", path: "oval", name: "Oval" },
  ]);
});

test("parseManifest disambiguates duplicate display names with the track id", () => {
  const tracks = parseManifest({
    tracks: [
      { id: "banja_luka", name: "Banja Luka Center" },
      { id: "banja_luka_route", name: "Banja Luka Center" },
      { id: "oval", name: "Oval" },
    ],
  });
  assert.deepEqual(
    tracks.map((track) => track.name),
    ["Banja Luka Center (banja_luka)", "Banja Luka Center (banja_luka_route)", "Oval"]
  );
});

test("parseManifest skips malformed entries and payloads without crashing", () => {
  assert.deepEqual(parseManifest(null), []);
  assert.deepEqual(parseManifest({ format: 1 }), []);
  assert.deepEqual(parseManifest({ format: 1, tracks: "nope" }), []);
  assert.deepEqual(
    parseManifest({ tracks: [null, 42, {}, { id: "" }, { id: "ok", name: 7, path: 3 }] }),
    [{ id: "ok", path: "ok", name: "ok" }]
  );
});

test("selectionToConfig overrides only the menu-controlled fields", () => {
  const base = defaultConfig();
  const config = selectionToConfig(base, {
    trackId: "banja_luka",
    trackPath: "banja_luka",
    playerCount: 2,
    aiRivals: 2,
    hazards: false,
    forceLocal: true,
    renderScale: 0.75,
    quality: "medium",
    timeOfDay: "dusk",
    gameMode: "combat",
  });
  assert.equal(config.trackId, "banja_luka");
  assert.equal(config.trackPath, "banja_luka");
  assert.equal(config.playerCount, 2);
  assert.equal(config.aiRivals, 2);
  assert.equal(config.hazards, false);
  assert.equal(config.forceLocal, true);
  assert.equal(config.renderScale, 0.75);
  assert.equal(config.quality, "medium");
  assert.equal(config.timeOfDay, "dusk");
  assert.equal(config.gameMode, "combat");
  // Untouched fields keep their defaults.
  assert.equal(config.physicsHz, base.physicsHz);
  assert.equal(config.camFov, base.camFov);
  assert.equal(config.start, false);
});
