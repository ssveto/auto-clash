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


def _merge_coincident(
    data: OsmData, projection: Projection, node_ids: set[int], snap_m: float
) -> dict[int, int]:
    """Union-find that merges nodes closer than `snap_m` (OSM often splits a junction into two
    coincident nodes). Returns node -> representative."""
    parent = {node: node for node in node_ids}

    def find(node: int) -> int:
        root = node
        while parent[root] != root:
            root = parent[root]
        while parent[node] != root:
            parent[node], node = root, parent[node]
        return root

    if snap_m > 0:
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
                            if a < b and math.hypot(
                                xy[a][0] - xy[b][0], xy[a][1] - xy[b][1]
                            ) <= snap_m:
                                ra, rb = find(a), find(b)
                                if ra != rb:
                                    parent[ra] = rb
    return {node: find(node) for node in node_ids}


def _join(
    data: OsmData,
    projection: Projection,
    adjacency: dict[int, set[int]],
    lengths: dict[tuple[int, int], float],
    a: int,
    b: int,
) -> None:
    """Add a straight closing edge between two open ends."""
    key = (a, b) if a < b else (b, a)
    x, z = projection.to_xy(*data.nodes[a])
    ex, ez = projection.to_xy(*data.nodes[b])
    lengths[key] = math.hypot(x - ex, z - ez)
    adjacency.setdefault(a, set()).add(b)
    adjacency.setdefault(b, set()).add(a)


def _add_path(
    data: OsmData,
    projection: Projection,
    adjacency: dict[int, set[int]],
    lengths: dict[tuple[int, int], float],
    path: list[int],
) -> None:
    for a, b in zip(path, path[1:]):
        if a == b:
            continue
        _join(data, projection, adjacency, lengths, a, b)


def _close_gap(
    data: OsmData,
    projection: Projection,
    adjacency: dict[int, set[int]],
    lengths: dict[tuple[int, int], float],
    a: int,
    b: int,
    graph: dict[int, list[tuple[int, float]]] | None,
    report: dict | None,
) -> None:
    """Close a start/finish gap, preferring a real drivable road path over a straight chord.

    OSM often leaves the two ends of a circuit unconnected. A straight chord across a long gap adds
    a fabricated straight (and can cut across the layout); routing the gap through the surrounding
    drivable roads avoids that whenever a short road path exists. Falls back to the chord and
    records it, so `build` can warn about an incomplete extract."""
    ax, az = projection.to_xy(*data.nodes[a])
    bx, bz = projection.to_xy(*data.nodes[b])
    straight = math.hypot(ax - bx, az - bz)
    path: list[int] | None = None
    path_length = 0.0
    if graph is not None and straight > 1.0:
        candidate = shortest_path(graph, a, b)
        if candidate is not None and len(candidate) >= 2:
            length = 0.0
            adds_new_edge = False
            for u, v in zip(candidate, candidate[1:]):
                key = (u, v) if u < v else (v, u)
                if key not in lengths:
                    adds_new_edge = True
                ux, uz = projection.to_xy(*data.nodes[u])
                vx, vz = projection.to_xy(*data.nodes[v])
                length += math.hypot(ux - vx, uz - vz)
            # Only use a road path that is a genuine alternative bridge (not the circuit retraced)
            # and reasonably direct; otherwise a straight chord is the honest answer.
            if adds_new_edge and length <= max(2.0 * straight, straight + 120.0):
                path = candidate
                path_length = length
    if path is not None:
        _add_path(data, projection, adjacency, lengths, path)
        if report is not None:
            report["close_gap_m"] = round(straight, 1)
            report["close_via"] = "roads"
            report["close_path_m"] = round(path_length, 1)
    else:
        _join(data, projection, adjacency, lengths, a, b)
        if report is not None:
            report["close_gap_m"] = round(straight, 1)
            report["close_via"] = "straight"


def _largest_component(
    adjacency: dict[int, set[int]], lengths: dict[tuple[int, int], float]
) -> set[int]:
    seen: set[int] = set()
    best: set[int] = set()
    best_length = -1.0
    for start in adjacency:
        if start in seen:
            continue
        stack = [start]
        seen.add(start)
        component = {start}
        while stack:
            node = stack.pop()
            for neighbour in adjacency[node]:
                if neighbour not in seen:
                    seen.add(neighbour)
                    component.add(neighbour)
                    stack.append(neighbour)
        length = sum(
            lengths[(a, b)]
            for a in component
            for b in adjacency[a]
            if a < b and (a, b) in lengths
        )
        if length > best_length:
            best_length = length
            best = component
    return best


