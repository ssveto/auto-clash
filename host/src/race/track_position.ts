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

/**
 * Stateful, coherence-aware projection for the per-step/per-frame callers. Cars advance along the
 * centreline, so the nearest segment is almost always within a few indices of the previous answer:
 * a windowed search replaces the full O(n) `projectToTrack` scan (see `docs/DECISIONS.md` D135).
 * A jump (respawn, pooled-cop deploy) falls back to the global scan, and the cumulative arc length
 * is precomputed once, so the per-frame `trackLength()` pass disappears too.
 */
export class TrackProjector {
  /** Half-width (segments) of the window searched around the previous index. */
  private static readonly WINDOW_HALF = 6;
  /** Beyond this distance (m) from the hinted segment, the hint is useless: rescan globally. */
  private static readonly JUMP_GUARD_SQ = 60 * 60;

  private readonly cumulative: number[];
  /** Total centreline length (m) — equal to `trackLength(points, closed)`. */
  readonly length: number;

  constructor(
    private readonly points: Array<{ x: number; z: number }>,
    private readonly closed: boolean
  ) {
    const n = points.length;
    const segments = closed ? n : Math.max(0, n - 1);
    this.cumulative = new Array<number>(n).fill(0);
    let total = 0;
    for (let i = 0; i < segments; i += 1) {
      this.cumulative[i] = total;
      const a = points[i];
      const b = points[(i + 1) % n];
      total += Math.hypot(b.x - a.x, b.z - a.z);
    }
    // For an open path the loop stops at n-2, so the last entry needs the total. For a closed
    // path the loop already wrote `cumulative[n-1]` (segment n-1 is the wrap segment) — and
    // overwriting it here would report every projection on that segment a full segment too far.
    if (n > 0 && segments < n) {
      this.cumulative[n - 1] = total;
    }
    this.length = total;
  }

  /**
   * Nearest centreline point to (x, z). Pass the previous result's `index` as `hint` to search only
   * a small window; pass -1 (or omit) for a full scan. Returns null for a degenerate path.
   */
  project(x: number, z: number, hint = -1): TrackProjection | null {
    const n = this.points.length;
    if (n < 2) {
      return null;
    }
    const segments = this.closed ? n : n - 1;
    if (hint < 0 || segments <= 0) {
      return projectToTrack(this.points, this.closed, x, z);
    }

    let best = -1;
    let bestT = 0;
    let bestDistSq = Infinity;
    for (let offset = -TrackProjector.WINDOW_HALF; offset <= TrackProjector.WINDOW_HALF; offset += 1) {
      let i = hint + offset;
      if (this.closed) {
        i = ((i % segments) + segments) % segments;
      } else if (i < 0 || i >= segments) {
        continue;
      }
      const a = this.points[i];
      const b = this.points[(i + 1) % n];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      let t = lenSq > 0 ? ((x - a.x) * dx + (z - a.z) * dz) / lenSq : 0;
      t = Math.max(0, Math.min(1, t));
      const px = a.x + dx * t;
      const pz = a.z + dz * t;
      const distSq = (px - x) ** 2 + (pz - z) ** 2;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        best = i;
        bestT = t;
      }
    }

    if (best < 0 || bestDistSq > TrackProjector.JUMP_GUARD_SQ) {
      return projectToTrack(this.points, this.closed, x, z);
    }

    const a = this.points[best];
    const b = this.points[(best + 1) % n];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    return {
      x: a.x + (b.x - a.x) * bestT,
      z: a.z + (b.z - a.z) * bestT,
      distance: this.cumulative[best] + len * bestT,
      index: best,
      t: bestT,
    };
  }
}
