/**
 * Pure-pursuit driver for AI cars (Pursuit-mode police and rival racers). Given a car's state, a
 * path and an optional pursuit target, it produces a `PlayerInput` — so an AI car is just a
 * `Vehicle` driven through the same input seam as a human (the "host never knows the input source"
 * rule). No three/Rapier, so it is unit-tested in Node (`host/test/ai_driver.test.ts`).
 *
 * The controller follows a **look-ahead point** on the path whose distance grows with speed; when a
 * target (a player) is within `pursueRangeM` it aims at them instead (with a lead for moving
 * targets). Corner speed comes from the **sharpest radius** over an arc ahead (`sqrt(a_lat·R)`), so
 * the AI brakes for a corner before it arrives rather than understeering into a wall. Extra cars
 * within `separationRangeM` are steered around, and a car that stays pinned below `stuckSpeedMs`
 * while asking for throttle reverses out (`recoverS`).
 */
import { createPlayerInput, type PlayerInput } from "../input/player_input";

export interface AiCar {
  x: number;
  z: number;
  /** Unit forward direction in the XZ plane. */
  forwardX: number;
  forwardZ: number;
  speedMs: number;
}

export interface AiTarget {
  x: number;
  z: number;
  /** Target velocity (m/s, XZ) for lead pursuit; omitted = aim at the current position. */
  vx?: number;
  vz?: number;
}

/** Another car to avoid, with its speed (optional) so the AI doesn't ram a slower one. */
export interface AiObstacle {
  x: number;
  z: number;
  speedMs?: number;
}

export interface AiConfig {
  /** Look-ahead is `base + perSpeed·speed`, clamped to `[min,max]` (m, m/(m/s)). */
  lookAheadBaseM: number;
  lookAheadPerSpeedS: number;
  lookAheadMinM: number;
  lookAheadMaxM: number;
  /** Proportional gain from the aim angle to the steering input. */
  steerGain: number;
  /** Arc (m) ahead over which the sharpest corner radius is measured for the speed limit. */
  cornerArcM: number;
  /** Lateral acceleration (g) the corner speed limit is sized to (matches the vehicle's grip). */
  maxLateralG: number;
  /** Fraction of the grip limit the AI is willing to use in a corner (safety margin). */
  cornerSafety: number;
  /** Top speed on a straight (m/s). */
  maxSpeedMs: number;
  /** Slowest the AI will take a corner (m/s). */
  minSpeedMs: number;
  /** Proportional gain from the speed excess to the brake input (1/(m/s)). */
  brakeGain: number;
  /** Distance within which a pursuit target overrides the path (m; 0 = never pursue). */
  pursueRangeM: number;
  /** Extra speed allowed while pursuing far from the target (rubber-band, m/s). */
  pursueSpeedBonus: number;
  /** Seconds of lead applied when aiming at a moving target (s). */
  leadTimeS: number;
  /** Cars within this distance, roughly ahead, are steered around (m). */
  separationRangeM: number;
  /** Steering gain of the separation term. */
  separationGain: number;
  /** Speed (m/s) below which, while demanding throttle, the AI counts as stuck. */
  stuckSpeedMs: number;
  /** Seconds stuck before the AI reverses to free itself (s). */
  stuckTriggerS: number;
  /** Seconds spent reversing when unsticking (s). */
  recoverS: number;
  /** Whether the path loops (wraps at the ends) or is point-to-point. */
  closed: boolean;
}

export function defaultAiConfig(): AiConfig {
  return {
    lookAheadBaseM: 8,
    lookAheadPerSpeedS: 0.7,
    lookAheadMinM: 10,
    lookAheadMaxM: 30,
    steerGain: 1.6,
    cornerArcM: 55,
    maxLateralG: 1.9,
    cornerSafety: 0.6,
    maxSpeedMs: 44,
    minSpeedMs: 10,
    brakeGain: 1 / 6,
    pursueRangeM: 60,
    pursueSpeedBonus: 4,
    leadTimeS: 0.45,
    separationRangeM: 11,
    separationGain: 0.8,
    stuckSpeedMs: 1.5,
    stuckTriggerS: 1.3,
    recoverS: 0.9,
    closed: true,
  };
}

