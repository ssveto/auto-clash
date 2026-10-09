"""Road-graph helpers: chain explicit ways into a loop, or find one heuristically."""
from __future__ import annotations

from .osm import OsmData

# Highways usable as race roads (excludes footpaths, cycleways, steps, etc.).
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

    Heuristic bounded DFS. For a reliable loop, pass explicit way ids instead.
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
