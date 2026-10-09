"""Tests for `osmconv.genroute` route generation (synthetic road grid, no network)."""
from __future__ import annotations

import math
import unittest

from osmconv.generate import generate_route, route_feature
from osmconv.geometry import Projection
from osmconv.osm import OsmData, Way

GRID = 6
DLAT = 0.0036
DLON = 0.0055
BASE_LAT = 48.8500
BASE_LON = 2.3400


def _grid() -> tuple[OsmData, Projection, tuple[float, float]]:
    data = OsmData()
    for i in range(GRID):
        for j in range(GRID):
            data.nodes[1000 + i * 10 + j] = (BASE_LAT + i * DLAT, BASE_LON + j * DLON)
    way_id = 1
    for i in range(GRID):  # horizontal streets
        data.ways[way_id] = Way(
            id=way_id,
            nodes=[1000 + i * 10 + j for j in range(GRID)],
            tags={"highway": "residential"},
        )
        way_id += 1
    for j in range(GRID):  # vertical streets
        data.ways[way_id] = Way(
            id=way_id,
            nodes=[1000 + i * 10 + j for i in range(GRID)],
            tags={"highway": "residential"},
        )
        way_id += 1
    origin = (BASE_LAT + (GRID - 1) / 2 * DLAT, BASE_LON + (GRID - 1) / 2 * DLON)
    return data, Projection(*origin), origin


class TestGenerateRoute(unittest.TestCase):
    def test_finds_a_simple_twisty_loop(self) -> None:
        data, projection, center = _grid()
        route = generate_route(
            data,
            projection,
            center,
            radius_m=1500.0,
            min_length_m=1500.0,
            max_length_m=5000.0,
            seeds=1500,
            min_area_m2=50_000.0,
            ab_min_m=350.0,
            ab_max_m=2500.0,
        )
        self.assertIsNotNone(route)
        coords = route.coordinates
        self.assertGreaterEqual(len(coords), 4)
        self.assertLessEqual(1500.0, route.length_m)
        self.assertLessEqual(route.length_m, 5000.0)
        # Simple: no repeated vertex.
        self.assertEqual(len({(round(c[0], 9), round(c[1], 9)) for c in coords}), len(coords))
        # Consecutive vertices are distinct (no zero-length segments after decimation).
        for a, b in zip(coords, coords[1:]):
            self.assertGreater(math.hypot(a[0] - b[0], a[1] - b[1]), 0.0)

    def test_feature_is_valid_route_geojson(self) -> None:
        feature = route_feature("Grid", [[2.34, 48.85], [2.341, 48.85], [2.341, 48.851]])
        self.assertEqual(feature["type"], "FeatureCollection")
        props = feature["features"][0]["properties"]
        self.assertTrue(props["is_closed_loop"])
        self.assertEqual(feature["features"][0]["geometry"]["type"], "LineString")


if __name__ == "__main__":
    unittest.main()
