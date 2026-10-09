import type { Vehicle } from "../physics/vehicle";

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
export function hudLines(players: PlayerReadout[], metrics: FrameMetrics): string[] {
  const lines = [
    `FPS ${metrics.fps.toFixed(0).padStart(3)}   frame ${metrics.frameMs.toFixed(1)} ms`,
    `draws ${String(metrics.drawCalls).padStart(4)}   tris ${formatCount(metrics.triangles).padStart(6)}   colliders ${metrics.colliders}`,
  ];
  if (metrics.viewMs.length > 0) {
    lines.push(`views ${metrics.viewMs.map((ms) => ms.toFixed(1)).join(" ")} ms`);
  }
  players.forEach((player, index) => {
    lines.push(
      `P${index + 1}  ${player.speedKmh.toFixed(0).padStart(3)} km/h   wheels ${player.groundedWheels}/4`
    );
  });
  return lines;
}

/** DOM overlay: network/room status plus per-player speed, wheel readout and frame stats. */
export class Hud {
  private readonly status: HTMLDivElement;
  private readonly stats: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.status = document.createElement("div");
    this.status.className = "hud-status";
    this.stats = document.createElement("div");
    this.stats.className = "hud-stats";
    parent.append(this.status, this.stats);
  }

  setStatus(text: string): void {
    this.status.textContent = text;
  }

  update(vehicles: Vehicle[], metrics: FrameMetrics): void {
    const players = vehicles.map((vehicle) => ({
      speedKmh: vehicle.speedKmh(),
      groundedWheels: vehicle.groundedWheels(),
    }));
    this.stats.textContent = hudLines(players, metrics).join("\n");
  }
}
