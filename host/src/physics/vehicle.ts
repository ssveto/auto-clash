/**
 * Arcade-sim car on a Rapier rigid body with a custom four-wheel raycast model.
 *
 * Rapier's built-in `DynamicRayCastVehicleController` exposes only suspension/engine/brake/steering
 * and a scalar `frictionSlip` — no tyre model — which is why the car felt floaty, bounced, and slid
 * unpredictably. This implementation casts a suspension ray per wheel and applies spring, damper,
 * engine, brake, and slip-curve tyre forces at the contact point, combining longitudinal and lateral
 * demand through a friction circle. Forward is -Z. Reads only a PlayerInput.
 */
import RAPIER from "@dimforge/rapier3d-compat";

import type { PlayerInput } from "../input/player_input";
import { clampLongitudinal, lateralForce } from "./tyre";
import { type Vec3, type VehicleTuning } from "./vehicle_tuning";

export interface WheelVisual {
  localPosition: Vec3;
  steering: number;
  rotation: number;
  inContact: boolean;
}

interface Wheel {
  connection: Vec3;
  front: boolean;
  powered: boolean;
  inContact: boolean;
  suspensionLength: number;
  steerAngle: number;
  spin: number;
}

const UP = { x: 0, y: 1, z: 0 };
const GRAVITY = 9.81;
const FORWARD = { x: 0, y: 0, z: -1 };

export class Vehicle {
  readonly body: RAPIER.RigidBody;

  private readonly world: RAPIER.World;
  private readonly tuning: VehicleTuning;
  private readonly wheels: Wheel[] = [];
  private readonly ray: RAPIER.Ray;
  private readonly yawInertia: number;
  private steer = 0;
  /** 0 = gripping, 1 = fully sliding. Ramps smoothly so entering/leaving a drift never snaps. */
  private driftAmount = 0;
  /** Direction the current drift was started in (sign of steer at entry); 0 when not drifting. */
  private driftDir = 0;
  /** Largest rear-wheel slip angle (degrees) measured last step; drives the drift trigger. */
  private rearSlipDeg = 0;
  /** Travel-direction heading (rad) last step during a drift; NaN when not drifting. */
  private travelYaw = NaN;
  /** Speed (m/s) when the current drift started; the speed assist holds the car near it. */
  private driftSpeedRef = 0;
  /** Temporary grip multiplier from an oil slick (1 = full grip); decays after `gripTimer`. */
  private gripScale = 1;
  private gripTimer = 0;
  /** Seconds of nitro boost left (from the nitro pickup item); 0 = not boosting. */
  private boostTimer = 0;
  /** Slipstream strength (0..1) set each step by the host; raises the cap and cuts drag. */
  private draft = 0;
  /** Temporary speed-governor scale from police (1 = full pace); decays after `slowTimer`. */
  private slowScale = 1;
  private slowTimer = 0;

  constructor(world: RAPIER.World, tuning: VehicleTuning, position: Vec3, yaw = 0) {
    this.world = world;
    this.tuning = tuning;
    const half = tuning.bodySize;
    const description = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
      .setCanSleep(false)
      .setCcdEnabled(true);
    this.body = world.createRigidBody(description);

    // Mass comes entirely from setAdditionalMassProperties below, so the chassis collider is hollow.
    const collider = RAPIER.ColliderDesc.cuboid(half.x / 2, half.y / 2, half.z / 2)
      .setDensity(0)
      .setFriction(0.9)
      .setRestitution(0);
    world.createCollider(collider, this.body);

    // Lowered centre of mass + explicit box inertia: a low COM is what stops the car feeling top
    // heavy and rolling over, and it keeps the suspension load even.
    const m = tuning.mass;
    const ix = (m / 12) * (half.y * half.y + half.z * half.z);
    const iy = ((m / 12) * (half.x * half.x + half.z * half.z)) * tuning.yawInertiaScale;
    const iz = (m / 12) * (half.x * half.x + half.y * half.y);
    this.body.setAdditionalMassProperties(
      m,
      { x: 0, y: tuning.centerOfMassOffset, z: 0 },
      { x: ix, y: iy, z: iz },
      { x: 0, y: 0, z: 0, w: 1 },
      true
    );
    this.yawInertia = iy;

    const definitions: Array<{ pos: Vec3; front: boolean }> = [
      { pos: tuning.wheelFL, front: true },
      { pos: tuning.wheelFR, front: true },
      { pos: tuning.wheelRL, front: false },
      { pos: tuning.wheelRR, front: false },
    ];
    for (const definition of definitions) {
      this.wheels.push({
        connection: definition.pos,
        front: definition.front,
        powered: !definition.front || tuning.allWheelDrive,
        inContact: false,
        suspensionLength: tuning.suspensionRest,
        steerAngle: 0,
        spin: 0,
      });
    }

    this.ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  }

