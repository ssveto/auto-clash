"""Tests for the Overture bbox GeoJSON building loader (no network)."""
from __future__ import annotations

import json
import os
import tempfile
import unittest

from osmconv.geometry import Projection
from osmconv.overture import load_buildings

PROJECTION = Projection(48.873, 2.295)


def _feature(geometry: dict, props: dict) -> dict:
    return {"type": "Feature", "geometry": geometry, "properties": props}


def _square(lon0: float, lat0: float, size: float = 0.0002) -> dict:
    return {
        "type": "Polygon",
        "coordinates": [
            [
                [lon0, lat0],
                [lon0 + size, lat0],
                [lon0 + size, lat0 + size],
                [lon0, lat0 + size],
                [lon0, lat0],
            ]
        ],
    }


class TestOvertureLoader(unittest.TestCase):
    def _load(self, features: list[dict]):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "buildings.geojson")
            with open(path, "w", encoding="utf-8") as handle:
                json.dump({"type": "FeatureCollection", "features": features}, handle)
            return load_buildings(path, PROJECTION)

    def test_polygon_attributes_map_to_building(self) -> None:
        buildings = self._load(
            [
                _feature(
                    _square(2.295, 48.873),
                    {
                        "num_floors": 7,
                        "height": None,
                        "facade_color": "#ff0000",
                        "roof_color": "#202020",
                        "roof_shape": "mansard",
                        "roof_height": 2.5,
                        "roof_direction": 90,
                        "class": "apartments",
                        "subtype": "residential",
                    },
                )
            ]
        )
        self.assertEqual(len(buildings), 1)
        building = buildings[0]
        self.assertGreaterEqual(len(building.outline), 3)
        self.assertEqual(building.levels, 7.0)
        self.assertIsNone(building.height_m)
        self.assertEqual(building.wall_color, (1.0, 0.0, 0.0))
        self.assertEqual(building.roof_shape, "mansard")
        self.assertEqual(building.roof_height_m, 2.5)
        self.assertEqual(building.roof_direction_deg, 90.0)
        self.assertEqual(building.occupancy, "residential")

    def test_multipolygon_yields_one_building_per_part(self) -> None:
        multipolygon = {
            "type": "MultiPolygon",
            "coordinates": [_square(2.295, 48.873)["coordinates"], _square(2.296, 48.873)["coordinates"]],
        }
        buildings = self._load([_feature(multipolygon, {"num_floors": 3})])
        self.assertEqual(len(buildings), 2)

    def test_polygon_hole_uses_outer_ring(self) -> None:
        outer = _square(2.295, 48.873)["coordinates"][0]
        hole = [
            [2.29505, 48.87305],
            [2.2951, 48.87305],
            [2.2951, 48.8731],
            [2.29505, 48.8731],
            [2.29505, 48.87305],
        ]
        buildings = self._load(
            [_feature({"type": "Polygon", "coordinates": [outer, hole]}, {"num_floors": 2})]
        )
        self.assertEqual(len(buildings), 1)
        # Outer ring only: the four square corners survive dedupe (the hole is dropped).
        self.assertEqual(len(buildings[0].outline), 4)

    def test_degenerate_ring_is_skipped(self) -> None:
        degenerate = {"type": "Polygon", "coordinates": [[[2.295, 48.873], [2.295, 48.873]]]}
        self.assertEqual(self._load([_feature(degenerate, {"num_floors": 1})]), [])


if __name__ == "__main__":
    unittest.main()
