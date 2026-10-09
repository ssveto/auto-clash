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
    data: OsmData, projection: Projection, only: set[str] | None = None
) -> dict[int, list[tuple[int, float]]]:
    """Undirected weighted graph (metres) over drivable road nodes.

    `only` restricts to certain `highway` values (e.g. `{"raceway"}`)."""
    adjacency: dict[int, list[tuple[int, float]]] = {}
    for way in data.ways.values():
        if way.highway not in DRIVABLE or len(way.nodes) < 2:
            continue
        if only is not None and way.highway not in only:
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


def longest_cycle(
    data: OsmData,
    projection: Projection,
    only: set[str] | None = None,
    snap_m: float = 8.0,
    max_edges: int = 8000,
) -> list[int]:
    """The main loop of a permanent circuit, found by removing each edge in turn and taking the
    shortest path between its endpoints; the candidate enclosing the largest **area** is the circuit
    (pit lanes, kart tracks and service roads enclose little).

    `only={"raceway"}` restricts to racetrack ways. Nodes within `snap_m` are merged first, because
    OSM often leaves adjacent circuit segments unconnected (they share a location, not a node)."""
    ways = [
        way
        for way in data.ways.values()
        if way.highway in DRIVABLE
        and (only is None or way.highway in only)
        and len(way.nodes) >= 2
    ]
    node_ids = {node for way in ways for node in way.nodes if node in data.nodes}
    if not node_ids:
        return []

    parent: dict[int, int] = {node: node for node in node_ids}

    def find(node: int) -> int:
        root = node
        while parent[root] != root:
            root = parent[root]
        while parent[node] != root:
            parent[node], node = root, parent[node]
        return root

    xy = {node: projection.to_xy(*data.nodes[node]) for node in node_ids}
    cell = max(snap_m, 1.0)
    grid: dict[tuple[int, int], list[int]] = {}
    for node in node_ids:
        x, z = xy[node]
        grid.setdefault((int(x // cell), int(z // cell)), []).append(node)
    for (cx, cz), bucket in grid.items():
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                other = grid.get((cx + dx, cz + dz))
                if other is None:
                    continue
                for a in bucket:
                    for b in other:
                        if a < b and math.hypot(xy[a][0] - xy[b][0], xy[a][1] - xy[b][1]) <= snap_m:
                            ra, rb = find(a), find(b)
                            if ra != rb:
                                parent[ra] = rb

    adjacency: dict[int, list[tuple[int, float]]] = {}
    for way in ways:
        sequence = [find(node) for node in way.nodes if node in data.nodes]
        merged: list[int] = []
        for node in sequence:
            if not merged or merged[-1] != node:
                merged.append(node)
        for a, b in zip(merged, merged[1:]):
            if a == b:
                continue
            ax, az = xy[a]
            bx, bz = xy[b]
            weight = math.hypot(ax - bx, az - bz)
            adjacency.setdefault(a, []).append((b, weight))
            adjacency.setdefault(b, []).append((a, weight))

    edges: dict[tuple[int, int], float] = {}
    for node, neighbours in adjacency.items():
        for neighbour, weight in neighbours:
            key = (node, neighbour) if node < neighbour else (neighbour, node)
            edges[key] = weight
    if not edges or len(edges) > max_edges:
        return []

    best: list[int] = []
    best_area = -1.0
    for (a, b) in edges:
        path = _shortest_path_avoiding(adjacency, a, b, a, b)
        if path is None:
            continue
        area = _polygon_area([xy[node] for node in path])
        if area > best_area:
            best_area = area
            best = path
    return best


def _polygon_area(points: list[tuple[float, float]]) -> float:
    total = 0.0
    for (x1, z1), (x2, z2) in zip(points, points[1:] + points[:1]):
        total += x1 * z2 - x2 * z1
    return abs(total) * 0.5


def _shortest_path_avoiding(
    adjacency: dict[int, list[tuple[int, float]]], start: int, goal: int, ea: int, eb: int
) -> list[int] | None:
    """Dijkstra from `start` to `goal` that may not traverse the edge `ea`-`eb`."""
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
            if (node == ea and neighbour == eb) or (node == eb and neighbour == ea):
                continue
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


def auto_loop(
    data: OsmData,
    min_nodes: int = 12,
    max_expansions: int = 200_000,
    only: set[str] | None = None,
) -> list[int]:
    """Best-effort: find a reasonably large cycle in the drivable graph.

    `only` restricts the search to certain `highway` values (e.g. `{"raceway"}` to find a permanent
    circuit). Heuristic bounded DFS. For a reliable loop, pass a route spec instead.
    """
    ways = drivable_ways(data)
    if only is not None:
        ways = {way_id: nodes for way_id, nodes in ways.items() if data.ways[way_id].highway in only}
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
