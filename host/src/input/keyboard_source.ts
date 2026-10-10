import type { InputSource } from "./input_source";
import { clearPlayerInput, type PlayerInput } from "./player_input";

export type KeyboardLayout = "wasd" | "arrows";

interface Binding {
  left: string;
  right: string;
  throttle: string;
  brake: string;
  handbrake: string;
  nitro: string;
  use: string;
}

const BINDINGS: Record<KeyboardLayout, Binding> = {
  wasd: { left: "KeyA", right: "KeyD", throttle: "KeyW", brake: "KeyS", handbrake: "Space", nitro: "ShiftLeft", use: "KeyE" },
  arrows: { left: "ArrowLeft", right: "ArrowRight", throttle: "ArrowUp", brake: "ArrowDown", handbrake: "Period", nitro: "Slash", use: "ShiftRight" },
};

export class KeyboardSource implements InputSource {
  enabled = true;
  private readonly keys = new Set<string>();

  constructor(private readonly layout: KeyboardLayout) {
    window.addEventListener("keydown", (event) => {
      this.keys.add(event.code);
      if (event.code === "Space") {
        event.preventDefault();
      }
    });
    window.addEventListener("keyup", (event) => this.keys.delete(event.code));
    window.addEventListener("blur", () => this.keys.clear());
  }

  update(input: PlayerInput, _dt: number): void {
    if (!this.enabled) {
      clearPlayerInput(input);
      return;
    }
    const binding = BINDINGS[this.layout];
    input.steer = Number(this.keys.has(binding.right)) - Number(this.keys.has(binding.left));
    input.throttle = this.keys.has(binding.throttle) ? 1 : 0;
    input.brake = this.keys.has(binding.brake) ? 1 : 0;
    input.handbrake = this.keys.has(binding.handbrake);
    input.nitro = this.keys.has(binding.nitro);
    input.use = this.keys.has(binding.use);
  }
}