  update(dt: number, input: PlayerInput): void {
    const tuning = this.tuning;
    const body = this.body;
    // Rapier keeps user forces/torques across steps; we re-derive everything each step.
    body.resetForces(false);
    body.resetTorques(false);

    // Decay a temporary grip cut (oil slick) back to full grip.
    if (this.gripTimer > 0) {
      this.gripTimer -= dt;
      if (this.gripTimer <= 0) {
        this.gripTimer = 0;
        this.gripScale = 1;
      }
    }

    // Decay the police speed governor (engine cap + drag) back to full pace.
    if (this.slowTimer > 0) {
      this.slowTimer -= dt;
      if (this.slowTimer <= 0) {
        this.slowTimer = 0;
        this.slowScale = 1;
      }
    }

    const rotation = body.rotation();
    const position = body.translation();
    const up = rotate(rotation, UP);
    const forward = rotate(rotation, FORWARD);
    const down = { x: -up.x, y: -up.y, z: -up.z };

    this.updateSteering(dt, input, this.speedMs());

    // Longitudinal demand from the *signed* forward speed so reversing never fights the brake
    // (D056). Brake while still moving the other way; once stopped, accept the new direction.
    const signed = this.forwardSpeed();
    // Nitro comes from the held input (keyboard/dev) or the pickup item's timed boost.
    const boosting = input.nitro || this.boostTimer > 0;
    if (this.boostTimer > 0) {
      this.boostTimer = Math.max(0, this.boostTimer - dt);
    }
    const cap =
      ((boosting ? tuning.nitroMaxSpeed : tuning.maxSpeed) + tuning.draftCapBonus * this.draft) *
      this.slowScale;
    let drive = 0; // newtons along the car's forward axis
    let brake = 0; // newtons opposing motion
    if (input.throttle > 0) {
      if (signed < -tuning.reverseThreshold) {
        brake = tuning.brakeForce * input.throttle;
      } else if (signed < cap) {
        // Cut the engine at the cap so top speed is held by the speed limiter (the drag below then
        // only shapes coast-down when the throttle is released, not the cap).
        const scale = boosting ? tuning.nitroMultiplier : 1;
        const powerLimited = (tuning.enginePower * scale) / Math.max(Math.abs(signed), 5);
        drive = Math.min(tuning.engineForce * scale, powerLimited) * input.throttle * this.slowScale;
      }
    } else if (input.brake > 0) {
      if (signed > tuning.reverseThreshold) {
        brake = tuning.brakeForce * input.brake;
      } else if (signed > -tuning.reverseMaxSpeed) {
        drive = -tuning.reverseForce * input.brake;
      }
    }

    const handbrake = input.handbrake;
    const steerInput = clamp(input.steer, -1, 1);
    const steerAmount = Math.abs(steerInput);
    // A drift is physical, not input-driven: it starts only when the rear tyres pass their grip
    // peak or when the handbrake is pulled into a turn (D088/D092) — braking alone never does — so
    // ordinary cornering keeps full grip.
    this.updateDrift(dt, steerInput, handbrake, this.speedMs());
    const wheelCount = this.wheels.length;
    const poweredCount = this.wheels.reduce((n, wheel) => n + (wheel.powered ? 1 : 0), 0) || 1;
    const rearCount = this.wheels.reduce((n, wheel) => n + (wheel.front ? 0 : 1), 0) || 1;
    const peakSlip = degToRad(tuning.peakSlipDeg);
    const maxToi =
      tuning.suspensionRest + tuning.suspensionTravel + tuning.wheelRadius + 0.1;

    const rearDriftGrip = 1 - (1 - tuning.driftGripScale) * this.driftAmount * (1 - this.driftRecovery());
    let rearSlip = 0;
    for (const wheel of this.wheels) {
      wheel.steerAngle = wheel.front ? -this.steer : 0;
      const connectionWorld = add(position, rotate(rotation, wheel.connection));
      this.ray.origin.x = connectionWorld.x;
      this.ray.origin.y = connectionWorld.y;
      this.ray.origin.z = connectionWorld.z;
      this.ray.dir.x = down.x;
      this.ray.dir.y = down.y;
      this.ray.dir.z = down.z;

      const hit = this.world.castRayAndGetNormal(
        this.ray,
        maxToi,
        true,
        RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
        undefined,
        undefined,
        body
      );

      if (hit === null) {
        wheel.inContact = false;
        wheel.suspensionLength = tuning.suspensionRest + tuning.suspensionTravel;
        wheel.spin += (signed / tuning.wheelRadius) * dt;
        continue;
      }

      const toi = hit.timeOfImpact;
      const normal = hit.normal;
      const contact = {
        x: connectionWorld.x + down.x * toi,
        y: connectionWorld.y + down.y * toi,
        z: connectionWorld.z + down.z * toi,
      };
      const springLength = toi - tuning.wheelRadius;
      if (springLength >= tuning.suspensionRest + tuning.suspensionTravel) {
        // The ground is beyond the wheel's reach: the wheel is drooping, not touching.
        wheel.inContact = false;
        wheel.suspensionLength = tuning.suspensionRest + tuning.suspensionTravel;
        wheel.spin += (signed / tuning.wheelRadius) * dt;
        continue;
      }
      const clampedLength = clamp(
        springLength,
        0.05,
        tuning.suspensionRest + tuning.suspensionTravel
      );
      wheel.inContact = true;
      wheel.suspensionLength = clampedLength;

      // Suspension spring + damper along the contact normal. The spring term goes negative while
      // the wheel is extended (pulling down); clamping the *total* to >= 0 means the damper can't
      // inject a phantom upward force when the wheel is at full droop (which would launch the car).
      const pointVelocity = body.velocityAtPoint(connectionWorld);
      const closing =
        pointVelocity.x * down.x + pointVelocity.y * down.y + pointVelocity.z * down.z;
      const load = clamp(
        tuning.suspensionStiffness * (tuning.suspensionRest - clampedLength) +
          tuning.suspensionDamping * closing,
        0,
        tuning.maxSuspensionForce
      );
      applyForce(body, scale(normal, load), contact, dt);

      // Contact-plane frame. Front wheels are rotated (steered) about the surface normal.
      let heading = normalize(projectOnPlane(forward, normal));
      if (wheel.front) {
        heading = rotateAboutAxis(heading, normal, -this.steer);
      }
      const right = normalize(cross(heading, normal));

      const velocity = body.velocityAtPoint(contact);
      const vLong = velocity.x * heading.x + velocity.y * heading.y + velocity.z * heading.z;
      const vLat = velocity.x * right.x + velocity.y * right.y + velocity.z * right.z;
      const slipAngle = Math.atan2(vLat, Math.abs(vLong) + 1);
      if (!wheel.front) {
        rearSlip = Math.max(rearSlip, Math.abs(slipAngle));
      }

      let mu = wheel.front ? tuning.gripFront : tuning.gripRear;
      if (!wheel.front) {
        mu *= rearDriftGrip;
      }
      mu *= this.gripScale;

      const lateral = lateralForce(mu, load, slipAngle, peakSlip);

      const grip = mu * load;
      let longitudinal = 0;
      if (wheel.powered) {
        longitudinal += drive / poweredCount;
      }
      const lock = clamp(vLong / 0.5, -1, 1); // smooth direction so brakes don't jitter at rest
      longitudinal -= lock * (brake / wheelCount);
      if (handbrake && !wheel.front) {
        longitudinal -= lock * (tuning.handbrakeForce / rearCount);
      }
      // Reserve friction for steering while the driver is cornering (applies to drive *and* brake):
      // exhausting the tyre longitudinally is what spins the car. Trail-braking / traction control.
      const longCap = grip * (1 - tuning.steerFrictionReserve * steerAmount);
      longitudinal = clamp(longitudinal, -longCap, longCap);
      longitudinal = clampLongitudinal(longitudinal, lateral, mu, load);

      applyForce(
        body,
        {
          x: heading.x * longitudinal + right.x * lateral,
          y: heading.y * longitudinal + right.y * lateral,
          z: heading.z * longitudinal + right.z * lateral,
        },
        contact,
        dt
      );

      wheel.spin += (vLong / tuning.wheelRadius) * dt;
    }

    this.rearSlipDeg = (rearSlip * 180) / Math.PI;

    // Stability net outside a drift: damp yaw so ordinary cornering settles. Fades out while
    // drifting, where the angular steering owns the yaw rate.
    const yawRate = body.angvel().y;
    if (yawRate !== 0) {
      const damping = tuning.yawDamping * (1 - this.driftAmount);
      body.applyTorqueImpulse({ x: 0, y: -yawRate * damping * dt, z: 0 }, false);
    }

    this.applyDriftControl(dt, steerInput);
    this.applyYawGripLimit(dt, input.brake);
    if (input.brake <= 0) {
      this.applyDriftSpeedAssist(dt);
    }
    this.applySlipCap();

    // Slipstream: a forward shove while tucked behind another car. With the raised cap and the
    // reduced drag below it lets a follower slingshot past on a straight.
    if (this.draft > 0) {
      const force = tuning.draftForce * this.draft;
      body.applyImpulse({ x: forward.x * force * dt, y: 0, z: forward.z * force * dt }, false);
    }

    // Coasting resistance + top-speed limiter, applied at the centre of mass (no torque). Rolling
    // resistance + aero drag slow the car when the throttle is released; the limiter only resists
    // *above* the cap, which holds top speed and bleeds nitro overspeed back.
    const velocity = body.linvel();
    const horizontal = Math.hypot(velocity.x, velocity.z);
    if (horizontal > 0.05) {
      const draftDrag = 1 - 0.5 * this.draft;
      const slowDrag = 1 + (1 - this.slowScale);
      let magnitude =
        (tuning.rollingResistance + tuning.dragCoefficient * horizontal * horizontal * draftDrag) *
        slowDrag;
      const over = horizontal - cap;
      if (over > 0) {
        magnitude += tuning.mass * tuning.speedLimiterGain * over;
      }
      if (magnitude > 0) {
        body.applyImpulse(
          {
            x: -(velocity.x / horizontal) * magnitude * dt,
            y: 0,
            z: -(velocity.z / horizontal) * magnitude * dt,
          },
          false
        );
      }
    }
  }

