"""Tests for the content manifest writer (CONTENT_FORMAT.md §2). No network."""
from __future__ import annotations

import json
import os
import tempfile
import unittest

from osmconv.manifest import scan_tracks, write_manifest


def _write_track(content_dir: str, track_id: str, meta: dict) -> None:
    track_dir = os.path.join(content_dir, track_id)
    os.makedirs(track_dir, exist_ok=True)
    with open(os.path.join(track_dir, "track.json"), "w", encoding="utf-8") as handle:
        json.dump(meta, handle)


class TestManifest(unittest.TestCase):
    def test_scan_reads_valid_tracks_and_skips_the_rest(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            _write_track(tmp, "banja_luka", {"format": 1, "name": "Banja Luka"})
            _write_track(tmp, "oval", {"format": 1})  # missing name -> falls back to id
            _write_track(tmp, "future", {"format": 2, "name": "Future"})  # unknown format
            os.makedirs(os.path.join(tmp, "not_a_track"))  # no track.json
            with open(os.path.join(tmp, "banja_luka", "extra.txt"), "w") as handle:
                handle.write("ignored")

            tracks = scan_tracks(tmp)
            self.assertEqual(
                tracks,
                [
                    {"id": "banja_luka", "path": "banja_luka", "name": "Banja Luka"},
                    {"id": "oval", "path": "oval", "name": "oval"},
                ],
            )

    def test_scan_missing_directory_is_empty(self) -> None:
        self.assertEqual(scan_tracks("/nonexistent/content/dir"), [])

    def test_write_manifest_emits_content_format_payload(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            content_dir = os.path.join(tmp, "content")
            _write_track(content_dir, "banja_luka_route", {"format": 1, "name": "Route"})
            out = os.path.join(content_dir, "manifest.json")

            manifest = write_manifest(content_dir, out)

            self.assertEqual(manifest["format"], 1)
            self.assertEqual(manifest["tracks"][0]["id"], "banja_luka_route")
            with open(out, encoding="utf-8") as handle:
                on_disk = json.load(handle)
            self.assertEqual(on_disk, manifest)


if __name__ == "__main__":
    unittest.main()
