"""Synthetic test for GeoJSON route resolution (snap + shortest path + gates)."""
from __future__ import annotations

import json
import os
import tempfile
import unittest

from osmconv.build import build_track, preview_track
from osmconv.config import TrackConfig
from osmconv.geometry import Projection
from osmconv.osm import OsmData, Way
from osmconv.route import largest_component, longest_cycle


def _grid() -> tuple[dict, float, float, float]:
    lat0, lon0 = 44.77, 17.19
    step = 0.001
    elements: list[dict] = []
    nodes: dict[tuple[int, int], int] = {}
    node_id = 100
    for i in range(2):
        for j in range(3):
            nodes[(i, j)] = node_id
            elements.append(
                {"type": "node", "id": node_id, "lat": lat0 + i * step, "lon": lon0 + j * step}
            )
            node_id += 1

    way_id = 1000
    for i in range(2):  # horizontal
        for j in range(2):
            elements.append(
                {
                    "type": "way",
                    "id": way_id,
                    "nodes": [nodes[(i, j)], nodes[(i, j + 1)]],
                    "tags": {"highway": "residential"},
                }
            )
            way_id += 1
    for j in range(3):  # vertical
        elements.append(
            {
                "type": "way",
                "id": way_id,
                "nodes": [nodes[(0, j)], nodes[(1, j)]],
                "tags": {"highway": "residential"},
            }
        )
        way_id += 1
    return {"elements": elements}, lat0, lon0, step


def _route_geojson(lat0: float, lon0: float, step: float) -> dict:
    corners = [
        (lon0, lat0),
        (lon0 + 2 * step, lat0),
        (lon0 + 2 * step, lat0 + step),
        (lon0, lat0 + step),
    ]
    features = []
    for index, (lon, lat) in enumerate(corners):
        kind = "spawn" if index == 0 else ("finish_line" if index == len(corners) - 1 else "checkpoint")
        features.append(
            {
                "type": "Feature",
                "properties": {"type": kind, "index": index},
                "geometry": {"type": "Point", "coordinates": [lon, lat]},
            }
        )
    return {"type": "FeatureCollection", "features": features}


def _trace_geojson(lat0: float, lon0: float, step: float) -> dict:
    # A closed LineString around the grid perimeter (first vertex repeated at the end).
    coordinates = [
        [lon0, lat0],
        [lon0 + 2 * step, lat0],
        [lon0 + 2 * step, lat0 + step],
        [lon0, lat0 + step],
        [lon0, lat0],
    ]
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"name": "Loop", "is_closed_loop": True},
                "geometry": {"type": "LineString", "coordinates": coordinates},
            }
        ],
    }


class TestGeoJsonRoute(unittest.TestCase):
    def test_resolve_build_and_preview(self) -> None:
        payload, lat0, lon0, step = _grid()
        route = _route_geojson(lat0, lon0, step)
        with tempfile.TemporaryDirectory() as tmp:
            osm_path = os.path.join(tmp, "city.json")
            route_path = os.path.join(tmp, "route.geojson")
            with open(osm_path, "w", encoding="utf-8") as handle:
                json.dump(payload, handle)
            with open(route_path, "w", encoding="utf-8") as handle:
                json.dump(route, handle)

            config = TrackConfig(
                name="Grid",
                bbox=(lat0 - 0.001, lon0 - 0.001, lat0 + step + 0.001, lon0 + 2 * step + 0.001),
                route_geojson=route_path,
                road_width_m=8.0,
            )
            out_dir = os.path.join(tmp, "out")
            stats = build_track(osm_path, config, out_dir)

            with open(os.path.join(out_dir, "track.json"), encoding="utf-8") as handle:
                meta = json.load(handle)
            self.assertEqual(len(meta["checkpoints"]), 4)
            self.assertGreaterEqual(len(meta["spawnPoints"]), 4)
            self.assertGreater(stats["length_m"], 100)

            preview_path = os.path.join(tmp, "preview.geojson")
            preview_stats = preview_track(osm_path, config, preview_path)
            self.assertTrue(os.path.exists(preview_path))
            self.assertEqual(preview_stats["gates"], 4)

    def test_linestring_trace_resolves_to_a_loop(self) -> None:
        payload, lat0, lon0, step = _grid()
        trace = _trace_geojson(lat0, lon0, step)
        with tempfile.TemporaryDirectory() as tmp:
            osm_path = os.path.join(tmp, "city.json")
            route_path = os.path.join(tmp, "trace.geojson")
            with open(osm_path, "w", encoding="utf-8") as handle:
                json.dump(payload, handle)
            with open(route_path, "w", encoding="utf-8") as handle:
                json.dump(trace, handle)

            config = TrackConfig(
                name="Loop",
                bbox=(lat0 - 0.001, lon0 - 0.001, lat0 + step + 0.001, lon0 + 2 * step + 0.001),
                route_geojson=route_path,
                road_width_m=8.0,
            )
            out_dir = os.path.join(tmp, "out")
            build_track(osm_path, config, out_dir)

            with open(os.path.join(out_dir, "track.json"), encoding="utf-8") as handle:
                meta = json.load(handle)
            # The repeated closing vertex is dropped; the perimeter gives 4 gate corners.
            self.assertEqual(len(meta["checkpoints"]), 4)
            self.assertEqual(len(meta["spawnPoints"]), 4)
            self.assertTrue(meta["aiPath"]["closed"])

    def test_largest_component_ignores_isolated_fragments(self) -> None:
        adjacency = {
            1: [(2, 1.0)],
            2: [(1, 1.0), (3, 1.0)],
            3: [(2, 1.0)],
            90: [(91, 1.0)],
            91: [(90, 1.0)],
        }
        self.assertEqual(largest_component(adjacency), {1, 2, 3})


class TestLongestCycle(unittest.TestCase):
    def test_picks_the_main_ring_over_a_pit_loop(self) -> None:
        data = OsmData()
        lat0, lon0, s = 45.0, 9.0, 0.001
        data.nodes.update(
            {
                1: (lat0, lon0),
                2: (lat0, lon0 + s),
                3: (lat0 + s, lon0 + s),
                4: (lat0 + s, lon0),
                # a small "pit" loop off the start/finish edge (1-2)
                5: (lat0 + 0.0002, lon0 + 0.0002),
                6: (lat0 + 0.0002, lon0 + 0.0003),
            }
        )
        for way_id, (a, b) in enumerate([(1, 2), (2, 3), (3, 4), (4, 1)], start=10):
            data.ways[way_id] = Way(way_id, [a, b], {"highway": "raceway"})
        for way_id, (a, b) in enumerate([(1, 5), (5, 6), (6, 2)], start=20):
            data.ways[way_id] = Way(way_id, [a, b], {"highway": "raceway"})

        cycle = longest_cycle(data, Projection(lat0, lon0), only={"raceway"})
        # The big square encloses more area than the pit loop, so it wins.
        self.assertEqual(set(cycle), {1, 2, 3, 4})


if __name__ == "__main__":
    unittest.main()
