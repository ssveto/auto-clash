"""Parse OpenStreetMap data from Overpass JSON or OSM XML. Standard library only."""
from __future__ import annotations

import json
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field


@dataclass
class Way:
    id: int
    nodes: list[int]
    tags: dict[str, str] = field(default_factory=dict)

    @property
    def highway(self) -> str | None:
        return self.tags.get("highway")

    @property
    def building(self) -> str | None:
        return self.tags.get("building")


@dataclass
class Relation:
    """An OSM relation, keeping only the ordered members we need (type, ref, role)."""

    id: int
    tags: dict[str, str] = field(default_factory=dict)
    members: list[tuple[str, int, str]] = field(default_factory=list)

    # Roles that are not part of the racing line (pit lane, timing stubs, ...). Circuit relations
    # use "" for the lap, but some (e.g. Marina Bay) use "forward"/"backward".
    NON_CIRCUIT_ROLES = frozenset(
        {"pitlane", "pit_lane", "pit", "start", "finish", "start-finish", "parking"}
    )

    def way_ids(self, roles: tuple[str, ...] | None = None) -> list[int]:
        """Ordered member way ids of the racing line.

        With `roles`, only those roles are kept. By default every member way whose role is not a
        known non-circuit role (pit lane, start/finish stub, ...) is included, so "" and
        "forward"/"backward" both work."""
        if roles is not None:
            return [ref for kind, ref, role in self.members if kind == "way" and role in roles]
        return [
            ref
            for kind, ref, role in self.members
            if kind == "way" and role.lower() not in self.NON_CIRCUIT_ROLES
        ]


@dataclass
class OsmData:
    nodes: dict[int, tuple[float, float]] = field(default_factory=dict)  # id -> (lat, lon)
    ways: dict[int, Way] = field(default_factory=dict)
    relations: dict[int, Relation] = field(default_factory=dict)


def parse_overpass_json(path: str) -> OsmData:
    with open(path, encoding="utf-8") as handle:
        payload = json.load(handle)
    data = OsmData()
    for element in payload.get("elements", []):
        kind = element.get("type")
        if kind == "node" and "lat" in element and "lon" in element:
            data.nodes[int(element["id"])] = (float(element["lat"]), float(element["lon"]))
        elif kind == "way":
            data.ways[int(element["id"])] = Way(
                id=int(element["id"]),
                nodes=[int(n) for n in element.get("nodes", [])],
                tags={str(k): str(v) for k, v in (element.get("tags") or {}).items()},
            )
        elif kind == "relation":
            data.relations[int(element["id"])] = Relation(
                id=int(element["id"]),
                tags={str(k): str(v) for k, v in (element.get("tags") or {}).items()},
                members=[
                    (str(member.get("type", "")), int(member["ref"]), str(member.get("role", "")))
                    for member in element.get("members", [])
                    if "ref" in member
                ],
            )
    return data


def parse_osm_xml(path: str) -> OsmData:
    data = OsmData()
    for _, element in ET.iterparse(path, events=("end",)):
        if element.tag == "node":
            data.nodes[int(element.get("id"))] = (
                float(element.get("lat")),
                float(element.get("lon")),
            )
            element.clear()
        elif element.tag == "way":
            way_id = int(element.get("id"))
            nodes: list[int] = []
            tags: dict[str, str] = {}
            for child in element:
                if child.tag == "nd":
                    nodes.append(int(child.get("ref")))
                elif child.tag == "tag":
                    tags[child.get("k")] = child.get("v")
            data.ways[way_id] = Way(id=way_id, nodes=nodes, tags=tags)
            element.clear()
    return data


def load_osm(path: str) -> OsmData:
    """Dispatch on content: OSM XML starts with '<', otherwise treat as Overpass JSON."""
    with open(path, "rb") as handle:
        head = handle.read(64).lstrip()
    if head.startswith(b"<"):
        return parse_osm_xml(path)
    return parse_overpass_json(path)
