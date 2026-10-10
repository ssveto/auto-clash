import type { InputSource } from "./input_source";
import { type PlayerInput } from "./player_input";

/** InputSource fed by relay `input` messages. Stale packets (lower `t`) are dropped. */
export class PhoneInputSource implements InputSource {
  steer = 0;
  throttle = 0;
  brake = 0;
  handbrake = false;
  nitro = false;
  use = false;
  /** Lobby ready flag ("press play"); latched by the host to gate the race start. */
  ready = false;

  private lastT = -1;

  reset(): void {
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.handbrake = false;
    this.nitro = false;
    this.use = false;
    this.ready = false;
    this.lastT = -1;
  }

  isReady(): boolean {
    return this.ready;
  }

  setFromMessage(data: Record<string, unknown>): boolean {
    const t = Number(data.t ?? 0);
    if (t < this.lastT) {
      return false;
    }
    this.lastT = t;
    this.steer = clamp(Number(data.steer ?? 0), -1, 1);
    this.throttle = clamp(Number(data.throttle ?? 0), 0, 1);
    this.brake = clamp(Number(data.brake ?? 0), 0, 1);
    this.handbrake = Boolean(data.handbrake);
    this.nitro = Boolean(data.nitro);
    this.use = Boolean(data.use);
    this.ready = Boolean(data.ready);
    return true;
  }

  update(input: PlayerInput, _dt: number): void {
    input.steer = this.steer;
    input.throttle = this.throttle;
    input.brake = this.brake;
    input.handbrake = this.handbrake;
    input.nitro = this.nitro;
    input.use = this.use;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
