/** CONTENT_FORMAT.md §2 `content/manifest.json`: the menu's list of loadable tracks.
 *
 *  Parsing is pure and defensive — invalid entries are skipped, never thrown, so a missing or
 *  malformed manifest degrades to an empty list (the menu still offers the arena). */
export interface TrackManifestEntry {
  id: string;
  /** Relative path under `content/` (defaults to `id`). */
  path: string;
  name: string;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** Parse a manifest payload into valid track entries, skipping anything malformed. */
export function parseManifest(raw: unknown): TrackManifestEntry[] {
  if (typeof raw !== "object" || raw === null) {
    return [];
  }
  const tracks = (raw as { tracks?: unknown }).tracks;
  if (!Array.isArray(tracks)) {
    return [];
  }
  const entries: TrackManifestEntry[] = [];
  for (const item of tracks) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const record = item as { id?: unknown; path?: unknown; name?: unknown };
    const id = asString(record.id);
    if (id === null) {
      continue;
    }
    const name = asString(record.name) ?? id;
    const path = asString(record.path) ?? id;
    entries.push({ id, path, name });
  }
  return disambiguateNames(entries);
}

/** Append the id to any track whose display name collides with another (OSM builds often share
 *  a name), so the menu never shows two indistinguishable entries. */
function disambiguateNames(entries: TrackManifestEntry[]): TrackManifestEntry[] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    counts.set(entry.name, (counts.get(entry.name) ?? 0) + 1);
  }
  return entries.map((entry) =>
    (counts.get(entry.name) ?? 0) > 1 ? { ...entry, name: `${entry.name} (${entry.id})` } : entry
  );
}

/** Load `content/manifest.json` (served under `/game/content/`). Empty list if absent/invalid. */
export async function loadManifest(): Promise<TrackManifestEntry[]> {
  try {
    const response = await fetch("content/manifest.json");
    if (!response.ok) {
      return [];
    }
    return parseManifest(await response.json());
  } catch {
    return [];
  }
}
