/** All handling numbers in one place. Host-tuned (Phase C); an earlier archived engine carried a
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
  /** Yaw-rate damping (N·m·s/rad) — an arcade stability net outside a drift. */
  yawDamping: number;
  /** Multiplier on the yaw inertia derived from `bodySize`. A car scaled down by `CAR_SCALE` uses
   *  `1/CAR_SCALE` so that, at the same speeds, the yaw response to tyre forces matches the
   *  reference car: the yaw moment from the tyres scales with size while the geometric inertia
   *  scales with size². */
  yawInertiaScale: number;
  /** Soft cap (degrees) on how far the chassis may point from its direction of travel. */
  maxSlipDeg: number;
  /** Rate (1/s) at which slip beyond `maxSlipDeg` is removed by a yaw torque. */
  slipCapRate: number;
  /** Rear lateral grip multiplier at full drift (0.3 = low friction, the car slides). */
  driftGripScale: number;
  /** Rear slip (degrees) above which grip starts to climb back, so a slide settles, not spins. */
  driftRecoverDeg: number;
  /** Degrees of slip beyond `driftRecoverDeg` over which rear grip is fully restored. */
  driftRecoverRangeDeg: number;
  /** Minimum speed (m/s) for a drift to start (40 km/h). */
  driftMinSpeed: number;
  /** Rear slip angle (degrees) past which the tyres are past their grip peak and the car breaks loose. */
  driftEntrySlipDeg: number;
  /** Rear slip angle (degrees) below which an active drift regrips (lower than entry: no chatter). */
  driftExitSlipDeg: number;
  /** Steering magnitude (0..1) required, with braking, to start a drift. */
  driftBrakeSteer: number;
  /** Time (s) for a drift to fade fully in or out after steering changes. */
  driftFadeSeconds: number;
  /** Steering magnitude (0..1) below which an active drift ends (lets go of the wheel). */
  driftSteerDeadzone: number;
  /** Slide angle (degrees) a drift holds with the wheel centred. */
  driftHoldDeg: number;
  /** Extra slide angle (degrees) at full steer into the slide; steering away takes this much off. */
  driftSteerSlipDeg: number;
  /** Gain (1/s) from slide-angle error to the nose's yaw rate correction. */
  driftSlipGain: number;
  /** Responsiveness (1/s) with which the nose's yaw rate approaches the wanted yaw rate. */
  driftYawGain: number;
  /** Gain (1/s) pulling a drifting car back toward its entry speed (cancels sideways-tyre drag). */
  driftSpeedAssistGain: number;
  /** Largest forward force (N) the drift speed assist may apply. */
  driftSpeedAssistMaxForce: number;
  /** Constant rolling resistance (N), always opposing motion. Together with drag this makes lifting
   *  the throttle slow the car; 0 = pure coasting. */
  rollingResistance: number;
  /** Quadratic aero drag (N per (m/s)²). Together with `rollingResistance` this is the coast-down;
   *  the speed limiter still holds the top-speed cap. */
  dragCoefficient: number;
  /** Speed-limiter gain (1/s): above the top-speed cap, force = mass · gain · overspeed. */
  speedLimiterGain: number;
  /** Extra top speed (m/s) while drafting — enough to slingshot past a car ahead. */
  draftCapBonus: number;
  /** Forward force (N) at full draft strength, on top of the reduced drag. */
  draftForce: number;
  nitroMultiplier: number;

  maxSpeed: number;
  /** Reference top speed with nitro held (m/s); the force scale actually sets it. */
  nitroMaxSpeed: number;
  /** Top speed while reversing (m/s). */
  reverseMaxSpeed: number;
  /** Forward speed below which holding brake engages reverse. */
  reverseThreshold: number;

  /** Steering lock (degrees) at low speed. */
  maxSteerDeg: number;
  steerResponse: number;
  /** Lateral acceleration (g) the steering lock and the yaw grip limit are sized to. */
  maxLateralG: number;
  /** Fraction (0..1) by which full braking lowers the yaw grip limit: braking makes the car heavier. */
  brakeYawCut: number;
  /** Floor (degrees) on the speed-dependent steering lock, so the car can still turn at very high speed. */
  steerMinDeg: number;
}

/**
 * Uniform size multiplier for the car. The numbers below are the reference car at 1.0
 * (real-car-sized: 1.9 m wide, 4.5 m long). The geometric dimensions, the suspension
 * (stiffness ∝ 1/s and damping ∝ 1/√s, so ride height and body roll stay proportional) and the
 * inertia-coupled yaw terms (`yawInertiaScale` 1/s and `yawDamping` ∝ s, so the yaw response to
 * tyre forces and the stability net feel the same) all scale with it — see D098. Mass, engine/brake
 * forces, grip and speeds are unchanged, so the car drives identically, just smaller. Halving the
 * size keeps the wheelbase/steering self-consistency and, because grip acceleration is
 * mass-independent, the cornering envelope is unchanged.
 */
export const CAR_SCALE = 0.5;

export function defaultTuning(): VehicleTuning {
  const s = CAR_SCALE;
  return {
    mass: 1200,
    bodySize: { x: 1.9 * s, y: 0.55 * s, z: 4.5 * s },
    wheelRadius: 0.34 * s,
    wheelWidth: 0.25 * s,
    wheelFL: { x: -0.85 * s, y: -0.1 * s, z: -1.35 * s },
    wheelFR: { x: 0.85 * s, y: -0.1 * s, z: -1.35 * s },
    wheelRL: { x: -0.85 * s, y: -0.1 * s, z: 1.35 * s },
    wheelRR: { x: 0.85 * s, y: -0.1 * s, z: 1.35 * s },
    allWheelDrive: false,
    centerOfMassOffset: -0.45 * s,

    suspensionRest: 0.45 * s,
    suspensionStiffness: 30000 / s,
    suspensionDamping: 3400 / Math.sqrt(s),
    suspensionTravel: 0.32 * s,
    maxSuspensionForce: 60000,

    gripFront: 1.9,
    gripRear: 1.9,
    peakSlipDeg: 9,

    engineForce: 9000,
    enginePower: 300000,
    reverseForce: 4500,
    brakeForce: 24000,
    handbrakeForce: 6000,
    steerFrictionReserve: 0.4,
    yawDamping: 1100 * s,
    yawInertiaScale: 1 / s,
    maxSlipDeg: 60,
    slipCapRate: 15,
    driftGripScale: 0.3,
    driftRecoverDeg: 40,
    driftRecoverRangeDeg: 15,
    driftMinSpeed: 40 / 3.6,
    driftEntrySlipDeg: 9,
    driftExitSlipDeg: 4,
    driftBrakeSteer: 0.5,
    driftFadeSeconds: 0.2,
    driftSteerDeadzone: 0.2,
    driftHoldDeg: 25,
    driftSteerSlipDeg: 10,
    driftSlipGain: 3,
    driftYawGain: 8,
    driftSpeedAssistGain: 9,
    driftSpeedAssistMaxForce: 12000,
    rollingResistance: 550,
    dragCoefficient: 2.6,
    speedLimiterGain: 1.0,
    draftCapBonus: 3,
    draftForce: 3500,
    nitroMultiplier: 1.5,

    maxSpeed: 39,
    nitroMaxSpeed: 46,
    reverseMaxSpeed: 9,
    reverseThreshold: 0.5,

    maxSteerDeg: 32,
    steerResponse: 16,
    maxLateralG: 1.9,
    brakeYawCut: 0.15,
    steerMinDeg: 8,
  };
}
