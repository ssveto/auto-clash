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


def open_polygon(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Drop a repeated closing vertex so footprints are stored without closure (implicit edges)."""
    if len(points) >= 2 and _dist(points[0], points[-1]) < 0.01:
        return points[:-1]
    return points


def polyline_length(points: list[tuple[float, float]]) -> float:
    return sum(_dist(a, b) for a, b in zip(points, points[1:]))


def resample(points: list[tuple[float, float]], spacing: float) -> list[tuple[float, float]]:
    if len(points) < 2:
        return list(points)
    if not math.isfinite(spacing) or spacing <= 0:
        # A zero, negative or NaN spacing never advances the walk: the loop below would never
        # terminate (and `% spacing` would divide by zero). Treat it as "do not resample" — the
        # value comes straight from the user's `_raw.json`, so it must not be trusted.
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


def _hw_list(half_width, count: int) -> list[float]:
    if isinstance(half_width, (list, tuple)):
        return list(half_width)
    return [half_width] * count


def _offset_rings(points, offset, join_deg: float = 30.0):
    """Offset a polyline to one side, returning `(rings, closed)`.

    Each ring is `(x, z, nx, nz, src)`: the offset position, the **outward** horizontal normal
    (away from the centreline; the direction of increasing offset) and the source centreline index.

    Each segment is offset along its *own* normal, and corners are joined explicitly: the outer
    side of a bend gets a **round (arc) join** and the inner side a **chamfer**, both subdivided
    every `join_deg` degrees. The old code offset each point by the raw unit chord normal, which
    folded the ribbon back on itself whenever the adjoining segments were uneven or the turn was
    sharp - tearing the road (and the markings/curbs/barriers sharing the offset) at corners.
    """
    count = len(points)
    if count < 2:
        return [], False
    offs = _hw_list(offset, count)
    closed = count >= 3 and _dist(points[0], points[-1]) < 0.01
    unique = count - 1 if closed else count

    def point(i: int) -> tuple[float, float]:
        return points[i % unique] if closed else points[i]

    def off(i: int) -> float:
        return offs[i % unique] if closed else offs[i]

    def segment(i: int):
        """Unit direction and left normal of segment i (vertex i -> i+1)."""
        ax, az = point(i)
        bx, bz = point(i + 1)
        dx, dz = bx - ax, bz - az
        length = math.hypot(dx, dz) or 1.0
        d = (dx / length, dz / length)
        return d, (-d[1], d[0])

    rings: list[tuple[float, float, float, float, int]] = []
    for i in range(unique):
        s = off(i)
        side = 1.0 if s >= 0.0 else -1.0
        if not closed and i == 0:
            _d, n = segment(0)
            px, pz = point(0)
            rings.append((px + n[0] * s, pz + n[1] * s, n[0] * side, n[1] * side, 0))
            continue
        if not closed and i == unique - 1:
            _d, n = segment(unique - 2)
            px, pz = point(i)
            rings.append((px + n[0] * s, pz + n[1] * s, n[0] * side, n[1] * side, i))
            continue
        d0, n0 = segment(i - 1)
        d1, n1 = segment(i)
        cross = d0[0] * d1[1] - d0[1] * d1[0]
        dot = d0[0] * d1[0] + d0[1] * d1[1]
        px, pz = point(i)
        if abs(cross) < 1e-9 and dot > 0.0:
            rings.append((px + n1[0] * s, pz + n1[1] * s, n1[0] * side, n1[1] * side, i))
            continue
        turn = abs(math.atan2(cross, dot))
        subdiv = max(1, int(math.ceil(turn / math.radians(join_deg))))
        if cross * s < 0.0:
            # Outer side of the bend: a round (arc) join of radius |offset| about the vertex, so it
            # bulges outward and can never fold or spike.
            sweep = math.atan2(n0[0] * n1[1] - n0[1] * n1[0], n0[0] * n1[0] + n0[1] * n1[1])
            for k in range(subdiv + 1):
                angle = sweep * (k / subdiv)
                ca, sa = math.cos(angle), math.sin(angle)
                ux = n0[0] * ca - n0[1] * sa
                uz = n0[0] * sa + n0[1] * ca
                rings.append((px + ux * s, pz + uz * s, ux * side, uz * side, i))
        else:
            # Inner side: the two offset lines' intersection (the miter). Repeated so both sides
            # carry the same vertex count for the ribbon topology.
            mx, mz = n0[0] + n1[0], n0[1] + n1[1]
            mlen = math.hypot(mx, mz) or 1e-9
            mx, mz = mx / mlen, mz / mlen
            distance = 2.0 * s / mlen
            corner_x, corner_z = px + mx * distance, pz + mz * distance
            for _ in range(subdiv + 1):
                rings.append((corner_x, corner_z, mx * side, mz * side, i))
    return rings, closed


def _band_indices(count: int, closed: bool) -> list[int]:
    """Triangle indices connecting two stacked vertex rows (`count` each)."""
    spans = range(count) if closed else range(count - 1)
    indices: list[int] = []
    for i in spans:
        j = (i + 1) % count
        indices.extend([i, j, count + j, i, count + j, count + i])
    return indices


def strip_mesh(name: str, points, offset_a, offset_b, y: float, color) -> Mesh:
    """Flat ribbon between two lateral offsets (each a scalar or per-point list).

    Built from `_offset_rings`, so sharp corners bevel instead of folding the surface."""
    if len(points) < 2:
        return Mesh(name=name, positions=[], indices=[], color=color)
    rings_a, closed = _offset_rings(points, offset_a)
    rings_b, _ = _offset_rings(points, offset_b)
    count = len(rings_a)
    positions: list[float] = []
    face_normals: list[float] = []
    for (x, z, _nx, _nz, _src) in rings_a:
        positions.extend([x, y, z])
        face_normals.extend([0.0, 1.0, 0.0])
    for (x, z, _nx, _nz, _src) in rings_b:
        positions.extend([x, y, z])
        face_normals.extend([0.0, 1.0, 0.0])
    return Mesh(
        name=name,
        positions=positions,
        indices=_band_indices(count, closed),
        normals=face_normals,
        color=color,
    )


def vertical_strip_mesh(name: str, points, offset, y0: float, y1: float, color) -> Mesh:
    """Vertical face at a lateral offset, between two heights (curb faces)."""
    if len(points) < 2:
        return Mesh(name=name, positions=[], indices=[], color=color)
    rings, closed = _offset_rings(points, offset)
    count = len(rings)
    positions: list[float] = []
    face_normals: list[float] = []
    for height in (y0, y1):
        for (x, z, nx, nz, _src) in rings:
            positions.extend([x, height, z])
            face_normals.extend([nx, 0.0, nz])
    return Mesh(
        name=name,
        positions=positions,
        indices=_band_indices(count, closed),
        normals=face_normals,
        color=color,
    )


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


def _turn_deg(a, b, c) -> float:
    """Absolute turn angle (degrees) at `b` on the path a-b-c."""
    ax, az = b[0] - a[0], b[1] - a[1]
    bx, bz = c[0] - b[0], c[1] - b[1]
    if math.hypot(ax, az) < 1e-9 or math.hypot(bx, bz) < 1e-9:
        return 0.0
    return abs(math.degrees(math.atan2(ax * bz - az * bx, ax * bx + az * bz)))


def _remove_spikes(
    points: list[tuple[float, float]], max_turn_deg: float = 150.0, passes: int = 8
) -> list[tuple[float, float]]:
    """Drop stray points that double the centreline back on itself.

    A genuine hairpin is smooth (many points, gentle per-point turns), but a single mis-tagged OSM
    node leaves an isolated near-reversal. Left in, it folds the offset ribbon at that spot even
    after smoothing. Removing the sharpest point repeatedly cuts such spikes without touching real
    corners."""
    if len(points) < 4:
        return list(points)
    result = list(points)
    closed = _dist(result[0], result[-1]) < 0.01
    for _ in range(max(0, passes)):
        if len(result) < 4:
            break
        loop = result[:-1] if closed else result
        count = len(loop)
        worst = max_turn_deg
        remove = -1
        for i in range(count):
            if not closed and (i == 0 or i == count - 1):
                continue
            turn = _turn_deg(loop[(i - 1) % count], loop[i], loop[(i + 1) % count])
            if turn > worst:
                worst = turn
                remove = i
        if remove < 0:
            break
        del loop[remove]
        result = loop + ([loop[0]] if closed else [])
    return result


def prepare_centerline(
    points: list[tuple[float, float]], iterations: int, spacing: float
) -> list[tuple[float, float]]:
    """Smooth a closed centreline and resample to a bounded spacing."""
    closed = smooth_closed(points, iterations)
    if spacing > 0:
        closed = resample(closed, spacing)
        if _dist(closed[0], closed[-1]) > 0.01:
            closed.append(closed[0])
    closed = _remove_spikes(closed)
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


def forward_tangent(
    anchor: tuple[float, float],
    polyline: list[tuple[float, float]],
    distance: float = 15.0,
) -> tuple[float, float]:
    """Unit direction of `polyline` a short `distance` ahead of the nearest point to `anchor`.

    This is the local **tangent** of the road. Spawn headings use it instead of the chord from the
    start/finish gate to the *next checkpoint* (~150 m ahead): that chord cuts the corner, so the
    grid started angled off the start line. Falls back to the first segment when degenerate."""
    if len(polyline) < 2:
        return (0.0, -1.0)
    n = len(polyline)
    index = min(range(n), key=lambda i: _dist(polyline[i], anchor))
    remaining = max(1.0, distance)
    i = index
    for _ in range(n):
        a = polyline[i]
        b = polyline[(i + 1) % n]
        segment = _dist(a, b)
        if segment >= remaining and segment > 1e-6:
            return ((b[0] - a[0]) / segment, (b[1] - a[1]) / segment)
        remaining -= segment
        i = (i + 1) % n
    a = polyline[index]
    b = polyline[(index + 1) % n]
    segment = _dist(a, b) or 1.0
    return ((b[0] - a[0]) / segment, (b[1] - a[1]) / segment)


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
        curbs.append(vertical_strip_mesh("curb_face", points, inner, base_y, top, curb_color))
        sidewalks.append(strip_mesh("sidewalk", points, outer, walk_outer, top, sidewalk_color))
    return (
        merge_meshes("curbs", curbs, curb_color),
        merge_meshes("sidewalks", sidewalks, sidewalk_color),
    )


def _unique_centerline(points: list[tuple[float, float]]):
    """Return `(points_without_closure, segments, closed)` for a possibly-closed polyline."""
    closed = len(points) >= 3 and _dist(points[0], points[-1]) < 0.01
    unique = list(points[:-1]) if closed else list(points)
    count = len(unique)
    if closed:
        segments = [(unique[k], unique[(k + 1) % count]) for k in range(count)]
    else:
        segments = [(unique[k], unique[k + 1]) for k in range(count - 1)]
    return unique, segments, closed


def _self_crossing_skip(
    rings: list[tuple[float, float, float, float, int]],
    centerline: list[tuple[float, float]],
    road_half_width: float,
    closed: bool,
) -> list[bool]:
    """Flag offset (barrier) segments that would sit on another part of the road.

    A wall is only a problem where it intrudes on a drivable lane. That happens when a barrier's
    offset line comes within a road half-width of a non-adjacent centreline segment — e.g. a
    **figure-8** (Suzuka) crossover, or the nose of a U-turn where an out-and-back rejoins. Two
    passes running parallel (an out-and-back sharing a street) keep their walls: those sit outside
    the road and merely coincide."""
    count = len(rings)
    seg_count = count if closed else count - 1
    skip = [False] * max(0, seg_count)
    if seg_count < 3 or road_half_width <= 0:
        return skip
    _, segments, _ = _unique_centerline(centerline)
    total = len(segments)
    if total < 3:
        return skip
    reach = road_half_width + 0.3  # wall thickness margin

    # Bucket centreline segments into a grid so each query tests only nearby ones.
    cell = max(reach, 4.0)
    grid: dict[tuple[int, int], list[int]] = {}
    for j, (a, b) in enumerate(segments):
        for cx in range(math.floor(min(a[0], b[0]) / cell), math.floor(max(a[0], b[0]) / cell) + 1):
            for cz in range(math.floor(min(a[1], b[1]) / cell), math.floor(max(a[1], b[1]) / cell) + 1):
                grid.setdefault((cx, cz), []).append(j)

    def near(point: tuple[float, float], own: int) -> bool:
        px, pz = point
        for cx in range(math.floor((px - reach) / cell), math.floor((px + reach) / cell) + 1):
            for cz in range(math.floor((pz - reach) / cell), math.floor((pz + reach) / cell) + 1):
                for j in grid.get((cx, cz), ()):
                    if min(abs(j - own), total - abs(j - own)) <= 2:
                        continue
                    a, b = segments[j]
                    if _point_segment_distance(point, a, b) < reach:
                        return True
        return False

    for i in range(seg_count):
        j = (i + 1) % count
        own = rings[i][4]
        ax, az = rings[i][0], rings[i][1]
        bx, bz = rings[j][0], rings[j][1]
        if near((ax, az), own) or near((bx, bz), own) or near(((ax + bx) / 2, (az + bz) / 2), own):
            skip[i] = True
    return skip


def barriers_mesh(
    points: list[tuple[float, float]],
    offset,
    base_y: float,
    height: float = 1.0,
    thickness: float = 0.3,
    segment_m: float = 4.0,
    road_half_width: float = 0.0,
    color_a=(0.80, 0.16, 0.16, 1.0),
    color_b=(0.92, 0.92, 0.92, 1.0),
    top_color=(0.30, 0.30, 0.32, 1.0),
) -> Mesh:
    """Red/white striped barrier walls down both sides of the centreline (one merged mesh).

    Each side is a thin closed solid (inner face + outer face + top cap) at the given lateral
    `offset` (typically road half-width + curb + sidewalk + a gap), so it has thickness and the
    car cannot tunnel through it. Stripes alternate every `segment_m` metres. Offset segments whose
    wall would sit on another part of the road are dropped (see `_self_crossing_skip`). Corners use
    the same miter/bevel offset as the road, so the wall does not fold at a hairpin."""
    count = len(points)
    if count < 2:
        return Mesh(name="barriers", positions=[], indices=[], color=color_a)
    offs = _hw_list(offset, count)
    y0 = base_y
    y1 = base_y + height
    builder = _Builder()
    for sign in (1.0, -1.0):
        rings, closed = _offset_rings(points, [sign * o for o in offs])
        seg_count = len(rings) if closed else len(rings) - 1
        if seg_count < 1:
            continue
        skip = _self_crossing_skip(rings, points, road_half_width, closed)
        travelled = 0.0
        for i in range(seg_count):
            j = (i + 1) % len(rings)
            ax, az, anx, anz, _src = rings[i]
            bx, bz, bnx, bnz, _src2 = rings[j]
            segment = _dist((ax, az), (bx, bz))
            midpoint = travelled + segment / 2
            travelled += segment
            if skip[i] or segment < 1e-6:
                continue
            color = color_a if int(midpoint // segment_m) % 2 == 0 else color_b
            oa_x, oa_z = ax + anx * thickness, az + anz * thickness
            ob_x, ob_z = bx + bnx * thickness, bz + bnz * thickness
            # Inner face (looks toward the road).
            vi0 = builder.vertex(ax, y0, az, -anx, 0.0, -anz, 0.0, 0.0, color)
            vi1 = builder.vertex(ax, y1, az, -anx, 0.0, -anz, 0.0, 0.0, color)
            vi2 = builder.vertex(bx, y1, bz, -bnx, 0.0, -bnz, 0.0, 0.0, color)
            vi3 = builder.vertex(bx, y0, bz, -bnx, 0.0, -bnz, 0.0, 0.0, color)
            builder.quad(vi0, vi1, vi2, vi3)
            # Outer face (away from the road).
            vo0 = builder.vertex(oa_x, y0, oa_z, anx, 0.0, anz, 0.0, 0.0, color)
            vo1 = builder.vertex(oa_x, y1, oa_z, anx, 0.0, anz, 0.0, 0.0, color)
            vo2 = builder.vertex(ob_x, y1, ob_z, bnx, 0.0, bnz, 0.0, 0.0, color)
            vo3 = builder.vertex(ob_x, y0, ob_z, bnx, 0.0, bnz, 0.0, 0.0, color)
            builder.quad(vo3, vo2, vo1, vo0)
            # Top cap.
            vt0 = builder.vertex(ax, y1, az, 0.0, 1.0, 0.0, 0.0, 0.0, top_color)
            vt1 = builder.vertex(oa_x, y1, oa_z, 0.0, 1.0, 0.0, 0.0, 0.0, top_color)
            vt2 = builder.vertex(ob_x, y1, ob_z, 0.0, 1.0, 0.0, 0.0, 0.0, top_color)
            vt3 = builder.vertex(bx, y1, bz, 0.0, 1.0, 0.0, 0.0, 0.0, top_color)
            builder.quad(vt0, vt1, vt2, vt3)
    return Mesh(
        name="barriers",
        positions=builder.positions,
        indices=builder.indices,
        normals=builder.normals,
        colors=builder.colors,
        color=(1.0, 1.0, 1.0, 1.0),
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
    y: float = 0.03,
    color=(0.13, 0.13, 0.15, 1.0),
    route_half_width: float = 0.0,
) -> Mesh:
    """All drivable ways within `radius_m` of the route, merged into one backdrop mesh.

    Ways that are the race road itself are skipped (`route_half_width` > 0): drawing a second
    ribbon for the same street, a few centimetres under the race road, is what z-fights along the
    whole circuit (the `road` surface and its own `street` copy overlap almost exactly)."""
    pieces: list[Mesh] = []
    corridor = route_half_width + 2.0 if route_half_width > 0 else 0.0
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
        if corridor > 0.0:
            near = sum(1 for point in pts if _polyline_distance(point, route) <= corridor)
            if near >= max(2, int(0.6 * len(pts))):
                continue  # this way *is* the race road, already drawn as `road`
        width = width_by_highway.get(way.highway, default_width)
        pieces.append(strip_mesh("street", pts, width / 2, -width / 2, y, color))
    return merge_meshes("streets", pieces, color)


def _polyline_distance(point: tuple[float, float], line: list[tuple[float, float]]) -> float:
    """Shortest distance from `point` to the polyline `line` (metres)."""
    if len(line) < 2:
        return _dist(point, line[0]) if line else float("inf")
    return min(_point_segment_distance(point, a, b) for a, b in zip(line, line[1:]))


@dataclass
class Building:
    """A building footprint in local metres (x, z) with optional height/roof/colour hints.

    `osm_buildings` and `overture.load_buildings` normalise OSM ways and Overture features into
    this one shape so the geometry code has a single input type."""

    outline: list[tuple[float, float]]
    levels: float | None = None
    height_m: float | None = None
    roof_shape: str | None = None
    roof_height_m: float | None = None
    roof_direction_deg: float | None = None
    wall_color: tuple[float, float, float] | None = None
    roof_color: tuple[float, float, float] | None = None
    occupancy: str | None = None


def osm_buildings(data: OsmData, projection: Projection) -> list[Building]:
    """Convert OSM building ways into `Building` records (projected to local metres)."""
    buildings: list[Building] = []
    for way in data.ways.values():
        if way.building is None or len(way.nodes) < 3:
            continue
        outline = dedupe(
            [projection.to_xy(*data.nodes[node]) for node in way.nodes if node in data.nodes]
        )
        outline = open_polygon(outline)
        if len(outline) < 3:
            continue
        buildings.append(
            Building(
                outline=outline,
                levels=_float_or_none(way.tags.get("building:levels")),
                height_m=_parse_length(way.tags.get("height")),
                roof_shape=way.tags.get("roof:shape"),
                roof_height_m=_parse_length(way.tags.get("roof:height")),
                roof_direction_deg=_float_or_none(way.tags.get("roof:direction")),
                wall_color=_osm_wall_color(way.tags),
                roof_color=_hex_color(way.tags.get("roof:colour")),
                occupancy=way.tags.get("building"),
            )
        )
    return buildings


def _select_buildings(
    buildings: list[Building],
    route: list[tuple[float, float]],
    radius_m: float,
    max_count: int,
    clearance_m: float = 0.0,
) -> list[Building]:
    """Keep buildings whose centroid is within `radius_m` of the route, capped at `max_count`.

    `clearance_m` (typically road half-width + a margin) drops any building that would sit on the
    racing line: a building is skipped when a route point falls inside its footprint or within the
    clearance of one of its edges. This is what stops a converted OSM/Overture footprint from
    becoming a wall across the start straight."""
    selected: list[Building] = []
    for building in buildings:
        outline = building.outline
        centroid = (
            sum(p[0] for p in outline) / len(outline),
            sum(p[1] for p in outline) / len(outline),
        )
        if _min_distance(centroid, route) > radius_m:
            continue
        if clearance_m > 0 and _overlaps_route(outline, route, clearance_m):
            continue
        selected.append(building)
        if len(selected) >= max_count:
            break
    return selected


def _overlaps_route(
    outline: list[tuple[float, float]], route: list[tuple[float, float]], clearance_m: float
) -> bool:
    """True if any route point lies inside the footprint, or within `clearance_m` of an edge."""
    if len(outline) < 3:
        return False
    edges = [
        (outline[i], outline[(i + 1) % len(outline)]) for i in range(len(outline))
    ]
    for point in route:
        for a, b in edges:
            if _point_segment_distance(point, a, b) <= clearance_m:
                return True
        if _point_in_polygon(point, outline):
            return True
    return False


def _point_segment_distance(
    point: tuple[float, float], a: tuple[float, float], b: tuple[float, float]
) -> float:
    dx, dz = b[0] - a[0], b[1] - a[1]
    length_sq = dx * dx + dz * dz
    if length_sq <= 1e-9:
        return _dist(point, a)
    t = ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / length_sq
    t = max(0.0, min(1.0, t))
    return _dist(point, (a[0] + t * dx, a[1] + t * dz))


def _point_in_polygon(point: tuple[float, float], polygon: list[tuple[float, float]]) -> bool:
    inside = False
    count = len(polygon)
    for i in range(count):
        ax, az = polygon[i]
        bx, bz = polygon[(i + 1) % count]
        if (az > point[1]) != (bz > point[1]):
            x_at = ax + (point[1] - az) / (bz - az) * (bx - ax)
            if point[0] < x_at:
                inside = not inside
    return inside


def buildings_mesh(
    buildings: list[Building],
    route: list[tuple[float, float]],
    radius_m: float,
    max_count: int,
    default_levels: int,
    clearance_m: float = 0.0,
) -> Mesh:
    """Flat-topped closed solids used for collision (roofs are cosmetic and omitted here)."""
    positions: list[float] = []
    normals: list[float] = []
    indices: list[int] = []
    for building in _select_buildings(buildings, route, radius_m, max_count, clearance_m):
        _extrude_footprint(
            building.outline,
            _building_height(building, default_levels),
            positions,
            normals,
            indices,
        )
    return Mesh(
        name="buildings",
        positions=positions,
        indices=indices,
        normals=normals,
        color=(0.62, 0.6, 0.56, 1.0),
    )


def _building_height(building: Building, default_levels: int) -> float:
    if building.height_m is not None:
        return max(3.0, building.height_m)
    if building.levels is not None:
        return max(1.0, building.levels) * 3.0
    return default_levels * 3.0


def _parse_length(value: str | None) -> float | None:
    if value is None:
        return None
    try:
        return max(0.0, float(str(value).rstrip("m ")))
    except ValueError:
        return None


def _float_or_none(value: str | None) -> float | None:
    if value is None:
        return None
    try:
        return float(value)
    except ValueError:
        return None


def _hex_color(value: str | None) -> tuple[float, float, float] | None:
    if not value or not value.startswith("#"):
        return None
    digits = value[1:]
    if len(digits) == 3:
        digits = "".join(ch * 2 for ch in digits)
    if len(digits) != 6:
        return None
    try:
        return (
            int(digits[0:2], 16) / 255.0,
            int(digits[2:4], 16) / 255.0,
            int(digits[4:6], 16) / 255.0,
        )
    except ValueError:
        return None


def _osm_wall_color(tags: dict[str, str]) -> tuple[float, float, float] | None:
    material = tags.get("building:material", "").lower()
    if material in ("glass", "mirror"):
        return (0.52, 0.62, 0.74)
    if material in ("brick",):
        return (0.72, 0.52, 0.44)
    if material in ("concrete", "cement"):
        return (0.70, 0.70, 0.68)
    if material in ("wood",):
        return (0.60, 0.50, 0.38)
    return _hex_color(tags.get("building:colour"))


# Stylized building palette: OSM `building=*` value -> flat wall colour. Unlisted values fall back
# to DEFAULT_BUILDING_COLOR. Kept low-saturation so the shared matte window texture reads on top.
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
    # Overture occupancy classes/subtypes not already covered above.
    "religious": (0.70, 0.64, 0.56),
    "transportation": (0.60, 0.60, 0.62),
    "service": (0.64, 0.62, 0.58),
    "outbuilding": (0.70, 0.66, 0.58),
    "warehouse": (0.64, 0.62, 0.58),
    "government": (0.74, 0.72, 0.64),
    "education": (0.76, 0.72, 0.60),
}


def _palette_color(kind: str | None) -> tuple[float, float, float]:
    if kind:
        return BUILDING_COLORS.get(kind.lower(), DEFAULT_BUILDING_COLOR)
    return DEFAULT_BUILDING_COLOR


def _building_color(tags: dict[str, str]) -> tuple[float, float, float]:
    return _osm_wall_color(tags) or _palette_color(tags.get("building"))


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


@dataclass
class RoofPolicy:
    """How to roof buildings that carry no explicit `roof_shape`.

    `bands` is a list of `(max_levels, shape)` tried in order (ascending), e.g.
    `[(4, "gable"), (8, "mansard"), (999, "flat")]` for a Paris look."""

    default_shape: str = "flat"
    height_frac: float = 0.25
    bands: list[tuple[float, str]] = field(default_factory=list)


# Per-shape roof-top scale (major axis, minor axis) about the footprint centroid. Reducing the
# cross-section of the top polygon produces the sloped faces; "gable" keeps the long axis and
# collapses the short one into a ridge.
SHAPE_SCALES: dict[str, tuple[float, float]] = {
    "flat": (1.0, 1.0),
    "hip": (0.75, 0.75),
    "mansard": (0.62, 0.62),
    "gable": (0.98, 0.10),
    "pyramid": (0.05, 0.05),
    "skillion": (0.55, 0.9),
}

_ROOF_ALIASES: dict[str, str] = {
    "flat": "flat",
    "gabled": "gable",
    "gable": "gable",
    "saltbox": "gable",
    "hipped": "hip",
    "hip": "hip",
    "half-hipped": "hip",
    "gambrel": "hip",
    "mansard": "mansard",
    "pyramidal": "pyramid",
    "pyramid": "pyramid",
    "onion": "pyramid",
    "dome": "pyramid",
    "round": "pyramid",
    "skillion": "skillion",
}


def _normalize_roof_shape(shape: str | None) -> str | None:
    if not shape:
        return None
    return _ROOF_ALIASES.get(shape.strip().lower())


def _roof_shape_for(building: Building, levels: float, policy: RoofPolicy) -> str:
    tagged = _normalize_roof_shape(building.roof_shape)
    if tagged is not None:
        return tagged
    for max_levels, band_shape in policy.bands:
        if levels <= max_levels:
            return _normalize_roof_shape(band_shape) or policy.default_shape
    return _normalize_roof_shape(policy.default_shape) or "flat"


def buildings_visual(
    buildings: list[Building],
    route: list[tuple[float, float]],
    radius_m: float,
    max_count: int,
    default_levels: int,
    facade_tile_m: float = 3.0,
    roof_policy: RoofPolicy | None = None,
    clearance_m: float = 0.0,
) -> tuple[Mesh, Mesh]:
    """Buildings as coloured wall/roof meshes (vertex colours + shared matte window texture).

    Collision is the closed solid from `buildings_mesh`; this pair is purely the look, so the car
    can be blocked by a flat-topped barrier while the roof above is styled."""
    policy = roof_policy or RoofPolicy()
    walls = _Builder()
    roofs = _Builder()
    # One texture tile covers FACADE_CELLS windows (see textures.facade_png).
    span = max(0.5, facade_tile_m * FACADE_CELLS)

    for building in _select_buildings(buildings, route, radius_m, max_count, clearance_m):
        height = _building_height(building, default_levels)
        wall_color = building.wall_color or _palette_color(building.occupancy)
        roof_color = building.roof_color or _roof_color(wall_color)
        _extrude_walls(building.outline, height, span, wall_color, walls)

        levels = building.levels if building.levels is not None else height / 3.0
        shape = _roof_shape_for(building, levels, policy)
        roof_height = (
            building.roof_height_m
            if building.roof_height_m is not None
            else policy.height_frac * height
        )
        if policy.height_frac <= 0 and shape != "flat":
            shape = "flat"
        _add_roof(
            building.outline,
            height,
            roof_height,
            shape,
            building.roof_direction_deg,
            roof_color,
            roofs,
        )

    wall_mesh = Mesh(
        name="building_walls",
        positions=walls.positions,
        indices=walls.indices,
        normals=walls.normals,
        color=(1.0, 1.0, 1.0, 1.0),
        uvs=walls.uvs,
        colors=walls.colors,
        base_color_texture="facade",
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


def _extrude_walls(
    footprint: list[tuple[float, float]],
    height: float,
    span: float,
    wall_color: tuple[float, float, float],
    walls: _Builder,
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


def _add_roof(
    footprint: list[tuple[float, float]],
    wall_top: float,
    roof_height: float,
    shape: str,
    direction_deg: float | None,
    color: tuple[float, float, float],
    roofs: _Builder,
) -> None:
    if shape == "flat" or roof_height <= 0.01:
        _cap(footprint, wall_top, color, roofs)
        return

    major, minor = SHAPE_SCALES.get(shape, SHAPE_SCALES["hip"])
    top = _roof_top(footprint, major, minor, direction_deg)
    top_y = wall_top + roof_height

    n = len(footprint)
    for i in range(n):
        j = (i + 1) % n
        p0 = (footprint[i][0], wall_top, footprint[i][1])
        p1 = (footprint[j][0], wall_top, footprint[j][1])
        p2 = (top[j][0], top_y, top[j][1])
        p3 = (top[i][0], top_y, top[i][1])
        nx, ny, nz = _up_normal(p0, p1, p2)
        a = roofs.vertex(p0[0], p0[1], p0[2], nx, ny, nz, 0.0, 0.0, color)
        b = roofs.vertex(p1[0], p1[1], p1[2], nx, ny, nz, 0.0, 0.0, color)
        c = roofs.vertex(p2[0], p2[1], p2[2], nx, ny, nz, 0.0, 0.0, color)
        d = roofs.vertex(p3[0], p3[1], p3[2], nx, ny, nz, 0.0, 0.0, color)
        roofs.quad(a, b, c, d)

    _cap(top, top_y, color, roofs)


def _cap(
    polygon: list[tuple[float, float]],
    y: float,
    color: tuple[float, float, float],
    roofs: _Builder,
) -> None:
    ring = [roofs.vertex(x, y, z, 0.0, 1.0, 0.0, 0.0, 0.0, color) for (x, z) in polygon]
    for (i, j, k) in _triangulate(polygon):
        roofs.indices.extend((ring[i], ring[j], ring[k]))


def _roof_top(
    footprint: list[tuple[float, float]],
    major: float,
    minor: float,
    direction_deg: float | None,
) -> list[tuple[float, float]]:
    """Scale the footprint toward its centroid along ridge/perpendicular axes to form the roof top."""
    n = len(footprint)
    cx = sum(p[0] for p in footprint) / n
    cz = sum(p[1] for p in footprint) / n

    if direction_deg is not None:
        theta = math.radians(direction_deg)
        ux, uz = math.sin(theta), -math.cos(theta)  # bearing clockwise from north (north = -Z)
    else:
        ux, uz = _longest_edge_direction(footprint)
    vx, vz = -uz, ux

    top: list[tuple[float, float]] = []
    for x, z in footprint:
        rx, rz = x - cx, z - cz
        along = (rx * ux + rz * uz) * major
        across = (rx * vx + rz * vz) * minor
        top.append((cx + along * ux + across * vx, cz + along * uz + across * vz))
    return top


def _longest_edge_direction(footprint: list[tuple[float, float]]) -> tuple[float, float]:
    n = len(footprint)
    best = (1.0, 0.0)
    best_length = 0.0
    for i in range(n):
        j = (i + 1) % n
        ex = footprint[j][0] - footprint[i][0]
        ez = footprint[j][1] - footprint[i][1]
        length = math.hypot(ex, ez)
        if length > best_length:
            best_length = length
            best = (ex / length, ez / length)
    return best


def _up_normal(
    p0: tuple[float, float, float],
    p1: tuple[float, float, float],
    p2: tuple[float, float, float],
) -> tuple[float, float, float]:
    ex, ey, ez = p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]
    fx, fy, fz = p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]
    nx = ey * fz - ez * fy
    ny = ez * fx - ex * fz
    nz = ex * fy - ey * fx
    length = math.hypot(nx, ny, nz) or 1.0
    nx, ny, nz = nx / length, ny / length, nz / length
    if ny < 0:
        nx, ny, nz = -nx, -ny, -nz
    return nx, ny, nz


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