  private updateSteering(dt: number, input: PlayerInput, speed: number): void {
    const tuning = this.tuning;
    // Steering lock follows a lateral-g limit: at speed, the lock that keeps sideways force under
    // `maxLateralG` shrinks with 1/v², so a small flick can't demand more grip than the tyres have.
    const wheelbase = tuning.wheelRL.z - tuning.wheelFL.z;
    const gripLock = Math.atan2(tuning.maxLateralG * GRAVITY * wheelbase, speed * speed);
    const limit = clamp(gripLock, degToRad(tuning.steerMinDeg), degToRad(tuning.maxSteerDeg));
    const desired = clamp(input.steer, -1, 1) * limit;
    // Frame-rate independent smoothing toward the target angle.
    this.steer += (desired - this.steer) * (1 - Math.exp(-tuning.steerResponse * dt));
  }

  /** Signed speed along the car's forward axis (m/s); positive = moving forward. */
  forwardSpeed(): number {
    const velocity = this.body.linvel();
    const r = this.body.rotation();
    // Rotate local forward (0, 0, -1) by the body quaternion, flatten to the XZ plane.
    const fx = -2 * (r.w * r.y + r.x * r.z);
    const fz = -1 + 2 * (r.x * r.x + r.y * r.y);
    const length = Math.hypot(fx, fz);
    const ux = length > 1e-4 ? fx / length : 0;
    const uz = length > 1e-4 ? fz / length : -1;
    return velocity.x * ux + velocity.z * uz;
  }

