"""Synthetic end-to-end test for osmconv (no network, no copyrighted data)."""
from __future__ import annotations

import json
import math
import os
import struct
import tempfile
import unittest

from osmconv.build import build_track
from osmconv.config import TrackConfig
from osmconv.png import PNG_MAGIC


def _glb_node_names(path: str) -> list[str]:
    with open(path, "rb") as handle:
        data = handle.read()
    length, _ = struct.unpack("<II", data[12:20])
    gltf = json.loads(data[20 : 20 + length])
    return [node.get("name") for node in gltf.get("nodes", [])]


def _glb_json_and_bin(path: str) -> tuple[dict, bytes]:
    """Return the glTF JSON and the BIN chunk bytes (buffer offsets are relative to the latter)."""
    with open(path, "rb") as handle:
        data = handle.read()
    length, _ = struct.unpack("<II", data[12:20])
    gltf = json.loads(data[20 : 20 + length])
    return gltf, data[20 + length + 8 :]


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

    # A second, differently tagged building to exercise the colour buckets.
    commercial_nodes = []
    for index, (lat, lon) in enumerate(
        [
            (lat0 + 0.0002, lon0 + 0.0006),
            (lat0 + 0.0002, lon0 + 0.0008),
            (lat0 + 0.0004, lon0 + 0.0008),
            (lat0 + 0.0004, lon0 + 0.0006),
        ]
    ):
        node_id = 500 + index
        commercial_nodes.append(node_id)
        elements.append({"type": "node", "id": node_id, "lat": lat, "lon": lon})
    elements.append(
        {
            "type": "way",
            "id": 600,
            "nodes": commercial_nodes + [commercial_nodes[0]],
            "tags": {"building": "commercial", "building:levels": "6"},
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
            # Track-side barriers must also collide so the car can't leave the road.
            self.assertIn("col_wall_barriers", collision_nodes)

            with open(os.path.join(out_dir, "track.json"), encoding="utf-8") as handle:
                meta = json.load(handle)
            self.assertEqual(meta["format"], 1)
            self.assertGreaterEqual(len(meta["spawnPoints"]), 4)
            self.assertGreaterEqual(len(meta["checkpoints"]), 2)
            self.assertTrue(meta["aiPath"]["closed"])
            self.assertGreater(stats["length_m"], 100)

            # The grid points along the road: the spawn heading must be the local centreline
            # tangent, not the chord to the next (far) checkpoint, which cut corners and left the
            # car angled off the start line. Walk ~15 m forward from the spawn to match the
            # converter's tangent.
            points = meta["aiPath"]["points"]
            spawn = meta["spawnPoints"][0]
            best = min(
                range(len(points)),
                key=lambda i: (points[i]["pos"][0] - spawn["pos"][0]) ** 2
                + (points[i]["pos"][2] - spawn["pos"][2]) ** 2,
            )
            remaining = 15.0
            index = best
            tangent = 0.0
            for _ in range(len(points)):
                a = points[index]["pos"]
                b = points[(index + 1) % len(points)]["pos"]
                segment = math.hypot(b[0] - a[0], b[2] - a[2])
                if segment >= remaining and segment > 1e-6:
                    tangent = math.degrees(math.atan2(-(b[0] - a[0]), -(b[2] - a[2])))
                    break
                remaining -= segment
                index = (index + 1) % len(points)
            off = (spawn["yawDeg"] - tangent + 180.0) % 360.0 - 180.0
            self.assertLess(abs(off), 5.0, f"spawn yaw {spawn['yawDeg']} vs tangent {tangent:.1f}")

    def test_building_materials_are_baked_into_track_glb(self) -> None:
        payload, way_ids = _synthetic()
        with tempfile.TemporaryDirectory() as tmp:
            osm_path = os.path.join(tmp, "city.json")
            with open(osm_path, "w", encoding="utf-8") as handle:
                json.dump(payload, handle)
            out_dir = os.path.join(tmp, "out")
            config = TrackConfig(name="Synthetic", route_ways=way_ids, road_width_m=8.0)
            build_track(osm_path, config, out_dir)

            gltf, binary = _glb_json_and_bin(os.path.join(out_dir, "track.glb"))
            self.assertIn("images", gltf)
            self.assertIn("textures", gltf)
            self.assertIn("samplers", gltf)

            # The embedded texture is a real PNG.
            image_view = gltf["bufferViews"][gltf["images"][0]["bufferView"]]
            start = image_view["byteOffset"]
            end = start + image_view["byteLength"]
            self.assertTrue(binary[start:end].startswith(PNG_MAGIC))

            self.assertTrue(
                any(
                    "baseColorTexture" in material.get("pbrMetallicRoughness", {})
                    for material in gltf["materials"]
                ),
                "no material references the window facade texture",
            )

            nodes = {node["name"]: node for node in gltf["nodes"]}
            wall_prim = gltf["meshes"][nodes["building_walls"]["mesh"]]["primitives"][0]
            self.assertIn("TEXCOORD_0", wall_prim["attributes"])
            self.assertIn("COLOR_0", wall_prim["attributes"])
            wall_count = gltf["accessors"][wall_prim["attributes"]["POSITION"]]["count"]
            self.assertEqual(
                gltf["accessors"][wall_prim["attributes"]["TEXCOORD_0"]]["count"], wall_count
            )
            self.assertEqual(
                gltf["accessors"][wall_prim["attributes"]["COLOR_0"]]["count"], wall_count
            )

            # Roofs ship too, but without the window facade.
            roof_prim = gltf["meshes"][nodes["building_roofs"]["mesh"]]["primitives"][0]
            self.assertNotIn(
                "baseColorTexture",
                gltf["materials"][roof_prim["material"]].get("pbrMetallicRoughness", {}),
            )

    def test_build_from_a_circuit_relation(self) -> None:
        payload, way_ids = _synthetic()
        payload["elements"].append(
            {
                "type": "relation",
                "id": 900,
                "tags": {"type": "circuit", "name": "Synthetic Circuit"},
                "members": [
                    {"type": "way", "ref": way_id, "role": ""} for way_id in way_ids
                ],
            }
        )
        with tempfile.TemporaryDirectory() as tmp:
            osm_path = os.path.join(tmp, "city.json")
            with open(osm_path, "w", encoding="utf-8") as handle:
                json.dump(payload, handle)
            out_dir = os.path.join(tmp, "out")
            config = TrackConfig(name="Relation", route_relation=900, road_width_m=8.0)
            stats = build_track(osm_path, config, out_dir)
            self.assertGreater(stats["length_m"], 100)
            with open(os.path.join(out_dir, "track.json"), encoding="utf-8") as handle:
                meta = json.load(handle)
            self.assertTrue(meta["aiPath"]["closed"])
            self.assertEqual(len(meta["checkpoints"]), 4)

    def test_route_relation_missing_from_extract_is_an_error(self) -> None:
        payload, _ = _synthetic()
        with tempfile.TemporaryDirectory() as tmp:
            osm_path = os.path.join(tmp, "city.json")
            with open(osm_path, "w", encoding="utf-8") as handle:
                json.dump(payload, handle)
            config = TrackConfig(name="Missing", route_relation=123, road_width_m=8.0)
            with self.assertRaises(SystemExit):
                build_track(osm_path, config, os.path.join(tmp, "out"))

    def test_textures_can_be_disabled(self) -> None:
        payload, way_ids = _synthetic()
        with tempfile.TemporaryDirectory() as tmp:
            osm_path = os.path.join(tmp, "city.json")
            with open(osm_path, "w", encoding="utf-8") as handle:
                json.dump(payload, handle)
            out_dir = os.path.join(tmp, "out")
            config = TrackConfig(
                name="Synthetic", route_ways=way_ids, road_width_m=8.0, textures=False
            )
            stats = build_track(osm_path, config, out_dir)
            gltf, _ = _glb_json_and_bin(os.path.join(out_dir, "track.glb"))
            self.assertNotIn("images", gltf)
            self.assertEqual(stats["textures"], 0)


if __name__ == "__main__":
    unittest.main()
