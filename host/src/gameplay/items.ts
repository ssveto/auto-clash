/**
 * Combat-mode items (PLAN Phase E). Pure and engine-agnostic — no three/Rapier — so it is unit
 * tested in Node (`host/test/items.test.ts`). It owns pickup pads, each car's held item, active
 * projectiles and shields, and produces **events** the host applies to the physics world (a hit is
 * a shove impulse). The host only reads positions/forward/`use` and never mutates item state.
 *
 * The item set is: **shield** (absorbs the next hit), **front shot** (a straight projectile that
 * shoves whoever it hits), **oil** (a dropped slick that cuts grip) and **nitro** (a temporary
 * speed boost — the host applies it to the vehicle; the layer only reports the use).
 */
export type ItemType = "shield" | "shot" | "oil" | "nitro";

/** Deterministic pickup order — fairer and reproducible in tests than random rolls. */
export const ITEM_ORDER: readonly ItemType[] = ["shield", "shot", "oil", "nitro"];

export interface ItemPad {
  x: number;
  z: number;
  active: boolean;
  /** Seconds until the pad re-arms (only counts while inactive). */
  respawn: number;
}

export interface Projectile {
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  speed: number;
  /** Player id that fired it; a shot never hits its owner. */
  owner: number;
  life: number;
}

/** A dropped oil slick: a static puddle that cuts grip for whoever crosses it. */
export interface OilSlick {
  x: number;
  z: number;
  /** Player id that dropped it; a slick never slips its own owner. */
  owner: number;
  life: number;
}

/** Per-car snapshot the items layer reads each step. */
export interface ItemPlayerState {
  x: number;
  z: number;
  /** Unit forward direction in the XZ plane. */
  forwardX: number;
  forwardZ: number;
  /** Action button; the layer edge-detects the press. */
  use: boolean;
}

export interface HitEvent {
  target: number;
  /** World-space XZ impulse (N·s) to apply to the target car. */
  impulseX: number;
  impulseZ: number;
}

export interface PickupEvent {
  player: number;
  item: ItemType;
}

export interface UseEvent {
  player: number;
  item: ItemType;
  /** Override for the nitro boost length (s), when the pickup was a catch-up nitro. */
  duration?: number;
}

/** A car crossed an oil slick: cut its grip for `duration` seconds. */
export interface SlipEvent {
  target: number;
  gripScale: number;
  duration: number;
}

export interface ItemsUpdate {
  pickups: PickupEvent[];
  uses: UseEvent[];
  hits: HitEvent[];
  slips: SlipEvent[];
  /** Players whose shield absorbed a hit this step (for a flash effect). */
  shieldBlocks: number[];
}

export interface ItemsConfig {
  /** A car within this distance of an active pad picks it up (m). */
  pickupRadius: number;
  /** Seconds a pad stays dark after being taken. */
  padRespawnSeconds: number;
  /** The shot spawns this far ahead of the car's centre (m). */
  muzzleOffset: number;
  /** Projectile speed (m/s). */
  shotSpeed: number;
  /** Projectile lifetime (s). */
  shotLifeSeconds: number;
  /** A projectile hits a car within this distance of its centre (m). */
  shotRadius: number;
  /** Push along the shot direction on a hit (N·s). */
  shotImpulse: number;
  /** Extra sideways kick relative to the victim's heading, so a hit knocks them off line (N·s). */
  shotSideImpulse: number;
  /** Minimum gap between two uses by the same car (s). */
  useCooldownSeconds: number;
  /** An oil slick is dropped this far behind the car's centre (m). */
  oilDropOffset: number;
  /** Seconds an oil slick stays on the track. */
  oilLifeSeconds: number;
  /** A car within this distance of a slick's centre is on it (m). */
  oilRadius: number;
  /** Grip multiplier applied while on a slick (1 = full grip). */
  oilGripScale: number;
  /** Seconds the grip cut lasts after touching a slick. */
  oilGripSeconds: number;
  /** Minimum gap between slip events for the same car (s). */
  slipCooldownSeconds: number;
  /** Seconds of nitro boost granted when the nitro item is used. */
  nitroSeconds: number;
  /** Seconds of nitro granted when the *last-place* car picks up nitro (catch-up). */
  catchupNitroSeconds: number;
}

export function defaultItemsConfig(): ItemsConfig {
  return {
    pickupRadius: 3.2,
    padRespawnSeconds: 4,
    muzzleOffset: 1.6,
    shotSpeed: 45,
    shotLifeSeconds: 2.2,
    shotRadius: 1.2,
    shotImpulse: 6000,
    shotSideImpulse: 3000,
    useCooldownSeconds: 0.4,
    oilDropOffset: 2.6,
    oilLifeSeconds: 8,
    oilRadius: 2.6,
    oilGripScale: 0.35,
    oilGripSeconds: 1.5,
    slipCooldownSeconds: 1.2,
    nitroSeconds: 3,
    catchupNitroSeconds: 4.5,
  };
}

