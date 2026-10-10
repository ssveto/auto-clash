# osmconv

Offline converter from OpenStreetMap data to the track content described in
[`docs/CONTENT_FORMAT.md`](../../docs/CONTENT_FORMAT.md). Standard library only — no pip.

## Usage

```sh
# 1. Download an extract (Overpass API). bbox = min_lat,min_lon,max_lat,max_lon
python -m osmconv fetch --bbox 44.7660,17.1860,44.7735,17.1940 --out city.json

# 1b. City tracks: roads only from OSM (buildings come from Overture, so skip Overpass buildings)
python -m osmconv fetch --bbox 48.8566,2.3400,48.8700,2.3600 --roads-only --out data/city_roads.json
#     Buildings from Overture Maps (external fetch; the converter stays stdlib-only). The CLI
#     lives in an isolated venv so nothing is added to the repo:
python3 -m venv /tmp/ov && /tmp/ov/bin/pip install overturemaps
/tmp/ov/bin/overturemaps download --bbox=2.3400,48.8566,2.3600,48.8700 -f geojson \
    --type=building -o data/city_buildings.geojson
#     (bbox order differs: Overpass is min_lat,min_lon,max_lat,max_lon; Overture is W,S,E,N.)
#     tools/osm/data/ is git-ignored; set `buildings_geojson` in the config to use the export.

# 2. See what's in it
python -m osmconv inspect --osm city.json

# 3. Preview the resolved route (GeoJSON you can open in geojson.io)
python -m osmconv preview --osm city.json --config configs/race_track.json --out preview.geojson

# 4. Build content
python -m osmconv build --osm city.json --config configs/race_track.json --out ../../host/content/race_track

# 5. Refresh the host menu's track list (CONTENT_FORMAT.md §2 manifest)
python -m osmconv manifest --dir ../../host/content

# 6. Corner-density metrics (corners/km, longest straight, tightest radius)
python -m osmconv report --dir ../../host/content
```

