import type { InputSource } from "./input_source";
import { clearPlayerInput, type PlayerInput } from "./player_input";

export class GamepadSource implements InputSource {
  enabled = true;
  deadzone = 0.15;

  constructor(private readonly index: number) {}

  update(input: PlayerInput, _dt: number): void {
    const pad = navigator.getGamepads?.()[this.index] ?? null;
    if (!this.enabled || pad === null) {
      clearPlayerInput(input);
      return;
    }
    const axis = pad.axes[0] ?? 0;
    input.steer = Math.abs(axis) < this.deadzone ? 0 : axis;
    const throttle = pad.buttons[7]?.value ?? 0;
    const brake = pad.buttons[6]?.value ?? 0;
    input.throttle = Math.max(throttle, pad.buttons[0]?.pressed ? 1 : 0);
    input.brake = Math.max(brake, pad.buttons[1]?.pressed ? 1 : 0);
    input.handbrake = pad.buttons[2]?.pressed ?? false;
    input.nitro = pad.buttons[3]?.pressed ?? false;
    // Right shoulder (RB) fires / uses the item; left shoulder is free for future use.
    input.use = pad.buttons[5]?.pressed ?? false;
  }
}