def _dijkstra_tree(
    adjacency: dict[int, set[int]], lengths: dict[tuple[int, int], float], start: int
) -> tuple[dict[int, float], dict[int, int]]:
    distances: dict[int, float] = {start: 0.0}
    previous: dict[int, int] = {}
    queue: list[tuple[float, int]] = [(0.0, start)]
    visited: set[int] = set()
    while queue:
        distance, node = heapq.heappop(queue)
        if node in visited:
            continue
        visited.add(node)
        for neighbour in adjacency.get(node, ()):
            key = (node, neighbour) if node < neighbour else (neighbour, node)
            candidate = distance + lengths[key]
            if candidate < distances.get(neighbour, float("inf")):
                distances[neighbour] = candidate
                previous[neighbour] = node
                heapq.heappush(queue, (candidate, neighbour))
    return distances, previous


def _pairings(items: list[int]):
    """All perfect matchings of an even-length list (small T only)."""
    if not items:
        yield []
        return
    first = items[0]
    for index in range(1, len(items)):
        partner = items[index]
        rest = items[1:index] + items[index + 1 :]
        for tail in _pairings(rest):
            yield [(first, partner), *tail]


def _hierholzer_walk(adjacency: dict[int, set[int]], start: int) -> list[int]:
    """Ordered node sequence of an Eulerian circuit (all degrees even, connected)."""
    local = {node: set(neighbours) for node, neighbours in adjacency.items()}
    stack = [start]
    out: list[int] = []
    while stack:
        node = stack[-1]
        if local.get(node):
            neighbour = local[node].pop()
            local[neighbour].discard(node)
            stack.append(neighbour)
        else:
            out.append(stack.pop())
    out.reverse()
    return out


