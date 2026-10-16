/**
 * Race rules for a checkpoint loop (docs/CONTENT_FORMAT.md §4). Pure and engine-agnostic: it
 * consumes car positions each fixed step and produces countdown → racing → finished, per-player
 * lap/checkpoint progress, live standings and finish order. No Rapier/three dependency, so it is
 * unit-tested in Node (`host/test/race.test.ts`).
 *
 * Checkpoints are gates: passing the **next** gate in the correct direction, within its width,
 * advances progress. Gate 0 is the start/finish line, so crossing it after the rest of the loop
 * completes a lap.
 */
import type { Vec3 } from "../physics/vehicle_tuning";

export interface RaceCheckpoint {
  position: Vec3;
  /** Gate width across the road, in metres. */
  width: number;
}

export interface PlayerSnapshot {
  position: Vec3;
}

export type RacePhase = "waiting" | "countdown" | "racing" | "finished";

export interface PlayerProgress {
  player: number;
  /** 1-based race position. */
  position: number;
  /** Current lap number, 1-based, capped at `laps`. */
  lap: number;
  laps: number;
  /** Index of the next gate this player must pass. */
  nextCheckpoint: number;
  finished: boolean;
  finishTime: number | null;
  /** Seconds for the most recently completed lap, or null before the first crossing. */
  lastLapTime: number | null;
  /** Best completed lap time in seconds, or null before the first crossing. */
  bestLapTime: number | null;
}

export interface RaceConfig {
  checkpoints: RaceCheckpoint[];
  lapCount: number;
  playerCount: number;
  countdownSeconds?: number;
  /** Extra lateral tolerance beyond checkpoint `width/2` (metres). */
  lateralTolerance?: number;
  /** A gate only triggers within this distance of its centre (metres). */
  triggerRange?: number;
  /** Start in the `waiting` phase (network lobby) instead of counting down immediately. */
  waitingForPlayers?: boolean;
}

interface Gate {
  x: number;
  z: number;
  /** Gate forward (travel) direction, unit, XZ plane. */
  fx: number;
  fz: number;
  /** Gate right (lateral) direction, unit, XZ plane. */
  rx: number;
  rz: number;
  halfWidth: number;
}

const DEFAULT_COUNTDOWN = 3;
const DEFAULT_LATERAL_TOLERANCE = 1.5;
const DEFAULT_TRIGGER_RANGE = 20;

export class Race {
  readonly lapCount: number;
  readonly playerCount: number;

  private readonly gates: Gate[];
  private readonly countdownSeconds: number;
  private readonly lateralTolerance: number;
  private readonly triggerRange: number;

  private mode: RacePhase = "countdown";
  private countdown: number;
  private elapsed = 0;

  private readonly next: number[];
  private readonly laps: number[];
  private readonly prevForward: Array<number | null>;
  private readonly lastPos: Array<Vec3 | null>;
  private readonly finished: boolean[];
  private readonly finishTime: Array<number | null>;
  private readonly finishOrder: number[] = [];
  /** Time (s since green) the current lap started, per player — for lap timing. */
  private readonly lapStart: number[];
  private readonly lastLap: Array<number | null>;
  private readonly bestLap: Array<number | null>;
  /** Reused buffers for `ranks()` (the per-step items path). */
  private readonly rankOrder: number[];
  private readonly rankOf: number[];

