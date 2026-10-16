import { isSafeContentPath } from "./content/content_path";

/** Visual quality preset. Later phases gate effects (fog, sky, bloom, ...) on this so the same
 *  build serves the reference iGPU and stronger machines. Parsed from `?quality=`. */
export type QualityPreset = "low" | "medium" | "high";

export function isQualityPreset(value: string): value is QualityPreset {
  return value === "low" || value === "medium" || value === "high";
}

/** Time-of-day look. Parsed from `?time=`. */
export type TimeOfDay = "day" | "dusk";

export function isTimeOfDay(value: string): value is TimeOfDay {
  return value === "day" || value === "dusk";
}

/** Game mode. Parsed from `?mode=`. `race` is the classic checkpoint race; `combat` adds pickup
 *  items; `pursuit` adds a police squad. Both extras are additive layers over the same race. */
export type GameMode = "race" | "combat" | "pursuit";

export function isGameMode(value: string): value is GameMode {
  return value === "race" || value === "combat" || value === "pursuit";
}

/** Runtime configuration. URL params let the browser host be reconfigured without a rebuild. */
export interface HostConfig {
  playerCount: number;
  /** AI rival cars added to the grid (0–3, set by `?ai=`); they take unused slots. */
  aiRivals: number;
  /** Random track hazards (cones / construction) appear ahead of the pack (set by `?hazards=0`). */
  hazards: boolean;
  physicsHz: number;
  /** Per-view resolution multiplier (1.0 = full). The final perf trim. */
  renderScale: number;
  /** Visual quality preset (set by `?quality=low|medium|high`). Effects read this to gate. */
  quality: QualityPreset;
  /** Time-of-day look (set by `?time=day|dusk`). */
  timeOfDay: TimeOfDay;
  /** Game mode (set by `?mode=race|combat|pursuit`). */
  gameMode: GameMode;
  /** Trim the render scale to hold 60 fps, restoring it when there is headroom (`?adaptive=0`
   *  disables it). Never exceeds the requested `renderScale`, so it only ever gives resolution back. */
  adaptive: boolean;
  /** Show the frame-stats debug readout (set by `?debug=1`). */
  debug: boolean;
  /** Show the live handling-tuning sliders (set by `?tune=1`). */
  tune: boolean;
  /** Relay WebSocket URL. Empty = derive from the page origin on web, or local-only. */
  networkUrl: string;
  /** Public origin phones should open for the QR/link (e.g. a tunnel URL). Empty = page origin. */
  joinOrigin: string;
  /** Force local keyboard/gamepad mode even when served (set by `?local=1`). */
  forceLocal: boolean;
  /** CONTENT_FORMAT track id to load from `content/<id>/` (set by `?track=<id>`). */
  trackId: string;
  /** Relative path under `content/` for the selected track (defaults to `trackId`). */
  trackPath: string;
  /** Skip the main menu and boot straight into the game (set by `?start=1`). */
  start: boolean;
  /** Chase camera: distance behind, height above, base FOV, and FOV added at top speed. */
  camDistance: number;
  camHeight: number;
  camFov: number;
  camSpeedFov: number;
}

export function defaultConfig(): HostConfig {
  return {
    playerCount: 4,
    aiRivals: 0,
    hazards: true,
    physicsHz: 60,
    renderScale: 1.0,
    // `medium` skips the bloom composer (≈1.5–2.5 ms) — the power/thermal default for the target
    // iGPU. `?quality=high` and the menu restore bloom.
    quality: "medium",
    timeOfDay: "day",
    adaptive: true,
    gameMode: "race",
    debug: false,
    tune: false,
    networkUrl: "",
    joinOrigin: "",
    forceLocal: false,
    trackId: "",
    trackPath: "",
    start: false,
    camDistance: 7,
    camHeight: 2.6,
    camFov: 72,
    camSpeedFov: 6,
  };
}

/** Build config from the page URL, e.g. `?local=1&players=2&scale=0.75&relay=192.168.1.5:8443`. */
export function configFromLocation(): HostConfig {
  const config = defaultConfig();
  if (typeof location === "undefined") {
    return config;
  }
  const params = new URLSearchParams(location.search);
  if (params.get("local") === "1") {
    config.forceLocal = true;
  }
  const players = Number(params.get("players"));
  if (Number.isInteger(players) && players >= 1 && players <= 4) {
    config.playerCount = players;
  }
  const ai = Number(params.get("ai"));
  if (Number.isInteger(ai) && ai >= 0 && ai <= 3) {
    config.aiRivals = ai;
  }
  // Hazards default ON; `?hazards=0` turns them off.
  config.hazards = params.get("hazards") !== "0";
  const scale = Number(params.get("scale"));
  if (Number.isFinite(scale) && scale > 0 && scale <= 2) {
    config.renderScale = scale;
  }
  const quality = params.get("quality");
  if (quality !== null && isQualityPreset(quality)) {
    config.quality = quality;
  }
  const time = params.get("time");
  if (time !== null && isTimeOfDay(time)) {
    config.timeOfDay = time;
  }
  const mode = params.get("mode");
  if (mode !== null && isGameMode(mode)) {
    config.gameMode = mode;
  }
  config.adaptive = params.get("adaptive") !== "0";
  config.debug = params.get("debug") === "1";
  config.tune = params.get("tune") === "1";
  const relay = params.get("relay");
  if (relay !== null && relay !== "") {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    config.networkUrl = relay.startsWith("ws") ? relay : `${scheme}://${relay}/ws`;
  }
  config.joinOrigin = joinOriginParam(params.get("join"));
  // Only accept a well-formed content path; a crafted `?track=../../x` degrades to the arena
  // rather than traversing the origin (see content/content_path.ts).
  const track = params.get("track") ?? "";
  if (track !== "" && isSafeContentPath(track)) {
    config.trackId = track;
    config.trackPath = track;
  }
  config.start = params.get("start") === "1";
  config.camDistance = positive(params.get("camDist"), config.camDistance);
  config.camHeight = positive(params.get("camHeight"), config.camHeight);
  config.camFov = positive(params.get("camFov"), config.camFov);
  config.camSpeedFov = nonNegative(params.get("camSpeedFov"), config.camSpeedFov);
  return config;
}

function positive(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** The public origin phones should open (`?join=`), or "" to use the page origin. Only an
 *  http(s) origin is accepted: the value goes into the join QR the lobby draws, so arbitrary
 *  text (or an unbounded string) must not reach it. */
function joinOriginParam(value: string | null): string {
  if (value === null || value === "") {
    return "";
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : "";
  } catch {
    return "";
  }
}

function nonNegative(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/** The relay URL to host a room on, or "" for local-only mode. */
export function resolveNetworkUrl(config: HostConfig): string {
  if (config.forceLocal) {
    return "";
  }
  if (config.networkUrl !== "") {
    return config.networkUrl;
  }
  if (typeof location !== "undefined" && location.host !== "") {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    return `${scheme}://${location.host}/ws`;
  }
  return "";
}
