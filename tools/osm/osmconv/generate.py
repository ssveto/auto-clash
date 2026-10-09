"""Generate a twisty closed route from the drivable road graph. Standard library only.

Two node-disjoint shortest paths (with randomised weights) between a random pair of nearby nodes
form a simple cycle; the search keeps the cycle with the most corners that best matches a target
length and encloses real area. Deterministic for a given seed.

This is not a substitute for a curated layout (a real racing circuit or a hand-traced route) — it
is a quick way to spin up a technical circuit through a city's streets. Feed the output to
`build` via `route_geojson`.
"""
from __future__ import annotations

import heapq
import math
import random
from dataclasses import dataclass

from .geometry import Projection
from .osm import OsmData
from .route import build_graph, largest_component


@dataclass
class GeneratedRoute:
    """A closed route as GeoJSON `[lon, lat]` vertices (the closing vertex is implicit)."""

    coordinates: list[list[float]]
    length_m: float
    turns: int
    area_m2: float


def generate_route(
    data: OsmData,
    projection: Projection,
    center_latlon: tuple[float, float],
    radius_m: float = 750.0,
    min_length_m: float = 2200.0,
    max_length_m: float = 3800.0,
    seeds: int = 4000,
    turn_threshold_deg: float = 50.0,
    min_area_m2: float = 150_000.0,
    ab_min_m: float = 450.0,
    ab_max_m: float = 1300.0,
) -> GeneratedRoute | None:
    """Search for a good cycle. Returns `None` if nothing meets the constraints."""
    adjacency = build_graph(data, projection)
    component = largest_component(adjacency)
    if not component:
        return None
    xy = {n: projection.to_xy(*data.nodes[n]) for n in component}
    cx, cz = projection.to_xy(*center_latlon)
    center = min(component, key=lambda n: (xy[n][0] - cx) ** 2 + (xy[n][1] - cz) ** 2)
    local = [n for n in component if _dist(xy, n, center) <= radius_m]
    if len(local) < 12:
        return None

    turn_threshold = math.radians(turn_threshold_deg)
    best: tuple[list[int], float, int, float] | None = None
    best_score = -1.0

    for seed in range(seeds):
        rng = random.Random(seed)
        a = local[rng.randrange(len(local))]
        b = local[rng.randrange(len(local))]
        if not (ab_min_m <= _dist(xy, a, b) <= ab_max_m):
            continue
        weights = {
            (min(u, v), max(u, v)): w * (0.4 + rng.random() * 1.2)
            for u, edges in adjacency.items()
            for v, w in edges
        }
        first = _dijkstra(adjacency, xy, weights, a, b, blocked=set())
        if first is None:
            continue
        second = _dijkstra(adjacency, xy, weights, b, a, blocked=set(first[1:-1]))
        if second is None:
            continue
        cycle = first + second[1:]
        if cycle[0] != cycle[-1]:
            cycle.append(cycle[0])
        if len(set(cycle)) != len(cycle) - 1:
            continue
        length = _length(xy, cycle)
        if not (min_length_m <= length <= max_length_m):
            continue
        area = _area(xy, cycle)
        if area < min_area_m2:
            continue
        turns = _turns(xy, cycle, turn_threshold)
        score = turns + area / 60_000.0 - abs(length - (min_length_m + max_length_m) / 2) / 400.0
        if score > best_score:
            best_score = score
            best = (cycle, length, turns, area)

    if best is None:
        return None

    cycle, length, turns, area = best
    coords = []
    for node in cycle:
        lat, lon = projection.to_latlon(*xy[node])
        coords.append([round(lon, 6), round(lat, 6)])
    if len(coords) >= 2 and coords[0] == coords[-1]:
        coords = coords[:-1]
    coords = _decimate(coords, projection)
    coords = _rotate_to_straightest(coords, projection)
    return GeneratedRoute(coordinates=coords, length_m=length, turns=turns, area_m2=area)


