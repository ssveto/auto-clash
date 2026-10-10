/** One player's control state for a single frame — the seam between input and vehicle. */
export interface PlayerInput {
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  nitro: boolean;
  /** Action button: use the held item / fire (Combat mode). Edge-detected by the gameplay layer. */
  use: boolean;
}

export function createPlayerInput(): PlayerInput {
  return { steer: 0, throttle: 0, brake: 0, handbrake: false, nitro: false, use: false };
}

export function clearPlayerInput(input: PlayerInput): void {
  input.steer = 0;
  input.throttle = 0;
  input.brake = 0;
  input.handbrake = false;
  input.nitro = false;
  input.use = false;
}