export class Items {
  readonly config: ItemsConfig;
  readonly pads: ItemPad[];
  readonly projectiles: Projectile[] = [];
  readonly slicks: OilSlick[] = [];

  private readonly held: Array<ItemType | null>;
  private readonly shield: boolean[];
  private readonly cooldown: number[];
  private readonly slipCooldown: number[];
  private readonly prevUse: boolean[];
  /** Nitro boost length (s) for the item the player currently holds; 0 = the normal length. */
  private readonly heldNitroSeconds: number[];
  private cursor = 0;

  constructor(
    padPositions: Array<{ x: number; z: number }>,
    playerCount: number,
    config: ItemsConfig = defaultItemsConfig()
  ) {
    this.config = config;
    this.pads = padPositions.map((position) => ({
      x: position.x,
      z: position.z,
      active: true,
      respawn: 0,
    }));
    this.held = new Array<ItemType | null>(playerCount).fill(null);
    this.shield = new Array<boolean>(playerCount).fill(false);
    this.cooldown = new Array<number>(playerCount).fill(0);
    this.slipCooldown = new Array<number>(playerCount).fill(0);
    this.prevUse = new Array<boolean>(playerCount).fill(false);
    this.heldNitroSeconds = new Array<number>(playerCount).fill(0);
  }

  heldItem(player: number): ItemType | null {
    return this.held[player] ?? null;
  }

  hasShield(player: number): boolean {
    return this.shield[player] ?? false;
  }

  /** Advance one fixed step and return the events for the host to apply. */
  update(dt: number, players: ItemPlayerState[], positions: number[] = []): ItemsUpdate {
    const config = this.config;
    const out: ItemsUpdate = { pickups: [], uses: [], hits: [], slips: [], shieldBlocks: [] };

    for (const pad of this.pads) {
      if (!pad.active) {
        pad.respawn -= dt;
        if (pad.respawn <= 0) {
          pad.active = true;
        }
      }
    }
    for (let i = 0; i < this.cooldown.length; i += 1) {
      this.cooldown[i] = Math.max(0, this.cooldown[i] - dt);
      this.slipCooldown[i] = Math.max(0, this.slipCooldown[i] - dt);
    }

    for (let player = 0; player < players.length; player += 1) {
      const state = players[player];
      if (state === undefined) continue;

      // Pick up only when empty-handed and unshielded, so a held item is a real decision.
      if (this.held[player] === null && !this.shield[player]) {
        for (const pad of this.pads) {
          if (!pad.active) continue;
          if (Math.hypot(state.x - pad.x, state.z - pad.z) <= config.pickupRadius) {
            // Catch-up: the last-place car always gets nitro (a longer boost) instead of the
            // rotating item, so a dropped pack can fight back.
            const last = positions[player] !== undefined && positions[player] >= players.length;
            const item: ItemType = last ? "nitro" : ITEM_ORDER[this.cursor % ITEM_ORDER.length];
            if (!last) {
              this.cursor += 1;
            }
            this.held[player] = item;
            this.heldNitroSeconds[player] = last ? config.catchupNitroSeconds : 0;
            pad.active = false;
            pad.respawn = config.padRespawnSeconds;
            out.pickups.push({ player, item });
            break;
          }
        }
      }

      // Use on the rising edge only, so holding the button does not machine-gun.
      const rising = state.use && !this.prevUse[player];
      this.prevUse[player] = state.use;
      const item = this.held[player];
      if (rising && item !== null && this.cooldown[player] <= 0) {
        this.held[player] = null;
        this.cooldown[player] = config.useCooldownSeconds;
        const duration = item === "nitro" && this.heldNitroSeconds[player] > 0
          ? this.heldNitroSeconds[player]
          : undefined;
        this.heldNitroSeconds[player] = 0;
        out.uses.push(duration !== undefined ? { player, item, duration } : { player, item });
        if (item === "shield") {
          this.shield[player] = true;
        } else if (item === "shot") {
          const length = Math.hypot(state.forwardX, state.forwardZ) || 1;
          const dx = state.forwardX / length;
          const dz = state.forwardZ / length;
          this.projectiles.push({
            x: state.x + dx * config.muzzleOffset,
            z: state.z + dz * config.muzzleOffset,
            dirX: dx,
            dirZ: dz,
            speed: config.shotSpeed,
            owner: player,
            life: config.shotLifeSeconds,
          });
        } else if (item === "oil") {
          // Oil slick: drop it behind the car so it traps whoever follows.
          const length = Math.hypot(state.forwardX, state.forwardZ) || 1;
          const dx = state.forwardX / length;
          const dz = state.forwardZ / length;
          this.slicks.push({
            x: state.x - dx * config.oilDropOffset,
            z: state.z - dz * config.oilDropOffset,
            owner: player,
            life: config.oilLifeSeconds,
          });
        }
      }
    }

    // Move projectiles and resolve hits (backwards, so removal is safe).
    for (let index = this.projectiles.length - 1; index >= 0; index -= 1) {
      const projectile = this.projectiles[index];
      projectile.x += projectile.dirX * projectile.speed * dt;
      projectile.z += projectile.dirZ * projectile.speed * dt;
      projectile.life -= dt;

      let consumed = false;
      for (let player = 0; player < players.length; player += 1) {
        if (player === projectile.owner) continue;
        const state = players[player];
        if (state === undefined) continue;
        if (Math.hypot(state.x - projectile.x, state.z - projectile.z) > config.shotRadius) {
          continue;
        }
        if (this.shield[player]) {
          this.shield[player] = false; // the shield absorbs the hit
          out.shieldBlocks.push(player);
        } else {
          // Momentum push along the shot, plus a lateral kick off the victim's own heading.
          const rx = -state.forwardZ;
          const rz = state.forwardX;
          const side = projectile.dirX * rx + projectile.dirZ * rz >= 0 ? 1 : -1;
          out.hits.push({
            target: player,
            impulseX: projectile.dirX * config.shotImpulse + rx * config.shotSideImpulse * side,
            impulseZ: projectile.dirZ * config.shotImpulse + rz * config.shotSideImpulse * side,
          });
        }
        consumed = true;
        break;
      }

      if (consumed || projectile.life <= 0) {
        this.projectiles.splice(index, 1);
      }
    }

    // Oil slicks: age them, then slip any car (other than the owner) sitting on one.
    for (let index = this.slicks.length - 1; index >= 0; index -= 1) {
      const slick = this.slicks[index];
      slick.life -= dt;
      if (slick.life <= 0) {
        this.slicks.splice(index, 1);
        continue;
      }
      for (let player = 0; player < players.length; player += 1) {
        if (player === slick.owner || this.slipCooldown[player] > 0) continue;
        const state = players[player];
        if (state === undefined) continue;
        if (Math.hypot(state.x - slick.x, state.z - slick.z) > config.oilRadius) continue;
        this.slipCooldown[player] = config.slipCooldownSeconds;
        out.slips.push({
          target: player,
          gripScale: config.oilGripScale,
          duration: config.oilGripSeconds,
        });
      }
    }

    return out;
  }
}

