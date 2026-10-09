/** One player's control state for a single frame — the seam between input and vehicle. */
export interface PlayerInput {
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  nitro: boolean;
}

export function createPlayerInput(): PlayerInput {
  return { steer: 0, throttle: 0, brake: 0, handbrake: false, nitro: false };
}

export function clearPlayerInput(input: PlayerInput): void {
  input.steer = 0;
  input.throttle = 0;
  input.brake = 0;
  input.handbrake = false;
  input.nitro = false;
}
