"""osmconv CLI: fetch OSM data and build CONTENT_FORMAT track content."""
from __future__ import annotations

import argparse
import json
import os
import urllib.parse
import urllib.request

from .build import build_track, preview_track
from .config import TrackConfig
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
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
