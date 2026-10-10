"""Build CONTENT_FORMAT.md content (track.glb, track_collision.glb, track.json) from OSM."""
from __future__ import annotations

import json
import os

from .config import TrackConfig
from .geojson import RoutePoint, load_route_points
from .geometry import (
    Projection,
    RoofPolicy,
    barriers_mesh,
    buildings_mesh,
    buildings_visual,
    curbs_mesh,
    dedupe,
    forward_tangent,
    ground_mesh,
    markings_mesh,
    nearest_on_polyline,
    osm_buildings,
    polyline_length,
    prepare_centerline,
    resample,
    road_mesh,
    streets_mesh,
    yaw_deg,
)
from .gltf import Mesh, Texture, write_glb
from .osm import OsmData, load_osm
from .overture import load_buildings
from .route import DRIVABLE, auto_loop, chain_ways, raceway_loop, resolve_route
from .textures import facade_png

# Vertical stacking of the flat layers. They must be far apart enough (and, on the host side,
# biassed with `polygonOffset`) that they do not z-fight in the distance: ground < streets < road
# < markings. The old 0.00/0.01/0.05/0.10 gaps flickered at medium range.
GROUND_Y = 0.0
STREET_Y = 0.03
ROAD_Y = 0.08
MARKING_Y = ROAD_Y + 0.04