  /**
   * Ramps `driftAmount` toward the target. A drift starts above `driftMinSpeed` when the rear tyres
   * are past their grip peak (`driftEntrySlipDeg`, or `driftExitSlipDeg` once already sliding), or
   * when braking hard into a turn. Its direction is latched at entry: the steer side, else the yaw.
   */
  private updateDrift(dt: number, steer: number, handbrake: boolean, speed: number): void {
    const tuning = this.tuning;
    const slipLimit = this.driftAmount > 0.5 ? tuning.driftExitSlipDeg : tuning.driftEntrySlipDeg;
    const sliding = this.rearSlipDeg > slipLimit;
    // Only the tyres' own grip limit (or the handbrake) starts a slide: braking into a turn must not.
    const handbraking = handbrake && Math.abs(steer) >= tuning.driftBrakeSteer;
    // Letting go of the steering ends a drift (short fade); the slip controller needs steering to hold.
    const steering = Math.abs(steer) >= tuning.driftSteerDeadzone;
    const trigger = sliding || handbraking;
    const target = speed >= tuning.driftMinSpeed && steering && trigger ? 1 : 0;
    if (target > 0 && this.driftAmount < 0.05) {
      this.driftDir = Math.sign(steer);
      this.driftSpeedRef = speed;
    }
    const blend = 1 - Math.exp((-3 * dt) / tuning.driftFadeSeconds);
    this.driftAmount += (target - this.driftAmount) * blend;
    if (this.driftAmount < 1e-3) {
      this.driftAmount = 0;
      this.driftDir = 0;
    }
  }