/**
 * Config for the police squad (Pursuit). A cop corners **exactly like a rival** (`cornerSafety`
 * 0.7, not the cautious 0.6) and is **pinned to 140 km/h** on a straight (`maxSpeedMs` 39) unless the
 * host grants it a pursuit boost, so it can never outrun a flat-out player. It always aims at the
 * player (long `pursueRangeM`) and gets a small lead on a moving target. The `pursueSpeedBonus` stays
 * 0: the host raises the cop's pace explicitly when it is far and on a straight.
 */
export function copAiConfig(): AiConfig {
  return {
    lookAheadBaseM: 8,
    lookAheadPerSpeedS: 0.75,
    lookAheadMinM: 10,
    lookAheadMaxM: 30,
    steerGain: 1.8,
    cornerArcM: 55,
    maxLateralG: 1.9,
    cornerSafety: 0.7,
    maxSpeedMs: 39, // 140 km/h — the player's cap
    minSpeedMs: 13,
    brakeGain: 1 / 6,
    pursueRangeM: 70,
    pursueSpeedBonus: 0,
    leadTimeS: 0.45,
    separationRangeM: 10,
    separationGain: 0.9,
    stuckSpeedMs: 1.5,
    stuckTriggerS: 1.3,
    recoverS: 0.9,
    closed: true,
  };
}

/**
 * Config for AI **rival racers** (not police): a touch slower than a clean human car so the field
 * is beatable, with a long look-ahead for smooth lines. The `pursue*` fields are unused by racers
 * (they have no target); they stay at 0 so nothing rubber-bands by accident.
 */
export function racerAiConfig(): AiConfig {
  return {
    lookAheadBaseM: 8,
    lookAheadPerSpeedS: 0.75,
    lookAheadMinM: 10,
    lookAheadMaxM: 30,
    steerGain: 1.8,
    cornerArcM: 55,
    maxLateralG: 1.9,
    cornerSafety: 0.7,
    maxSpeedMs: 36,
    minSpeedMs: 13,
    brakeGain: 1 / 6,
    pursueRangeM: 0,
    pursueSpeedBonus: 0,
    leadTimeS: 0,
    separationRangeM: 10,
    separationGain: 0.9,
    stuckSpeedMs: 1.5,
    stuckTriggerS: 1.3,
    recoverS: 0.9,
    closed: true,
  };
}

export class AiDriver {
  private index = 0;
  private initialized = false;
  /** Seconds spent demanding throttle while nearly stopped (stuck detection). */
  private stuckTimer = 0;
  /** Remaining reverse time while unsticking (0 = driving normally). */
  private recoverTimer = 0;
  /** Steering held while reversing out of a jam. */
  private recoverSteer = 1;
  /** Speed multiplier for the AI's pace (1 = full; police retreat below, boost above). */
  private speedScale = 1;

  constructor(
    private readonly path: Array<{ x: number; z: number }>,
    private readonly config: AiConfig = defaultAiConfig()
  ) {}

  /** Scale the AI's pace (1 = full; police drop to <1 retreating, rise >1 for a pursuit boost). */
  setSpeedScale(scale: number): void {
    this.speedScale = clamp(scale, 0, 2);
  }

