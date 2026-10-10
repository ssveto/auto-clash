/**
 * Pursuit-mode police rules (PLAN Phase E, reworked to a per-cop **state machine**, D124). Pure and
 * engine-free: it consumes each player's position/heading/speed and the cop positions every step and
 * produces the **deploy / slow / nudge / caught / despawn** events the host applies. The police cars
 * themselves are ordinary `Vehicle`s driven by `AiDriver`; this layer decides *when* they chase,
 * catch, retreat and get recycled into the pool.
 *
 * The state machine (one per cop):
 *
 * ```
 *   IDLE ──(player > engageSpeedKph, past the start grace)──▶ CHASE   (deploy)
 *   CHASE ──(cop ≤ catchRadiusM / touches player)──▶ CAUGHT
 *   CHASE ──(> farRangeM for lostContactSeconds)──▶ RETREAT            (LOST_CONTACT)
 *   CAUGHT ──(player applySlow; one-step feedback state)──▶ RETREAT
 *   RETREAT ──(gap > despawnRangeM after retreatSeconds, or retreatMaxSeconds)──▶ IDLE  (despawn)
 * ```
 *
 * There is **no continuous speed governor** and **no side drag** any more — the only speed penalty is
 * the one-shot catch `applySlow(0.7, 2 s)`. Pit **nudges** remain, purely as physics flavour: a cop
 * alongside the player may shove it sideways so the driver must counter-steer. Engagement is
 * speed-driven (a player over 120 km/h lights the squad up); below 120 there are no cops.
 */
export type CopState = "idle" | "chase" | "caught" | "retreat";

export interface PursuitConfig {
  /** Player speed (km/h) above which the pool deploys against them. */
  engageSpeedKph: number;
  /** Distance (m) at which a chasing cop catches the player (covers a physical touch). */
  catchRadiusM: number;
  /** Engine/accel scale of the one-shot catch penalty (0..1; 0.7 ≈ 140 → 98 km/h). */
  catchSlowScale: number;
  /** Seconds the catch penalty lingers. */
  catchSlowSeconds: number;
  /** Distance (m) beyond which a chasing cop boosts to close the gap. */
  catchupRangeM: number;
  /** Distance (m) beyond which the cop is losing contact (starts the lost-contact timer). */
  farRangeM: number;
  /** Continuous seconds beyond `farRangeM` before a chasing cop gives up (RETREAT). */
  lostContactSeconds: number;
  /** Retreat pace scale (0..1; 0.57 ≈ 80 km/h). */
  retreatSpeedScale: number;
  /** Minimum seconds of retreat before the despawn-by-distance rule can fire. */
  retreatSeconds: number;
  /** Hard cap (s) on a retreat, so a parked player can't pin a cop forever. */
  retreatMaxSeconds: number;
  /** Gap (m) beyond which a retreating cop despawns (off-camera). */
  despawnRangeM: number;
  /** Distance (m) behind the player (on the `aiPath`) at which the pool deploys. */
  deployDistanceM: number;
  /** Cops in the pool. */
  copCount: number;
  /** Grace (s) after the green light during which the pool cannot deploy. */
  startGraceSeconds: number;
  /** Distance (m) within which an alongside cop may pit-nudge the player (flavour). */
  contactRadiusM: number;
  /** Lateral impulse (N·s) of a pit nudge. */
  pitImpulse: number;
  /** Minimum seconds between pit nudges on the same player. */
  pitCooldownS: number;
  /** Heat gain per second while a cop is engaged, for the HUD threat meter. */
  heatPerSecond: number;
  /** Heat decay per second otherwise. */
  heatDecayPerSecond: number;
}

export function defaultPursuitConfig(): PursuitConfig {
  return {
    engageSpeedKph: 120,
    catchRadiusM: 4.5,
    catchSlowScale: 0.7,
    catchSlowSeconds: 2,
    catchupRangeM: 35,
    farRangeM: 45,
    lostContactSeconds: 13,
    retreatSpeedScale: 0.57,
    retreatSeconds: 3.5,
    retreatMaxSeconds: 8,
    despawnRangeM: 60,
    deployDistanceM: 70,
    copCount: 2,
    startGraceSeconds: 3,
    contactRadiusM: 12,
    pitImpulse: 5500,
    pitCooldownS: 1.6,
    heatPerSecond: 0.8,
    heatDecayPerSecond: 0.5,
  };
}