  /** 0 at the drift's entry slip, rising to 1 once the rear slide is wide enough to regrip. */
  private driftRecovery(): number {
    const tuning = this.tuning;
    return clamp(
      (this.rearSlipDeg - tuning.driftRecoverDeg) / tuning.driftRecoverRangeDeg,
      0,
      1
    );
  }

  /**
   * Drift speed assist: sideways tyre force at a wide slide brakes the car along its travel. While
   * drifting, a forward force pulls it back toward its entry speed. It only acts below that speed,
   * so it can't add speed, and it is capped at `driftSpeedAssistMaxForce`.
   */
  private applyDriftSpeedAssist(dt: number): void {
    const tuning = this.tuning;
    if (this.driftAmount <= 0) {
      return;
    }
    const velocity = this.body.linvel();
    const horizontal = Math.hypot(velocity.x, velocity.z);
    const deficit = this.driftSpeedRef - this.speedMs();
    if (horizontal < 1 || deficit <= 0) {
      return;
    }
    const force =
      clamp(tuning.mass * tuning.driftSpeedAssistGain * deficit, 0, tuning.driftSpeedAssistMaxForce) *
      this.driftAmount;
    const ux = velocity.x / horizontal;
    const uz = velocity.z / horizontal;
    this.body.applyImpulse({ x: ux * force * dt, y: 0, z: uz * force * dt }, false);
  }