  /** Produce this step's input for `car`, pursuing `target` and avoiding `obstacles`. */
  drive(
    car: AiCar,
    dt: number,
    target?: AiTarget,
    obstacles: AiObstacle[] = []
  ): PlayerInput {
    const input = createPlayerInput();
    const n = this.path.length;
    if (n < 2) {
      return input;
    }

    // Reversing out of a jam: back up with opposite steer so the nose swings clear.
    if (this.recoverTimer > 0) {
      this.recoverTimer = Math.max(0, this.recoverTimer - dt);
      input.brake = 1;
      input.steer = this.recoverSteer;
      return input;
    }

    this.index = this.nearestIndex(car);

    // Aim at the pursuit target when it is in range, else the speed-scaled look-ahead point.
    const lookAheadM = clamp(
      this.config.lookAheadBaseM + this.config.lookAheadPerSpeedS * car.speedMs,
      this.config.lookAheadMinM,
      this.config.lookAheadMaxM
    );
    const look = this.pointAt(this.index, lookAheadM);
    let aimX = look.x;
    let aimZ = look.z;
    let pursuing = false;
    if (target !== undefined && this.config.pursueRangeM > 0) {
      const distance = Math.hypot(target.x - car.x, target.z - car.z);
      if (distance <= this.config.pursueRangeM) {
        aimX = target.x + (target.vx ?? 0) * this.config.leadTimeS;
        aimZ = target.z + (target.vz ?? 0) * this.config.leadTimeS;
        pursuing = true;
      }
    }

    const dir = normalize2(aimX - car.x, aimZ - car.z);
    // Right = forward rotated -90° about +Y (steer +1 turns right, matching the vehicle).
    const rx = -car.forwardZ;
    const rz = car.forwardX;
    const lateral = dir.x * rx + dir.z * rz;
    const forwardComp = dir.x * car.forwardX + dir.z * car.forwardZ;
    const angle = Math.atan2(lateral, forwardComp);
    let steer = clamp(angle * this.config.steerGain, -1, 1);

    // Corner speed: the sharpest radius over the upcoming arc sets a grip-limited speed.
    const radius = this.cornerRadius(this.index);
    const lateralLimit = this.config.maxLateralG * GRAVITY * this.config.cornerSafety;
    let targetSpeed =
      radius === Infinity
        ? this.config.maxSpeedMs
        : Math.min(this.config.maxSpeedMs, Math.sqrt(lateralLimit * radius));
    targetSpeed = Math.max(targetSpeed, this.config.minSpeedMs);
    if (pursuing) {
      // The pursuit bonus adds pace, but the corner (grip) limit still applies underneath.
      targetSpeed = Math.min(
        targetSpeed + this.config.pursueSpeedBonus,
        this.config.maxSpeedMs + this.config.pursueSpeedBonus
      );
    }
    targetSpeed *= this.speedScale;

    // Separation: steer around cars ahead and don't ram a slower one.
    let speedCap = targetSpeed;
    for (const obstacle of obstacles) {
      const ox = obstacle.x - car.x;
      const oz = obstacle.z - car.z;
      const distance = Math.hypot(ox, oz);
      if (distance < 1e-3 || distance > this.config.separationRangeM) {
        continue;
      }
      const ahead = (ox * car.forwardX + oz * car.forwardZ) / distance;
      if (ahead < 0.35) {
        continue;
      }
      const lat = ox * rx + oz * rz;
      const strength = (1 - distance / this.config.separationRangeM) * ahead;
      const side = Math.abs(lat) > 0.4 ? (lat > 0 ? -1 : 1) : steer >= 0 ? -1 : 1;
      steer = clamp(steer + side * this.config.separationGain * strength, -1, 1);
      if (Math.abs(lat) < 2.5 && obstacle.speedMs !== undefined && car.speedMs > obstacle.speedMs) {
        speedCap = Math.min(speedCap, obstacle.speedMs + 1.5);
      }
    }

    let throttle = 0;
    let brake = 0;
    if (car.speedMs < speedCap - 1) {
      throttle = 1;
    } else if (car.speedMs > speedCap + 1) {
      brake = clamp((car.speedMs - speedCap) * this.config.brakeGain, 0, 1);
    } else {
      throttle = 0.6;
    }

    // Stuck: asking for throttle yet going nowhere → reverse out for `recoverS`.
    if (throttle > 0 && car.speedMs < this.config.stuckSpeedMs) {
      this.stuckTimer += dt;
      if (this.stuckTimer >= this.config.stuckTriggerS) {
        this.recoverTimer = this.config.recoverS;
        this.recoverSteer = steer >= 0 ? -1 : 1;
        this.stuckTimer = 0;
      }
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2);
    }

