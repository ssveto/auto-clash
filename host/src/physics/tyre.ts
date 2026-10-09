/**
 * Simplified tyre model for the arcade-sim car. Pure functions (no Rapier/three) so the handling
 * shape is unit-testable in Node. Rapier's built-in vehicle controller exposes only a scalar
 * `frictionSlip`, which is what made the car feel floaty; this adds a proper slip curve plus a
 * friction circle so longitudinal and lateral grip share the same budget.
 */

/**
 * Lateral (cornering) force, in newtons, opposing the given slip angle (radians).
 *
 * Rises smoothly to the friction limit at `peakSlip` and then holds it — deliberately forgiving
 * (no post-peak falloff), which makes the car catchable and gives an "arcade-sim" feel: grip until
 * the limit, then a predictable slide rather than a snap.
 */
export function lateralForce(
  mu: number,
  normalLoad: number,
  slipAngle: number,
  peakSlip: number
): number {
  if (normalLoad <= 0 || mu <= 0) {
    return 0;
  }
  const limit = mu * normalLoad;
  const shape = Math.sin((Math.min(Math.abs(slipAngle) / peakSlip, 1) * Math.PI) / 2);
  return -Math.sign(slipAngle) * limit * shape;
}

/**
 * Clamp a desired longitudinal force to whatever friction budget the friction circle has left
 * after the lateral demand — so hard cornering reduces drive/brake authority, and vice versa.
 */
export function clampLongitudinal(
  longitudinal: number,
  lateral: number,
  mu: number,
  normalLoad: number
): number {
  const limit = mu * normalLoad;
  const used = Math.min(Math.abs(lateral), limit);
  const remaining = Math.sqrt(Math.max(0, limit * limit - used * used));
  return Math.min(remaining, Math.max(-remaining, longitudinal));
}
