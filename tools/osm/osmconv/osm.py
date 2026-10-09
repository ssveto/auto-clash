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
class OsmData:
    nodes: dict[int, tuple[float, float]] = field(default_factory=dict)  # id -> (lat, lon)
    ways: dict[int, Way] = field(default_factory=dict)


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
