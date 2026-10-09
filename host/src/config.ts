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

/** Runtime configuration. URL params let the browser host be reconfigured without a rebuild
 *  (mirrors the Godot bench rig's approach). */
export interface HostConfig {
  playerCount: number;
  physicsHz: number;
  /** Per-view resolution multiplier (1.0 = full). The final perf trim. */
  renderScale: number;
  /** Visual quality preset (set by `?quality=low|medium|high`). Effects read this to gate. */
  quality: QualityPreset;
  /** Time-of-day look (set by `?time=day|dusk`). */
  timeOfDay: TimeOfDay;
  /** Show the frame-stats debug readout (set by `?debug=1`). */
  debug: boolean;
  /** Relay WebSocket URL. Empty = derive from the page origin on web, or local-only. */
  networkUrl: string;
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
    physicsHz: 60,
    renderScale: 1.0,
    quality: "high",
    timeOfDay: "day",
    debug: false,
    networkUrl: "",
    forceLocal: false,
    trackId: "",
    trackPath: "",
    start: false,
    camDistance: 6,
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
  config.debug = params.get("debug") === "1";
  const relay = params.get("relay");
  if (relay !== null && relay !== "") {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    config.networkUrl = relay.startsWith("ws") ? relay : `${scheme}://${relay}/ws`;
  }
  config.trackId = params.get("track") ?? "";
  config.trackPath = config.trackId;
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