  constructor(config: RaceConfig) {
    if (config.checkpoints.length < 2) {
      throw new Error(`Race needs at least 2 checkpoints (got ${config.checkpoints.length})`);
    }
    if (config.playerCount < 1) {
      throw new Error(`Race needs at least 1 player (got ${config.playerCount})`);
    }
    this.lapCount = Math.max(1, Math.floor(config.lapCount));
    this.playerCount = config.playerCount;
    this.countdownSeconds = config.countdownSeconds ?? DEFAULT_COUNTDOWN;
    this.lateralTolerance = config.lateralTolerance ?? DEFAULT_LATERAL_TOLERANCE;
    this.triggerRange = config.triggerRange ?? DEFAULT_TRIGGER_RANGE;
    this.countdown = this.countdownSeconds;
    this.gates = buildGates(config.checkpoints);
    this.mode = config.waitingForPlayers === true ? "waiting" : "countdown";

    this.next = new Array<number>(this.playerCount).fill(1);
    this.laps = new Array<number>(this.playerCount).fill(0);
    this.prevForward = new Array<number | null>(this.playerCount).fill(null);
    this.lastPos = new Array<Vec3 | null>(this.playerCount).fill(null);
    this.finished = new Array<boolean>(this.playerCount).fill(false);
    this.finishTime = new Array<number | null>(this.playerCount).fill(null);
    this.lapStart = new Array<number>(this.playerCount).fill(0);
    this.lastLap = new Array<number | null>(this.playerCount).fill(null);
    this.bestLap = new Array<number | null>(this.playerCount).fill(null);
    this.rankOrder = new Array<number>(this.playerCount).fill(0);
    this.rankOf = new Array<number>(this.playerCount).fill(0);
  }

  get phase(): RacePhase {
    return this.mode;
  }

  /** Leave the network lobby and start the countdown. No-op unless currently `waiting`. */
  begin(): void {
    if (this.mode === "waiting") {
      this.mode = "countdown";
      this.countdown = this.countdownSeconds;
    }
  }

  /** Seconds left on the countdown (0 once racing). */
  get countdownRemaining(): number {
    return this.countdown;
  }

  /** Seconds since the green light. */
  get raceTime(): number {
    return this.elapsed;
  }

  /** Advance one fixed step. `players[i].position` is car `i`'s current world position. */
  update(dt: number, players: PlayerSnapshot[]): void {
    if (this.mode === "finished" || this.mode === "waiting") return;
    if (this.mode === "countdown") {
      this.countdown = Math.max(0, this.countdown - dt);
      if (this.countdown <= 0) {
        this.mode = "racing";
      }
      return;
    }

    this.elapsed += dt;
    for (let player = 0; player < this.playerCount; player += 1) {
      const snapshot = players[player];
      if (snapshot === undefined) continue;
      this.lastPos[player] = snapshot.position;
      if (this.finished[player]) continue;

      const gate = this.gates[this.next[player]];
      const dx = snapshot.position.x - gate.x;
      const dz = snapshot.position.z - gate.z;
      const forward = dx * gate.fx + dz * gate.fz;
      const lateral = Math.abs(dx * gate.rx + dz * gate.rz);
      const within = Math.hypot(dx, dz) <= gate.halfWidth + this.triggerRange;
      const previous = this.prevForward[player];

      if (
        previous !== null &&
        previous < 0 &&
        forward >= 0 &&
        lateral <= gate.halfWidth + this.lateralTolerance &&
        within
      ) {
        this.pass(player);
        continue;
      }
      this.prevForward[player] = forward;
    }
  }

  /** Live standings, best first; index list of player ids. */
  standings(): number[] {
    const order = Array.from({ length: this.playerCount }, (_, i) => i);
    order.sort((a, b) => this.compare(a, b));
    return order;
  }

  /**
   * 1-based race position per player, filled into a **reused buffer** (no allocation).
   *
   * `progress()` is fine once per frame, but the Items layer needs the ranks once per *physics
   * step* for its catch-up rule, and that path used to sort and build one object per player every
   * step. The returned array is the internal buffer: read it and let it go (do not retain it).
   */
  ranks(): number[] {
    const n = this.playerCount;
    const order = this.rankOrder;
    for (let i = 0; i < n; i += 1) {
      order[i] = i;
    }
    // Insertion sort: four cars, and — unlike `Array#sort` on a fresh array — allocation-free.
    // Stable, like the `Array#sort` above, so ties order identically.
    for (let i = 1; i < n; i += 1) {
      const value = order[i];
      let j = i - 1;
      while (j >= 0 && this.compare(order[j], value) > 0) {
        order[j + 1] = order[j];
        j -= 1;
      }
      order[j + 1] = value;
    }
    for (let i = 0; i < n; i += 1) {
      this.rankOf[order[i]] = i + 1;
    }
    return this.rankOf;
  }

