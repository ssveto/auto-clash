import type { Vehicle } from "../physics/vehicle";
import type { RacePhase } from "../race/race";

export interface FrameMetrics {
  fps: number;
  frameMs: number;
  /** Draw calls submitted across all viewports this frame. */
  drawCalls: number;
  /** Triangles submitted across all viewports this frame. */
  triangles: number;
  /** Live rigid-body colliders in the physics world. */
  colliders: number;
  /** CPU time per `renderer.render()` call this frame (ms), one entry per view. */
  viewMs: number[];
}

export interface RacePlayerView {
  /** 1-based race position. */
  position: number;
  /** Current lap, 1-based. */
  lap: number;
  laps: number;
  finished: boolean;
}

export interface RaceView {
  phase: RacePhase;
  countdown: number;
  raceTime: number;
  progress: RacePlayerView[];
}

interface PlayerReadout {
  speedKmh: number;
  groundedWheels: number;
}

function formatCount(value: number): string {
  if (value < 1000) {
    return String(value);
  }
  return `${(value / 1000).toFixed(value < 100000 ? 1 : 0)}k`;
}

/** Pure HUD text builder — kept separate from the DOM so it can be unit-tested in Node. */
export function hudLines(
  players: PlayerReadout[],
  metrics: FrameMetrics,
  race?: RaceView
): string[] {
  const lines = [
    `FPS ${metrics.fps.toFixed(0).padStart(3)}   frame ${metrics.frameMs.toFixed(1)} ms`,
    `draws ${String(metrics.drawCalls).padStart(4)}   tris ${formatCount(metrics.triangles).padStart(6)}   colliders ${metrics.colliders}`,
  ];
  if (metrics.viewMs.length > 0) {
    lines.push(`views ${metrics.viewMs.map((ms) => ms.toFixed(1)).join(" ")} ms`);
  }
  players.forEach((player, index) => {
    const info = race?.progress[index];
    const racePart = info
      ? `pos ${info.position}/${race?.progress.length}  lap ${info.lap}/${info.laps}  `
      : "";
    lines.push(
      `P${index + 1}  ${racePart}${player.speedKmh.toFixed(0).padStart(3)} km/h   wheels ${player.groundedWheels}/4`
    );
  });
  return lines;
}

/** Big centred banner text for the countdown / green light / finish, or "" when racing. */
export function bannerText(race: RaceView | undefined): string {
  if (race === undefined) return "";
  if (race.phase === "countdown") {
    return String(Math.max(1, Math.ceil(race.countdown)));
  }
  if (race.phase === "racing" && race.raceTime < 1) {
    return "GO";
  }
  if (race.phase === "finished") {
    return "FINISHED";
  }
  return "";
}

/** DOM overlay: network/room status plus per-player speed, wheel readout and frame stats. */
export class Hud {
  private readonly status: HTMLDivElement;
  private readonly stats: HTMLDivElement;
  private readonly banner: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.status = document.createElement("div");
    this.status.className = "hud-status";
    this.stats = document.createElement("div");
    this.stats.className = "hud-stats";
    this.banner = document.createElement("div");
    this.banner.className = "hud-countdown";
    parent.append(this.status, this.stats, this.banner);
  }

  setStatus(text: string): void {
    this.status.textContent = text;
  }

  update(vehicles: Vehicle[], metrics: FrameMetrics, race?: RaceView): void {
    const players = vehicles.map((vehicle) => ({
      speedKmh: vehicle.speedKmh(),
      groundedWheels: vehicle.groundedWheels(),
    }));
    this.stats.textContent = hudLines(players, metrics, race).join("\n");
    this.banner.textContent = bannerText(race);
  }
}
