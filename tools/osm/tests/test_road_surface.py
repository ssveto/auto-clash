"""Road-surface geometry: the offset ribbon must not fold, and the flat layers must be separable.

Regression tests for the sharp-corner tearing and the ground/street/road z-fighting: the old code
offset each centreline point by the raw unit chord normal, which folded the ribbon in on itself at
uneven or sharp corners (and on the markings/curbs/barriers that share the offset)."""
from __future__ import annotations

import math
import unittest

from osmconv import build
from osmconv.geometry import (
    Projection,
    _remove_spikes,
    _turn_deg,
    road_mesh,
    streets_mesh,
)
from osmconv.osm import OsmData, Way


def _inverted_triangles(mesh) -> int:
    """Triangles whose winding faces down while the ribbon should face up (a fold)."""
    inverted = 0
    for t in range(0, len(mesh.indices), 3):
        a, b, c = mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]
        ax, az = mesh.positions[3 * a], mesh.positions[3 * a + 2]
        bx, bz = mesh.positions[3 * b], mesh.positions[3 * b + 2]
        cx, cz = mesh.positions[3 * c], mesh.positions[3 * c + 2]
        area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az)
        if area > 1e-9:
            inverted += 1
    return inverted


def _uturn(radius: float = 10.0, straight: float = 20.0, step: float = 2.0):
    """A hairpin: straight in, a semicircle, and straight back out (arms 2*radius apart)."""
    points = []
    x = -straight
    while x < -1e-6:
        points.append((x, 0.0))
        x += step
    steps = max(1, int(round(math.pi * radius / step)))
    for k in range(steps + 1):
        a = -math.pi / 2 + math.pi * k / steps
        points.append((radius * math.cos(a), radius + radius * math.sin(a)))
    x = -step
    while x >= -straight - 1e-6:
        points.append((x, 2 * radius))
        x -= step
    return points


class TestRoadRibbon(unittest.TestCase):
    def test_hairpin_does_not_fold(self) -> None:
        points = _uturn(radius=10.0)
        mesh = road_mesh(points, 4.0, 0.08)
        self.assertGreater(len(mesh.indices), 0)
        self.assertEqual(_inverted_triangles(mesh), 0)

    def test_uneven_corner_does_not_fold(self) -> None:
        # A bend with deliberately uneven segments: the old chord normal pointed the corner
        # vertices off the road and folded the ribbon (the Monaco/Macau cases).
        points = [(0, 0), (20, 0), (26, 1.5), (30, 4), (33, 7.5), (37, 9), (43, 10), (50, 14), (55, 20)]
        mesh = road_mesh(points, 4.5, 0.08)
        self.assertEqual(_inverted_triangles(mesh), 0)

    def test_centerline_spike_is_removed(self) -> None:
        # Two stray nodes double the path back on itself; both must be dropped.
        spiked = [(0, 0), (10, 0), (20, 0), (20.5, 0.2), (19.0, -0.1), (40, 0), (50, 0)]
        cleaned = _remove_spikes(spiked)
        self.assertNotIn((20.5, 0.2), cleaned)
        self.assertNotIn((19.0, -0.1), cleaned)
        self.assertEqual(len(cleaned), len(spiked) - 2)
        turns = [_turn_deg(cleaned[i - 1], cleaned[i], cleaned[i + 1]) for i in range(1, len(cleaned) - 1)]
        self.assertLessEqual(max(turns), 150.0)


class TestFlatLayers(unittest.TestCase):
    def test_layer_heights_are_ordered_and_separated(self) -> None:
        layers = [build.GROUND_Y, build.STREET_Y, build.ROAD_Y, build.MARKING_Y]
        self.assertTrue(all(b > a for a, b in zip(layers, layers[1:])), layers)
        gaps = [b - a for a, b in zip(layers, layers[1:])]
        self.assertGreaterEqual(min(gaps), 0.02, "layers too close to beat z-fighting")

    def test_streets_skip_the_race_road_itself(self) -> None:
        projection = Projection(44.77, 17.19)
        data = OsmData()
        route = [(0.0, 0.0), (10.0, 0.0), (20.0, 0.0), (30.0, 0.0), (40.0, 0.0)]
        # The race road itself, plus a crossing street and a far parallel street.
        ways = {
            1: [(x, 0.0) for x in range(0, 41, 10)],
            2: [(20.0, z) for z in (-20.0, -10.0, 0.0, 10.0, 20.0)],
            3: [(x, 30.0) for x in range(0, 41, 10)],
        }
        for way_id, local in ways.items():
            nodes = []
            for index, (x, z) in enumerate(local):
                node_id = way_id * 100 + index
                data.nodes[node_id] = projection.to_latlon(x, z)
                nodes.append(node_id)
            data.ways[way_id] = Way(id=way_id, nodes=nodes, tags={"highway": "residential"})

        kwargs = dict(
            route=route,
            radius_m=60.0,
            width_by_highway={"residential": 8.0},
            default_width=8.0,
            drivable={"residential"},
        )
        kept = streets_mesh(data, projection, **kwargs, route_half_width=0.0)
        pruned = streets_mesh(data, projection, **kwargs, route_half_width=4.0)
        self.assertGreater(len(pruned.positions), 0)
        self.assertLess(len(pruned.positions), len(kept.positions))
        # Only the race road is dropped: two ways' worth of ribbon remain.
        route_vertices = len(ways[1]) * 2
        self.assertEqual(len(pruned.positions) // 3, len(kept.positions) // 3 - route_vertices)


if __name__ == "__main__":
    unittest.main()
