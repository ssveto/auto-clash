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
const FORWARD = { x: 0, y: 0, z: -1 };

export class Vehicle {
  readonly body: RAPIER.RigidBody;

  private readonly world: RAPIER.World;
  private readonly tuning: VehicleTuning;
  private readonly wheels: Wheel[] = [];
  private readonly ray: RAPIER.Ray;
  private steer = 0;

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
    const iy = (m / 12) * (half.x * half.x + half.z * half.z);
    const iz = (m / 12) * (half.x * half.x + half.y * half.y);
    this.body.setAdditionalMassProperties(
      m,
      { x: 0, y: tuning.centerOfMassOffset, z: 0 },
      { x: ix, y: iy, z: iz },
      { x: 0, y: 0, z: 0, w: 1 },
      true
    );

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

    const rotation = body.rotation();
    const position = body.translation();
    const up = rotate(rotation, UP);
    const forward = rotate(rotation, FORWARD);
    const down = { x: -up.x, y: -up.y, z: -up.z };

    this.updateSteering(dt, input, this.speedMs());

    // Longitudinal demand from the *signed* forward speed so reversing never fights the brake
    // (D056). Brake while still moving the other way; once stopped, accept the new direction.
    const signed = this.forwardSpeed();
    const cap = input.nitro ? tuning.nitroMaxSpeed : tuning.maxSpeed;
    let drive = 0; // newtons along the car's forward axis
    let brake = 0; // newtons opposing motion
    if (input.throttle > 0) {
      if (signed < -tuning.reverseThreshold) {
        brake = tuning.brakeForce * input.throttle;
      } else if (signed < cap) {
        // Cut the engine at the cap so top speed is held by the limiter, not by drag (which would
        // slow the car whenever you release the throttle).
        const scale = input.nitro ? tuning.nitroMultiplier : 1;
        const powerLimited = (tuning.enginePower * scale) / Math.max(Math.abs(signed), 5);
        drive = Math.min(tuning.engineForce * scale, powerLimited) * input.throttle;
      }
    } else if (input.brake > 0) {
      if (signed > tuning.reverseThreshold) {
        brake = tuning.brakeForce * input.brake;
      } else if (signed > -tuning.reverseMaxSpeed) {
        drive = -tuning.reverseForce * input.brake;
      }
    }

    const handbrake = input.handbrake;
    const throttle = clamp(input.throttle, 0, 1);
    const steerAmount = Math.abs(clamp(input.steer, -1, 1));
    // Brake-induced drift: braking while turning cuts rear lateral grip so the back steps out. Gated
    // on speed so a low-speed stop doesn't fishtail, and cancelled by throttle — pressing the gas
    // hooks the rear up and ends the drift.
    const speedGate = clamp((this.speedMs() - 3) / 5, 0, 1);
    const brakeDrift = clamp(input.brake, 0, 1) * steerAmount * speedGate * (1 - throttle);
    // Grip recovery: once the chassis slip passes `driftMaxSlipDeg`, blend rear grip back to full so
    // a drift settles instead of spinning out.
    const chassisSlipDeg = this.chassisSlipDeg();
    const recovery = clamp(
      (chassisSlipDeg - tuning.driftMaxSlipDeg) / tuning.driftRecoveryRangeDeg,
      0,
      1
    );
    const wheelCount = this.wheels.length;
    const poweredCount = this.wheels.reduce((n, wheel) => n + (wheel.powered ? 1 : 0), 0) || 1;
    const rearCount = this.wheels.reduce((n, wheel) => n + (wheel.front ? 0 : 1), 0) || 1;
    const peakSlip = degToRad(tuning.peakSlipDeg);
    const maxToi =
      tuning.suspensionRest + tuning.suspensionTravel + tuning.wheelRadius + 0.1;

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

      let mu = wheel.front ? tuning.gripFront : tuning.gripRear;
      if (!wheel.front) {
        let scale = 1;
        if (handbrake) {
          scale *= tuning.handbrakeGripScale;
        }
        if (brakeDrift > 0) {
          scale *= 1 - (1 - tuning.brakeDriftGripScale) * brakeDrift;
        }
        scale += (1 - scale) * recovery;
        mu *= scale;
      }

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

