/**
 * Mode-specific game state, layered over the checkpoint race (PLAN Phase E). It owns the `Race`
 * and, per mode, the `Items` layer (Combat) and/or the `Pursuit` layer (Pursuit). Kept free of
 * three/Rapier so it stays unit-testable in Node, mirroring `race/race.ts`; the host applies the
 * returned events (a hit is a shove impulse, a slip/side-drag cuts grip, a slow caps the engine, a
 * nudge shoves the car sideways, a caught is feedback only).
 */
import type { GameMode } from "../config";
import { Race } from "../race/race";
import {
  Items,
  type HitEvent,
  type PickupEvent,
  type SlipEvent,
  type UseEvent,
} from "./items";
import {
  Pursuit,
  type CaughtEvent,
  type DeployEvent,
  type DespawnEvent,
  type NudgeEvent,
  type PursuitCop,
  type SlowEvent,
} from "./pursuit";
import type { Vec3 } from "../physics/vehicle_tuning";

/** Per-car snapshot the director reads each step. */
export interface PlayerFrame {
  position: Vec3;
  /** Unit forward direction in the XZ plane (drives item aim and police tactics). */
  forward: Vec3;
  /** Current speed (km/h), for the pursuit speed governor. */
  speedKph: number;
  /** Action button this step. */
  use: boolean;
}

/** Events produced by one fixed step, for the host to apply. */
export interface GameUpdate {
  pickups: PickupEvent[];
  uses: UseEvent[];
  hits: HitEvent[];
  slips: SlipEvent[];
  shieldBlocks: number[];
  /** Pursuit: the one-shot catch speed penalty (no continuous governor). */
  slows: SlowEvent[];
  /** Pursuit: pit nudge (lateral shove) that forces a counter-steer (physics flavour). */
  nudges: NudgeEvent[];
  /** Pursuit: feedback when a cop catches a player. */
  caught: CaughtEvent[];
  /** Pursuit: pool → place a cop behind a player and enable it. */
  deploy: DeployEvent[];
  /** Pursuit: park a cop back in the pool (disable + hide). */
  despawn: DespawnEvent[];
}

export interface DirectorOptions {
  /** Pickup pad positions for Combat mode (from the track's `aiPath`). */
  pickupPads?: Array<{ x: number; z: number }>;
  playerCount?: number;
}

export interface GameDirector {
  readonly mode: GameMode;
  /** The checkpoint race, or null for the free-drive arena (no checkpoints). */
  readonly race: Race | null;
  /** The items layer, or null outside Combat mode. */
  readonly items: Items | null;
  /** The pursuit rules, or null outside Pursuit mode. */
  readonly pursuit: Pursuit | null;
  /** Advance one fixed step with the current car frames and cop positions. */
  update(dt: number, players: PlayerFrame[], cops?: PursuitCop[]): GameUpdate;
  /** True while a player is being actively pressured by police (HUD). */
  isEngaged(player: number): boolean;
}

/** Build the director for a mode. Race is the base; Combat adds items; Pursuit adds police. */
export function createGameDirector(
  mode: GameMode,
  race: Race | null,
  options: DirectorOptions = {}
): GameDirector {
  const playerCount = options.playerCount ?? 4;
  const items =
    mode === "combat" ? new Items(options.pickupPads ?? [], playerCount) : null;
  const pursuit = mode === "pursuit" ? new Pursuit(playerCount) : null;

  return {
    mode,
    race,
    items,
    pursuit,
    update(
      dt: number,
      players: PlayerFrame[],
      cops: PursuitCop[] = []
    ): GameUpdate {
      race?.update(
        dt,
        players.map((player) => ({ position: player.position }))
      );
      const update: GameUpdate = {
        pickups: [],
        uses: [],
        hits: [],
        slips: [],
        shieldBlocks: [],
        slows: [],
        nudges: [],
        caught: [],
        deploy: [],
        despawn: [],
      };

      // Items only run while racing — not on the grid, not after the flag.
      if (items !== null && race !== null && race.phase === "racing") {
        const positions = race.progress().map((entry) => entry.position);
        const itemsUpdate = items.update(
          dt,
          players.map((player) => ({
            x: player.position.x,
            z: player.position.z,
            forwardX: player.forward.x,
            forwardZ: player.forward.z,
            use: player.use,
          })),
          positions
        );
        update.pickups = itemsUpdate.pickups;
        update.uses = itemsUpdate.uses;
        update.hits = itemsUpdate.hits;
        update.slips = itemsUpdate.slips;
        update.shieldBlocks = itemsUpdate.shieldBlocks;
      }

      // Police only pressure players while racing.
      if (pursuit !== null && race !== null && race.phase === "racing") {
        const pursuitUpdate = pursuit.update(
          dt,
          players.map((player) => ({
            x: player.position.x,
            z: player.position.z,
            forwardX: player.forward.x,
            forwardZ: player.forward.z,
            speedKph: player.speedKph,
          })),
          cops
        );
        update.slows = pursuitUpdate.slows;
        update.nudges = pursuitUpdate.nudges;
        update.caught = pursuitUpdate.caught;
        update.deploy = pursuitUpdate.deploy;
        update.despawn = pursuitUpdate.despawn;
      }

      return update;
    },
    isEngaged(player: number): boolean {
      return pursuit?.isEngaged(player) ?? false;
    },
  };
}
