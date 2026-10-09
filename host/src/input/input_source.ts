import type { PlayerInput } from "./player_input";

/** Anything that can drive a PlayerInput. Keyboard/gamepad poll; phone writes packets. */
export interface InputSource {
  update(input: PlayerInput, dt: number): void;
}
