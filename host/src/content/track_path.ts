/**
 * Lightweight reader for a track's `track.json` sidecar (CONTENT_FORMAT.md §3). The main menu only
 * needs the road centreline + a name to draw a layout preview, so this avoids pulling in the
 * glTF/Rapier loader (`track_loader.ts`). Parsing is pure and defensive — a missing or malformed
 * sidecar returns null rather than throwing, so the menu degrades to "no preview".
 */

import { isSafeContentPath } from "./content_path";

/** A centreline (XZ, plus optional ground Y) used by the HUD minimap, menu preview and hazards. */
export interface TrackPath {
  closed: boolean;
  points: Array<{ x: number; z: number; y?: number }>;
}

/** The subset of `track.json` the menu preview needs. */
export interface TrackPreview {
  name: string;
  lapCount: number;
  path: TrackPath;
}

/** Parse the preview fields out of a `track.json` payload. Returns null when unusable. */
export function parseTrackPreview(raw: unknown): TrackPreview | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const meta = raw as { name?: unknown; lapCount?: unknown; aiPath?: unknown };
  const aiPath = meta.aiPath;
  if (typeof aiPath !== "object" || aiPath === null) {
    return null;
  }
  const pointsRaw = (aiPath as { points?: unknown }).points;
  if (!Array.isArray(pointsRaw)) {
    return null;
  }
  const points: Array<{ x: number; z: number; y: number }> = [];
  for (const point of pointsRaw) {
    if (typeof point !== "object" || point === null) {
      continue;
    }
    const pos = (point as { pos?: unknown }).pos;
    if (!Array.isArray(pos) || pos.length < 3) {
      continue;
    }
    const x = Number(pos[0]);
    const z = Number(pos[2]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      continue;
    }
    const y = Number(pos[1]);
    points.push({ x, z, y: Number.isFinite(y) ? y : 0 });
  }
  if (points.length < 2) {
    return null;
  }
  return {
    name: typeof meta.name === "string" && meta.name !== "" ? meta.name : "",
    lapCount: typeof meta.lapCount === "number" && meta.lapCount >= 1 ? Math.floor(meta.lapCount) : 1,
    path: { closed: (aiPath as { closed?: unknown }).closed === true, points },
  };
}

/** Fetch `content/<basePath>/track.json` and parse its preview fields. Null on any failure. */
export async function loadTrackPreview(basePath: string): Promise<TrackPreview | null> {
  if (!isSafeContentPath(basePath)) {
    return null;
  }
  try {
    const response = await fetch(`content/${basePath}/track.json`);
    if (!response.ok) {
      return null;
    }
    return parseTrackPreview(await response.json());
  } catch {
    return null;
  }
}
