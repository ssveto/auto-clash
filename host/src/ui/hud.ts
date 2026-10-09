import type { Vehicle } from "../physics/vehicle";

/** DOM overlay: network/room status plus per-player speed and wheel readout. */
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

  update(vehicles: Vehicle[]): void {
    this.stats.textContent = vehicles
      .map(
        (vehicle, index) =>
          `P${index + 1}  ${vehicle.speedKmh().toFixed(0).padStart(3)} km/h   wheels ${vehicle.groundedWheels()}/4`
      )
      .join("\n");
  }
}
