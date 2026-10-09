"""osmconv CLI: fetch OSM data and build CONTENT_FORMAT track content."""
from __future__ import annotations

import argparse
import json
import os
import urllib.parse
import urllib.request

from .build import build_track, preview_track
from .config import TrackConfig
from .generate import generate_route, route_feature
from .geometry import Projection
from .manifest import write_manifest
from .osm import load_osm
from .report import report_dir
from .route import drivable_ways

OVERPASS_URL = "https://overpass-api.de/api/interpreter"


def fetch(bbox: tuple[float, float, float, float], out: str, roads_only: bool = False) -> None:
    min_lat, min_lon, max_lat, max_lon = bbox
    if roads_only:
        query = (
            "[out:json][timeout:120];"
            f'way["highway"]({min_lat},{min_lon},{max_lat},{max_lon});'
            "out body;>;out skel qt;"
        )
    else:
        query = (
            "[out:json][timeout:120];"
            f'(way["highway"]({min_lat},{min_lon},{max_lat},{max_lon});'
            f'way["building"]({min_lat},{min_lon},{max_lat},{max_lon}););'
            "out body;>;out skel qt;"
        )
    body = urllib.parse.urlencode({"data": query}).encode("utf-8")
    request = urllib.request.Request(
        OVERPASS_URL, data=body, headers={"User-Agent": "osmconv/0.1 (personal project)"}
    )
    with urllib.request.urlopen(request, timeout=180) as response:
        payload = response.read()
    with open(out, "wb") as handle:
        handle.write(payload)
    print(f"wrote {out} ({len(payload)} bytes)")


