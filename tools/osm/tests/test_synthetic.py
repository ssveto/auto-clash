"""Synthetic end-to-end test for osmconv (no network, no copyrighted data)."""
from __future__ import annotations

import json
import os
import struct
import tempfile
import unittest

from osmconv.build import build_track
from osmconv.config import TrackConfig


def _glb_node_names(path: str) -> list[str]:
    with open(path, "rb") as handle:
        data = handle.read()
    length, _ = struct.unpack("<II", data[12:20])
    gltf = json.loads(data[20 : 20 + length])
    return [node.get("name") for node in gltf.get("nodes", [])]


def _synthetic() -> tuple[dict, list[int]]:
    lat0, lon0 = 44.77, 17.19
    dlat, dlon = 0.0009, 0.0012
    corners = [(lat0, lon0), (lat0, lon0 + dlon), (lat0 + dlat, lon0 + dlon), (lat0 + dlat, lon0)]
    elements: list[dict] = []
    node_ids = []
    for index, (lat, lon) in enumerate(corners):
        node_id = 100 + index
        node_ids.append(node_id)
        elements.append({"type": "node", "id": node_id, "lat": lat, "lon": lon})

    way_ids = []
    for index in range(4):
        way_id = 200 + index
        way_ids.append(way_id)
        elements.append(
            {
                "type": "way",
                "id": way_id,
                "nodes": [node_ids[index], node_ids[(index + 1) % 4]],
                "tags": {"highway": "residential"},
            }
        )

    building_nodes = []
    for index, (lat, lon) in enumerate(
        [
            (lat0 + 0.0002, lon0 + 0.0002),
            (lat0 + 0.0002, lon0 + 0.0004),
            (lat0 + 0.0004, lon0 + 0.0004),
            (lat0 + 0.0004, lon0 + 0.0002),
        ]
    ):
        node_id = 300 + index
        building_nodes.append(node_id)
        elements.append({"type": "node", "id": node_id, "lat": lat, "lon": lon})
    elements.append(
        {
            "type": "way",
            "id": 400,
            "nodes": building_nodes + [building_nodes[0]],
            "tags": {"building": "yes", "building:levels": "4"},
        }
    )
    return {"elements": elements}, way_ids


class TestSyntheticBuild(unittest.TestCase):
    def test_build_produces_valid_content(self) -> None:
        payload, way_ids = _synthetic()
        with tempfile.TemporaryDirectory() as tmp:
            osm_path = os.path.join(tmp, "city.json")
            with open(osm_path, "w", encoding="utf-8") as handle:
                json.dump(payload, handle)

            out_dir = os.path.join(tmp, "out")
            config = TrackConfig(name="Synthetic", route_ways=way_ids, road_width_m=8.0)
            stats = build_track(osm_path, config, out_dir)

            self.assertTrue(os.path.exists(os.path.join(out_dir, "track.glb")))
            self.assertTrue(os.path.exists(os.path.join(out_dir, "track_collision.glb")))
            with open(os.path.join(out_dir, "track.glb"), "rb") as handle:
                self.assertEqual(handle.read(4), b"glTF")

            # Buildings must ship a collision barrier (col_wall*) so the car can't drive through.
            collision_nodes = _glb_node_names(os.path.join(out_dir, "track_collision.glb"))
            self.assertIn("col_road_01", collision_nodes)
            self.assertIn("col_wall_buildings", collision_nodes)

            with open(os.path.join(out_dir, "track.json"), encoding="utf-8") as handle:
                meta = json.load(handle)
            self.assertEqual(meta["format"], 1)
            self.assertGreaterEqual(len(meta["spawnPoints"]), 4)
            self.assertGreaterEqual(len(meta["checkpoints"]), 2)
            self.assertTrue(meta["aiPath"]["closed"])
            self.assertGreater(stats["length_m"], 100)


if __name__ == "__main__":
    unittest.main()
