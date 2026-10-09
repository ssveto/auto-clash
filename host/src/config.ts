/** Runtime configuration. Kept small and explicit so the bench can sweep it later. */
export interface HostConfig {
  playerCount: number;
  physicsHz: number;
  /** Per-view resolution multiplier (1.0 = full). The final perf trim. */
  renderScale: number;
  /** Relay WebSocket URL. Empty = derive from the page origin on web, or local-only. */
  networkUrl: string;
}

export function defaultConfig(): HostConfig {
  return {
    playerCount: 4,
    physicsHz: 60,
    renderScale: 1.0,
    networkUrl: "",
  };
}

/** On web the host is served by the relay, so derive wss://<origin>/ws. */
export function resolveNetworkUrl(config: HostConfig): string {
  if (config.networkUrl !== "") {
    return config.networkUrl;
  }
  if (typeof location !== "undefined" && location.host !== "") {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    return `${scheme}://${location.host}/ws`;
  }
  return "";
}