def route_feature(name: str, coordinates: list[list[float]]) -> dict:
    """Wrap route vertices as the `FeatureCollection` accepted by `route_geojson`."""
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"name": name, "is_closed_loop": True},
                "geometry": {"type": "LineString", "coordinates": coordinates},
            }
        ],
    }


def _dijkstra(adjacency, xy, weights, source, target, blocked):
    if source in blocked or target in blocked:
        return None
    best = {source: 0.0}
    previous: dict[int, int] = {}
    queue = [(0.0, source)]
    seen: set[int] = set()
    while queue:
        distance, node = heapq.heappop(queue)
        if node in seen:
            continue
        seen.add(node)
        if node == target:
            break
        for neighbour, weight in adjacency.get(node, []):
            if neighbour in blocked:
                continue
            candidate = distance + weights.get((min(node, neighbour), max(node, neighbour)), weight)
            if candidate < best.get(neighbour, float("inf")):
                best[neighbour] = candidate
                previous[neighbour] = node
                heapq.heappush(queue, (candidate, neighbour))
    if target not in best:
        return None
    path = [target]
    while path[-1] != source:
        path.append(previous[path[-1]])
    path.reverse()
    return path


def _dist(xy, a, b) -> float:
    ax, az = xy[a]
    bx, bz = xy[b]
    return math.hypot(ax - bx, az - bz)


def _heading(xy, a, b) -> float:
    ax, az = xy[a]
    bx, bz = xy[b]
    return math.atan2(bz - az, bx - ax)


def _turn(xy, a, b, c) -> float:
    return abs((_heading(xy, b, c) - _heading(xy, a, b) + math.pi) % (2 * math.pi) - math.pi)


def _length(xy, nodes) -> float:
    return sum(_dist(xy, nodes[i], nodes[i + 1]) for i in range(len(nodes) - 1))


def _area(xy, nodes) -> float:
    total = 0.0
    for i in range(len(nodes) - 1):
        x1, z1 = xy[nodes[i]]
        x2, z2 = xy[nodes[i + 1]]
        total += x1 * z2 - x2 * z1
    return abs(total) * 0.5


def _turns(xy, nodes, threshold: float) -> int:
    return sum(1 for i in range(1, len(nodes) - 1) if _turn(xy, nodes[i - 1], nodes[i], nodes[i + 1]) > threshold)


def _local(projection: Projection, coordinates: list[list[float]]) -> list[tuple[float, float]]:
    return [projection.to_xy(lat, lon) for lon, lat in coordinates]


def _decimate(coordinates: list[list[float]], projection: Projection, min_gap_m: float = 8.0):
    """Drop vertices closer than `min_gap_m` to the previous kept one (intersection clutter)."""
    if not coordinates:
        return coordinates
    local = _local(projection, coordinates)
    kept = [0]
    for i in range(1, len(coordinates)):
        px, pz = local[kept[-1]]
        x, z = local[i]
        if math.hypot(x - px, z - pz) >= min_gap_m:
            kept.append(i)
    return [coordinates[i] for i in kept]


def _rotate_to_straightest(coordinates: list[list[float]], projection: Projection, angle_deg: float = 25.0):
    """Rotate the loop so start/finish sits on the longest clear straight (good for the grid start)."""
    n = len(coordinates)
    if n < 4:
        return coordinates
    local = _local(projection, coordinates)

    def turn_at(i: int) -> float:
        a, b, c = local[(i - 1) % n], local[i % n], local[(i + 1) % n]
        return abs((math.atan2(c[1] - b[1], c[0] - b[0]) - math.atan2(b[1] - a[1], b[0] - a[0]) + math.pi) % (2 * math.pi) - math.pi)

    limit = math.radians(angle_deg)

    def clear_distance(i: int) -> float:
        total = 0.0
        j = i
        for _ in range(n):
            ax, az = local[j % n]
            bx, bz = local[(j + 1) % n]
            total += math.hypot(bx - ax, bz - az)
            j += 1
            if turn_at(j % n) > limit:
                break
        return total

    start = max(range(n), key=lambda i: clear_distance(i))
    return coordinates[start:] + coordinates[:start]
