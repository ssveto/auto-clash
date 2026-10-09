"""Unit tests for the track-side barrier ribbon (stripes, thickness, self-crossing guard)."""
from __future__ import annotations

import math
import unittest

from osmconv.geometry import barriers_mesh


def _line(count: int, spacing: float = 4.0):
    return [(i * spacing, 0.0) for i in range(count)]


def _ring(cx: float, cz: float, radius: float, count: int, start: float):
    return [
        (cx + radius * math.cos(start + 2 * math.pi * k / count),
         cz + radius * math.sin(start + 2 * math.pi * k / count))
        for k in range(count)
    ]


class TestBarriers(unittest.TestCase):
    def test_straight_line_produces_coloured_solid(self) -> None:
        points = _line(20)
        mesh = barriers_mesh(points, 7.0, 0.05, height=1.0, thickness=0.3, segment_m=4.0)
        vertex_count = len(mesh.positions) // 3
        self.assertGreater(vertex_count, 0)
        self.assertEqual(len(mesh.normals), len(mesh.positions))
        # Every vertex carries a colour (RGBA), so stripes bake into one mesh / one draw.
        self.assertEqual(len(mesh.colors), vertex_count * 4)
        self.assertEqual(len(mesh.indices) % 3, 0)
        # The line runs along X, so the barriers spread laterally in Z on both sides.
        lateral = mesh.positions[2::3]
        self.assertLess(min(lateral), -7.0)
        self.assertGreater(max(lateral), 7.0)
        # Stripes alternate, so more than one distinct colour is used.
        colors = {tuple(mesh.colors[i : i + 3]) for i in range(0, len(mesh.colors), 4)}
        self.assertGreaterEqual(len(colors), 2)

    def test_figure_eight_skips_the_crossover(self) -> None:
        # Two loops sharing the origin (a figure-8): the wall would fence off the crossing lane.
        n = 40
        figure8 = _ring(10.0, 0.0, 10.0, n, math.pi)  # starts/ends at (0, 0)
        figure8 += _ring(-10.0, 0.0, 10.0, n, 0.0)[1:]  # shares the origin, returns to it
        figure8.append(figure8[0])
        crossed = barriers_mesh(figure8, 3.0, 0.05, segment_m=4.0, road_half_width=1.5)

        # A single ring of the same resolution has no self-overlap, so no segments are dropped.
        circle = _ring(0.0, 0.0, 20.0, 2 * n, 0.0)
        circle.append(circle[0])
        clean = barriers_mesh(circle, 3.0, 0.05, segment_m=4.0, road_half_width=1.5)

        self.assertGreater(len(crossed.indices), 0)
        self.assertGreater(len(clean.indices), len(crossed.indices))


if __name__ == "__main__":
    unittest.main()
