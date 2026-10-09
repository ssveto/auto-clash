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


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="osmconv", description="Convert OpenStreetMap data to CONTENT_FORMAT.md content."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    fetch_cmd = sub.add_parser("fetch", help="Download an OSM extract from Overpass")
    fetch_cmd.add_argument("--bbox", required=True, help="min_lat,min_lon,max_lat,max_lon")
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
