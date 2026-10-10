/**
 * Arc-length projection of a car onto a track centreline. Used for the HUD gap-to-leader estimate,
 * slipstream proximity and hazard spawn distance. Pure (no three/Rapier), so it is Node-tested
 * (`host/test/track_position.test.ts`).
 */

export interface TrackProjection {
  /** Nearest point on the centreline (world XZ). */
  x: number;
  z: number;
  /** Distance (m) from the start of the path to that point. */
  distance: number;
  /** Segment index the point falls on. */
  index: number;
  /** Parameter along that segment (0..1). */
  t: number;
}

/** Total length (m) of the centreline. */
export function trackLength(
  points: Array<{ x: number; z: number }>,
  closed: boolean
): number {
  const n = points.length;
  if (n < 2) return 0;
  const segments = closed ? n : n - 1;
  let total = 0;
  for (let i = 0; i < segments; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % n];
    total += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return total;
}

/** Project a world XZ point onto the centreline, returning the nearest point + its arc distance. */
export function projectToTrack(
  points: Array<{ x: number; z: number }>,
  closed: boolean,
  x: number,
  z: number
): TrackProjection | null {
  const n = points.length;
  if (n < 2) return null;
  const segments = closed ? n : n - 1;
  let best: TrackProjection | null = null;
  let bestDistSq = Infinity;
  let cumulative = 0;
  for (let i = 0; i < segments; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    let t = lenSq > 0 ? ((x - a.x) * dx + (z - a.z) * dz) / lenSq : 0;
    t = Math.max(0, Math.min(1, t));
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const distSq = (px - x) ** 2 + (pz - z) ** 2;
    const len = Math.sqrt(lenSq);
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = { x: px, z: pz, distance: cumulative + len * t, index: i, t };
    }
    cumulative += len;
  }
  return best;
}

/**
 * Estimate each car's gap to the leader in seconds from its race distance along the track
 * (leader distance − car distance, over a reference speed). Index 0 of the result is the leader.
 * Negative ties (cars level) read 0.
 */
export function gapSeconds(distances: number[], referenceSpeedMs: number): number[] {
  const leader = Math.max(...distances);
  const speed = Math.max(1, referenceSpeedMs);
  return distances.map((distance) => Math.max(0, (leader - distance) / speed));
}
