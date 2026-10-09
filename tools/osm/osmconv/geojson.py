"""Parse a route GeoJSON (FeatureCollection of Points) into ordered, typed waypoints.

GeoJSON coordinates are [lon, lat]; this module returns (lat, lon) to match the rest of the
converter. Feature `properties.type` may be `spawn`, `checkpoint`, `finish_line` or `via`;
`properties.index` (or array order) sets the traversal order."""
from __future__ import annotations

import json
from dataclasses import dataclass


@dataclass
class RoutePoint:
    lat: float
    lon: float
    kind: str
    index: int


def load_route_points(path: str) -> list[RoutePoint]:
    with open(path, encoding="utf-8") as handle:
        payload = json.load(handle)
    features = payload.get("features", [])
    points: list[RoutePoint] = []
    for fallback_index, feature in enumerate(features):
        geometry = feature.get("geometry") or {}
        if geometry.get("type") != "Point":
            continue
        coordinates = geometry.get("coordinates") or []
        if len(coordinates) < 2:
            continue
        lon, lat = float(coordinates[0]), float(coordinates[1])
        properties = feature.get("properties") or {}
        kind = str(properties.get("type", "via"))
        index = int(properties.get("index", fallback_index))
        points.append(RoutePoint(lat=lat, lon=lon, kind=kind, index=index))
    points.sort(key=lambda point: point.index)
    return points
