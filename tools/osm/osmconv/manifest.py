"""Write a CONTENT_FORMAT.md content manifest by scanning built track directories.

The host's main menu reads `content/manifest.json` (CONTENT_FORMAT.md §2) to list tracks.
This keeps discovery out of the host: run `osmconv manifest --dir <content>` after building
tracks and the new map shows up in the menu with no code change.
"""
from __future__ import annotations

import json
import os

MANIFEST_FORMAT = 1


def scan_tracks(content_dir: str) -> list[dict]:
    """Return `tracks` entries for every `<content_dir>/<id>/track.json` that parses.

    Directories without a valid `track.json` (or with an unknown `format`) are skipped, never
    fatal — the same policy the host applies to content (CONTENT_FORMAT.md §5)."""
    tracks: list[dict] = []
    if not os.path.isdir(content_dir):
        return tracks
    for entry in sorted(os.listdir(content_dir)):
        track_dir = os.path.join(content_dir, entry)
        meta_path = os.path.join(track_dir, "track.json")
        if not os.path.isfile(meta_path):
            continue
        try:
            with open(meta_path, encoding="utf-8") as handle:
                meta = json.load(handle)
        except (OSError, ValueError):
            continue
        if not isinstance(meta, dict) or meta.get("format") != MANIFEST_FORMAT:
            continue
        name = meta.get("name")
        if not isinstance(name, str) or name == "":
            name = entry
        tracks.append({"id": entry, "path": entry, "name": name})
    return tracks


def write_manifest(content_dir: str, out_path: str) -> dict:
    """Write `<content_dir>`'s tracks to `out_path` and return the manifest dict."""
    manifest = {"format": MANIFEST_FORMAT, "cars": [], "tracks": scan_tracks(content_dir)}
    parent = os.path.dirname(os.path.abspath(out_path))
    os.makedirs(parent, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump(manifest, handle, indent=2)
        handle.write("\n")
    return manifest
