# osmconv

Offline converter from OpenStreetMap data to the track content described in
[`docs/CONTENT_FORMAT.md`](../../docs/CONTENT_FORMAT.md). Standard library only — no pip.

## Usage

```sh
# 1. Download an extract (Overpass API). bbox = min_lat,min_lon,max_lat,max_lon
python -m osmconv fetch --bbox 44.766,17.175,44.782,17.205 --out city.json

# 2. See what's in it (and pick loop way ids)
python -m osmconv inspect --osm city.json

# 3. Build content
python -m osmconv build --osm city.json --config configs/example.json --out ../../host/content/banja_luka
```

Output (consumed by the host's `content/track_loader.ts`):

- `track.glb` — road ribbon + extruded buildings + ground
- `track_collision.glb` — `col_road_01` (road surface) + `col_off_ground`
- `track.json` — `spawnPoints`, `checkpoints`, `aiPath`, `lapCount`

## Config

`configs/example.json` fields:

| Field | Meaning |
|---|---|
| `bbox` | fetch bounds; also the default projection origin |
| `route_ways` | OSM way ids forming the loop. **Recommended**; without them the loop finder is best-effort |
| `origin_latlon` | local (0,0) origin; defaults to the bbox centre |
| `road_width_m` | road ribbon width |
| `building_radius_m` | only extrude buildings within this distance of the route |
| `max_buildings` | cap on extruded buildings |
| `default_levels` | fallback building height (`levels * 3 m`) when tags are missing |

## Tests

```sh
cd tools/osm && python -m unittest discover -s tests
```

Coordinates: metres, Y up, **north = -Z**, matching the car's forward direction.