export interface PursuitPlayer {
  x: number;
  z: number;
  /** Unit forward direction in the XZ plane (defines "ahead" / "alongside"). */
  forwardX: number;
  forwardZ: number;
  speedKph: number;
}

/** Per-cop snapshot the host feeds in: position, plus an optional physics contact flag. */
export interface PursuitCop {
  x: number;
  z: number;
  /** True when the cop physically touches the player this step (a Rapier contact). */
  contact?: boolean;
}

export interface SlowEvent {
  player: number;
  scale: number;
  duration: number;
}

export interface NudgeEvent {
  player: number;
  impulseX: number;
  impulseZ: number;
}

export interface CaughtEvent {
  player: number;
  cop: number;
}

/** The pool should send cop `cop` after player `player`: enable it and place it behind on the path. */
export interface DeployEvent {
  cop: number;
  player: number;
}

/** The pool should park cop `cop`: disable it and hide it. */
export interface DespawnEvent {
  cop: number;
}

export interface PursuitUpdate {
  slows: SlowEvent[];
  nudges: NudgeEvent[];
  caught: CaughtEvent[];
  deploy: DeployEvent[];
  despawn: DespawnEvent[];
}

interface CopRuntime {
  state: CopState;
  /** Target player index, or -1 when idle. */
  target: number;
  lostTimer: number;
  retreatTimer: number;
  pitCooldown: number;
}

/** True while a cop is actively pressuring (chasing or in the one-step caught feedback state). */
function isEngagedState(state: CopState): boolean {
  return state === "chase" || state === "caught";
}

export class Pursuit {
  readonly config: PursuitConfig;

  private readonly cops: CopRuntime[];
  private readonly heat: number[];
  /** Seconds since the green light; gates the start grace. */
  private elapsed = 0;

  constructor(playerCount: number, config: PursuitConfig = defaultPursuitConfig()) {
    this.config = config;
    this.heat = new Array<number>(playerCount).fill(0);
    const count = Math.max(0, Math.floor(config.copCount));
    this.cops = [];
    for (let i = 0; i < count; i += 1) {
      this.cops.push({ state: "idle", target: -1, lostTimer: 0, retreatTimer: 0, pitCooldown: 0 });
    }
  }

  update(dt: number, players: PursuitPlayer[], cops: PursuitCop[]): PursuitUpdate {
    const out: PursuitUpdate = { slows: [], nudges: [], caught: [], deploy: [], despawn: [] };
    this.elapsed += dt;
    const inStartGrace = this.elapsed < this.config.startGraceSeconds;

    // Heat decays by default; a cop that is engaged this step raises it again below.
    for (let p = 0; p < this.heat.length; p += 1) {
      this.heat[p] = Math.max(0, this.heat[p] - this.config.heatDecayPerSecond * dt);
    }

    for (let cop = 0; cop < this.cops.length; cop += 1) {
      const runtime = this.cops[cop];
      const position = cops[cop];
      if (position === undefined) continue;

      if (runtime.pitCooldown > 0) {
        runtime.pitCooldown = Math.max(0, runtime.pitCooldown - dt);
      }

      switch (runtime.state) {
        case "idle":
          this.stepIdle(cop, runtime, position, players, inStartGrace, out);
          break;
        case "chase":
          this.stepChase(cop, runtime, position, players, dt, out);
          break;
        case "caught":
          // Feedback state: the catch already fired last step; now back off.
          runtime.state = "retreat";
          runtime.retreatTimer = 0;
          runtime.lostTimer = 0;
          break;
        case "retreat":
          this.stepRetreat(cop, runtime, position, players, dt, out);
          break;
      }

      // Heat: a cop that is actively chasing (or just caught) a player keeps them hot.
      if (isEngagedState(runtime.state) && runtime.target >= 0) {
        const heat = this.heat[runtime.target];
        if (heat !== undefined) {
          this.heat[runtime.target] = Math.min(1, heat + this.config.heatPerSecond * dt);
        }
      }
    }
    return out;
  }

