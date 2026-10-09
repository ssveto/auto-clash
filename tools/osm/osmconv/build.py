"""Build CONTENT_FORMAT.md content (track.glb, track_collision.glb, track.json) from OSM."""
from __future__ import annotations

import json
import os

from .config import TrackConfig
from .geometry import (
    Projection,
    buildings_mesh,
    dedupe,
    ground_mesh,
    polyline_length,
    resample,
    road_mesh,
    yaw_deg,
)
from .gltf import Mesh, write_glb
from .osm import OsmData, load_osm
from .route import auto_loop, chain_ways


def build_track(osm_path: str, config: TrackConfig, out_dir: str) -> dict:
    data = load_osm(osm_path)
    projection = _projection(data, config)

    if config.route_ways:
        sequence = chain_ways(data, config.route_ways)
    else:
        sequence = auto_loop(data)
    if not sequence:
        raise SystemExit(
            "no route found; add `route_ways` (OSM way ids) to the config for a reliable loop"
        )

    points = dedupe([projection.to_xy(*data.nodes[n]) for n in sequence if n in data.nodes])
    if len(points) < 2:
        raise SystemExit("route has fewer than 2 valid points")
    if _dist(points[0], points[-1]) > 1.0:
        points.append(points[0])

    road = road_mesh(points, config.road_width_m / 2)
    ground = ground_mesh(points)
    buildings = buildings_mesh(
        data,
        projection,
        points,
        config.building_radius_m,
        config.max_buildings,
        config.default_levels,
    )

    os.makedirs(out_dir, exist_ok=True)
    write_glb(os.path.join(out_dir, "track.glb"), [road, buildings, ground])
    write_glb(
        os.path.join(out_dir, "track_collision.glb"),
        [
            Mesh("col_road_01", road.positions, road.indices, road.normals, road.color),
            Mesh("col_off_ground", ground.positions, ground.indices, ground.normals, ground.color),
        ],
    )

    meta = _metadata(points, config)
    with open(os.path.join(out_dir, "track.json"), "w", encoding="utf-8") as handle:
        json.dump(meta, handle, indent=2)

    return {
        "points": len(points),
        "length_m": round(polyline_length(points), 1),
        "buildings": len(buildings.indices) // 12 if buildings.indices else 0,
        "vertices": len(road.positions) // 3 + len(buildings.positions) // 3,
    }


def _projection(data: OsmData, config: TrackConfig) -> Projection:
    if config.origin_latlon is not None:
        return Projection(*config.origin_latlon)
    if config.bbox is not None:
        min_lat, min_lon, max_lat, max_lon = config.bbox
        return Projection((min_lat + max_lat) / 2, (min_lon + max_lon) / 2)
    if data.nodes:
        lats = [lat for lat, _ in data.nodes.values()]
        lons = [lon for _, lon in data.nodes.values()]
        return Projection(sum(lats) / len(lats), sum(lons) / len(lons))
    return Projection(0.0, 0.0)


def _metadata(points: list[tuple[float, float]], config: TrackConfig) -> dict:
    width = config.road_width_m
    start = points[0]
    direction = (points[1][0] - points[0][0], points[1][1] - points[0][1])
    heading = yaw_deg(direction)
    # Lateral (right) unit vector at the start line.
    length = (direction[0] ** 2 + direction[1] ** 2) ** 0.5 or 1.0
    right = (-direction[1] / length, direction[0] / length)

    spawn_points = []
    for i, offset in enumerate((-1.5, -0.5, 0.5, 1.5)):
        distance = offset * (width / 4.0)
        spawn_points.append(
            {
                "pos": [round(start[0] + right[0] * distance, 2), 0.5, round(start[1] + right[1] * distance, 2)],
                "yawDeg": round(heading, 1),
            }
        )

    checkpoints = []
    for point in resample(points, 150.0):
        checkpoints.append(
            {
                "pos": [round(point[0], 2), 1.0, round(point[1], 2)],
                "yawDeg": 0.0,
                "width": width,
            }
        )
    if len(checkpoints) < 2:
        checkpoints.append({"pos": [round(points[-1][0], 2), 1.0, round(points[-1][1], 2)], "yawDeg": 0.0, "width": width})

    ai_path = [
        {"pos": [round(point[0], 2), 0.0, round(point[1], 2)], "speedHint": 30.0}
        for point in resample(points, 10.0)
    ]

    return {
        "format": 1,
        "name": config.name,
        "lapCount": config.lap_count,
        "spawnPoints": spawn_points,
        "checkpoints": checkpoints,
        "aiPath": {"closed": True, "points": ai_path},
        "policeSpawns": [],
    }


def _dist(a: tuple[float, float], b: tuple[float, float]) -> float:
    return ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5
