import type { Vehicle } from "../physics/vehicle";

export interface FrameMetrics {
  fps: number;
  frameMs: number;
}

/** DOM overlay: network/room status plus per-player speed, wheel readout and FPS. */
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
    const lines = [
      `FPS ${metrics.fps.toFixed(0).padStart(3)}   frame ${metrics.frameMs.toFixed(1)} ms`,
    ];
    vehicles.forEach((vehicle, index) => {
      lines.push(
        `P${index + 1}  ${vehicle.speedKmh().toFixed(0).padStart(3)} km/h   wheels ${vehicle.groundedWheels()}/4`
      );
    });
    this.stats.textContent = lines.join("\n");
  }
}