    input.steer = steer;
    input.throttle = throttle;
    input.brake = brake;
    return input;
  }

  /** Closest path index to the car: a local window after bootstrap, falling back to a full scan. */
  private nearestIndex(car: AiCar): number {
    const n = this.path.length;
    if (!this.initialized) {
      this.initialized = true;
      this.index = this.fullScan(car);
      return this.index;
    }
    let best = this.index;
    let bestDistance = Infinity;
    const WINDOW = 8;
    for (let offset = -4; offset <= WINDOW; offset += 1) {
      const i = this.wrap(this.index + offset);
      if (i === null) continue;
      const point = this.path[i];
      const distance = (point.x - car.x) ** 2 + (point.z - car.z) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    // Jumped far (respawn / deploy from the pool): re-find globally.
    if (bestDistance > 60 * 60) {
      best = this.fullScan(car);
    }
    this.index = best;
    return best;
  }

  /** Sharpest corner radius (m) over the arc ahead of the car, or Infinity on a straight. Used by
   *  the host to gate a police boost to straights only. */
  upcomingRadius(car: AiCar): number {
    if (this.path.length < 2) {
      return Infinity;
    }
    return this.cornerRadius(this.nearestIndex(car));
  }

  private fullScan(car: AiCar): number {
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < this.path.length; i += 1) {
      const point = this.path[i];
      const distance = (point.x - car.x) ** 2 + (point.z - car.z) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    return best;
  }

  /** Wrap an index onto the path, or null when an open path runs off either end. */
  private wrap(index: number): number | null {
    const n = this.path.length;
    if (this.config.closed) {
      return ((index % n) + n) % n;
    }
    return index >= 0 && index < n ? index : null;
  }

  /** Point `distance` metres forward from `index` along the path. */
  private pointAt(index: number, distance: number): { x: number; z: number } {
    const n = this.path.length;
    let remaining = Math.max(0, distance);
    let i = index;
    for (let guard = 0; guard < n; guard += 1) {
      const next = this.wrap(i + 1);
      if (next === null) {
        return this.path[i];
      }
      const a = this.path[i];
      const b = this.path[next];
      const segment = Math.hypot(b.x - a.x, b.z - a.z);
      if (segment >= remaining && segment > 0) {
        const t = remaining / segment;
        return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
      }
      remaining -= segment;
      i = next;
    }
    return this.path[i];
  }

  /** Sharpest corner radius (m) over the arc ahead, or Infinity on a straight. */
  private cornerRadius(index: number): number {
    const arc = this.config.cornerArcM;
    const sampleStep = 8;
    const count = Math.max(3, Math.ceil(arc / sampleStep) + 1);
    const points: Array<{ x: number; z: number }> = [];
    for (let k = 0; k < count; k += 1) {
      points.push(this.pointAt(index, (arc * k) / (count - 1)));
    }
    let minRadius = Infinity;
    for (let k = 0; k + 2 < points.length; k += 1) {
      minRadius = Math.min(minRadius, circumradius(points[k], points[k + 1], points[k + 2]));
    }
    return minRadius;
  }
}

const GRAVITY = 9.81;

function normalize2(x: number, z: number): { x: number; z: number } {
  const length = Math.hypot(x, z);
  return length > 1e-6 ? { x: x / length, z: z / length } : { x: 0, z: -1 };
}

/** Circumradius of the triangle through three XZ points; Infinity when they are collinear. */
function circumradius(
  a: { x: number; z: number },
  b: { x: number; z: number },
  c: { x: number; z: number }
): number {
  const ab = Math.hypot(b.x - a.x, b.z - a.z);
  const bc = Math.hypot(c.x - b.x, c.z - b.z);
  const ca = Math.hypot(a.x - c.x, a.z - c.z);
  const doubleArea = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
  if (doubleArea < 1e-6 || ab < 1e-6 || bc < 1e-6 || ca < 1e-6) {
    return Infinity;
  }
  return (ab * bc * ca) / (2 * doubleArea);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
