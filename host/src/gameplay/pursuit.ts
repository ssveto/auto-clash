/**
 * Pursuit-mode police rules (PLAN Phase E, reworked to "catch & slow"). Pure and engine-free: it
 * consumes each car's position/heading/speed and the cop positions every step and produces the
 * **slow / grip / nudge / caught** events the host applies. Police cars themselves are driven by
 * `AiDriver`; this layer decides *when* they pressure a player and *how hard*.
 *
 * The design avoids the old "full heat → freeze" frustrating fail state:
 *
 *  - A cop **intercepts** a player who is speeding (over `engageSpeedKph`).
 *  - While engaged and a cop is near, the player gets a **speed governor** — engine/accel capped and
 *    extra drag (`slowScale`) — so the police scrub speed instead of dead-stopping the car.
 *  - A cop alongside applies **side drag** (a grip cut) and, occasionally, a **pit nudge** (a lateral
 *    impulse) that forces the player to counter-steer and shed speed.
 *  - Once the player is slow again (`disengageSpeedKph`, or below `engageSpeedKph` for
 *    `disengageHoldSeconds`) the police **disengage** (the host switches them to patrol + hazards).
 *  - A **caught** event is feedback only (vibrate + red pulse): no input freeze, no hard stop.
 */
export interface PursuitConfig {
  /** Player speed (km/h) above which a near cop engages. */
  engageSpeedKph: number;
  /** Player speed (km/h) at which the police disengage. */
  disengageSpeedKph: number;
  /** Continuous seconds below `engageSpeedKph` before disengaging. */
  disengageHoldSeconds: number;
  /** Seconds after a disengage before the same player can be engaged again (anti-flicker). */
  reengageCooldownS: number;
  /** A cop within this distance can govern the player (m). */
  governorRadiusM: number;
  /** Distance within which the cop is "on" the player and tactics apply (m). */
  contactRadiusM: number;
  /** Engine/accel and top-speed scale applied while governed (1 = none). */
  slowScale: number;
  /** Grip scale applied while an interceptor drags alongside (1 = none). */
  sideGripScale: number;
  /** Lateral impulse (N·s) of a pit nudge. */
  pitImpulse: number;
  /** Minimum seconds between pit nudges on the same player. */
  pitCooldownS: number;
  /** Seconds each governor/grip effect lasts (re-applied every step while engaged). */
  effectSeconds: number;
  /** Speed (km/h) below which, right next to a cop, the player counts as caught (feedback). */
  caughtSpeedKph: number;
  /** Seconds pinned below `caughtSpeedKph` before a caught event fires. */
  caughtHoldSeconds: number;
  /** Heat gain per second while engaged and governed, for the HUD threat meter. */
  heatPerSecond: number;
  /** Heat decay per second otherwise. */
  heatDecayPerSecond: number;
  /** Grace (s) after the green light during which heat cannot rise (no spawn-time bust). */
  startGraceSeconds: number;
}

