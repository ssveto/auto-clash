"""Geometry: local projection, road ribbon, extruded building footprints, track metadata.

Standard library only. Coordinates are metres with Y up and **north = -Z** (matching the
car's forward direction and glTF convention in CONTENT_FORMAT.md)."""
from __future__ import annotations

import math
from dataclasses import dataclass

from .gltf import Mesh
from .osm import OsmData

METRES_PER_DEG_LAT = 111_320.0


@dataclass
class Projection:
    origin_lat: float
    origin_lon: float

    @property
    def metres_per_deg_lon(self) -> float:
        return METRES_PER_DEG_LAT * math.cos(math.radians(self.origin_lat))

    def to_xy(self, lat: float, lon: float) -> tuple[float, float]:
        x = (lon - self.origin_lon) * self.metres_per_deg_lon
        z = -(lat - self.origin_lat) * METRES_PER_DEG_LAT
        return (x, z)

    def to_latlon(self, x: float, z: float) -> tuple[float, float]:
        lat = self.origin_lat - z / METRES_PER_DEG_LAT
        lon = self.origin_lon + x / self.metres_per_deg_lon
        return (lat, lon)


def dedupe(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    result: list[tuple[float, float]] = []
    for point in points:
        if not result or _dist(result[-1], point) > 0.01:
            result.append(point)
    return result


def polyline_length(points: list[tuple[float, float]]) -> float:
    return sum(_dist(a, b) for a, b in zip(points, points[1:]))


def resample(points: list[tuple[float, float]], spacing: float) -> list[tuple[float, float]]:
    if len(points) < 2:
        return list(points)
    result = [points[0]]
    carry = 0.0
    for a, b in zip(points, points[1:]):
        segment = _dist(a, b)
        if segment < 1e-6:
            continue
        travelled = spacing - carry
        while travelled <= segment:
            t = travelled / segment
            result.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
            travelled += spacing
        carry = (segment - (travelled - spacing)) % spacing
    if result[-1] != points[-1]:
        result.append(points[-1])
    return result


def yaw_deg(direction: tuple[float, float]) -> float:
    """Yaw about Y so that forward (-Z) points along `direction`."""
    dx, dz = direction
    return math.degrees(math.atan2(-dx, -dz))


def road_mesh(points: list[tuple[float, float]], half_width: float, y: float = 0.02) -> Mesh:
    """Triangle strip with averaged (mitred) edge normals so there are no gaps at corners."""
    count = len(points)
    if count < 2:
        return Mesh(name="road", positions=[], indices=[], color=(0.16, 0.16, 0.18, 1.0))

    offsets: list[tuple[float, float]] = []
    for i in range(count):
        if i == 0:
            dx, dz = points[1][0] - points[0][0], points[1][1] - points[0][1]
        elif i == count - 1:
            dx, dz = points[-1][0] - points[-2][0], points[-1][1] - points[-2][1]
        else:
            dx = points[i + 1][0] - points[i - 1][0]
            dz = points[i + 1][1] - points[i - 1][1]
        length = math.hypot(dx, dz) or 1.0
        nx, nz = -dz / length, dx / length
        offsets.append((nx * half_width, nz * half_width))

    positions: list[float] = []
    normals: list[float] = []
    for i, (x, z) in enumerate(points):
        ox, oz = offsets[i]
        positions.extend([x + ox, y, z + oz])
        normals.extend([0.0, 1.0, 0.0])
    for i, (x, z) in enumerate(points):
        ox, oz = offsets[i]
        positions.extend([x - ox, y, z - oz])
        normals.extend([0.0, 1.0, 0.0])

    indices: list[int] = []
    for i in range(count - 1):
        left0, left1 = i, i + 1
        right0, right1 = count + i, count + i + 1
        indices.extend([left0, left1, right1, left0, right1, right0])

    return Mesh(name="road", positions=positions, indices=indices, normals=normals, color=(0.16, 0.16, 0.18, 1.0))


def ground_mesh(
    points: list[tuple[float, float]], margin: float = 120.0, y: float = 0.0
) -> Mesh:
    xs = [p[0] for p in points] or [0.0]
    zs = [p[1] for p in points] or [0.0]
    min_x, max_x = min(xs) - margin, max(xs) + margin
    min_z, max_z = min(zs) - margin, max(zs) + margin
    positions = [
        min_x, y, min_z,
        max_x, y, min_z,
        max_x, y, max_z,
        min_x, y, max_z,
    ]
    normals = [0.0, 1.0, 0.0] * 4
    indices = [0, 2, 1, 0, 3, 2]
    return Mesh(name="ground", positions=positions, indices=indices, normals=normals, color=(0.24, 0.34, 0.2, 1.0))


def buildings_mesh(
    data: OsmData,
    projection: Projection,
    route: list[tuple[float, float]],
    radius_m: float,
    max_count: int,
    default_levels: int,
) -> Mesh:
    positions: list[float] = []
    normals: list[float] = []
    indices: list[int] = []
    kept = 0

    for way in data.ways.values():
        if way.building is None or len(way.nodes) < 3:
            continue
        footprint = [
            projection.to_xy(*data.nodes[node]) for node in way.nodes if node in data.nodes
        ]
        footprint = dedupe(footprint)
        if len(footprint) < 3:
            continue
        centroid = (
            sum(p[0] for p in footprint) / len(footprint),
            sum(p[1] for p in footprint) / len(footprint),
        )
        if _min_distance(centroid, route) > radius_m:
            continue
        if kept >= max_count:
            break
        kept += 1

        height = _building_height(way.tags, default_levels)
        _extrude_footprint(footprint, height, positions, normals, indices)

    return Mesh(name="buildings", positions=positions, indices=indices, normals=normals, color=(0.62, 0.6, 0.56, 1.0))


def _building_height(tags: dict[str, str], default_levels: int) -> float:
    if "height" in tags:
        try:
            return max(3.0, float(str(tags["height"]).rstrip("m ")))
        except ValueError:
            pass
    if "building:levels" in tags:
        try:
            return max(3.0, float(tags["building:levels"]) * 3.0)
        except ValueError:
            pass
    return default_levels * 3.0


def _extrude_footprint(
    footprint: list[tuple[float, float]],
    height: float,
    positions: list[float],
    normals: list[float],
    indices: list[int],
) -> None:
    n = len(footprint)
    base = len(positions) // 3
    # Rings: bottom caps, top caps, side bottoms, side tops (flat normals per face group).
    for (x, z) in footprint:
        positions.extend([x, 0.0, z])
        normals.extend([0.0, -1.0, 0.0])
    for (x, z) in footprint:
        positions.extend([x, height, z])
        normals.extend([0.0, 1.0, 0.0])
    for i in range(n):
        x, z = footprint[i]
        j = (i + 1) % n
        ex, ez = footprint[j][0] - x, footprint[j][1] - z
        length = math.hypot(ex, ez) or 1.0
        nx, nz = ez / length, -ex / length
        positions.extend([x, 0.0, z, x, height, z, footprint[j][0], height, footprint[j][1], footprint[j][0], 0.0, footprint[j][1]])
        normals.extend([nx, 0.0, nz] * 4)

    bottom = base
    top = base + n
    side = base + 2 * n

    for (i, j, k) in _triangulate(footprint):
        indices.extend([bottom + k, bottom + j, bottom + i])
        indices.extend([top + i, top + j, top + k])
    for i in range(n):
        quad = side + i * 4
        indices.extend([quad, quad + 1, quad + 2, quad, quad + 2, quad + 3])


def _triangulate(polygon: list[tuple[float, float]]) -> list[tuple[int, int, int]]:
    """Ear-clipping for a simple polygon (works for convex and most concave footprints)."""
    n = len(polygon)
    if n < 3:
        return []
    order = list(range(n))
    if _signed_area(polygon) < 0:
        order.reverse()
    triangles: list[tuple[int, int, int]] = []
    guard = 0
    while len(order) > 3 and guard < n * n:
        guard += 1
        ear = False
        for i in range(len(order)):
            prev = order[i - 1]
            cur = order[i]
            nxt = order[(i + 1) % len(order)]
            if not _is_convex(polygon[prev], polygon[cur], polygon[nxt]):
                continue
            if _any_point_inside(polygon, order, prev, cur, nxt):
                continue
            triangles.append((prev, cur, nxt))
            del order[i]
            ear = True
            break
        if not ear:
            break
    if len(order) == 3:
        triangles.append((order[0], order[1], order[2]))
    return triangles


def _signed_area(polygon: list[tuple[float, float]]) -> float:
    area = 0.0
    for (x1, z1), (x2, z2) in zip(polygon, polygon[1:] + polygon[:1]):
        area += x1 * z2 - x2 * z1
    return area * 0.5


def _is_convex(a: tuple[float, float], b: tuple[float, float], c: tuple[float, float]) -> bool:
    cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    return cross > 0


def _any_point_inside(
    polygon: list[tuple[float, float]],
    order: list[int],
    a: int,
    b: int,
    c: int,
) -> bool:
    for index in order:
        if index in (a, b, c):
            continue
        if _point_in_triangle(polygon[index], polygon[a], polygon[b], polygon[c]):
            return True
    return False


def _point_in_triangle(
    p: tuple[float, float],
    a: tuple[float, float],
    b: tuple[float, float],
    c: tuple[float, float],
) -> bool:
    d1 = _cross(p, a, b)
    d2 = _cross(p, b, c)
    d3 = _cross(p, c, a)
    has_neg = d1 < 0 or d2 < 0 or d3 < 0
    has_pos = d1 > 0 or d2 > 0 or d3 > 0
    return not (has_neg and has_pos)


def _cross(
    p: tuple[float, float], a: tuple[float, float], b: tuple[float, float]
) -> float:
    return (a[0] - p[0]) * (b[1] - p[1]) - (a[1] - p[1]) * (b[0] - p[0])


def _dist(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _min_distance(point: tuple[float, float], line: list[tuple[float, float]]) -> float:
    if not line:
        return float("inf")
    return min(_dist(point, p) for p in line)