def fetch_relation(relation_id: int, out: str) -> None:
    """Download one OSM relation (e.g. a `type=circuit` racing line) and every member way/node.

    This gives an exact, complete circuit extract — no bbox clipping and no gaps to splice with a
    straight chord. Feed it to `build` with the relation's member ways as `route_ways`."""
    query = f"[out:json][timeout:180];relation({relation_id});(._;>;);out body;"
    body = urllib.parse.urlencode({"data": query}).encode("utf-8")
    request = urllib.request.Request(
        OVERPASS_URL, data=body, headers={"User-Agent": "osmconv/0.1 (personal project)"}
    )
    with urllib.request.urlopen(request, timeout=240) as response:
        payload = response.read()
    with open(out, "wb") as handle:
        handle.write(payload)
    print(f"wrote {out} ({len(payload)} bytes)")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="osmconv", description="Convert OpenStreetMap data to CONTENT_FORMAT.md content."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    fetch_cmd = sub.add_parser("fetch", help="Download an OSM extract from Overpass")
    fetch_cmd.add_argument("--bbox", help="min_lat,min_lon,max_lat,max_lon")
    fetch_cmd.add_argument(
        "--relation", type=int, help="download one relation and all its members (a circuit)"
    )
    fetch_cmd.add_argument("--out", required=True, help="output .json path")
    fetch_cmd.add_argument(
        "--roads-only",
        action="store_true",
        help="fetch only highways (use with an Overture buildings_geojson)",
    )

    build_cmd = sub.add_parser("build", help="Build track.glb + track_collision.glb + track.json")
    build_cmd.add_argument("--osm", required=True, help="OSM extract (.json or .osm)")
    build_cmd.add_argument("--config", required=True, help="track config JSON")
    build_cmd.add_argument("--out", required=True, help="output directory")

    inspect_cmd = sub.add_parser("inspect", help="Summarise an OSM extract")
    inspect_cmd.add_argument("--osm", required=True)

    preview_cmd = sub.add_parser("preview", help="Write the resolved route as GeoJSON")
    preview_cmd.add_argument("--osm", required=True)
    preview_cmd.add_argument("--config", required=True, help="track config JSON")
    preview_cmd.add_argument("--out", required=True, help="output .geojson path")

    manifest_cmd = sub.add_parser("manifest", help="List built tracks in content/manifest.json")
    manifest_cmd.add_argument("--dir", required=True, help="content directory to scan")
    manifest_cmd.add_argument("--out", help="output path (default: <dir>/manifest.json)")

    report_cmd = sub.add_parser("report", help="Corner-density metrics for built tracks")
    report_cmd.add_argument("--dir", required=True, help="content directory to scan")
    report_cmd.add_argument(
        "--min-corners-per-km", type=float, default=0.0, help="fail if a track is straighter than this"
    )
    report_cmd.add_argument(
        "--max-straight", type=float, default=0.0, help="fail if a track's longest straight exceeds this (m)"
    )

    genroute_cmd = sub.add_parser(
        "genroute", help="Generate a twisty route GeoJSON from the road graph"
    )
    genroute_cmd.add_argument("--osm", required=True, help="OSM extract (.json or .osm)")
    genroute_cmd.add_argument("--center", required=True, help="lat,lon centre of the search area")
    genroute_cmd.add_argument("--radius", type=float, default=750.0, help="search radius (m)")
    genroute_cmd.add_argument("--min-length", type=float, default=2200.0, help="min loop length (m)")
    genroute_cmd.add_argument("--max-length", type=float, default=3800.0, help="max loop length (m)")
    genroute_cmd.add_argument("--seeds", type=int, default=4000, help="search iterations")
    genroute_cmd.add_argument("--projection", help="origin lat,lon (default: centre)")
    genroute_cmd.add_argument("--name", default="Generated circuit", help="track name")
    genroute_cmd.add_argument("--out", required=True, help="output .geojson path")

    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "fetch":
        if args.relation is not None:
            fetch_relation(args.relation, args.out)
        else:
            if not args.bbox:
                raise SystemExit("fetch needs --bbox or --relation")
            bbox = tuple(float(value) for value in args.bbox.split(","))
            if len(bbox) != 4:
                raise SystemExit("--bbox must be min_lat,min_lon,max_lat,max_lon")
            fetch(bbox, args.out, args.roads_only)
    elif args.command == "build":
        config = TrackConfig.from_json(args.config)
        stats = build_track(args.osm, config, args.out)
        print("built", json.dumps(stats))
    elif args.command == "inspect":
        data = load_osm(args.osm)
        buildings = sum(1 for way in data.ways.values() if way.building)
        print(
            f"nodes={len(data.nodes)} ways={len(data.ways)} "
            f"drivable={len(drivable_ways(data))} buildings={buildings}"
        )
    elif args.command == "preview":
        config = TrackConfig.from_json(args.config)
        stats = preview_track(args.osm, config, args.out)
        print("preview", json.dumps(stats))
    elif args.command == "manifest":
        out = args.out or os.path.join(args.dir, "manifest.json")
        manifest = write_manifest(args.dir, out)
        print(f"manifest: {len(manifest['tracks'])} tracks -> {out}")
    elif args.command == "report":
        rows = report_dir(args.dir)
        print(f"{'track':16} {'corners':>7} {'/km':>5} {'longest':>8} {'R5%':>6} {'turn':>6} {'len':>7}")
        for item in rows:
            print(
                f"{item.id:16} {item.corners:7d} {item.corners_per_km:5.1f} "
                f"{item.longest_straight_m:8.0f} {item.min_radius_m:6.0f} "
                f"{item.total_turn_deg:6.0f} {item.length_m:7.0f}"
            )
        failures: list[str] = []
        if args.min_corners_per_km:
            failures += [m.id for m in rows if m.corners_per_km < args.min_corners_per_km]
        if args.max_straight:
            failures += [m.id for m in rows if m.longest_straight_m > args.max_straight]
        if failures:
            print(f"FAIL (too straight, corners/km<{args.min_corners_per_km} "
                  f"or straight>{args.max_straight:.0f}m): " + ", ".join(sorted(set(failures))))
            return 1
    elif args.command == "genroute":
        center_lat, center_lon = (float(value) for value in args.center.split(","))
        if args.projection:
            origin_lat, origin_lon = (float(value) for value in args.projection.split(","))
        else:
            origin_lat, origin_lon = center_lat, center_lon
        data = load_osm(args.osm)
        route = generate_route(
            data,
            Projection(origin_lat, origin_lon),
            (center_lat, center_lon),
            radius_m=args.radius,
            min_length_m=args.min_length,
            max_length_m=args.max_length,
            seeds=args.seeds,
        )
        if route is None:
            raise SystemExit(
                "no cycle found; widen --radius or the --min/--max length range, or fetch more roads"
            )
        with open(args.out, "w", encoding="utf-8") as handle:
            json.dump(route_feature(args.name, route.coordinates), handle, indent=1)
        print(
            f"genroute: {len(route.coordinates)} vertices, {route.length_m:.0f} m, "
            f"{route.turns} turns, area {route.area_m2 / 1e6:.2f} km2 -> {args.out}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
