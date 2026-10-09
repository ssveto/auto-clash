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
from osmconv.route import largest_component, longest_cycle, raceway_loop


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


class TestRacewayLoop(unittest.TestCase):
    lat0 = 45.0
    lon0 = 9.0

    def _data(self, points: dict[int, tuple[float, float]], ways: list[tuple[int, list[int]]]):
        import math

        data = OsmData()
        m_lon = 111_320.0 * math.cos(math.radians(self.lat0))
        for node_id, (x, z) in points.items():
            data.nodes[node_id] = (self.lat0 - z / 111_320.0, self.lon0 + x / m_lon)
        for way_id, nodes in ways:
            data.ways[way_id] = Way(way_id, list(nodes), {"highway": "raceway"})
        return data

    def test_pit_chord_is_removed(self) -> None:
        # A rectangle lap with a diagonal pit-lane chord across it. The chord makes A and C odd;
        # the resolver must drop it and keep the four-corner loop.
        points = {1: (0.0, 0.0), 2: (100.0, 0.0), 3: (100.0, 100.0), 4: (0.0, 100.0)}
        ways = [(10, [1, 2]), (11, [2, 3]), (12, [3, 4]), (13, [4, 1]), (14, [1, 3])]
        loop = raceway_loop(self._data(points, ways), Projection(self.lat0, self.lon0))
        self.assertEqual(set(loop), {1, 2, 3, 4})

    def test_figure_eight_visits_the_crossing_twice(self) -> None:
        # Two triangles sharing a degree-4 crossing node: a closed trail through all six edges.
        points = {0: (0.0, 0.0), 1: (100.0, 0.0), 2: (0.0, 100.0),
                  3: (-100.0, 0.0), 4: (0.0, -100.0)}
        ways = [(10, [0, 1]), (11, [1, 2]), (12, [2, 0]),
                (20, [0, 3]), (21, [3, 4]), (22, [4, 0])]
        loop = raceway_loop(self._data(points, ways), Projection(self.lat0, self.lon0))
        self.assertGreaterEqual(loop.count(0), 2)
        self.assertEqual(set(loop), {0, 1, 2, 3, 4})

    def test_open_start_finish_is_closed(self) -> None:
        # Three sides of a square form an open arc; the resolver joins the two ends.
        points = {1: (0.0, 0.0), 2: (100.0, 0.0), 3: (100.0, 100.0), 4: (0.0, 100.0)}
        ways = [(10, [1, 2]), (11, [2, 3]), (12, [3, 4])]
        report: dict = {}
        loop = raceway_loop(
            self._data(points, ways), Projection(self.lat0, self.lon0), report=report
        )
        self.assertEqual(set(loop), {1, 2, 3, 4})
        self.assertEqual(loop[0], loop[-1])
        # The only connection is the arc itself, so the gap is closed with a straight chord.
        self.assertEqual(report.get("close_via"), "straight")
        self.assertAlmostEqual(report.get("close_gap_m", 0.0), 100.0, delta=2.0)

    def test_road_bridge_closes_the_gap_instead_of_a_chord(self) -> None:
        # A raceway arc 1-2-3 whose ends are bridged by a short service road 1-4-3. The resolver
        # must follow the road instead of drawing a straight chord across the infield.
        import math

        data = OsmData()
        m_lon = 111_320.0 * math.cos(math.radians(self.lat0))
        for node_id, (x, z) in {1: (0.0, 0.0), 2: (100.0, 0.0), 3: (100.0, 100.0), 4: (50.0, 60.0)}.items():
            data.nodes[node_id] = (self.lat0 - z / 111_320.0, self.lon0 + x / m_lon)
        data.ways[10] = Way(10, [1, 2], {"highway": "raceway"})
        data.ways[11] = Way(11, [2, 3], {"highway": "raceway"})
        data.ways[20] = Way(20, [1, 4], {"highway": "service"})
        data.ways[21] = Way(21, [4, 3], {"highway": "service"})
        report: dict = {}
        loop = raceway_loop(
            data, Projection(self.lat0, self.lon0), only={"raceway"}, report=report
        )
        self.assertEqual(set(loop), {1, 2, 3, 4})
        self.assertEqual(loop[0], loop[-1])
        self.assertEqual(report.get("close_via"), "roads")


if __name__ == "__main__":
    unittest.main()
