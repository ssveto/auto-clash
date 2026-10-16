"""Track build configuration (JSON-serialisable)."""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field

DEFAULT_WIDTH_BY_HIGHWAY: dict[str, float] = {
    "motorway": 16.0,
    "trunk": 15.0,
    "primary": 14.0,
    "secondary": 12.0,
    "tertiary": 10.0,
    "unclassified": 8.0,
    "residential": 8.0,
    "living_street": 7.0,
    "service": 6.0,
    "road": 8.0,
    "motorway_link": 8.0,
    "trunk_link": 8.0,
    "primary_link": 8.0,
    "secondary_link": 8.0,
    "tertiary_link": 8.0,
}


@dataclass
class TrackConfig:
    name: str = "Track"
    # (min_lat, min_lon, max_lat, max_lon) — used for the Overpass fetch and the local origin.
    bbox: tuple[float, float, float, float] | None = None
    # Preferred route spec: a GeoJSON FeatureCollection of Points (spawn / checkpoint /
    # finish_line / via). Points are [lon, lat] per GeoJSON; the loader swaps to [lat, lon].
    route_geojson: str | None = None
    # Explicit OSM way ids forming the loop. Overrides route_geojson when set.
    route_ways: list[int] = field(default_factory=list)
    # OSM relation id (e.g. a `type=circuit` racing line) whose member ways are the circuit. The
    # extract must contain the relation (`osmconv fetch --relation <id>`). Overrides route_ways.
    route_relation: int | None = None
    # Auto-detect the largest `highway=raceway` cycle (permanent circuits: Spa, Suzuka, ...).
    route_raceway: bool = False
    # Local projection origin (lat, lon). Defaults to the bbox centre.
    origin_latlon: tuple[float, float] | None = None
    road_width_m: float = 8.0
    building_radius_m: float = 70.0
    # Buildings whose footprint comes within road_width/2 + this margin of the racing line are
    # dropped, so nothing is ever extruded on top of the road (a blocker at the start line).
    building_road_clearance_m: float = 2.5
    max_buildings: int = 1200
    default_levels: int = 3
    lap_count: int = 3
    # Building appearance: flat vertex-colour buckets + a shared procedural matte window facade.
    textures: bool = True
    facade_tile_m: float = 3.0
    texture_size: int = 64
    # Building source: an Overture bbox GeoJSON path; unset = OSM buildings from the extract.
    buildings_geojson: str | None = None
    # Roofs: shapes, and the default policy for buildings that carry no `roof_shape`.
    roofs: bool = True
    roof_height_frac: float = 0.25
    default_roof_shape: str = "flat"
    # Ordered (max_levels, shape) bands; the first band whose max_levels >= a building's levels wins.
    roof_bands: list[tuple[float, str]] = field(default_factory=list)
    # Fallback gate spacing (metres) when the route spec has no typed checkpoints.
    checkpoint_spacing_m: float = 150.0

    # Road shape / appearance.
    smooth_iterations: int = 2
    centerline_spacing_m: float = 4.0
    road_width_by_highway: dict[str, float] = field(
        default_factory=lambda: dict(DEFAULT_WIDTH_BY_HIGHWAY)
    )
    markings: bool = True
    curbs: bool = True
    curb_height_m: float = 0.15
    curb_width_m: float = 0.25
    sidewalk_width_m: float = 1.6
    # Track-side barriers: red/white striped walls beyond the sidewalk on both sides, with a
    # matching `col_wall_barriers` collider so the car cannot leave the road.
    barriers: bool = True
    barrier_height_m: float = 1.0
    barrier_thickness_m: float = 0.3
    barrier_gap_m: float = 0.2
    barrier_segment_m: float = 4.0
    # Background street network within this radius of the route (visual only).
    streets: bool = True
    streets_radius_m: float = 100.0

    # Directory of the config file, used to resolve relative paths (not serialised).
    base_dir: str | None = None

    @classmethod
    def from_json(cls, path: str) -> "TrackConfig":
        with open(path, encoding="utf-8") as handle:
            raw = json.load(handle)
        bbox = raw.get("bbox")
        origin = raw.get("origin_latlon")
        route_geojson = raw.get("route_geojson")
        widths = raw.get("road_width_by_highway")
        config = cls(
            name=raw.get("name", "Track"),
            bbox=tuple(bbox) if bbox else None,
            route_geojson=str(route_geojson) if route_geojson else None,
            route_ways=[int(w) for w in raw.get("route_ways", [])],
            route_relation=(int(raw["route_relation"]) if raw.get("route_relation") else None),
            route_raceway=bool(raw.get("route_raceway", False)),
            origin_latlon=tuple(origin) if origin else None,
            road_width_m=float(raw.get("road_width_m", 8.0)),
            building_radius_m=float(raw.get("building_radius_m", 70.0)),
            building_road_clearance_m=float(raw.get("building_road_clearance_m", 2.5)),
            max_buildings=int(raw.get("max_buildings", 1200)),
            default_levels=int(raw.get("default_levels", 3)),
            lap_count=int(raw.get("lap_count", 3)),
            textures=bool(raw.get("textures", True)),
            facade_tile_m=float(raw.get("facade_tile_m", 3.0)),
            texture_size=int(raw.get("texture_size", 64)),
            buildings_geojson=(str(raw["buildings_geojson"]) if raw.get("buildings_geojson") else None),
            roofs=bool(raw.get("roofs", True)),
            roof_height_frac=float(raw.get("roof_height_frac", 0.25)),
            default_roof_shape=str(raw.get("default_roof_shape", "flat")),
            roof_bands=sorted(
                (
                    (float(band.get("max_floors", 0.0)), str(band.get("shape", "flat")))
                    for band in raw.get("roof_bands", [])
                ),
                key=lambda item: item[0],
            ),
            # Spacings are consumed by `resample`, which cannot make progress at <= 0 (it would
            # loop forever). Clamp them to a sane positive floor here, where the file is read.
            checkpoint_spacing_m=max(1.0, float(raw.get("checkpoint_spacing_m", 150.0))),
            smooth_iterations=max(0, int(raw.get("smooth_iterations", 2))),
            centerline_spacing_m=max(0.5, float(raw.get("centerline_spacing_m", 4.0))),
            road_width_by_highway=(
                {str(k): float(v) for k, v in widths.items()}
                if widths
                else dict(DEFAULT_WIDTH_BY_HIGHWAY)
            ),
            markings=bool(raw.get("markings", True)),
            curbs=bool(raw.get("curbs", True)),
            curb_height_m=float(raw.get("curb_height_m", 0.15)),
            curb_width_m=float(raw.get("curb_width_m", 0.25)),
            sidewalk_width_m=float(raw.get("sidewalk_width_m", 1.6)),
            barriers=bool(raw.get("barriers", True)),
            barrier_height_m=float(raw.get("barrier_height_m", 1.0)),
            barrier_thickness_m=float(raw.get("barrier_thickness_m", 0.3)),
            barrier_gap_m=float(raw.get("barrier_gap_m", 0.2)),
            barrier_segment_m=float(raw.get("barrier_segment_m", 4.0)),
            streets=bool(raw.get("streets", True)),
            streets_radius_m=float(raw.get("streets_radius_m", 100.0)),
        )
        config.base_dir = os.path.dirname(os.path.abspath(path))
        return config
