/**
 * Tilt steering. Requires a secure context (HTTPS/wss). iOS also needs
 * DeviceOrientationEvent.requestPermission() from a user gesture.
 *
 * Raw gamma/beta are zeroed by calibrate(), then mapped to a single steering axis based on
 * the current screen orientation (landscape rotates which physical axis tilts "left/right").
 */
export class MotionController {
  steer = 0;
  available = false;
  calibrated = false;

  private gamma = 0;
  private beta = 0;
  private zeroGamma = 0;
  private zeroBeta = 0;
  // Feel knobs: `maxTiltDeg` = tilt (deg) for full lock (higher = less sensitive), `steerGain`
  // = output ceiling (fraction of full lock a max tilt commands), `smoothing` = low-pass rate
  // (higher = snappier). Kept a touch calmer than the keyboard's binary full-lock (D119).
  private maxTiltDeg = 30;
  private steerGain = 0.9;
  private deadzone = 0.04;
  private smoothing = 9;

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

    let value = clamp(tilt / this.maxTiltDeg, -1, 1);
    value = applyDeadzone(value, this.deadzone);
    value = Math.sign(value) * Math.pow(Math.abs(value), 1.5) * this.steerGain;
    const factor = clamp(dt * this.smoothing, 0, 1);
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