  /**
   * Yaw grip limit: the nose can't rotate faster than the tyres allow at this speed (ω ≤ a/v), and
   * braking lowers that limit, so the car stays planted when you brake and turn. Soft torque, and only
   * outside a drift, where the slip controller owns the yaw.
   */
  private applyYawGripLimit(dt: number, brake: number): void {
    const tuning = this.tuning;
    const outside = 1 - this.driftAmount;
    if (outside <= 0) {
      return;
    }
    const grip = tuning.maxLateralG * GRAVITY * (1 - tuning.brakeYawCut * clamp(brake, 0, 1));
    const limit = grip / Math.max(this.speedMs(), 5);
    const yaw = this.body.angvel().y;
    const excess = Math.abs(yaw) - limit;
    if (excess <= 0) {
      return;
    }
    const change = -Math.sign(yaw) * excess * Math.min(1, tuning.driftYawGain * dt) * outside;
    this.body.applyTorqueImpulse({ x: 0, y: this.yawInertia * change, z: 0 }, false);
  }

  /**
   * Slip-angle control while drifting. The steering sets the slide angle the driver wants (more
   * steer into the slide = more angle, tighter arc; steering away = less, wider arc). The nose yaw
   * rate is driven to the travel direction's own turning rate plus a correction toward that angle,
   * so the car holds the angle instead of running to the cap. Applied as a torque impulse.
   */
  private applyDriftControl(dt: number, steer: number): void {
    const tuning = this.tuning;
    const amount = this.driftAmount;
    const velocity = this.body.linvel();
    if (amount <= 0 || this.driftDir === 0 || velocity.x * velocity.x + velocity.z * velocity.z < 4) {
      this.travelYaw = NaN;
      return;
    }
    // Heading angles about +Y, positive = turning left (matches the body's yaw rate sign).
    const travel = Math.atan2(-velocity.x, -velocity.z);
    const heading = rotate(this.body.rotation(), FORWARD);
    const slip = wrapAngle(Math.atan2(-heading.x, -heading.z) - travel);
    const pathRate = Number.isNaN(this.travelYaw) ? 0 : wrapAngle(travel - this.travelYaw) / dt;
    this.travelYaw = travel;

    const along = clamp(steer * this.driftDir, -1, 1);
    // Positive steer turns right (negative yaw), so the wanted slip is opposite to the drift side.
    const wantedSlip =
      -this.driftDir * degToRad(tuning.driftHoldDeg + tuning.driftSteerSlipDeg * along);
    const wantedRate = pathRate + tuning.driftSlipGain * (wantedSlip - slip);
    const yaw = this.body.angvel().y;
    const change =
      (wantedRate - yaw) * Math.min(1, tuning.driftYawGain * dt) * amount * (1 - this.driftRecovery());
    this.body.applyTorqueImpulse({ x: 0, y: this.yawInertia * change, z: 0 }, false);
  }

  /**
   * Slip cap: the chassis may not point more than `maxSlipDeg` from its direction of travel. The
   * excess is removed by a yaw torque (smooth, no snapping); this is what makes a spin impossible.
   */
  private applySlipCap(): void {
    const tuning = this.tuning;
    const velocity = this.body.linvel();
    const speedSq = velocity.x * velocity.x + velocity.z * velocity.z;
    if (speedSq < 4 || this.forwardSpeed() < -1) {
      return; // too slow, or travelling backwards, where slip is meaningless.
    }
    const heading = rotate(this.body.rotation(), FORWARD);
    const vlen = Math.sqrt(speedSq);
    const vx = velocity.x / vlen;
    const vz = velocity.z / vlen;
    const hlen = Math.hypot(heading.x, heading.z) || 1;
    const hx = heading.x / hlen;
    const hz = heading.z / hlen;
    // Signed angle from the travel direction to the heading, about +Y.
    const slip = Math.atan2(vz * hx - vx * hz, clamp(vx * hx + vz * hz, -1, 1));
    const limit = degToRad(tuning.maxSlipDeg);
    const excess = Math.abs(slip) - limit;
    if (excess <= 0) {
      return;
    }
    const change = -Math.sign(slip) * excess * tuning.slipCapRate;
    this.body.applyTorqueImpulse({ x: 0, y: this.yawInertia * change, z: 0 }, false);
  }

