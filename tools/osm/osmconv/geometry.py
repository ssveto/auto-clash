"""Geometry: local projection, road ribbon, extruded building footprints, track metadata.

Standard library only. Coordinates are metres with Y up and **north = -Z** (matching the
car's forward direction and glTF convention in CONTENT_FORMAT.md)."""
from __future__ import annotations

import math
from dataclasses import dataclass, field

from .gltf import Mesh
from .osm import OsmData
from .textures import FACADE_CELLS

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


def lateral_normals(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Unit lateral (left) normal at each point, averaged across neighbours (mitred)."""
    count = len(points)
    normals: list[tuple[float, float]] = []
    for i in range(count):
        if i == 0:
            dx, dz = points[1][0] - points[0][0], points[1][1] - points[0][1]
        elif i == count - 1:
            dx, dz = points[-1][0] - points[-2][0], points[-1][1] - points[-2][1]
        else:
            dx = points[i + 1][0] - points[i - 1][0]
            dz = points[i + 1][1] - points[i - 1][1]
        length = math.hypot(dx, dz) or 1.0
        normals.append((-dz / length, dx / length))
    return normals


def _offset_value(value, index: int) -> float:
    if isinstance(value, (list, tuple)):
        return value[index]
    return value


def _hw_list(half_width, count: int) -> list[float]:
    if isinstance(half_width, (list, tuple)):
        return list(half_width)
    return [half_width] * count


def strip_mesh(name: str, points, offset_a, offset_b, y: float, color) -> Mesh:
    """Flat ribbon between two lateral offsets (each a scalar or per-point list)."""
    count = len(points)
    if count < 2:
        return Mesh(name=name, positions=[], indices=[], color=color)
    normals = lateral_normals(points)
    positions: list[float] = []
    face_normals: list[float] = []
    for i, (x, z) in enumerate(points):
        nx, nz = normals[i]
        a = _offset_value(offset_a, i)
        positions.extend([x + nx * a, y, z + nz * a])
        face_normals.extend([0.0, 1.0, 0.0])
    for i, (x, z) in enumerate(points):
        nx, nz = normals[i]
        b = _offset_value(offset_b, i)
        positions.extend([x + nx * b, y, z + nz * b])
        face_normals.extend([0.0, 1.0, 0.0])
    indices: list[int] = []
    for i in range(count - 1):
        a0, a1 = i, i + 1
        b0, b1 = count + i, count + i + 1
        indices.extend([a0, a1, b1, a0, b1, b0])
    return Mesh(name=name, positions=positions, indices=indices, normals=face_normals, color=color)


def vertical_strip_mesh(name: str, points, offset, y0: float, y1: float, color, sign: float = 1.0) -> Mesh:
    """Vertical face at a lateral offset, between two heights (curb faces)."""
    count = len(points)
    if count < 2:
        return Mesh(name=name, positions=[], indices=[], color=color)
    normals = lateral_normals(points)
    positions: list[float] = []
    face_normals: list[float] = []
    for height in (y0, y1):
        for i, (x, z) in enumerate(points):
            nx, nz = normals[i]
            offset_value = _offset_value(offset, i)
            positions.extend([x + nx * offset_value, height, z + nz * offset_value])
            face_normals.extend([nx * sign, 0.0, nz * sign])
    indices: list[int] = []
    for i in range(count - 1):
        a0, a1 = i, i + 1
        b0, b1 = count + i, count + i + 1
        indices.extend([a0, a1, b1, a0, b1, b0])
    return Mesh(name=name, positions=positions, indices=indices, normals=face_normals, color=color)


def merge_meshes(name: str, meshes: list[Mesh], color) -> Mesh:
    positions: list[float] = []
    normals: list[float] = []
    indices: list[int] = []
    for mesh in meshes:
        if not mesh.positions or not mesh.indices:
            continue
        base = len(positions) // 3
        positions.extend(mesh.positions)
        normals.extend(
            mesh.normals if mesh.normals else [0.0, 1.0, 0.0] * (len(mesh.positions) // 3)
        )
        indices.extend(index + base for index in mesh.indices)
    return Mesh(name=name, positions=positions, indices=indices, normals=normals, color=color)


def _negate(value):
    if isinstance(value, (list, tuple)):
        return [-item for item in value]
    return -value


def road_mesh(points: list[tuple[float, float]], half_width, y: float = 0.05) -> Mesh:
    return strip_mesh("road", points, half_width, _negate(half_width), y, (0.16, 0.16, 0.18, 1.0))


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


def smooth_closed(points: list[tuple[float, float]], iterations: int = 2) -> list[tuple[float, float]]:
    """Chaikin corner-cutting on a closed loop (keeps it closed)."""
    if len(points) < 3:
        return list(points)
    loop = list(points)
    if _dist(loop[0], loop[-1]) < 0.01:
        loop = loop[:-1]
    for _ in range(max(0, iterations)):
        refined: list[tuple[float, float]] = []
        count = len(loop)
        for i in range(count):
            x0, z0 = loop[i]
            x1, z1 = loop[(i + 1) % count]
            refined.append((0.75 * x0 + 0.25 * x1, 0.75 * z0 + 0.25 * z1))
            refined.append((0.25 * x0 + 0.75 * x1, 0.25 * z0 + 0.75 * z1))
        loop = refined
    loop.append(loop[0])
    return loop


def prepare_centerline(
    points: list[tuple[float, float]], iterations: int, spacing: float
) -> list[tuple[float, float]]:
    """Smooth a closed centreline and resample to a bounded spacing."""
    closed = smooth_closed(points, iterations)
    if spacing > 0:
        closed = resample(closed, spacing)
        if _dist(closed[0], closed[-1]) > 0.01:
            closed.append(closed[0])
    return closed


def nearest_on_polyline(
    point: tuple[float, float], polyline: list[tuple[float, float]]
) -> tuple[float, float]:
    best = polyline[0]
    best_sq = float("inf")
    px, pz = point
    for a, b in zip(polyline, polyline[1:]):
        dx, dz = b[0] - a[0], b[1] - a[1]
        length_sq = dx * dx + dz * dz
        t = 0.0 if length_sq == 0 else max(0.0, min(1.0, ((px - a[0]) * dx + (pz - a[1]) * dz) / length_sq))
        qx, qz = a[0] + t * dx, a[1] + t * dz
        distance_sq = (qx - px) ** 2 + (qz - pz) ** 2
        if distance_sq < best_sq:
            best_sq = distance_sq
            best = (qx, qz)
    return best


def _first_arc(points: list[tuple[float, float]], length: float) -> list[tuple[float, float]]:
    if len(points) < 2:
        return list(points)
    result = [points[0]]
    travelled = 0.0
    for a, b in zip(points, points[1:]):
        segment = _dist(a, b)
        if travelled + segment >= length:
            t = (length - travelled) / segment if segment > 0 else 0.0
            result.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
            return result
        result.append(b)
        travelled += segment
    return result


def _dash_mesh(
    points: list[tuple[float, float]],
    half_dash: float,
    dash: float,
    gap: float,
    y: float,
    color,
) -> Mesh:
    period = dash + gap
    normals = lateral_normals(points)
    positions: list[float] = []
    face_normals: list[float] = []
    indices: list[int] = []
    travelled = 0.0
    for i in range(len(points) - 1):
        segment = _dist(points[i], points[i + 1])
        midpoint = travelled + segment / 2
        travelled += segment
        if segment <= 0 or period <= 0 or (midpoint % period) >= dash:
            continue
        base = len(positions) // 3
        for j in (i, i + 1):
            nx, nz = normals[j]
            positions.extend([points[j][0] + nx * half_dash, y, points[j][1] + nz * half_dash])
            face_normals.extend([0.0, 1.0, 0.0])
        for j in (i, i + 1):
            nx, nz = normals[j]
            positions.extend([points[j][0] - nx * half_dash, y, points[j][1] - nz * half_dash])
            face_normals.extend([0.0, 1.0, 0.0])
        indices.extend([base, base + 1, base + 3, base, base + 3, base + 2])
    return Mesh(name="dashes", positions=positions, indices=indices, normals=face_normals, color=color)


def markings_mesh(
    points: list[tuple[float, float]],
    half_width,
    y: float = 0.1,
    line_width: float = 0.18,
    edge_inset: float = 0.4,
    dash: float = 3.0,
    gap: float = 6.0,
    band_m: float = 1.0,
    color=(0.92, 0.92, 0.92, 1.0),
) -> Mesh:
    """Painted markings as thin geometry: edge lines, dashed centre, start/finish band."""
    hw = _hw_list(half_width, len(points))
    pieces: list[Mesh] = [
        strip_mesh(
            "edge_left",
            points,
            [h - edge_inset for h in hw],
            [h - edge_inset - line_width for h in hw],
            y,
            color,
        ),
        strip_mesh(
            "edge_right",
            points,
            [-h + edge_inset + line_width for h in hw],
            [-h + edge_inset for h in hw],
            y,
            color,
        ),
        _dash_mesh(points, line_width / 2, dash, gap, y, color),
    ]
    band = _first_arc(points, band_m)
    if len(band) >= 2:
        pieces.append(strip_mesh("start_band", band, half_width, _negate(half_width), y + 0.01, color))
    return merge_meshes("markings", pieces, color)


def curbs_mesh(
    points: list[tuple[float, float]],
    half_width,
    base_y: float,
    curb_height: float,
    curb_width: float,
    sidewalk_width: float,
    curb_color=(0.55, 0.55, 0.58, 1.0),
    sidewalk_color=(0.62, 0.62, 0.64, 1.0),
) -> tuple[Mesh, Mesh]:
    """Returns (curbs, sidewalks) meshes: raised edges plus a footway strip, both sides."""
    hw = _hw_list(half_width, len(points))
    top = base_y + curb_height
    curbs: list[Mesh] = []
    sidewalks: list[Mesh] = []
    for sign in (1.0, -1.0):
        inner = [sign * h for h in hw]
        outer = [sign * (h + curb_width) for h in hw]
        walk_outer = [sign * (h + curb_width + sidewalk_width) for h in hw]
        curbs.append(strip_mesh("curb_top", points, inner, outer, top, curb_color))
        curbs.append(vertical_strip_mesh("curb_face", points, inner, base_y, top, curb_color, sign=sign))
        sidewalks.append(strip_mesh("sidewalk", points, outer, walk_outer, top, sidewalk_color))
    return (
        merge_meshes("curbs", curbs, curb_color),
        merge_meshes("sidewalks", sidewalks, sidewalk_color),
    )


def streets_mesh(
    data: OsmData,
    projection: Projection,
    route: list[tuple[float, float]],
    radius_m: float,
    width_by_highway: dict[str, float],
    default_width: float,
    drivable: set[str],
    max_streets: int = 4000,
    y: float = 0.01,
    color=(0.13, 0.13, 0.15, 1.0),
) -> Mesh:
    """All drivable ways within `radius_m` of the route, merged into one backdrop mesh."""
    pieces: list[Mesh] = []
    for way in data.ways.values():
        if way.highway not in drivable or len(way.nodes) < 2:
            continue
        if len(pieces) >= max_streets:
            break
        nodes = [node for node in way.nodes if node in data.nodes]
        if len(nodes) < 2:
            continue
        pts = [projection.to_xy(*data.nodes[node]) for node in nodes]
        if _min_distance(pts[0], route) > radius_m and _min_distance(pts[-1], route) > radius_m:
            continue
        width = width_by_highway.get(way.highway, default_width)
        pieces.append(strip_mesh("street", pts, width / 2, -width / 2, y, color))
    return merge_meshes("streets", pieces, color)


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


# Stylized building palette: OSM `building=*` value -> flat wall colour. Unlisted values fall back
# to DEFAULT_BUILDING_COLOR. Kept low-saturation so the shared emissive windows read on top.
DEFAULT_BUILDING_COLOR: tuple[float, float, float] = (0.72, 0.70, 0.66)

BUILDING_COLORS: dict[str, tuple[float, float, float]] = {
    "yes": (0.72, 0.70, 0.66),
    "residential": (0.78, 0.72, 0.62),
    "apartments": (0.74, 0.68, 0.60),
    "house": (0.79, 0.74, 0.65),
    "detached": (0.79, 0.74, 0.65),
    "commercial": (0.60, 0.68, 0.78),
    "retail": (0.80, 0.66, 0.58),
    "office": (0.56, 0.64, 0.76),
    "industrial": (0.66, 0.60, 0.55),
    "warehouse": (0.64, 0.62, 0.58),
    "hotel": (0.68, 0.62, 0.72),
    "hospital": (0.86, 0.86, 0.84),
    "school": (0.76, 0.72, 0.60),
    "university": (0.76, 0.72, 0.60),
    "church": (0.70, 0.64, 0.56),
    "cathedral": (0.70, 0.64, 0.56),
    "chapel": (0.70, 0.64, 0.56),
    "civic": (0.74, 0.72, 0.62),
    "public": (0.74, 0.72, 0.62),
    "garage": (0.60, 0.60, 0.62),
    "garages": (0.60, 0.60, 0.62),
    "parking": (0.60, 0.60, 0.62),
}


def _building_color(tags: dict[str, str]) -> tuple[float, float, float]:
    material = tags.get("building:material", "").lower()
    if material in ("glass", "mirror"):
        return (0.52, 0.62, 0.74)
    if material in ("brick",):
        return (0.72, 0.52, 0.44)
    if material in ("concrete", "cement"):
        return (0.70, 0.70, 0.68)
    if material in ("wood",):
        return (0.60, 0.50, 0.38)
    return BUILDING_COLORS.get(tags.get("building", "").lower(), DEFAULT_BUILDING_COLOR)


def _roof_color(wall: tuple[float, float, float]) -> tuple[float, float, float]:
    return (wall[0] * 0.55, wall[1] * 0.55, wall[2] * 0.6)


@dataclass
class _Builder:
    """Accumulates a mesh with per-vertex UVs and colours."""

    positions: list[float] = field(default_factory=list)
    normals: list[float] = field(default_factory=list)
    uvs: list[float] = field(default_factory=list)
    colors: list[float] = field(default_factory=list)
    indices: list[int] = field(default_factory=list)

    def vertex(self, x, y, z, nx, ny, nz, u, v, color) -> int:
        self.positions.extend((x, y, z))
        self.normals.extend((nx, ny, nz))
        self.uvs.extend((u, v))
        self.colors.extend((color[0], color[1], color[2], 1.0))
        return len(self.positions) // 3 - 1

    def quad(self, a: int, b: int, c: int, d: int) -> None:
        self.indices.extend((a, b, c, a, c, d))


def buildings_visual(
    data: OsmData,
    projection: Projection,
    route: list[tuple[float, float]],
    radius_m: float,
    max_count: int,
    default_levels: int,
    facade_tile_m: float = 3.0,
) -> tuple[Mesh, Mesh]:
    """Extruded buildings as coloured wall/roof meshes (vertex colours + shared emissive facade).

    Collision is still the closed solid from `buildings_mesh`; this pair is purely the look, so
    the car can be blocked by geometry that is textured differently from the barrier."""
    walls = _Builder()
    roofs = _Builder()
    # One texture tile covers FACADE_CELLS windows (see textures.facade_png).
    span = max(0.5, facade_tile_m * FACADE_CELLS)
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
        wall_color = _building_color(way.tags)
        _extrude_visual(
            footprint, height, span, wall_color, _roof_color(wall_color), walls, roofs
        )

    wall_mesh = Mesh(
        name="building_walls",
        positions=walls.positions,
        indices=walls.indices,
        normals=walls.normals,
        color=(1.0, 1.0, 1.0, 1.0),
        uvs=walls.uvs,
        colors=walls.colors,
        emissive_texture="facade",
    )
    roof_mesh = Mesh(
        name="building_roofs",
        positions=roofs.positions,
        indices=roofs.indices,
        normals=roofs.normals,
        color=(1.0, 1.0, 1.0, 1.0),
        colors=roofs.colors,
    )
    return wall_mesh, roof_mesh


def _extrude_visual(
    footprint: list[tuple[float, float]],
    height: float,
    span: float,
    wall_color: tuple[float, float, float],
    roof_color: tuple[float, float, float],
    walls: _Builder,
    roofs: _Builder,
) -> None:
    n = len(footprint)
    # Cumulative perimeter distance so the facade texture wraps continuously around the walls.
    cumulative = [0.0] * n
    travelled = 0.0
    for i in range(n):
        j = (i + 1) % n
        travelled += _dist(footprint[i], footprint[j])
        cumulative[j] = travelled

    v_top = height / span
    for i in range(n):
        x, z = footprint[i]
        j = (i + 1) % n
        ex, ez = footprint[j][0] - x, footprint[j][1] - z
        length = math.hypot(ex, ez) or 1.0
        nx, nz = ez / length, -ex / length
        u0, u1 = cumulative[i] / span, cumulative[j] / span
        xj, zj = footprint[j]
        bottom_i = walls.vertex(x, 0.0, z, nx, 0.0, nz, u0, 0.0, wall_color)
        top_i = walls.vertex(x, height, z, nx, 0.0, nz, u0, v_top, wall_color)
        top_j = walls.vertex(xj, height, zj, nx, 0.0, nz, u1, v_top, wall_color)
        bottom_j = walls.vertex(xj, 0.0, zj, nx, 0.0, nz, u1, 0.0, wall_color)
        walls.quad(bottom_i, top_i, top_j, bottom_j)

    bottom = [
        roofs.vertex(x, 0.0, z, 0.0, -1.0, 0.0, 0.0, 0.0, roof_color) for (x, z) in footprint
    ]
    top = [
        roofs.vertex(x, height, z, 0.0, 1.0, 0.0, 0.0, 0.0, roof_color) for (x, z) in footprint
    ]
    for (i, j, k) in _triangulate(footprint):
        roofs.indices.extend((bottom[k], bottom[j], bottom[i]))
        roofs.indices.extend((top[i], top[j], top[k]))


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
