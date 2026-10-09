/** All handling numbers in one place. Host-tuned (Phase C); the archived Godot project carried a
 *  parallel `VehicleTuning`, but the host is now the primary target and these have diverged.
 *  SI units: mass kg, distances m, forces N, spring N/m, damper N·s/m, power W, speed m/s. */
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
  /** Centre of mass below the body origin (m). A low COM is what keeps the car planted. */
  centerOfMassOffset: number;

  suspensionRest: number;
  suspensionStiffness: number;
  suspensionDamping: number;
  suspensionTravel: number;
  maxSuspensionForce: number;

  /** Lateral friction coefficient per axle (1.0 ≈ a slick tyre's worth of grip). */
  gripFront: number;
  gripRear: number;
  /** Slip angle (degrees) at which lateral grip peaks. */
  peakSlipDeg: number;

  /** Traction-limited engine force (N) at low speed. */
  engineForce: number;
  /** Engine power (W); above the traction limit the force falls as power/v, which caps top speed. */
  enginePower: number;
  /** Force while reversing (N). */
  reverseForce: number;
  /** Total service-brake force (N); set above the grip limit so braking always saturates friction. */
  brakeForce: number;
  /** Rear-wheel handbrake force (N). */
  handbrakeForce: number;
  /** Fraction of each wheel's grip held back for steering while input is applied (0..1). Applies to
   *  both drive and brake: too much longitudinal demand while cornering is what spins the car. */
  steerFrictionReserve: number;
  /** Yaw-rate damping (N·m·s/rad) — an arcade stability net that catches slides. */
  yawDamping: number;
  /** Hard cap (degrees) on how far the chassis may point from its direction of travel. */
  maxSlipDeg: number;
  /** Fraction of the over-cap slip removed per step by the spin governor (0..1). */
  slipClampFactor: number;
  /** Absolute yaw-rate ceiling (rad/s) enforced by the spin governor. */
  yawRateLimit: number;
  /** How much full throttle tightens the slip cap (0..1): pressing the gas straightens a drift out. */
  throttleStraighten: number;
  /** Maximum degrees the spin governor may rotate the chassis in one step (keeps it from snapping). */
  maxSlipCorrectionDeg: number;
  /** Rear grip multiplier while the handbrake is held (lower = more slide/drift). */
  handbrakeGripScale: number;
  /** Rear lateral grip multiplier while braking *and* steering (brake-induced drift). */
  brakeDriftGripScale: number;
  /** Chassis slip (degrees) past which rear grip is progressively restored so a drift can't spin. */
  driftMaxSlipDeg: number;
  /** Degrees of slip (beyond `driftMaxSlipDeg`) over which grip is fully restored. */
  driftRecoveryRangeDeg: number;
  /** Constant rolling resistance (N), always opposing motion (0 = pure coasting). */
  rollingResistance: number;
  /** Quadratic aero drag (N per (m/s)²). 0 = coast without slowing; top speed is capped by the
   *  speed limiter instead. */
  dragCoefficient: number;
  /** Speed-limiter gain (1/s): above the top-speed cap, force = mass · gain · overspeed. */
  speedLimiterGain: number;
  nitroMultiplier: number;

  maxSpeed: number;
  /** Reference top speed with nitro held (m/s); the force scale actually sets it. */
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
    centerOfMassOffset: -0.33,

    suspensionRest: 0.45,
    suspensionStiffness: 30000,
    suspensionDamping: 3400,
    suspensionTravel: 0.32,
    maxSuspensionForce: 60000,

    gripFront: 1.55,
    gripRear: 1.55,
    peakSlipDeg: 9,

    engineForce: 9000,
    enginePower: 300000,
    reverseForce: 4500,
    brakeForce: 24000,
    handbrakeForce: 6000,
    steerFrictionReserve: 0.5,
    yawDamping: 1100,
    maxSlipDeg: 40,
    slipClampFactor: 0.6,
    yawRateLimit: 3.0,
    throttleStraighten: 0.75,
    maxSlipCorrectionDeg: 8,
    handbrakeGripScale: 0.45,
    brakeDriftGripScale: 0.6,
    driftMaxSlipDeg: 42,
    driftRecoveryRangeDeg: 20,
    rollingResistance: 0,
    dragCoefficient: 0,
    speedLimiterGain: 1.0,
    nitroMultiplier: 1.5,

    maxSpeed: 47,
    nitroMaxSpeed: 54,
    reverseMaxSpeed: 9,
    reverseThreshold: 0.5,

    maxSteerDeg: 32,
    steerResponse: 8,
    steerSpeedLimit: 40,
    minSteerFactor: 0.3,
  };
}
