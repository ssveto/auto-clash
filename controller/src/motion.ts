/**
 * Tilt steering. Requires a secure context (HTTPS/wss). iOS also needs
 * DeviceOrientationEvent.requestPermission() from a user gesture.
 *
 * Raw gamma/beta are zeroed by calibrate(), then mapped to a single steering axis based on
 * the current screen orientation (landscape rotates which physical axis tilts "left/right").
 */

/** Feel knobs for tilt steering. Tunable at runtime via the `?tune=1` panel (`tune.ts`). */
export interface TiltTuning {
  /** Tilt (deg) needed to reach the top of the input range — higher = less sensitive. */
  maxTiltDeg: number;
  /** Output ceiling: the most steering a full tilt commands (fraction of full lock). */
  steerGain: number;
  /** Ignore tilt below this (fraction of full range) — higher = steadier centre. */
  deadzone: number;
  /** Low-pass rate; higher = snappier, lower = calmer/laggier. */
  smoothing: number;
  /** Response curve exponent; 1 = linear, higher = softer near centre, sharper at the extremes. */
  curveExponent: number;
}

/** D119 defaults (calmed from the initial 25° / 12 / no ceiling). */
export const DEFAULT_TILT_TUNING: TiltTuning = {
  maxTiltDeg: 30,
  steerGain: 0.9,
  deadzone: 0.04,
  smoothing: 9,
  curveExponent: 1.5,
};

/**
 * Safe range for every knob, shared by the `?tune=1` sliders (`tune.ts`), the persisted values and
 * anything pushed over the wire (the Driving Lab's `tilt` event). Anything outside is clamped, and
 * non-finite values are ignored: a `0` max-tilt divides by zero (full lock forever) and a `NaN`
 * makes every input frame non-finite, which the relay rejects — a dead controller.
 */
export const TILT_RANGES: Record<keyof TiltTuning, { min: number; max: number }> = {
  maxTiltDeg: { min: 15, max: 60 },
  steerGain: { min: 0.3, max: 1 },
  deadzone: { min: 0, max: 0.15 },
  smoothing: { min: 2, max: 20 },
  curveExponent: { min: 1, max: 2.5 },
};

export class MotionController {
  steer = 0;
  available = false;
  calibrated = false;

  /** Live tilt feel; overwritten by `setTuning`/`setKnob` (the `?tune=1` panel and storage). */
  readonly tuning: TiltTuning = { ...DEFAULT_TILT_TUNING };

  private gamma = 0;
  private beta = 0;
  private zeroGamma = 0;
  private zeroBeta = 0;

  async requestPermission(): Promise<boolean> {
    const doe = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<"granted" | "denied">;
    };
    if (typeof doe?.requestPermission === "function") {
      const result = await doe.requestPermission();
      if (result !== "granted") {
        return false;
      }
    }
    window.addEventListener("deviceorientation", this.handleOrientation, true);
    this.available = true;
    return true;
  }

  calibrate(): void {
    this.zeroGamma = this.gamma;
    this.zeroBeta = this.beta;
    this.calibrated = true;
  }

  /**
   * Merge a partial set of feel knobs (used by the tuning panel, persisted values, and the
   * Driving Lab's `tilt` event over the wire). Unknown keys are ignored and every value is
   * range-clamped: this is the single choke point for untrusted tuning input, so a bad value can
   * never freeze or NaN the steering.
   */
  setTuning(partial: Partial<TiltTuning>): void {
    for (const key of Object.keys(TILT_RANGES) as Array<keyof TiltTuning>) {
      const value = partial[key];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        continue;
      }
      const range = TILT_RANGES[key];
      this.tuning[key] = clamp(value, range.min, range.max);
    }
  }

  /** Set one feel knob by name, clamped to its safe range. */
  setKnob(key: keyof TiltTuning, value: number): void {
    const range = TILT_RANGES[key];
    if (range === undefined || !Number.isFinite(value)) {
      return;
    }
    this.tuning[key] = clamp(value, range.min, range.max);
  }

  /** A copy of the current feel knobs. */
  getTuning(): TiltTuning {
    return { ...this.tuning };
  }

  update(dt: number): void {
    if (!this.available) {
      this.steer = 0;
      return;
    }
    const deltaGamma = this.gamma - this.zeroGamma;
    const deltaBeta = this.beta - this.zeroBeta;
    const angle = typeof screen.orientation?.angle === "number" ? screen.orientation.angle : 0;

    let tilt: number;
    switch (angle) {
      case 90:
        tilt = deltaBeta;
        break;
      case 180:
        tilt = -deltaGamma;
        break;
      case 270:
        tilt = -deltaBeta;
        break;
      default:
        tilt = deltaGamma;
        break;
    }

    let value = clamp(tilt / this.tuning.maxTiltDeg, -1, 1);
    value = applyDeadzone(value, this.tuning.deadzone);
    value =
      Math.sign(value) * Math.pow(Math.abs(value), this.tuning.curveExponent) * this.tuning.steerGain;
    const factor = clamp(dt * this.tuning.smoothing, 0, 1);
    this.steer += (value - this.steer) * factor;
  }

  private handleOrientation = (event: DeviceOrientationEvent): void => {
    this.gamma = event.gamma ?? 0;
    this.beta = event.beta ?? 0;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function applyDeadzone(value: number, deadzone: number): number {
  if (Math.abs(value) <= deadzone) {
    return 0;
  }
  const sign = Math.sign(value);
  return sign * ((Math.abs(value) - deadzone) / (1 - deadzone));
}