Real circuits are built from an OSM `type=circuit` relation instead — see
[Circuit relations](#circuit-relations-preferred-for-real-circuits):
`python -m osmconv fetch --relation <id> --out data/x_circuit.json`.

Output (consumed by the host's `content/track_loader.ts`):

- `track.glb` — `road`, `ground`, `streets` (background network), `markings`
  (edge lines + dashed centre + start band), `curbs`, `sidewalks`, `barriers`
  (red/white striped walls down both sides of the road edge), and buildings as
  `building_walls` + `building_roofs` (flat vertex colours + an embedded matte window texture;
  roofs may be gable/hip/mansard/pyramid; a single `buildings` mesh is emitted instead when
  `textures` is off)
- `track_collision.glb` — `col_road_01` (road surface), `col_off_ground`, `col_wall_buildings`,
  `col_wall_barriers` (track-side walls; both stop the car leaving the road)
- `track.json` — `spawnPoints`, `checkpoints`, `aiPath`, `lapCount`

`osmconv manifest --dir host/content` scans every `<content>/<id>/track.json` and writes
`<content>/manifest.json` (CONTENT_FORMAT.md §2). The host's `/game/` main menu reads it to list
tracks, so a freshly built map appears with no host code change. Directories without a valid
`track.json` are skipped.

The road is a **smoothed** centreline (Chaikin) shared by the visual road, markings, curbs and
collision, so the car drives exactly what it sees. Corners are joined with a **round (arc) join**
on the outside of a bend and a **miter** on the inside (per-segment normals), so the ribbon cannot
fold back on itself at a sharp or uneven corner; a stray node that doubles the line back is
removed first. Markings/curbs/streets are merged into a few meshes (one draw call each) to keep the
4-viewport frame budget; buildings add exactly two (walls + roofs) by baking their colour into
vertex colours.

The flat layers are stacked well apart and, on the host side, depth-biassed with `polygonOffset`:
`ground < streets < road < markings`. Street ribbons that *are* the race road are skipped (the road
already draws them), so a circuit is not drawn twice a few centimetres apart — that double-draw and
the thin layer gaps were the source of the road z-fighting.

## Choosing the route

The preferred way is a **route GeoJSON** (`route_geojson` in the config). Two forms are accepted:

**Typed `Point`s** — a `FeatureCollection` of `Point`s. Coordinates are `[lon, lat]` (GeoJSON
order — the converter swaps internally). `properties.type` may be `spawn`, `checkpoint`,
`finish_line` or `via`; `properties.index` sets traversal order. Each point becomes a gate.

**A traced `LineString`** — a single path drawn in geojson.io. Each vertex becomes a `via`
waypoint (the first is the `spawn`); set `properties.is_closed_loop: true` to drop the repeated
closing vertex. Handy when you trace the circuit by hand — see `configs/race_track.geojson`.

The converter snaps each waypoint to the largest connected drivable street network and connects
them with shortest paths (Dijkstra), closing the loop:

- Waypoints only need to lie **near** the intended streets; the router picks *a* legal path between
  them, so put a point at **each turn / street change** you care about.
- The **`spawn`** point is the start/finish line; the other points become ordered gates
  (`track.json` checkpoints). On a closed circuit the start/finish must be one line, so a
  `finish_line` at a different spot is treated as the last gate, not a separate finish.
- Run `preview` first and open the GeoJSON in <https://geojson.io> to check the loop.

### Circuit relations (preferred for real circuits)

For a mapped circuit, point the config at its OSM **`type=circuit` relation** with `route_relation`
and fetch that relation (an exact, complete extract — no bbox clipping, no start/finish gap):

```sh
python -m osmconv fetch --relation 284570 --out data/suzuka_circuit.json   # Suzuka
python -m osmconv build --osm data/suzuka_circuit.json \
    --config configs/suzuka.json --out ../../host/content/suzuka
```

This is how every real circuit is built (Suzuka, Monaco, Brands Hatch GP, Interlagos, Imola, Macau,
Singapore, Pau, Hungaroring, Zandvoort, Estoril). The relation's member ways (role `""`, or
`forward`/`backward`; pit/start/finish stubs excluded) are fed to the **raceway-loop** resolver.

Alternatives when no route spec is given: `route_ways` (explicit OSM way ids) or `route_raceway`
(auto-detect a permanent circuit) — both resolve through the same **raceway-loop** algorithm. It
builds the largest connected **closed trail** (Eulerian subgraph): it joins a split start/finish
(preferring a real **drivable road path** over a straight chord — `build` warns when it must splice
a long straight), peels dead-end spurs to the 2-core, removes a minimum **T-join** (the pit-lane
chord) and runs Hierholzer. That handles pit lanes, multi-layout venues and figure-of-eights
(Suzuka) that a single-loop heuristic cannot. `auto_loop` remains a last-resort heuristic.

### Generating a route (optional)

For a quick technical circuit through a city's streets, `genroute` searches the road graph for a
compact loop with the most corners (two disjoint shortest paths, then rotated so the start sits
on a straight). It is deterministic and writes a route GeoJSON you can feed straight to `build`:

```sh
python -m osmconv genroute --osm data/city_roads.json \
  --center 48.8565,2.3475 --radius 750 --min-length 2200 --max-length 3800 \
  --name "My City Circuit" --out configs/city.geojson
```

It is a convenience, **not** a substitute for a curated layout (a real circuit or a hand-traced
route). Tune `--radius` to keep the loop within a district and `--min/--max-length` for lap
length; `--center` picks the neighbourhood.

### Curated circuits

`configs/invalides.json` (the Formula E **Circuit des Invalides** — a hand-traced route GeoJSON
around Les Invalides) and `configs/linas.json` (the **Autodrome de Linas-Montlhéry** — the closed
OSM `highway=raceway` oval) predate relations. Every other real circuit uses `route_relation`:
`suzuka`, `monaco`, `brands_hatch` (the **GP** relation, not the Indy loop), `interlagos`, `imola`,
`macau`, `singapore`, `pau`, `hungaroring`, `zandvoort`, `estoril`. `configs/laguna_seca.json`
still uses `route_raceway`. Fetch/build commands are in `docs/PLAN.md`; the wish-list is in
[`docs/TRACKS.md`](../../docs/TRACKS.md).

### Measuring how twisty a track is

`osmconv report` reads the built `track.json` centrelines and prints corner count, **corners/km**,
longest straight, tightest-5% radius and total turn — use it to reject tracks that are too
straight (optionally gate with `--min-corners-per-km` / `--max-straight`):

```sh
python -m osmconv report --dir ../../host/content
python -m osmconv report --dir ../../host/content --min-corners-per-km 2.5 --max-straight 500
```

## Config

`configs/race_track.json` fields:

| Field | Meaning |
|---|---|
| `bbox` | fetch bounds; also the default projection origin |
| `route_geojson` | route spec (typed points or a traced LineString). **Preferred** |
| `route_relation` | OSM `type=circuit` relation id whose member ways are the racing line (preferred) |
| `route_ways` | explicit OSM way ids; the raceway-loop resolver orders them into a circuit |
| `route_raceway` | find the main `highway=raceway` loop (permanent circuits, incl. figure-8s) |
| `origin_latlon` | local (0,0) origin; defaults to the bbox centre |
| `road_width_m` | road ribbon width |
| `building_radius_m` | only extrude buildings within this distance of the route |
| `building_road_clearance_m` | drop a building that comes this close (beyond road half-width) to the racing line (default 2.5) |
| `max_buildings` | cap on extruded buildings |
| `default_levels` | fallback building height (`levels * 3 m`) when tags are missing |
| `checkpoint_spacing_m` | gate spacing when the route spec has no typed checkpoints |
| `lap_count` | `track.json` lap count |
| `smooth_iterations` | Chaikin corner-cutting passes on the centreline (default 2) |
| `centerline_spacing_m` | resample spacing after smoothing (default 4 m) |
| `road_width_by_highway` | per-type width (m) for **background streets**; the race road uses `road_width_m` |
| `markings` | painted edge lines, dashed centre and start/finish band (default on) |
| `curbs` | raised curbs + sidewalks (default on) |
| `curb_height_m` / `curb_width_m` / `sidewalk_width_m` | curb/footway dimensions |
| `barriers` | red/white striped walls down both sides of the road edge, with a matching `col_wall_barriers` collider (default on) |
| `barrier_height_m` / `barrier_thickness_m` | barrier wall size (default 1.0 × 0.3 m) |
| `barrier_gap_m` | extra gap between the sidewalk edge and the barrier (default 0.2 m) |
| `barrier_segment_m` | stripe length: a red and a white segment alternate every this many metres (default 4) |
| `streets` / `streets_radius_m` | render the surrounding street network within this radius (visual only) |
| `textures` | flat colour buckets + the embedded matte window facade (default on); `false` = one flat `buildings` mesh |
| `facade_tile_m` | metres per window cell in the facade texture (default 3) |
| `texture_size` | facade texture edge in pixels (default 64) |

## Tests

```sh
cd tools/osm && python -m unittest discover -s tests
```

Coordinates: metres, Y up, **north = -Z**, matching the car's forward direction.