  /** IDLE: deploy against the nearest player who is over the engage speed (past the start grace). */
  private stepIdle(
    cop: number,
    runtime: CopRuntime,
    position: PursuitCop,
    players: PursuitPlayer[],
    inStartGrace: boolean,
    out: PursuitUpdate
  ): void {
    if (inStartGrace) {
      return;
    }
    let best = -1;
    let bestDistance = Infinity;
    for (let p = 0; p < players.length; p += 1) {
      const player = players[p];
      if (player === undefined || player.speedKph <= this.config.engageSpeedKph) continue;
      const distance = Math.hypot(player.x - position.x, player.z - position.z);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = p;
      }
    }
    if (best < 0) {
      return;
    }
    runtime.state = "chase";
    runtime.target = best;
    runtime.lostTimer = 0;
    runtime.retreatTimer = 0;
    out.deploy.push({ cop, player: best });
  }

  /** CHASE: catch when close/touching; give up after a long clean break; nudge when alongside. */
  private stepChase(
    cop: number,
    runtime: CopRuntime,
    position: PursuitCop,
    players: PursuitPlayer[],
    dt: number,
    out: PursuitUpdate
  ): void {
    const player = players[runtime.target];
    if (player === undefined) {
      runtime.state = "retreat";
      runtime.retreatTimer = 0;
      return;
    }
    const distance = Math.hypot(player.x - position.x, player.z - position.z);

    if (distance <= this.config.catchRadiusM || position.contact === true) {
      out.slows.push({
        player: runtime.target,
        scale: this.config.catchSlowScale,
        duration: this.config.catchSlowSeconds,
      });
      out.caught.push({ player: runtime.target, cop });
      runtime.state = "caught";
      runtime.lostTimer = 0;
      return;
    }

    if (distance > this.config.farRangeM) {
      runtime.lostTimer += dt;
      if (runtime.lostTimer >= this.config.lostContactSeconds) {
        runtime.state = "retreat";
        runtime.retreatTimer = 0;
        runtime.lostTimer = 0;
        runtime.target = -1;
        return;
      }
    } else {
      runtime.lostTimer = 0;
    }

    // Flavour only: a cop alongside may pit-nudge (no continuous drag or grip cut).
    this.pitNudge(runtime, player, position, out);
  }

  /** RETREAT: hazards on in the host; despawn once clear (or at the hard cap). */
  private stepRetreat(
    cop: number,
    runtime: CopRuntime,
    position: PursuitCop,
    players: PursuitPlayer[],
    dt: number,
    out: PursuitUpdate
  ): void {
    runtime.retreatTimer += dt;
    const player = players[runtime.target];
    const distance =
      player === undefined ? Infinity : Math.hypot(player.x - position.x, player.z - position.z);
    const clear = runtime.retreatTimer >= this.config.retreatSeconds && distance > this.config.despawnRangeM;
    if (clear || runtime.retreatTimer >= this.config.retreatMaxSeconds) {
      runtime.state = "idle";
      runtime.target = -1;
      runtime.lostTimer = 0;
      runtime.retreatTimer = 0;
      out.despawn.push({ cop });
    }
  }

  /** A lateral shove when the cop sits alongside the player (physics flavour, no grip cut). */
  private pitNudge(
    runtime: CopRuntime,
    player: PursuitPlayer,
    position: PursuitCop,
    out: PursuitUpdate
  ): void {
    if (runtime.pitCooldown > 0) {
      return;
    }
    const relx = position.x - player.x;
    const relz = position.z - player.z;
    const distance = Math.hypot(relx, relz);
    if (distance > this.config.contactRadiusM) {
      return;
    }
    const forward = relx * player.forwardX + relz * player.forwardZ;
    const lateral = relx * -player.forwardZ + relz * player.forwardX;
    // Alongside: mostly lateral offset, not directly in front or behind.
    if (Math.abs(lateral) <= Math.abs(forward) * 0.8) {
      return;
    }
    if (player.speedKph <= this.config.engageSpeedKph * 0.5) {
      return;
    }
    const side = Math.sign(lateral) || 1;
    const impulse = this.config.pitImpulse;
    out.nudges.push({
      player: runtime.target,
      impulseX: -player.forwardZ * side * impulse,
      impulseZ: player.forwardX * side * impulse,
    });
    runtime.pitCooldown = this.config.pitCooldownS;
  }

  /** Per-cop state (HUD / host driving). */
  stateOf(cop: number): CopState {
    return this.cops[cop]?.state ?? "idle";
  }

  /** The player a cop is after, or -1 when idle. */
  targetOf(cop: number): number {
    return this.cops[cop]?.target ?? -1;
  }

  /** True while any cop is actively chasing (or just caught) this player (HUD/phone threat). */
  isEngaged(player: number): boolean {
    for (const cop of this.cops) {
      if ((cop.state === "chase" || cop.state === "caught") && cop.target === player) {
        return true;
      }
    }
    return false;
  }

  /** 0..1 threat, for the HUD meter and the phone readout. */
  heatOf(player: number): number {
    return this.heat[player] ?? 0;
  }
}