    // Arcade stability net: damp yaw rate so a slide settles instead of spinning out. Weaker while
    // the handbrake is pulled so a deliberate drift is still possible.
    const yawRate = body.angvel().y;
    if (yawRate !== 0) {
      // Escape the slide harder once past the drift limit so a drift can't become a spin.
      const base = handbrake ? tuning.yawDamping * 0.15 : tuning.yawDamping;
      const damping = base * (1 + 4 * recovery);
      body.applyTorqueImpulse({ x: 0, y: -yawRate * damping * dt, z: 0 }, false);
    }

    // Hard anti-spin governor: the chassis can never point more than `maxSlipDeg` away from its
    // direction of travel. This is the guarantee; the damping/recovery above are just feel.
    this.applySlipGovernor(throttle);

    // Coasting resistance + top-speed limiter, applied at the centre of mass (no torque). Drag is 0
    // by default, so the car keeps rolling when you release the throttle; the limiter only resists
    // *above* the cap, which holds top speed and bleeds nitro overspeed back.
    const velocity = body.linvel();
    const horizontal = Math.hypot(velocity.x, velocity.z);
    if (horizontal > 0.05) {
      let magnitude = tuning.rollingResistance + tuning.dragCoefficient * horizontal * horizontal;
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
    const limit =
      degToRad(tuning.maxSteerDeg) *
      clamp(1 - speed / tuning.steerSpeedLimit, tuning.minSteerFactor, 1);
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

  /** Angle (degrees) between the car's heading and its actual travel direction. */
  private chassisSlipDeg(): number {
    const velocity = this.body.linvel();
    const speed = Math.hypot(velocity.x, velocity.z);
    if (speed < 2) {
      return 0;
    }
    const heading = rotate(this.body.rotation(), FORWARD);
    const flat = Math.hypot(heading.x, heading.z);
    const dot = (heading.x * velocity.x + heading.z * velocity.z) / (flat * speed);
    return (Math.acos(clamp(dot, -1, 1)) * 180) / Math.PI;
  }

  /**
   * Spin governor: if the chassis is pointing more than `maxSlipDeg` from its direction of travel,
   * rotate it back toward that direction and cap the yaw rate. This makes a full spin impossible —
   * the car can still slide (drift), but its nose can never run away from where it is really going.
   */
  private applySlipGovernor(throttle: number): void {
    const tuning = this.tuning;
    const velocity = this.body.linvel();
    const speedSq = velocity.x * velocity.x + velocity.z * velocity.z;
    if (speedSq < 4 || this.forwardSpeed() < -1) {
      return; // too slow, or travelling backwards, where slip is meaningless.
    }
    const rotation = this.body.rotation();
    const heading = rotate(rotation, FORWARD);
    const vlen = Math.sqrt(speedSq);
    const vx = velocity.x / vlen;
    const vz = velocity.z / vlen;
    const hlen = Math.hypot(heading.x, heading.z) || 1;
    const hx = heading.x / hlen;
    const hz = heading.z / hlen;
    // Signed angle from the travel direction to the heading, about +Y.
    const slip = Math.atan2(vz * hx - vx * hz, clamp(vx * hx + vz * hz, -1, 1));
    // Throttle tightens the cap so pressing the gas straightens the car out of a drift.
    const limit = degToRad(tuning.maxSlipDeg * (1 - tuning.throttleStraighten * throttle));
    if (Math.abs(slip) <= limit) {
      return;
    }
    const excess = slip - Math.sign(slip) * limit;
    const maxCorrection = degToRad(tuning.maxSlipCorrectionDeg);
    const correction = clamp(
      -excess * clamp(tuning.slipClampFactor, 0, 1),
      -maxCorrection,
      maxCorrection
    );
    const half = correction / 2;
    const delta = { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
    this.body.setRotation(multiply(delta, rotation), true);
    const ang = this.body.angvel();
    if (Math.abs(ang.y) > tuning.yawRateLimit) {
      this.body.setAngvel(
        { x: ang.x, y: Math.sign(ang.y) * tuning.yawRateLimit, z: ang.z },
        true
      );
    }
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

type Quat = { x: number; y: number; z: number; w: number };

/** Hamilton product `a * b` (apply `b` first, then `a`). */
function multiply(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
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

function degToRad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
