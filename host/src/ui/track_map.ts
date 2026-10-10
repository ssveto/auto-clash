/**
 * Shared XZ track-centreline drawing for DOM canvases. Used both by the racing HUD minimap and the
 * main-menu layout preview so the two look identical. The bounds/projection maths are pure and
 * unit-tested (`host/test/track_map.test.ts`); only `renderTrackMap` touches a canvas.
 */
import type { TrackPath } from "../content/track_path";

/** Fit of a track's centreline into a `size`×`size` canvas. */
export interface TrackBounds {
  minX: number;
  minZ: number;
  scale: number;
  /** Uniform margin (px) kept inside the canvas edge. */
  pad: number;
}

export interface TrackMapStyle {
  /** Rounded background fill, or `null` to leave the canvas transparent (CSS card shows through). */
  background?: string | null;
  /** Corner radius when a background is drawn. */
  radius?: number;
  /** Centreline stroke colour. */
  line?: string;
  /** Centreline stroke width (px). */
  lineWidth?: number;
  /** Start/finish marker fill, or `null` to omit it. */
  startColor?: string | null;
  /** Start/finish marker radius (px). */
  startRadius?: number;
}

const DEFAULT_PAD = 12;

/** Fit a centreline into a `size`×`size` canvas, centred with `pad` px margins. */
export function computeTrackBounds(
  track: TrackPath | undefined,
  size: number,
  pad: number = DEFAULT_PAD
): TrackBounds | null {
  if (track === undefined || track.points.length < 2) {
    return null;
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of track.points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
  }
  const span = Math.max(maxX - minX, maxZ - minZ, 1);
  return { minX, minZ, scale: (size - pad * 2) / span, pad };
}

/** Project a world XZ point into canvas pixels using bounds from `computeTrackBounds`. */
export function projectPoint(
  bounds: TrackBounds,
  point: { x: number; z: number }
): { x: number; y: number } {
  return {
    x: bounds.pad + (point.x - bounds.minX) * bounds.scale,
    y: bounds.pad + (point.z - bounds.minZ) * bounds.scale,
  };
}

/**
 * Draw a track centreline onto `canvas` (sizing it to `size`×`size`) and return the bounds used for
 * projecting points (or null when there is nothing to draw). The optional start marker makes the
 * layout preview read as a circuit rather than a bare squiggle.
 */
export function renderTrackMap(
  canvas: HTMLCanvasElement,
  track: TrackPath | undefined,
  size: number,
  style: TrackMapStyle = {}
): TrackBounds | null {
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    return null;
  }
  ctx.clearRect(0, 0, size, size);

  const background = style.background === undefined ? "rgba(8, 12, 18, 0.55)" : style.background;
  if (background !== null) {
    ctx.fillStyle = background;
    ctx.beginPath();
    ctx.roundRect(0, 0, size, size, style.radius ?? 10);
    ctx.fill();
  }

  const bounds = computeTrackBounds(track, size);
  if (bounds === null || track === undefined) {
    return null;
  }
  ctx.beginPath();
  track.points.forEach((point, index) => {
    const projected = projectPoint(bounds, point);
    if (index === 0) {
      ctx.moveTo(projected.x, projected.y);
    } else {
      ctx.lineTo(projected.x, projected.y);
    }
  });
  if (track.closed) {
    ctx.closePath();
  }
  ctx.strokeStyle = style.line ?? "rgba(255, 255, 255, 0.7)";
  ctx.lineWidth = style.lineWidth ?? 2;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();

  if (style.startColor !== null && style.startColor !== undefined) {
    const start = projectPoint(bounds, track.points[0]);
    ctx.beginPath();
    ctx.arc(start.x, start.y, style.startRadius ?? 3, 0, Math.PI * 2);
    ctx.fillStyle = style.startColor;
    ctx.fill();
  }
  return bounds;
}
