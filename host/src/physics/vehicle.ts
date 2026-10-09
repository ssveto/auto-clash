/**
 * Arcade car on a Rapier rigid body with four raycast wheels, using Rapier's
 * DynamicRayCastVehicleController (suspension, engine, brake, steering, tire friction).
 * Forward is -Z. Reads only a PlayerInput.
 */
import RAPIER from "@dimforge/rapier3d-compat";

import type { PlayerInput } from "../input/player_input";
import { type Vec3, type VehicleTuning } from "./vehicle_tuning";

export interface WheelVisual {
  localPosition: Vec3;
  steering: number;
  rotation: number;
  inContact: boolean;
}

export class Vehicle {
  readonly body: RAPIER.RigidBody;

  private readonly controller: RAPIER.DynamicRayCastVehicleController;
  private readonly tuning: VehicleTuning;
  private readonly front: boolean[] = [];
  private readonly powered: boolean[] = [];
  private readonly connections: Vec3[] = [];
  private steer = 0;

  constructor(world: RAPIER.World, tuning: VehicleTuning, position: Vec3, yaw = 0) {
    this.tuning = tuning;
    const half = tuning.bodySize;
    const description = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
      .setCanSleep(false)
      .setCcdEnabled(true);
    this.body = world.createRigidBody(description);

    const collider = RAPIER.ColliderDesc.cuboid(half.x / 2, half.y / 2, half.z / 2)
      .setMass(tuning.mass)
      .setFriction(0.4);
    world.createCollider(collider, this.body);

    this.controller = world.createVehicleController(this.body);
    this.controller.setIndexForwardAxis = 2; // forward = Z

    const definitions: Array<{ pos: Vec3; front: boolean }> = [
      { pos: tuning.wheelFL, front: true },
      { pos: tuning.wheelFR, front: true },
      { pos: tuning.wheelRL, front: false },
      { pos: tuning.wheelRR, front: false },
    ];
    const down = { x: 0, y: -1, z: 0 };
    const axle = { x: -1, y: 0, z: 0 };

    for (const definition of definitions) {
      this.controller.addWheel(
        definition.pos,
        down,
        axle,
        tuning.suspensionRest,
        tuning.wheelRadius
      );
      const index = this.controller.numWheels() - 1;
      this.controller.setWheelSuspensionStiffness(index, tuning.suspensionStiffness);
      this.controller.setWheelSuspensionCompression(index, tuning.suspensionCompression);
      this.controller.setWheelSuspensionRelaxation(index, tuning.suspensionRelaxation);
      this.controller.setWheelMaxSuspensionTravel(index, tuning.suspensionTravel);
      this.controller.setWheelMaxSuspensionForce(index, tuning.maxSuspensionForce);
      this.controller.setWheelFrictionSlip(index, tuning.frictionSlip);
      this.controller.setWheelSideFrictionStiffness(index, tuning.sideFrictionStiffness);
      this.front.push(definition.front);
      this.powered.push(!definition.front || tuning.allWheelDrive);
      this.connections.push(definition.pos);
    }
  }

  update(dt: number, input: PlayerInput): void {
    const speed = this.speedMs();
    const forward = this.forwardSpeed();
    // Nitro raises the ceiling; when it lapses the car bleeds back to the normal cap.
    const cap = input.nitro ? this.tuning.nitroMaxSpeed : this.tuning.maxSpeed;
    const limit =
      degToRad(this.tuning.maxSteerDeg) *
      clamp(1 - speed / this.tuning.steerSpeedLimit, this.tuning.minSteerFactor, 1);
    const desired = clamp(input.steer, -1, 1) * limit;
    this.steer += (desired - this.steer) * clamp(this.tuning.steerResponse * dt, 0, 1);

    for (let i = 0; i < this.front.length; i += 1) {
      const isFront = this.front[i];
      // Steering angle sign is inverted with our -Z forward (see engine comment above).
      this.controller.setWheelSteering(i, isFront ? -this.steer : 0);

      // Handbrake drops the rear tires' grip so the back steps out — the arcade "drift".
      const drifting = input.handbrake && !isFront;
      const grip = drifting ? this.tuning.handbrakeFrictionScale : 1;
      this.controller.setWheelFrictionSlip(i, this.tuning.frictionSlip * grip);
      this.controller.setWheelSideFrictionStiffness(
        i,
        this.tuning.sideFrictionStiffness * grip
      );

      let engine = 0;
      let brake = 0;
      // Rapier's vehicle controller treats the forward axis as +Z; our car's forward is -Z,
      // so throttle drives negative engine force and reverse is positive. Decisions use the
      // *signed* forward speed so reversing doesn't fight the brake (see forwardSpeed()).
      if (input.throttle > 0) {
        if (forward < cap) {
          // Soft limiter: full power until the last ~20% of the range, then taper to the cap.
          const taperWindow = cap * 0.2;
          const taper =
            forward <= cap - taperWindow
              ? 1
              : clamp((cap - forward) / taperWindow, 0, 1);
          engine =
            -this.tuning.engineForce *
            input.throttle *
            (input.nitro ? this.tuning.nitroMultiplier : 1) *
            taper;
        } else {
          // Over the cap (e.g. just after nitro released): bleed back proportionally.
          brake = this.tuning.brakeForce * clamp((forward - cap) / (cap * 0.15), 0, 1);
        }
      } else if (input.brake > 0) {
        if (forward > this.tuning.reverseThreshold) {
          brake = this.tuning.brakeForce * input.brake;
        } else if (forward > -this.tuning.reverseMaxSpeed) {
          engine = this.tuning.reverseForce * input.brake;
        }
      } else if (!input.handbrake) {
        // Coasting: gentle rolling resistance so releasing the throttle slows the car.
        brake = this.tuning.coastBrake;
      }
      if (!this.powered[i]) {
        engine = 0;
      }
      if (input.handbrake && !isFront) {
        brake = Math.max(brake, this.tuning.handbrakeForce);
      }
      this.controller.setWheelEngineForce(i, engine);
      this.controller.setWheelBrake(i, brake);
    }

    this.controller.updateVehicle(dt);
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
    const connection = this.connections[index];
    const suspension = this.controller.wheelSuspensionLength(index) ?? this.tuning.suspensionRest;
    return {
      localPosition: { x: connection.x, y: connection.y - suspension, z: connection.z },
      steering: this.controller.wheelSteering(index) ?? 0,
      rotation: this.controller.wheelRotation(index) ?? 0,
      inContact: this.controller.wheelIsInContact(index),
    };
  }

  groundedWheels(): number {
    let count = 0;
    for (let i = 0; i < this.front.length; i += 1) {
      if (this.controller.wheelIsInContact(i)) {
        count += 1;
      }
    }
    return count;
  }
}

function degToRad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
