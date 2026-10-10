/**
 * Random track hazards (traffic cones / construction barriers). Pure and engine-free, so it is
 * Node-tested (`host/test/obstacles.test.ts`).
 *
 * Hazards are placed along the track's centreline at session start (seeded, so every player sees
 * the same ones), but they only **appear** once the leading car is within `leadVisibleM` — always
 * far enough to spot and dodge. A car that overlaps an active hazard produces a hit event; the host
 * turns that into a physical nudge, a dust puff and a phone buzz. Colliders are the host's job.
 */
export type HazardType = "cone" | "construction";

export interface Hazard {
  id: number;
  type: HazardType;
  x: number;
  z: number;
  /** Ground height (m) at the spot, sampled from the track centreline. */
  y: number;
  /** Heading (rad) of the road at the spot (local +Z of the road tangent), for orientation. */
  yaw: number;
  /** Distance along the track (m) — used to time the appearance. */
  arc: number;
  /** Footprint radius (m) of the hazard itself (excludes the car). */
  radius: number;
  active: boolean;
}

export interface HazardConfig {
  /** A hazard appears once the leading car is this far behind it (m). */
  leadVisibleM: number;
  /** Effective car radius (m) added to a hazard's own footprint for the hit test. */
  hitRadius: number;
  /** Minimum gap between hits for the same car (s). */
  hitCooldownSeconds: number;
}

export function defaultHazardConfig(): HazardConfig {
  return { leadVisibleM: 150, hitRadius: 0.7, hitCooldownSeconds: 2.5 };
}

export interface HazardSpawn {
  id: number;
  type: HazardType;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface HazardHit {
  player: number;
  id: number;
  type: HazardType;
}

export interface HazardSpot {
  x: number;
  y: number;
  z: number;
  /** Road heading (rad) at the spot. */
  yaw: number;
  arc: number;
  type: HazardType;
  radius: number;
}

/** Deterministic 32-bit PRNG so a seed reproduces the same hazard layout (tests + fair play). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Place hazard spots evenly by arc length along the centreline, alternating sides and picking the
 * type from the PRNG. A spot is skipped with probability `skipChance` so the field is not a
 * metronome. Pure; `[]` for a degenerate path.
 */
export function hazardSpotsFromPath(
  path: { closed: boolean; points: Array<{ x: number; z: number; y?: number }> },
  spacing: number,
  seed: number,
  lateral = 2.6,
  skipChance = 0.35
): HazardSpot[] {
  const points = path.points;
  const n = points.length;
  if (n < 2 || spacing <= 0) {
    return [];
  }
  const segments = path.closed ? n : n - 1;
  const cumulative: number[] = [0];
  for (let i = 0; i < segments; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % n];
    cumulative.push(cumulative[i] + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const total = cumulative[cumulative.length - 1];
  if (total < spacing) {
    return [];
  }
  const rng = mulberry32(seed);
  const spots: HazardSpot[] = [];
  for (let target = spacing * 0.75; target < total; target += spacing) {
    if (rng() < skipChance) {
      continue;
    }
    let segment = 0;
    while (segment < segments - 1 && cumulative[segment + 1] < target) {
      segment += 1;
    }
    const a = points[segment];
    const b = points[(segment + 1) % n];
    const start = cumulative[segment];
    const end = cumulative[segment + 1];
    const t = end > start ? (target - start) / (end - start) : 0;
    const cx = a.x + (b.x - a.x) * t;
    const cz = a.z + (b.z - a.z) * t;
    const cy = (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t;
    let dx = b.x - a.x;
    let dz = b.z - a.z;
    const length = Math.hypot(dx, dz) || 1;
    dx /= length;
    dz /= length;
    // Right of travel; alternate sides by how many have actually been placed so a run of skips
    // doesn't drift the pattern.
    const rx = -dz;
    const rz = dx;
    const side = spots.length % 2 === 0 ? 1 : -1;
    const construction = rng() < 0.3;
    spots.push({
      x: cx + rx * lateral * side,
      y: cy,
      z: cz + rz * lateral * side,
      yaw: Math.atan2(dx, dz),
      arc: target,
      type: construction ? "construction" : "cone",
      radius: construction ? 0.8 : 0.45,
    });
  }
  return spots;
}

export class Obstacles {
  readonly config: HazardConfig;
  readonly list: Hazard[];

  private readonly trackLength: number;
  private readonly hitCooldown: number[];

  constructor(spots: HazardSpot[], trackLength: number, config: HazardConfig = defaultHazardConfig()) {
    this.config = config;
    this.trackLength = Math.max(1, trackLength);
    this.list = spots.map((spot, index) => ({
      id: index,
      type: spot.type,
      x: spot.x,
      y: spot.y,
      z: spot.z,
      yaw: spot.yaw,
      arc: spot.arc,
      radius: spot.radius,
      active: false,
    }));
    this.hitCooldown = [];
  }

  /**
   * Advance one step. `leaderArc` is the leading car's distance along the track (m); `cars` are all
   * car positions. Returns the hazards that just appeared and any hits this step.
   */
  update(
    dt: number,
    leaderArc: number,
    cars: Array<{ x: number; z: number }>
  ): { spawns: HazardSpawn[]; hits: HazardHit[] } {
    const spawns: HazardSpawn[] = [];
    const hits: HazardHit[] = [];

    for (const hazard of this.list) {
      if (hazard.active) {
        continue;
      }
      // Distance ahead of the leader along the loop (wrap for closed tracks).
      let ahead = hazard.arc - leaderArc;
      if (ahead < 0) {
        ahead += this.trackLength;
      }
      if (ahead <= this.config.leadVisibleM) {
        hazard.active = true;
        spawns.push({
          id: hazard.id,
          type: hazard.type,
          x: hazard.x,
          y: hazard.y,
          z: hazard.z,
          yaw: hazard.yaw,
        });
      }
    }

    for (let player = 0; player < cars.length; player += 1) {
      this.hitCooldown[player] = Math.max(0, (this.hitCooldown[player] ?? 0) - dt);
      if (this.hitCooldown[player] > 0) {
        continue;
      }
      for (const hazard of this.list) {
        if (!hazard.active) continue;
        const car = cars[player];
        if (Math.hypot(car.x - hazard.x, car.z - hazard.z) > hazard.radius + this.config.hitRadius) {
          continue;
        }
        this.hitCooldown[player] = this.config.hitCooldownSeconds;
        hits.push({ player, id: hazard.id, type: hazard.type });
        break;
      }
    }

    return { spawns, hits };
  }

  /** How many hazards exist (for view allocation). */
  get count(): number {
    return this.list.length;
  }
}
