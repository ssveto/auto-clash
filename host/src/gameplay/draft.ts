/**
 * Slipstream / draft: a car tucked closely behind another in the same direction gets a small
 * aero benefit, so a chasing pack can stay with — and pass — a leader on the straights. Pure (no
 * three/Rapier) so it is Node-tested (`host/test/draft.test.ts`); the host applies the returned
 * strength to each `Vehicle`.
 */
export interface DraftCar {
  x: number;
  z: number;
  /** Unit forward direction in the XZ plane. */
  forwardX: number;
  forwardZ: number;
}

export interface DraftConfig {
  /** Maximum distance behind a car the draft still works (m). */
  rangeM: number;
  /** Cosine of the half-angle of the cone ahead of the car that counts as "behind them". */
  halfAngleCos: number;
  /** A car must be at least this fast for the draft to build (m/s). */
  minSpeedMs: number;
}

/** Shared read-only default. `draftStrength` runs every physics step, so its default config must
 *  not be rebuilt (and re-`cos`ed) on each call. */
const DEFAULT_DRAFT_CONFIG: Readonly<DraftConfig> = Object.freeze({
  rangeM: 12,
  halfAngleCos: Math.cos((14 * Math.PI) / 180),
  minSpeedMs: 12,
});

/** A fresh copy of the default config (callers may mutate their own). */
export function defaultDraftConfig(): DraftConfig {
  return { ...DEFAULT_DRAFT_CONFIG };
}

/**
 * Draft strength (0..1) per car: 0 when no car is ahead in range, otherwise a ramp up as the gap
 * closes. `speeds` (optional, m/s) gates the effect so a stationary grid does not draft.
 */
export function draftStrength(
  cars: DraftCar[],
  speeds: number[] = [],
  config: DraftConfig = DEFAULT_DRAFT_CONFIG
): number[] {
  const out = new Array<number>(cars.length).fill(0);
  for (let i = 0; i < cars.length; i += 1) {
    const car = cars[i];
    if (speeds[i] !== undefined && speeds[i] < config.minSpeedMs) {
      continue;
    }
    let best = 0;
    for (let j = 0; j < cars.length; j += 1) {
      if (j === i) continue;
      const other = cars[j];
      const dx = other.x - car.x;
      const dz = other.z - car.z;
      const distance = Math.hypot(dx, dz);
      if (distance < 1e-3 || distance > config.rangeM) {
        continue;
      }
      const nx = dx / distance;
      const nz = dz / distance;
      const dot = nx * car.forwardX + nz * car.forwardZ;
      // The other car must be ahead of this one *and* within the cone ahead.
      if (dot <= 0 || dot < config.halfAngleCos) {
        continue;
      }
      // ...and heading roughly the same way (else it is oncoming traffic, not a tow).
      if (car.forwardX * other.forwardX + car.forwardZ * other.forwardZ < 0.5) {
        continue;
      }
      const strength = 1 - distance / config.rangeM;
      if (strength > best) {
        best = strength;
      }
    }
    out[i] = Math.max(0, Math.min(1, best));
  }
  return out;
}
