/** Runtime configuration. URL params let the browser host be reconfigured without a rebuild
 *  (mirrors the Godot bench rig's approach). */
export interface HostConfig {
  playerCount: number;
  physicsHz: number;
  /** Per-view resolution multiplier (1.0 = full). The final perf trim. */
  renderScale: number;
  /** Relay WebSocket URL. Empty = derive from the page origin on web, or local-only. */
  networkUrl: string;
  /** Force local keyboard/gamepad mode even when served (set by `?local=1`). */
  forceLocal: boolean;
  /** CONTENT_FORMAT track id to load from `content/<id>/` (set by `?track=<id>`). */
  trackId: string;
}

export function defaultConfig(): HostConfig {
  return {
    playerCount: 4,
    physicsHz: 60,
    renderScale: 1.0,
    networkUrl: "",
    forceLocal: false,
    trackId: "",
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
  const relay = params.get("relay");
  if (relay !== null && relay !== "") {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    config.networkUrl = relay.startsWith("ws") ? relay : `${scheme}://${relay}/ws`;
  }
  config.trackId = params.get("track") ?? "";
  return config;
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
