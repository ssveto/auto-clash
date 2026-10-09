"""Load building footprints from an Overture Maps bbox GeoJSON export. Standard library only.

Get a bbox export with the `overturemaps` CLI (in an isolated venv — see README) or the Overture
Explorer's "download visible data", then point `buildings_geojson` at the file. Overture in Paris
carries `num_floors` widely but `height`/`roof_shape` only sparsely, so the roof policy
(`RoofPolicy`) fills the gaps stylistically.
"""
from __future__ import annotations

import json

from .geometry import Building, Projection, dedupe, open_polygon, _hex_color


def load_buildings(path: str, projection: Projection) -> list[Building]:
    """Read an Overture `FeatureCollection` of building polygons into projected `Building`s.

    MultiPolygon features and polygons with holes contribute their **outer** rings only (holes are
    rare for buildings and the collision/visual code assumes simple polygons)."""
    with open(path, encoding="utf-8") as handle:
        payload = json.load(handle)
    features = payload.get("features", []) if isinstance(payload, dict) else []

    buildings: list[Building] = []
    for feature in features:
        if not isinstance(feature, dict):
            continue
        geometry = feature.get("geometry") or {}
        props = feature.get("properties") or {}
        occupancy = props.get("subtype") or props.get("class")
        wall_color = _hex_color(props.get("facade_color"))
        roof_color = _hex_color(props.get("roof_color"))
        for ring in _outer_rings(geometry):
            outline = dedupe([projection.to_xy(lat, lon) for lon, lat in ring])
            outline = open_polygon(outline)
            if len(outline) < 3:
                continue
            buildings.append(
                Building(
                    outline=outline,
                    levels=_number(props.get("num_floors")),
                    height_m=_number(props.get("height")),
                    roof_shape=_string(props.get("roof_shape")),
                    roof_height_m=_number(props.get("roof_height")),
                    roof_direction_deg=_number(props.get("roof_direction")),
                    wall_color=wall_color,
                    roof_color=roof_color,
                    occupancy=_string(occupancy),
                )
            )
    return buildings


def _outer_rings(geometry: dict) -> list[list[list[float]]]:
    kind = geometry.get("type")
    coordinates = geometry.get("coordinates") or []
    if kind == "Polygon":
        return [coordinates[0]] if coordinates else []
    if kind == "MultiPolygon":
        return [polygon[0] for polygon in coordinates if polygon]
    return []


def _number(value) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _string(value) -> str | None:
    return str(value) if isinstance(value, str) and value != "" else None