  speedMs(): number {
    const velocity = this.body.linvel();
    return Math.hypot(velocity.x, velocity.y, velocity.z);
  }

  speedKmh(): number {
    return this.speedMs() * 3.6;
  }

  position(): Vec3 {
    const t = this.body.translation();
    return { x: t.x, y: t.y, z: t.z };
  }

  /** Unit forward direction in the XZ plane (flattened), for aiming items / AI. */
  forward(): Vec3 {
    const r = this.body.rotation();
    const fx = -2 * (r.w * r.y + r.x * r.z);
    const fz = -1 + 2 * (r.x * r.x + r.y * r.y);
    const length = Math.hypot(fx, fz);
    return length > 1e-4 ? { x: fx / length, y: 0, z: fz / length } : { x: 0, y: 0, z: -1 };
  }

  /**
   * Apply an external impulse (N·s) at the body centre and wake the body — a Combat hit shove.
   * Call it after `update()` and before `world.step()` so it is not cleared by the per-step force
   * reset. The no-spin governor still bounds any rotation it induces.
   */
  applyImpulse(impulse: Vec3): void {
    this.body.applyImpulse({ x: impulse.x, y: impulse.y, z: impulse.z }, true);
  }

  /**
   * Cut tyre grip to `scale` (0.1..1) for `duration` seconds — an oil slick. The strongest cut
   * wins while several overlap. Bounded low so the car slides but the no-spin governor still holds.
   */
  applyGripScale(scale: number, duration: number): void {
    this.gripScale = Math.min(this.gripScale, clamp(scale, 0.1, 1));
    this.gripTimer = Math.max(this.gripTimer, duration);
  }

  /**
   * Grant a nitro boost for `duration` seconds — the nitro pickup item. Raises the speed cap and
   * engine force exactly like the held `input.nitro` flag; a longer boost replaces a shorter one.
   */
  applyBoost(duration: number): void {
    this.boostTimer = Math.max(this.boostTimer, duration);
  }

  /** Set the slipstream strength (0..1) for this step; the host refreshes it every step. */
  setDraft(strength: number): void {
    this.draft = clamp(strength, 0, 1);
  }

  /**
   * Clear controller state that `update()` normally decays. A recycled pooled car must not resume
   * a stale drift / nitrous / governor: `update()` is what decays those timers, and an idle pooled
   * car is not updated — so without this a cop redeployed mid-drift would snap sideways.
   */
  private resetTransientState(): void {
    this.steer = 0;
    this.driftAmount = 0;
    this.driftDir = 0;
    this.rearSlipDeg = 0;
    this.travelYaw = NaN;
    this.driftSpeedRef = 0;
    this.gripScale = 1;
    this.gripTimer = 0;
    this.boostTimer = 0;
    this.slowScale = 1;
    this.slowTimer = 0;
    this.draft = 0;
  }