  /** Standings ordering rule — the single source of truth for `standings()` and `ranks()`. */
  private compare(a: number, b: number): number {
    if (this.finished[a] && this.finished[b]) {
      return (this.finishTime[a] ?? 0) - (this.finishTime[b] ?? 0);
    }
    if (this.finished[a]) return -1;
    if (this.finished[b]) return 1;
    const delta = this.progressScore(b) - this.progressScore(a);
    return delta !== 0 ? delta : this.distanceToNext(a) - this.distanceToNext(b);
  }

  /** Per-player position/lap progress, in player order (index === player id). */
  progress(): PlayerProgress[] {
    const order = this.standings();
    const rank = new Map<number, number>();
    order.forEach((player, index) => rank.set(player, index + 1));
    return Array.from({ length: this.playerCount }, (_, player) => ({
      player,
      position: rank.get(player) ?? player + 1,
      lap: Math.min(this.laps[player] + 1, this.lapCount),
      laps: this.lapCount,
      nextCheckpoint: this.next[player],
      finished: this.finished[player],
      finishTime: this.finishTime[player],
      lastLapTime: this.lastLap[player],
      bestLapTime: this.bestLap[player],
    }));
  }

  /** Player ids in finish order (only those who have finished). */
  results(): number[] {
    return [...this.finishOrder];
  }

  private pass(player: number): void {
    const gate = this.next[player];
    if (gate === 0) {
      // Crossing the start/finish line completes a lap: time it before starting the next.
      const lapTime = this.elapsed - this.lapStart[player];
      this.lapStart[player] = this.elapsed;
      this.lastLap[player] = lapTime;
      this.bestLap[player] =
        this.bestLap[player] === null ? lapTime : Math.min(this.bestLap[player], lapTime);
      this.laps[player] += 1;
      if (this.laps[player] >= this.lapCount) {
        this.finished[player] = true;
        this.finishTime[player] = this.elapsed;
        this.finishOrder.push(player);
        this.next[player] = 1;
        this.prevForward[player] = null;
        if (this.finished.every((done) => done)) {
          this.mode = "finished";
        }
        return;
      }
      this.next[player] = 1;
    } else {
      this.next[player] = (gate + 1) % this.gates.length;
    }
    this.prevForward[player] = null;
  }

  private progressScore(player: number): number {
    const count = this.gates.length;
    const passedInLap = this.next[player] === 0 ? count - 1 : this.next[player] - 1;
    return this.laps[player] * count + passedInLap;
  }

  private distanceToNext(player: number): number {
    const position = this.lastPos[player];
    if (position === null) return Number.POSITIVE_INFINITY;
    const gate = this.gates[this.next[player]];
    return Math.hypot(position.x - gate.x, position.z - gate.z);
  }
}

/** Gate forward = direction arriving at the checkpoint (from the previous one). */
function buildGates(checkpoints: RaceCheckpoint[]): Gate[] {
  const count = checkpoints.length;
  return checkpoints.map((checkpoint, index) => {
    const previous = checkpoints[(index - 1 + count) % count];
    let fx = checkpoint.position.x - previous.position.x;
    let fz = checkpoint.position.z - previous.position.z;
    const length = Math.hypot(fx, fz);
    if (length < 1e-6) {
      fx = 0;
      fz = -1;
    } else {
      fx /= length;
      fz /= length;
    }
    return {
      x: checkpoint.position.x,
      z: checkpoint.position.z,
      fx,
      fz,
      rx: -fz,
      rz: fx,
      halfWidth: Math.max(1, checkpoint.width) / 2,
    };
  });
}
