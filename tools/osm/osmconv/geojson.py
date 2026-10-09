"""Parse a route GeoJSON into ordered, typed waypoints.

Two geometry forms are accepted:

* **Points** — a FeatureCollection of `Point`s. Feature `properties.type` may be `spawn`,
  `checkpoint`, `finish_line` or `via`; `properties.index` (or array order) sets traversal order.
* **LineString** — a single traced path (e.g. drawn in geojson.io). Each vertex becomes a `via`
  waypoint (the first becomes `spawn`); `properties.is_closed_loop: true` drops the repeated
  final vertex so the loop closes cleanly.

GeoJSON coordinates are [lon, lat]; this module returns (lat, lon) to match the rest of the
converter. Waypoints are snapped to the road graph by `route.resolve_route`, so a traced line
only needs to run *near* the intended streets.
"""
from __future__ import annotations

import json
from dataclasses import dataclass


@dataclass
class RoutePoint:
    lat: float
    lon: float
    kind: str
    index: int


def _same_vertex(a: list[float], b: list[float], tolerance: float = 1e-9) -> bool:
    return abs(float(a[0]) - float(b[0])) <= tolerance and abs(float(a[1]) - float(b[1])) <= tolerance


def load_route_points(path: str) -> list[RoutePoint]:
    with open(path, encoding="utf-8") as handle:
        payload = json.load(handle)
    features = payload.get("features", [])
    points: list[RoutePoint] = []
    counter = 0
    for feature in features:
        geometry = feature.get("geometry") or {}
        properties = feature.get("properties") or {}
        kind_geometry = geometry.get("type")

        if kind_geometry == "Point":
            coordinates = geometry.get("coordinates") or []
            if len(coordinates) < 2:
                continue
            lon, lat = float(coordinates[0]), float(coordinates[1])
            kind = str(properties.get("type", "via"))
            index = int(properties.get("index", counter))
            points.append(RoutePoint(lat=lat, lon=lon, kind=kind, index=index))
            counter = max(counter, index) + 1

        elif kind_geometry == "LineString":
            coordinates = geometry.get("coordinates") or []
            if len(coordinates) < 2:
                continue
            if bool(properties.get("is_closed_loop", False)) and _same_vertex(
                coordinates[0], coordinates[-1]
            ):
                coordinates = coordinates[:-1]
            for vertex_index, coordinate in enumerate(coordinates):
                lon, lat = float(coordinate[0]), float(coordinate[1])
                kind = "spawn" if vertex_index == 0 else "via"
                points.append(RoutePoint(lat=lat, lon=lon, kind=kind, index=counter))
                counter += 1

    points.sort(key=lambda point: point.index)
    return points