  /**
   * Enable or disable the body for the cop pool (D124). A disabled body is parked out of the
   * simulation (no collisions, no integration). Enabling clears any leftover motion *and* leftover
   * controller state so a redeployed car starts clean — set the pose with `placeAt` first.
   */
  setEnabled(enabled: boolean): void {
    const wasEnabled = this.body.isEnabled();
    this.body.setEnabled(enabled);
    if (enabled) {
      if (!wasEnabled) {
        this.resetTransientState();
      }
      this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }

  isEnabled(): boolean {
    return this.body.isEnabled();
  }

  /** Teleport the car to a pose and clear its motion — deploying/recycling a pooled cop. */
  placeAt(position: Vec3, yaw = 0): void {
    this.body.setTranslation({ x: position.x, y: position.y, z: position.z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.resetTransientState();
  }

  /**
   * Cap engine force / top speed and add drag for `duration` seconds — the police **speed
   * governor**. `scale` (0..1) is the fraction of full pace left; the strongest cut wins while
   * several overlap, so a player can't be slowed below the configured floor by stacking.
   */
  applySlow(scale: number, duration: number): void {
    this.slowScale = Math.min(this.slowScale, clamp(scale, 0.1, 1));
    this.slowTimer = Math.max(this.slowTimer, duration);
  }

  /** True while a police speed governor is active (HUD/phone). */
  isSlowed(): boolean {
    return this.slowTimer > 0;
  }

  /** True while a nitro boost is active (for the HUD / phone readout). */
  isBoosting(): boolean {
    return this.boostTimer > 0;
  }

  rotation(): { x: number; y: number; z: number; w: number } {
    return this.body.rotation();
  }

  wheelVisual(index: number): WheelVisual {
    const wheel = this.wheels[index];
    return {
      localPosition: {
        x: wheel.connection.x,
        y: wheel.connection.y - wheel.suspensionLength,
        z: wheel.connection.z,
      },
      steering: wheel.steerAngle,
      rotation: wheel.spin,
      inContact: wheel.inContact,
    };
  }

  groundedWheels(): number {
    let count = 0;
    for (const wheel of this.wheels) {
      if (wheel.inContact) {
        count += 1;
      }
    }
    return count;
  }
}

/** Apply `force` at a world point for this step: an impulse of force*dt (step-scoped in Rapier). */
function applyForce(
  body: RAPIER.RigidBody,
  force: Vec3,
  point: Vec3,
  dt: number
): void {
  body.applyImpulseAtPoint(
    { x: force.x * dt, y: force.y * dt, z: force.z * dt },
    point,
    false
  );
}

function rotate(q: { x: number; y: number; z: number; w: number }, v: Vec3): Vec3 {
  const x2 = q.x + q.x;
  const y2 = q.y + q.y;
  const z2 = q.z + q.z;
  const xx = q.x * x2;
  const xy = q.x * y2;
  const xz = q.x * z2;
  const yy = q.y * y2;
  const yz = q.y * z2;
  const zz = q.z * z2;
  const wx = q.w * x2;
  const wy = q.w * y2;
  const wz = q.w * z2;
  return {
    x: v.x * (1 - yy - zz) + v.y * (xy - wz) + v.z * (xz + wy),
    y: v.y * (1 - xx - zz) + v.z * (yz - wx) + v.x * (xy + wz),
    z: v.z * (1 - xx - yy) + v.x * (xz - wy) + v.y * (yz + wx),
  };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function scale(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v.x, v.y, v.z);
  return length > 1e-6 ? { x: v.x / length, y: v.y / length, z: v.z / length } : { x: 0, y: 1, z: 0 };
}

/** Component of `v` lying in the plane whose normal is `n`. */
function projectOnPlane(v: Vec3, n: Vec3): Vec3 {
  const d = v.x * n.x + v.y * n.y + v.z * n.z;
  const projected = { x: v.x - n.x * d, y: v.y - n.y * d, z: v.z - n.z * d };
  return Math.hypot(projected.x, projected.y, projected.z) > 1e-4 ? projected : v;
}

/** Rodrigues rotation of `v` about unit `axis` by `angle` radians. */
function rotateAboutAxis(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const k = cross(axis, v);
  const dot = axis.x * v.x + axis.y * v.y + axis.z * v.z;
  const omc = 1 - cos;
  return {
    x: v.x * cos + k.x * sin + axis.x * dot * omc,
    y: v.y * cos + k.y * sin + axis.y * dot * omc,
    z: v.z * cos + k.z * sin + axis.z * dot * omc,
  };
}

/** Wrap an angle (rad) into (-π, π]. */
function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function degToRad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