export function defaultPursuitConfig(): PursuitConfig {
  return {
    engageSpeedKph: 120,
    disengageSpeedKph: 100,
    disengageHoldSeconds: 5,
    reengageCooldownS: 2.5,
    governorRadiusM: 32,
    contactRadiusM: 12,
    slowScale: 0.7,
    sideGripScale: 0.8,
    pitImpulse: 5500,
    pitCooldownS: 1.6,
    effectSeconds: 0.25,
    caughtSpeedKph: 20,
    caughtHoldSeconds: 2,
    heatPerSecond: 0.8,
    heatDecayPerSecond: 0.5,
    startGraceSeconds: 3,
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

export interface SlowEvent {
  player: number;
  scale: number;
  duration: number;
}

export interface DragEvent {
  player: number;
  gripScale: number;
  duration: number;
}

export interface NudgeEvent {
  player: number;
  impulseX: number;
  impulseZ: number;
}

export interface CaughtEvent {
  player: number;
}

export interface PursuitUpdate {
  slows: SlowEvent[];
  drags: DragEvent[];
  nudges: NudgeEvent[];
  caught: CaughtEvent[];
}

export class Pursuit {
  readonly config: PursuitConfig;

  private readonly engaged: boolean[];
  private readonly heat: number[];
  private readonly belowTimer: number[];
  private readonly pitCooldown: number[];
  private readonly caughtTimer: number[];
  /** Seconds left before the player can be re-engaged after a disengage. */
  private readonly reengage: number[];
  /** Seconds since the green light; gates the start grace. */
  private elapsed = 0;

  constructor(playerCount: number, config: PursuitConfig = defaultPursuitConfig()) {
    this.config = config;
    this.engaged = new Array<boolean>(playerCount).fill(false);
    this.heat = new Array<number>(playerCount).fill(0);
    this.belowTimer = new Array<number>(playerCount).fill(0);
    this.pitCooldown = new Array<number>(playerCount).fill(0);
    this.caughtTimer = new Array<number>(playerCount).fill(0);
    this.reengage = new Array<number>(playerCount).fill(0);
  }

  update(dt: number, players: PursuitPlayer[], cops: Array<{ x: number; z: number }>): PursuitUpdate {
    const out: PursuitUpdate = { slows: [], drags: [], nudges: [], caught: [] };
    this.elapsed += dt;
    const inStartGrace = this.elapsed < this.config.startGraceSeconds;

    for (let player = 0; player < players.length; player += 1) {
      const car = players[player];
      if (car === undefined) continue;

      let nearest = -1;
      let nearestDistance = Infinity;
      for (let c = 0; c < cops.length; c += 1) {
        const distance = Math.hypot(cops[c].x - car.x, cops[c].z - car.z);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearest = c;
        }
      }
      const governed = nearest >= 0 && nearestDistance <= this.config.governorRadiusM;
      const contact = nearest >= 0 && nearestDistance <= this.config.contactRadiusM;

      if (this.reengage[player] > 0) {
        this.reengage[player] = Math.max(0, this.reengage[player] - dt);
      }

      // Engagement is speed-driven: speed up and a nearby cop lights you up; slow down and it lets go.
      if (this.engaged[player]) {
        if (car.speedKph < this.config.disengageSpeedKph) {
          this.engaged[player] = false;
          this.belowTimer[player] = 0;
          this.reengage[player] = this.config.reengageCooldownS;
        } else if (car.speedKph < this.config.engageSpeedKph) {
          this.belowTimer[player] += dt;
          if (this.belowTimer[player] >= this.config.disengageHoldSeconds) {
            this.engaged[player] = false;
            this.belowTimer[player] = 0;
            this.reengage[player] = this.config.reengageCooldownS;
          }
        } else {
          this.belowTimer[player] = 0;
        }
      } else if (
        !inStartGrace &&
        governed &&
        this.reengage[player] <= 0 &&
        car.speedKph > this.config.engageSpeedKph
      ) {
        this.engaged[player] = true;
        this.belowTimer[player] = 0;
      }

      const governedNow = this.engaged[player] && governed;
      if (governedNow) {
        this.heat[player] = Math.min(1, this.heat[player] + this.config.heatPerSecond * dt);
        out.slows.push({ player, scale: this.config.slowScale, duration: this.config.effectSeconds });
        if (contact) {
          this.contactTactics(player, car, cops[nearest], out);
        }
      } else {
        this.heat[player] = Math.max(0, this.heat[player] - this.config.heatDecayPerSecond * dt);
      }

      if (this.pitCooldown[player] > 0) {
        this.pitCooldown[player] = Math.max(0, this.pitCooldown[player] - dt);
      }

      // "Caught" is feedback only (vibrate + a red pulse): a crawling player right next to a cop.
      if (contact && car.speedKph < this.config.caughtSpeedKph) {
        this.caughtTimer[player] += dt;
        if (this.caughtTimer[player] >= this.config.caughtHoldSeconds) {
          out.caught.push({ player });
          this.caughtTimer[player] = 0;
        }
      } else {
        this.caughtTimer[player] = 0;
      }
    }
    return out;
  }

  /** Side drag and the pit nudge, based on where the nearest cop sits relative to the player. */
  private contactTactics(
    player: number,
    car: PursuitPlayer,
    cop: { x: number; z: number },
    out: PursuitUpdate
  ): void {
    const relx = cop.x - car.x;
    const relz = cop.z - car.z;
    const forward = relx * car.forwardX + relz * car.forwardZ;
    const lateral = relx * -car.forwardZ + relz * car.forwardX;
    const alongside = Math.abs(lateral) > Math.abs(forward) * 0.8;
    if (!alongside) {
      return;
    }
    out.drags.push({ player, gripScale: this.config.sideGripScale, duration: this.config.effectSeconds });
    if (
      this.pitCooldown[player] <= 0 &&
      forward < 1 &&
      car.speedKph > this.config.disengageSpeedKph
    ) {
      const side = Math.sign(lateral) || 1;
      const impulse = this.config.pitImpulse;
      out.nudges.push({
        player,
        impulseX: -car.forwardZ * side * impulse,
        impulseZ: car.forwardX * side * impulse,
      });
      this.pitCooldown[player] = this.config.pitCooldownS;
    }
  }

  /** True while a cop is actively pressuring this player (HUD/phone threat). */
  isEngaged(player: number): boolean {
    return this.engaged[player] ?? false;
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

/**
 * Where a police car should aim this step, from the nearest human player and whether that player is
 * being governed. "Ahead" (interceptor brake-check) and "alongside" (side drag) are relative to the
 * player's heading; otherwise the cop just chases. When the player is slow and the cop is close, the
 * cop **patrols** the racing line (hazards on) instead of shoving; otherwise it closes in so a
 * speeding player can be intercepted. Pure, so it is unit-tested in Node.
 */
export function copPlan(
  copPos: { x: number; z: number },
  players: CopPlayer[],
  isEngaged: (player: number) => boolean,
  options: { patrolRangeM: number; engageSpeedKph: number }
): CopPlan {
  let player = -1;
  let best = Infinity;
  for (let i = 0; i < players.length; i += 1) {
    const distance = Math.hypot(players[i].x - copPos.x, players[i].z - copPos.z);
    if (distance < best) {
      best = distance;
      player = i;
    }
  }
  if (player < 0) {
    return { target: undefined, player: -1, patrol: true, distance: Infinity };
  }
  const p = players[player];
  const engaged = isEngaged(player);
  if (!engaged && p.speedMs * 3.6 < options.engageSpeedKph && best <= options.patrolRangeM) {
    // Disengaged: the player is slow and we're close — ease off with hazards (no more shoving).
    return { target: undefined, player, patrol: true, distance: best };
  }
  const vx = p.forwardX * p.speedMs;
  const vz = p.forwardZ * p.speedMs;
  const relx = copPos.x - p.x;
  const relz = copPos.z - p.z;
  const forward = relx * p.forwardX + relz * p.forwardZ;
  const lateral = relx * -p.forwardZ + relz * p.forwardX;
  if (engaged && forward > 2) {
    // Interceptor: pull in front and ease off to brake-check the player.
    return {
      target: { x: p.x + p.forwardX * 10, z: p.z + p.forwardZ * 10, vx, vz },
      player,
      patrol: false,
      distance: best,
    };
  }
  if (engaged && Math.abs(lateral) > 2) {
    // Side drag: hold station alongside for the grip cut.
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
      distance: best,
    };
  }
  return { target: { x: p.x, z: p.z, vx, vz }, player, patrol: false, distance: best };
}