/**
 * Place `count` pickup pads evenly by arc length along a track's `aiPath`, alternating left/right
 * of the centreline so they sit on the racing line without stacking. Pure; returns `[]` for a
 * degenerate path so a track without one simply has no pads.
 */
export function pickupPadsFromPath(
  path: { closed: boolean; points: Array<{ x: number; z: number }> },
  count: number,
  lateral = 2.4
): Array<{ x: number; z: number }> {
  const points = path.points;
  if (points.length < 2 || count < 1) {
    return [];
  }
  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i += 1) {
    cumulative.push(
      cumulative[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z)
    );
  }
  if (path.closed) {
    const last = points[points.length - 1];
    cumulative.push(cumulative[cumulative.length - 1] + Math.hypot(points[0].x - last.x, points[0].z - last.z));
  }
  const total = cumulative[cumulative.length - 1];
  if (total < 1) {
    return [];
  }

  const pads: Array<{ x: number; z: number }> = [];
  for (let k = 0; k < count; k += 1) {
    // Offset by half a step so no pad sits on the start/finish line (where the grid spawns).
    const target = ((k + 0.5) / count) * total;
    let segment = 0;
    while (segment < points.length - 1 && cumulative[segment + 1] < target) {
      segment += 1;
    }
    const a = points[segment];
    const b = points[(segment + 1) % points.length];
    const start = cumulative[segment];
    const end = cumulative[segment + 1];
    const t = end > start ? (target - start) / (end - start) : 0;
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    let dx = b.x - a.x;
    let dz = b.z - a.z;
    const length = Math.hypot(dx, dz) || 1;
    dx /= length;
    dz /= length;
    const rx = -dz;
    const rz = dx;
    const side = k % 2 === 0 ? 1 : -1;
    pads.push({ x: x + rx * lateral * side, z: z + rz * lateral * side });
  }
  return pads;
}
