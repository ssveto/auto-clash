"""Unit tests for the procedural material pieces: PNG encoder, facade texture, building palette,
and roof geometry."""
from __future__ import annotations

import struct
import unittest

from osmconv.geometry import (
    DEFAULT_BUILDING_COLOR,
    Projection,
    RoofPolicy,
    _building_color,
    _roof_color,
    buildings_visual,
    osm_buildings,
)
from osmconv.osm import OsmData, Way
from osmconv.png import PNG_MAGIC, encode_png
from osmconv.textures import facade_png


class TestPng(unittest.TestCase):
    def test_encode_png_header(self) -> None:
        png = encode_png(2, 3, bytes([255, 0, 0, 255] * 6))
        self.assertTrue(png.startswith(PNG_MAGIC))
        # IHDR payload starts after magic + length(4) + "IHDR"(4).
        width, height = struct.unpack(">II", png[16:24])
        self.assertEqual((width, height), (2, 3))

    def test_encode_png_rejects_wrong_size(self) -> None:
        with self.assertRaises(ValueError):
            encode_png(2, 2, bytes(3))

    def test_facade_is_a_png_of_the_requested_size(self) -> None:
        png = facade_png(32, cells=2)
        self.assertTrue(png.startswith(PNG_MAGIC))
        width, height = struct.unpack(">II", png[16:24])
        self.assertEqual((width, height), (32, 32))


class TestPalette(unittest.TestCase):
    def test_known_types_differ(self) -> None:
        commercial = _building_color({"building": "commercial"})
        residential = _building_color({"building": "residential"})
        self.assertNotEqual(commercial, residential)

    def test_unknown_type_falls_back(self) -> None:
        self.assertEqual(_building_color({"building": "spaceship"}), DEFAULT_BUILDING_COLOR)

    def test_material_override(self) -> None:
        glass = _building_color({"building": "yes", "building:material": "glass"})
        self.assertNotEqual(glass, DEFAULT_BUILDING_COLOR)

    def test_colour_tag_override(self) -> None:
        self.assertEqual(_building_color({"building": "yes", "building:colour": "#ff0000"}), (1.0, 0.0, 0.0))

    def test_roof_is_darker_than_wall(self) -> None:
        wall = (0.6, 0.6, 0.6)
        roof = _roof_color(wall)
        self.assertLess(roof[0], wall[0])
        self.assertLess(roof[1], wall[1])
        self.assertLess(roof[2], wall[2])


def _square(levels: str = "4") -> tuple[OsmData, Projection]:
    data = OsmData()
    data.nodes.update(
        {
            1: (44.7700, 17.1900),
            2: (44.7700, 17.1902),
            3: (44.7702, 17.1902),
            4: (44.7702, 17.1900),
        }
    )
    data.ways[10] = Way(
        id=10, nodes=[1, 2, 3, 4, 1], tags={"building": "commercial", "building:levels": levels}
    )
    return data, Projection(44.77, 17.19)


class TestBuildingsVisual(unittest.TestCase):
    def test_walls_carry_uvs_colours_and_window_texture(self) -> None:
        data, projection = _square()
        walls, roofs = buildings_visual(
            osm_buildings(data, projection), [(0.0, 0.0)], 1000.0, 10, 3
        )
        wall_vertices = len(walls.positions) // 3
        self.assertGreater(wall_vertices, 0)
        self.assertEqual(len(walls.uvs), wall_vertices * 2)
        self.assertEqual(len(walls.colors), wall_vertices * 4)
        self.assertEqual(walls.base_color_texture, "facade")
        self.assertIsNone(walls.emissive_texture)
        self.assertIsNone(roofs.base_color_texture)
        self.assertEqual(roofs.uvs, [])
        self.assertGreater(len(roofs.positions), 0)

    def test_roof_policy_adds_sloped_geometry(self) -> None:
        data, projection = _square()
        buildings = osm_buildings(data, projection)
        _, flat = buildings_visual(
            buildings, [(0.0, 0.0)], 1000.0, 10, 3, roof_policy=RoofPolicy(default_shape="flat")
        )
        _, mansard = buildings_visual(
            buildings,
            [(0.0, 0.0)],
            1000.0,
            10,
            3,
            roof_policy=RoofPolicy(default_shape="mansard", height_frac=0.4),
        )
        # A sloped roof has a band of faces plus a cap, so more triangles than a flat cap.
        self.assertGreater(len(mansard.indices), len(flat.indices))

    def test_tagged_roof_shape_wins_over_policy(self) -> None:
        data, projection = _square()
        data.ways[10].tags["roof:shape"] = "gabled"
        buildings = osm_buildings(data, projection)
        _, roofs = buildings_visual(
            buildings,
            [(0.0, 0.0)],
            1000.0,
            10,
            3,
            roof_policy=RoofPolicy(default_shape="flat"),
        )
        flat_equivalent = 2 * 3  # a quad cap'd square triangulates to 2 tris -> 6 indices
        self.assertGreater(len(roofs.indices), flat_equivalent)


if __name__ == "__main__":
    unittest.main()