export interface CopPlayer {
  x: number;
  z: number;
  forwardX: number;
  forwardZ: number;
  speedMs: number;
}

export interface CopPlan {
  target: { x: number; z: number; vx: number; vz: number } | undefined;
  player: number;
  patrol: boolean;
  distance: number;
}

export interface CopPlanOptions {
  /** Lateral offset (m) a retreating cop pulls to, away from the player. Default 12. */
  retreatOffsetM?: number;
}

/**
 * Where a police car should aim this step, given its state and its target player. While chasing it
 * boxes the player ("ahead" interceptor / "alongside" side drag / straight chase); while retreating
 * it pulls to the **outer side** (lateral offset away from the player) with hazards on. Pure, so it
 * is unit-tested in Node.
 */
export function copPlan(
  copPos: { x: number; z: number },
  players: CopPlayer[],
  state: CopState,
  player: number,
  options: CopPlanOptions = {}
): CopPlan {
  const p = players[player];
  if (p === undefined) {
    return { target: undefined, player: -1, patrol: true, distance: Infinity };
  }
  const distance = Math.hypot(p.x - copPos.x, p.z - copPos.z);
  const vx = p.forwardX * p.speedMs;
  const vz = p.forwardZ * p.speedMs;

  if (state === "retreat") {
    // Pull off to whichever side of the player we're already on (outer side), easing off.
    const relx = copPos.x - p.x;
    const relz = copPos.z - p.z;
    const lateral = relx * -p.forwardZ + relz * p.forwardX;
    const side = Math.sign(lateral) || 1;
    const offset = options.retreatOffsetM ?? 12;
    return {
      target: {
        x: p.x - p.forwardZ * side * offset,
        z: p.z + p.forwardX * side * offset,
        vx,
        vz,
      },
      player,
      patrol: true,
      distance,
    };
  }

  // Chase: intercept from ahead, hold station alongside, else run at the player.
  const relx = copPos.x - p.x;
  const relz = copPos.z - p.z;
  const forward = relx * p.forwardX + relz * p.forwardZ;
  const lateral = relx * -p.forwardZ + relz * p.forwardX;
  if (forward > 2) {
    return {
      target: { x: p.x + p.forwardX * 10, z: p.z + p.forwardZ * 10, vx, vz },
      player,
      patrol: false,
      distance,
    };
  }
  if (Math.abs(lateral) > 2) {
    const side = Math.sign(lateral) || 1;
    return {
      target: {
        x: p.x - p.forwardZ * side * 3.5,
        z: p.z + p.forwardX * side * 3.5,
        vx,
        vz,
      },
      player,
      patrol: false,
      distance,
    };
  }
  return { target: { x: p.x, z: p.z, vx, vz }, player, patrol: false, distance };
}
