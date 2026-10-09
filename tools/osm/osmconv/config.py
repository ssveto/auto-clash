"""Track build configuration (JSON-serialisable)."""
from __future__ import annotations

import json
from dataclasses import dataclass, field


@dataclass
class TrackConfig:
    name: str = "Track"
    # (min_lat, min_lon, max_lat, max_lon) — used for the Overpass fetch and the local origin.
    bbox: tuple[float, float, float, float] | None = None
    # Explicit OSM way ids forming the loop. Recommended; auto-detection is best-effort.
    route_ways: list[int] = field(default_factory=list)
    # Local projection origin (lat, lon). Defaults to the bbox centre.
    origin_latlon: tuple[float, float] | None = None
    road_width_m: float = 8.0
    building_radius_m: float = 70.0
    max_buildings: int = 1200
    default_levels: int = 3
    lap_count: int = 3

    @classmethod
    def from_json(cls, path: str) -> "TrackConfig":
        with open(path, encoding="utf-8") as handle:
            raw = json.load(handle)
        bbox = raw.get("bbox")
        origin = raw.get("origin_latlon")
        return cls(
            name=raw.get("name", "Track"),
            bbox=tuple(bbox) if bbox else None,
            route_ways=[int(w) for w in raw.get("route_ways", [])],
            origin_latlon=tuple(origin) if origin else None,
            road_width_m=float(raw.get("road_width_m", 8.0)),
            building_radius_m=float(raw.get("building_radius_m", 70.0)),
            max_buildings=int(raw.get("max_buildings", 1200)),
            default_levels=int(raw.get("default_levels", 3)),
            lap_count=int(raw.get("lap_count", 3)),
        )
