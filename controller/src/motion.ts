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
   * Inject a raw device orientation (degrees). Production calls this from the
   * `deviceorientation` event; the dev sandbox (`host/dev/sandbox.ts`) calls it to feed a
   * synthetic "mouse tilt" through the same curve the phone uses.
   */
  setOrientation(gamma: number, beta: number): void {
    this.gamma = gamma;
    this.beta = beta;
  }

  /** Merge a partial set of feel knobs (used by the tuning panel + persisted values). */
  setTuning(partial: Partial<TiltTuning>): void {
    Object.assign(this.tuning, partial);
  }

  /** Set one feel knob by name. */
  setKnob(key: keyof TiltTuning, value: number): void {
    this.tuning[key] = value;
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
    this.setOrientation(event.gamma ?? 0, event.beta ?? 0);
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
