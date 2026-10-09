"""Road-graph helpers.

Three ways to get a route, in order of preference:
1. `resolve_route` — snap typed GeoJSON waypoints to the road graph and connect them with
   shortest paths (the ergonomic option).
2. `chain_ways` — order explicit OSM way ids into a loop.
3. `auto_loop` — best-effort heuristic cycle finder."""
from __future__ import annotations

import heapq
import math

from .geometry import Projection
from .osm import OsmData

# Highways usable as race roads (excludes footpaths, cycleways, steps, etc.). `raceway` is a real
# racetrack (e.g. Autodrome de Linas-Montlhéry) — a legitimate circuit surface.
DRIVABLE = {
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "living_street",
    "service",
    "road",
    "raceway",
    "motorway_link",
    "trunk_link",
    "primary_link",
    "secondary_link",
    "tertiary_link",
}


def drivable_ways(data: OsmData) -> dict[int, list[int]]:
    result: dict[int, list[int]] = {}
    for way in data.ways.values():
        if way.highway in DRIVABLE and len(way.nodes) >= 2:
            result[way.id] = way.nodes
    return result


def build_graph(
    data: OsmData, projection: Projection
) -> dict[int, list[tuple[int, float]]]:
    """Undirected weighted graph (metres) over drivable road nodes."""
    adjacency: dict[int, list[tuple[int, float]]] = {}
    for way in data.ways.values():
        if way.highway not in DRIVABLE or len(way.nodes) < 2:
            continue
        for a, b in zip(way.nodes, way.nodes[1:]):
            if a not in data.nodes or b not in data.nodes:
                continue
            ax, az = projection.to_xy(*data.nodes[a])
            bx, bz = projection.to_xy(*data.nodes[b])
            weight = math.hypot(ax - bx, az - bz)
            adjacency.setdefault(a, []).append((b, weight))
            adjacency.setdefault(b, []).append((a, weight))
    return adjacency


def nearest_node(
    data: OsmData, projection: Projection, lat: float, lon: float, routable: set[int]
) -> tuple[int | None, float]:
    x, z = projection.to_xy(lat, lon)
    best: int | None = None
    best_sq = float("inf")
    for node_id, (node_lat, node_lon) in data.nodes.items():
        if node_id not in routable:
            continue
        nx, nz = projection.to_xy(node_lat, node_lon)
        distance_sq = (nx - x) ** 2 + (nz - z) ** 2
        if distance_sq < best_sq:
            best_sq = distance_sq
            best = node_id
    return best, math.sqrt(best_sq)


def shortest_path(
    adjacency: dict[int, list[tuple[int, float]]], start: int, goal: int
) -> list[int] | None:
    if start == goal:
        return [start]
    distances: dict[int, float] = {start: 0.0}
    previous: dict[int, int] = {}
    queue: list[tuple[float, int]] = [(0.0, start)]
    visited: set[int] = set()
    while queue:
        distance, node = heapq.heappop(queue)
        if node in visited:
            continue
        visited.add(node)
        if node == goal:
            break
        for neighbour, weight in adjacency.get(node, []):
            candidate = distance + weight
            if candidate < distances.get(neighbour, float("inf")):
                distances[neighbour] = candidate
                previous[neighbour] = node
                heapq.heappush(queue, (candidate, neighbour))
    if goal not in distances:
        return None
    path = [goal]
    while path[-1] != start:
        path.append(previous[path[-1]])
    path.reverse()
    return path


def largest_component(adjacency: dict[int, list[tuple[int, float]]]) -> set[int]:
    """The biggest connected group of drivable nodes.

    Extracts often contain tiny disconnected fragments (isolated service aisles, partial ways
    clipped by the bbox). A circuit lives on the main street network, so route points snap to the
    largest component — otherwise a nearby fragment can swallow a waypoint and make the loop
    unresolvable."""
    seen: set[int] = set()
    best: set[int] = set()
    for start in adjacency:
        if start in seen:
            continue
        stack = [start]
        seen.add(start)
        component = {start}
        while stack:
            node = stack.pop()
            for neighbour, _ in adjacency.get(node, []):
                if neighbour not in seen:
                    seen.add(neighbour)
                    component.add(neighbour)
                    stack.append(neighbour)
        if len(component) > len(best):
            best = component
    return best


