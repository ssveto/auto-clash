import type { InputSource } from "./input_source";
import { createPlayerInput, type PlayerInput } from "./player_input";

/** Owns one PlayerInput per player and refreshes them from their sources each tick. */
export class InputRouter {
  readonly players: PlayerInput[] = [];
  readonly sources: InputSource[] = [];

  addPlayer(source: InputSource): PlayerInput {
    const input = createPlayerInput();
    this.players.push(input);
    this.sources.push(source);
    return input;
  }

  get playerCount(): number {
    return this.players.length;
  }

  update(dt: number): void {
    for (let i = 0; i < this.sources.length; i += 1) {
      this.sources[i].update(this.players[i], dt);
    }
  }
}