def build_track(osm_path: str, config: TrackConfig, out_dir: str) -> dict:
    data = load_osm(osm_path)
    projection = _projection(data, config)
    report: dict = {}
    sequence, snapped, route_points = _resolve(data, projection, config, report)
    if report.get("close_via") == "straight" and report.get("close_gap_m", 0.0) > 400.0:
        print(
            f"warning: closed a {report['close_gap_m']:.0f} m straight start/finish gap "
            "(no drivable road path) - the extract may be incomplete; prefer a circuit relation"
        )
    if not sequence:
        raise SystemExit(
            "no route found; add `route_geojson` (points) or `route_ways` (way ids) to the config"
        )

    raw = dedupe([projection.to_xy(*data.nodes[n]) for n in sequence if n in data.nodes])
    if len(raw) < 2:
        raise SystemExit("route has fewer than 2 valid points")
    if _dist(raw[0], raw[-1]) > 1.0:
        raw.append(raw[0])

    # One smoothed centreline is shared by the road, collision, markings and curbs so the
    # car drives exactly what it sees.
    centerline = prepare_centerline(raw, config.smooth_iterations, config.centerline_spacing_m)

    gate_positions = _gate_positions(data, projection, snapped, route_points)
    if gate_positions is not None:
        gate_positions = dedupe([nearest_on_polyline(g, centerline) for g in gate_positions])
        if len(gate_positions) < 2:
            gate_positions = None

    half_width = config.road_width_m / 2
    road = road_mesh(centerline, half_width, ROAD_Y)
    ground = ground_mesh(centerline, y=GROUND_Y)
    building_list = _load_buildings(data, projection, config)
    # Keep buildings clear of the racing line (road half-width + a margin).
    clearance = half_width + config.building_road_clearance_m
    buildings = buildings_mesh(
        building_list,
        centerline,
        config.building_radius_m,
        config.max_buildings,
        config.default_levels,
        clearance,
    )

    visual: list[Mesh] = [road, ground]
    textures: list[Texture] = []
    if config.textures:
        walls, roofs = buildings_visual(
            building_list,
            centerline,
            config.building_radius_m,
            config.max_buildings,
            config.default_levels,
            config.facade_tile_m,
            _roof_policy(config),
            clearance,
        )
        if walls.indices:
            visual.extend([walls, roofs])
            textures.append(Texture("facade", facade_png(config.texture_size)))
    if not textures:
        # No textures: fall back to the single flat-coloured building mesh.
        visual.append(buildings)
    if config.streets:
        visual.append(
            streets_mesh(
                data,
                projection,
                centerline,
                config.streets_radius_m,
                config.road_width_by_highway,
                config.road_width_m,
                DRIVABLE,
                y=STREET_Y,
                route_half_width=half_width,
            )
        )
    if config.markings:
        visual.append(markings_mesh(centerline, half_width, y=MARKING_Y))
    if config.curbs:
        curbs, sidewalks = curbs_mesh(
            centerline,
            half_width,
            ROAD_Y,
            config.curb_height_m,
            config.curb_width_m,
            config.sidewalk_width_m,
        )
        visual.extend([curbs, sidewalks])

    barriers: Mesh | None = None
    if config.barriers:
        barrier_offset = (
            half_width + config.curb_width_m + config.sidewalk_width_m + config.barrier_gap_m
        )
        barriers = barriers_mesh(
            centerline,
            barrier_offset,
            ROAD_Y,
            config.barrier_height_m,
            config.barrier_thickness_m,
            config.barrier_segment_m,
            half_width,
        )
        if barriers.indices:
            visual.append(barriers)

    os.makedirs(out_dir, exist_ok=True)
    write_glb(os.path.join(out_dir, "track.glb"), visual, textures)

    collision = [
        Mesh("col_road_01", road.positions, road.indices, road.normals, road.color),
        Mesh("col_off_ground", ground.positions, ground.indices, ground.normals, ground.color),
    ]
    if buildings.indices:
        # Buildings are closed extruded solids, so they make solid barriers (CONTENT_FORMAT
        # `col_wall`): the car collides with them instead of driving through.
        collision.append(
            Mesh(
                "col_wall_buildings",
                buildings.positions,
                buildings.indices,
                buildings.normals,
                buildings.color,
            )
        )
    if barriers is not None and barriers.indices:
        # Track-side walls as `col_wall*` (CONTENT_FORMAT): the car cannot leave the road.
        collision.append(
            Mesh(
                "col_wall_barriers",
                barriers.positions,
                barriers.indices,
                barriers.normals,
                barriers.color,
            )
        )
    write_glb(os.path.join(out_dir, "track_collision.glb"), collision)

    meta = _metadata(centerline, config, gate_positions)
    with open(os.path.join(out_dir, "track.json"), "w", encoding="utf-8") as handle:
        json.dump(meta, handle, indent=2)

    return {
        "points": len(centerline),
        "gates": len(meta["checkpoints"]),
        "length_m": round(polyline_length(centerline), 1),
        "buildings": len(buildings.indices) // 36 if buildings.indices else 0,
        "textures": len(textures),
        "vertices": sum(len(mesh.positions) // 3 for mesh in visual),
        **report,
    }


def preview_track(osm_path: str, config: TrackConfig, out_path: str) -> dict:
    """Write the resolved centreline + snapped gates as GeoJSON for eyeballing (geojson.io)."""
    data = load_osm(osm_path)
    projection = _projection(data, config)
    sequence, snapped, route_points = _resolve(data, projection, config)
    points = dedupe([projection.to_xy(*data.nodes[n]) for n in sequence if n in data.nodes])

    coordinates = []
    for (x, z) in points:
        lat, lon = projection.to_latlon(x, z)
        coordinates.append([round(lon, 6), round(lat, 6)])

    features: list[dict] = [
        {
            "type": "Feature",
            "properties": {"kind": "route", "length_m": round(polyline_length(points), 1)},
            "geometry": {"type": "LineString", "coordinates": coordinates},
        }
    ]
    for index, node_id in enumerate(snapped):
        lat, lon = data.nodes[node_id]
        features.append(
            {
                "type": "Feature",
                "properties": {"kind": "gate", "index": index},
                "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]},
            }
        )

    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump({"type": "FeatureCollection", "features": features}, handle, indent=2)
    return {"points": len(points), "gates": len(snapped), "length_m": round(polyline_length(points), 1)}


def _resolve(
    data: OsmData,
    projection: Projection,
    config: TrackConfig,
    report: dict | None = None,
) -> tuple[list[int], list[int], list[RoutePoint]]:
    if config.route_geojson:
        path = config.route_geojson
        if not os.path.isabs(path) and config.base_dir:
            candidate = os.path.join(config.base_dir, path)
            if os.path.exists(candidate):
                path = candidate
        route_points = load_route_points(path)
        via = [(point.lat, point.lon) for point in route_points]
        sequence, snapped = resolve_route(data, projection, via)
        return sequence, snapped, route_points
    if config.route_relation is not None:
        relation = data.relations.get(config.route_relation)
        if relation is None:
            raise SystemExit(
                f"relation {config.route_relation} is not in the extract; "
                f"fetch it with `osmconv fetch --relation {config.route_relation}`"
            )
        way_ids = relation.way_ids()
        sequence = raceway_loop(data, projection, way_ids=way_ids, report=report)
        if not sequence:
            sequence = chain_ways(data, way_ids)
        return sequence, [], []
    if config.route_ways:
        # Explicit ways: find the circuit loop through them (robust to pit chords / figure-8s /
        # a split start-finish). Fall back to a plain chain if no loop can be formed.
        sequence = raceway_loop(data, projection, way_ids=config.route_ways, report=report)
        if not sequence:
            sequence = chain_ways(data, config.route_ways)
        return sequence, [], []
    if config.route_raceway:
        return raceway_loop(data, projection, only={"raceway"}, report=report), [], []
    return auto_loop(data), [], []


def _gate_positions(
    data: OsmData,
    projection: Projection,
    snapped: list[int],
    route_points: list[RoutePoint],
) -> list[tuple[float, float]] | None:
    if not snapped or len(snapped) != len(route_points):
        return None
    positions = []
    for node_id in snapped:
        if node_id in data.nodes:
            positions.append(projection.to_xy(*data.nodes[node_id]))
    deduped = dedupe(positions)
    return deduped if len(deduped) >= 2 else None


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


def _load_buildings(data: OsmData, projection: Projection, config: TrackConfig):
    """Overture bbox GeoJSON when configured, else the OSM buildings in the extract."""
    if config.buildings_geojson:
        path = config.buildings_geojson
        if not os.path.isabs(path) and config.base_dir:
            candidate = os.path.join(config.base_dir, path)
            if os.path.exists(candidate):
                path = candidate
        return load_buildings(path, projection)
    return osm_buildings(data, projection)


def _roof_policy(config: TrackConfig) -> RoofPolicy:
    if not config.roofs:
        # Still emit a top cap (flat) but no sloped roof geometry.
        return RoofPolicy(default_shape="flat", height_frac=0.0, bands=[])
    return RoofPolicy(
        default_shape=config.default_roof_shape,
        height_frac=config.roof_height_frac,
        bands=list(config.roof_bands),
    )


def _metadata(
    points: list[tuple[float, float]],
    config: TrackConfig,
    gate_positions: list[tuple[float, float]] | None,
) -> dict:
    width = config.road_width_m

    if gate_positions is not None and len(gate_positions) >= 2:
        gates = gate_positions
    else:
        gates = resample(points, config.checkpoint_spacing_m)
    if len(gates) < 2:
        gates = [points[0], points[-1]] if _dist(points[0], points[-1]) > 1.0 else [points[0], points[1]]

    # Gate forward = direction arriving from the previous gate (matches host/src/race/race.ts).
    gate_yaws = []
    for index in range(len(gates)):
        previous = gates[(index - 1) % len(gates)]
        gate_yaws.append(yaw_deg((gates[index][0] - previous[0], gates[index][1] - previous[1])))

    start = gates[0]
    # Spawn heading = the local road **tangent** at the start line. The old code used the chord to
    # the next checkpoint (~150 m ahead), which cuts the corner and left the whole grid angled off
    # the start line (leaning left on most circuits).
    spawn_direction = forward_tangent(start, points, 15.0)
    spawn_yaw = yaw_deg(spawn_direction)
    right = (-spawn_direction[1], spawn_direction[0])

    spawn_points = []
    for offset in (-1.5, -0.5, 0.5, 1.5):
        distance = offset * (width / 4.0)
        spawn_points.append(
            {
                "pos": [
                    round(start[0] + right[0] * distance, 2),
                    0.5,
                    round(start[1] + right[1] * distance, 2),
                ],
                "yawDeg": round(spawn_yaw, 1),
            }
        )

    checkpoints = [
        {
            "pos": [round(point[0], 2), 1.0, round(point[1], 2)],
            "yawDeg": round(gate_yaws[index], 1),
            "width": width,
        }
        for index, point in enumerate(gates)
    ]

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