def resolve_route(
    data: OsmData,
    projection: Projection,
    via_latlon: list[tuple[float, float]],
    snap_tolerance_m: float = 60.0,
) -> tuple[list[int], list[int]]:
    """Snap each waypoint to the road graph and connect consecutive points (closing the loop).

    Returns the ordered node sequence and the snapped node id per waypoint."""
    if len(via_latlon) < 2:
        raise SystemExit("a route needs at least 2 points")

    adjacency = build_graph(data, projection)
    routable = largest_component(adjacency)

    snapped: list[int] = []
    for index, (lat, lon) in enumerate(via_latlon):
        node, distance = nearest_node(data, projection, lat, lon, routable)
        if node is None:
            raise SystemExit("no drivable road in the extract; widen the bbox or re-fetch")
        if distance > snap_tolerance_m:
            print(
                f"warning: route point {index} snapped {distance:.0f} m to the nearest road "
                f"(tolerance {snap_tolerance_m:.0f} m)"
            )
        snapped.append(node)

    sequence: list[int] = []
    for index in range(len(snapped)):
        start = snapped[index]
        goal = snapped[(index + 1) % len(snapped)]
        leg = shortest_path(adjacency, start, goal)
        if leg is None:
            raise SystemExit(
                f"no drivable path between route points {index} and {(index + 1) % len(snapped)}; "
                "add a via point or widen the bbox"
            )
        if sequence and sequence[-1] == leg[0]:
            sequence.extend(leg[1:])
        else:
            sequence.extend(leg)
    return sequence, snapped


def chain_ways(data: OsmData, way_ids: list[int]) -> list[int]:
    """Order the given ways into a single node sequence, flipping as needed."""
    ways = [data.ways[w] for w in way_ids if w in data.ways]
    if not ways:
        return []
    sequence = list(ways[0].nodes)
    remaining = ways[1:]
    while remaining:
        end = sequence[-1]
        match = None
        for way in remaining:
            if way.nodes[0] == end:
                match = (way, way.nodes[1:])
                break
            if way.nodes[-1] == end:
                match = (way, list(reversed(way.nodes))[1:])
                break
        if match is None:
            break
        way, nodes = match
        sequence.extend(nodes)
        remaining.remove(way)
    return sequence


def auto_loop(data: OsmData, min_nodes: int = 12, max_expansions: int = 200_000) -> list[int]:
    """Best-effort: find a reasonably large cycle in the drivable graph.

    Heuristic bounded DFS. For a reliable loop, pass a route spec instead.
    """
    ways = drivable_ways(data)
    adjacency: dict[int, list[int]] = {}
    for nodes in ways.values():
        for a, b in zip(nodes, nodes[1:]):
            adjacency.setdefault(a, []).append(b)
            adjacency.setdefault(b, []).append(a)

    starts = sorted(adjacency, key=lambda n: len(adjacency[n]), reverse=True)[:40]
    best: list[int] = []
    expansions = 0

    for start in starts:
        path = [start]
        visited = {start}

        def dfs(node: int, depth: int) -> list[int] | None:
            nonlocal expansions
            expansions += 1
            if expansions > max_expansions:
                return None
            if depth > 400:
                return None
            for neighbour in adjacency.get(node, []):
                if neighbour == start and len(path) >= min_nodes:
                    return list(path)
                if neighbour in visited:
                    continue
                visited.add(neighbour)
                path.append(neighbour)
                found = dfs(neighbour, depth + 1)
                if found is not None:
                    return found
                path.pop()
                visited.remove(neighbour)
            return None

        cycle = dfs(start, 0)
        if cycle is not None and len(cycle) > len(best):
            best = cycle
        if expansions > max_expansions:
            break

    return best
