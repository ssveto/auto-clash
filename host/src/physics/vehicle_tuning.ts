/** All handling numbers in one place. Host-tuned (Phase C); the archived Godot project carried a
 *  parallel `VehicleTuning`, but the host is now the primary target and these have diverged. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface VehicleTuning {
  mass: number;
  bodySize: Vec3;
  wheelRadius: number;
  wheelWidth: number;
  wheelFL: Vec3;
  wheelFR: Vec3;
  wheelRL: Vec3;
  wheelRR: Vec3;
  allWheelDrive: boolean;

  suspensionRest: number;
  suspensionStiffness: number;
  suspensionCompression: number;
  suspensionRelaxation: number;
  suspensionTravel: number;
  maxSuspensionForce: number;
  frictionSlip: number;
  sideFrictionStiffness: number;

  engineForce: number;
  reverseForce: number;
  brakeForce: number;
  handbrakeForce: number;
  /** Rear grip multiplier while the handbrake is held (lower = more slide/drift). */
  handbrakeFrictionScale: number;
  /** Gentle braking applied to all wheels when coasting (no throttle, no brake). */
  coastBrake: number;
  nitroMultiplier: number;
  maxSpeed: number;
  /** Top speed while nitro is held (m/s). */
  nitroMaxSpeed: number;
  /** Top speed while reversing (m/s). */
  reverseMaxSpeed: number;
  /** Forward speed below which holding brake engages reverse. */
  reverseThreshold: number;

  maxSteerDeg: number;
  steerResponse: number;
  steerSpeedLimit: number;
  minSteerFactor: number;
}

export function defaultTuning(): VehicleTuning {
  return {
    mass: 1200,
    bodySize: { x: 1.9, y: 0.55, z: 4.5 },
    wheelRadius: 0.34,
    wheelWidth: 0.25,
    wheelFL: { x: -0.85, y: -0.1, z: -1.35 },
    wheelFR: { x: 0.85, y: -0.1, z: -1.35 },
    wheelRL: { x: -0.85, y: -0.1, z: 1.35 },
    wheelRR: { x: 0.85, y: -0.1, z: 1.35 },
    allWheelDrive: false,

    suspensionRest: 0.45,
    suspensionStiffness: 35,
    suspensionCompression: 0.5,
    suspensionRelaxation: 0.9,
    suspensionTravel: 0.3,
    maxSuspensionForce: 60000,
    frictionSlip: 2.6,
    sideFrictionStiffness: 1.0,

    engineForce: 3600,
    reverseForce: 2200,
    brakeForce: 90,
    handbrakeForce: 60,
    handbrakeFrictionScale: 0.4,
    coastBrake: 6,
    nitroMultiplier: 1.6,
    maxSpeed: 39,
    nitroMaxSpeed: 46,
    reverseMaxSpeed: 12,
    reverseThreshold: 0.5,

    maxSteerDeg: 32,
    steerResponse: 8,
    steerSpeedLimit: 35,
    minSteerFactor: 0.35,
  };
}