def raceway_loop(
    data: OsmData,
    projection: Projection,
    way_ids: list[int] | None = None,
    only: set[str] | None = None,
    snap_m: float = 0.0,
    max_join_nodes: int = 14,
    report: dict | None = None,
) -> list[int]:
    """The racing loop of a permanent circuit as an ordered closed trail of node ids.

    Permanent circuits are mapped as `highway=raceway` ways meeting at junctions, with pit lanes
    and alternate layouts attached as chords. A lap is a **closed trail** (each track edge once);
    a figure-of-eight visits its crossing twice. This finds the largest connected Eulerian
    subgraph:

    1. Build the graph over the selected ways (optionally merging coincident nodes).
    2. Take the largest component and join its two open ends (the start/finish is often split).
    3. Pit lanes / layout links leave odd-degree nodes; remove a minimum **T-join** so every
       degree is even, choosing the join that leaves the largest connected Eulerian component
       (the circuit).
    4. Hierholzer gives the lap order.

    `way_ids` selects explicit ways; otherwise `only` filters by highway type (e.g.
    `{"raceway"}`). Returns [] when no loop is found."""
    if way_ids is not None:
        selected = [data.ways[w] for w in way_ids if w in data.ways and len(data.ways[w].nodes) >= 2]
    else:
        selected = [
            way
            for way in data.ways.values()
            if len(way.nodes) >= 2
            and way.highway in DRIVABLE
            and (only is None or way.highway in only)
        ]
    if not selected:
        return []

    node_ids = {node for way in selected for node in way.nodes if node in data.nodes}
    if not node_ids:
        return []
    representative = _merge_coincident(data, projection, node_ids, snap_m)

    lengths: dict[tuple[int, int], float] = {}
    for way in selected:
        sequence: list[int] = []
        for node in way.nodes:
            if node not in representative:
                continue
            merged = representative[node]
            if not sequence or sequence[-1] != merged:
                sequence.append(merged)
        for a, b in zip(sequence, sequence[1:]):
            if a == b:
                continue
            key = (a, b) if a < b else (b, a)
            x, z = projection.to_xy(*data.nodes[a])
            ex, ez = projection.to_xy(*data.nodes[b])
            length = math.hypot(x - ex, z - ez)
            if key not in lengths or length < lengths[key]:
                lengths[key] = length

    adjacency: dict[int, set[int]] = {}
    for a, b in lengths:
        adjacency.setdefault(a, set()).add(b)
        adjacency.setdefault(b, set()).add(a)
    if not adjacency:
        return []

    # If the circuit is an open arc (the start/finish is mapped as a split), the largest component
    # has open ends. Join them before peeling spurs: two ends are joined wherever they are (the
    # start/finish gap); more than two are joined only when they cluster (a split start/finish
    # mapped as several stubs around one point, e.g. the Monaco relation).
    component = _largest_component(adjacency, lengths)
    adjacency = {n: {m for m in adjacency[n] if m in component} for n in component}
    lengths = {k: v for k, v in lengths.items() if k[0] in component and k[1] in component}

    ends = [node for node in adjacency if len(adjacency[node]) == 1]
    graph = build_graph(data, projection) if ends else None
    if len(ends) == 2:
        _close_gap(data, projection, adjacency, lengths, ends[0], ends[1], graph, report)
    elif len(ends) > 2:
        positions = [projection.to_xy(*data.nodes[node]) for node in ends]
        spread = max(
            math.hypot(a[0] - b[0], a[1] - b[1]) for a in positions for b in positions
        )
        if spread <= 60.0:
            for a, b in zip(ends, ends[1:]):
                _close_gap(data, projection, adjacency, lengths, a, b, graph, report)
        else:
            return []

    # Peel dangling spurs (short dead-ends in the mapping) down to the 2-core.
    changed = True
    while changed:
        changed = False
        for node in list(adjacency):
            if len(adjacency[node]) == 1:
                neighbour = next(iter(adjacency[node]))
                adjacency[neighbour].discard(node)
                del adjacency[node]
                lengths.pop((node, neighbour) if node < neighbour else (neighbour, node), None)
                changed = True
    if not adjacency:
        return []

    component = _largest_component(adjacency, lengths)
    adjacency = {n: {m for m in adjacency[n] if m in component} for n in component}
    lengths = {k: v for k, v in lengths.items() if k[0] in component and k[1] in component}

    # Any remaining open ends mean a genuinely broken circuit; fall back.
    ends = [node for node in adjacency if len(adjacency[node]) == 1]
    if len(ends) == 2:
        _join(data, projection, adjacency, lengths, ends[0], ends[1])
    elif ends:
        return []

    odd = sorted(node for node in component if len(adjacency[node]) % 2 == 1)
    if not odd:
        return _hierholzer_walk(adjacency, next(iter(component)))
    if len(odd) > max_join_nodes:
        return []

    trees = {node: _dijkstra_tree(adjacency, lengths, node) for node in odd}

    def path_edges(start: int, goal: int) -> set[tuple[int, int]]:
        previous = trees[start][1]
        edges: set[tuple[int, int]] = set()
        node = goal
        while node != start:
            parent = previous[node]
            edges.add((node, parent) if node < parent else (parent, node))
            node = parent
        return edges

    best_edges: set[tuple[int, int]] | None = None
    best_length = -1.0
    cache: dict[frozenset[tuple[int, int]], float] = {}
    for matching in _pairings(odd):
        removal: set[tuple[int, int]] = set()
        for a, b in matching:
            removal |= path_edges(a, b)
        key = frozenset(removal)
        if key in cache:
            if cache[key] > best_length:
                best_length = cache[key]
            continue
        kept = {edge: length for edge, length in lengths.items() if edge not in removal}
        kept_adjacency: dict[int, set[int]] = {}
        for a, b in kept:
            kept_adjacency.setdefault(a, set()).add(b)
            kept_adjacency.setdefault(b, set()).add(a)
        candidate = _largest_component(kept_adjacency, kept)
        if not candidate:
            cache[key] = 0.0
            continue
        length = sum(
            kept[(a, b)] for a in candidate for b in kept_adjacency[a] if a < b
        )
        cache[key] = length
        if length > best_length:
            best_length = length
            best_edges = kept

    if not best_edges:
        return []
    kept_adjacency = {}
    for a, b in best_edges:
        kept_adjacency.setdefault(a, set()).add(b)
        kept_adjacency.setdefault(b, set()).add(a)
    circuit = _largest_component(kept_adjacency, best_edges)
    if not circuit:
        return []
    sub = {n: {m for m in kept_adjacency[n] if m in circuit} for n in circuit}
    return _hierholzer_walk(sub, next(iter(circuit)))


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
