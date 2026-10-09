# PLAN.md — City Racer (browser-first)

**This is the current roadmap.** `docs/nfs-godot-plan.txt` is the original draft plan and is
now **historical** (it assumed a Godot host and an NFS asset pipeline); keep it for context
only. Where they disagree, this file and the contracts win.

## Vision

A couch multiplayer racer that runs in a **desktop browser**: four players, each with their
own chase camera (4-up split-screen), driving phone-controlled cars around a **real city
circuit** converted from OpenStreetMap. Tracks are short (2–3 km) loops; the goal is a
**recognisable route** (streets + a few landmarks), not a full-city simulation. Multiple
tracks eventually.

Target hardware is modest (Intel i5 6th/8th gen, integrated graphics, 8 GB RAM), so the
design is **WebGL2-first** (WebGPU is not assumed), with no real-time shadows, merged/LOD
geometry, and a small per-frame draw budget.

## Architecture

```
Browser host  (host/)      three.js renderer + Rapier physics, N scissored viewports
      │  wss:// (host role)
Relay         (relay/)     rooms, validation, rate limiting, static file server
      │  wss:// (controller role)
Phone         (controller/) tilt steering + touch pedals
```

Offline content path (engine-neutral):

```
OSM extract ──tools/osm──► track.glb + track_collision.glb + track.json ──► host/content/<id>/
                            (docs/CONTENT_FORMAT.md)
```

The relay, controller and wire protocol (`docs/PROTOCOL.md`) are unchanged by engine choices.

## Component map

| Path | Role | Stack | Tests |
|---|---|---|---|
| `host/` | Primary host | TS, three.js, Rapier, esbuild | `npm test` (42) |
| `relay/` | Rooms + static server | Node, TS, `ws` | `npm test` (19) |
| `controller/` | Phone controller | TS, esbuild | typecheck |
| `tools/osm/` | OSM → track content | Python (stdlib only) | `unittest` (7) |
| `game/` | Godot host, **archived** | Godot 4.7 GDScript | headless smoke |
| `tools/nfs/` | NFS pipeline, **deferred** | Python | — |

## Status

**Done and verified (headless/Node):**

- Relay core: rooms, slots, reconnect, validation, rate limiting (19 tests).
- Phone controller: tilt steering (orientation-aware, calibrate/deadzone/expo), touch pedals,
  reconnect with `resumeToken`.
- Host: three.js renderer (N scissored viewports), a **custom four-wheel raycast vehicle** on a
  Rapier body (spring/damper suspension + slip-curve tyres, D066), input/router/net/HUD, arena.
- OSM converter (stdlib) + host track loader. Verified on a real Banja Luka extract:
  auto-loop found a **2.5 km** loop with **926 buildings**; valid `col_road_01` /
  `col_off_ground` collision GLBs; served 200 through the relay.
- **GeoJSON route resolver** (`tools/osm`): typed waypoints (spawn/checkpoint/finish) snap to
  the road graph and connect via Dijkstra into a loop; `preview` writes GeoJSON; the typed
  points become gates. A custom 5.3 km Banja Luka route verified through all 27 host tests.
- **Richer road** (`tools/osm`, geometry only): smoothed centreline, lane markings, curbs +
  sidewalks, and the surrounding street network merged into a few meshes; per-highway street
  widths. Browser bench: **60 fps** 4-player, ~85 draws / ~158k tris (D058).
- Keyboard driving and direction signs fixed (`?local=1`); FPS HUD added.
- Real-track **physics** verified headlessly in Node (`host/test/track.test.ts`, no GPU):
  `race_track` GLBs parse, every spawn point has ground beneath it, the car settles on its
  wheels at all spawns and drives off without falling through. Collider build measured at
  **~7 ms** for 2 trimeshes / 284 triangles (main thread is fine; no physics worker needed).
- **Handling envelope** measured + locked in (`host/test/handling.test.ts`): 0–100 ≈ 4.9 s,
  top **137 km/h** (nitro **161 km/h**), radius@50 ≈ 14.6 m, brake 100→0 ≈ 26 m, roll ≈ 6°, and a
  ~21° handbrake slide, plus a **brake-induced drift** (~48° at 100 km/h) that self-recovers to
  ~15°. The custom raycast vehicle (D066) replaced Rapier's controller; a stable suspension, a
  no-phantom-launch guarantee, the nitro boost, and the drifting/no-spin behaviour are
  regression-locked (`host/test/dynamics.test.ts`).
- **Bench HUD**: draws / triangles / live colliders / per-view render ms, accumulated across
  all scissored viewports (`renderer.stats()` + `hudLines()`), so the browser bench is one run.
- **Browser-verified** (headless Chromium, hardware GL — the box has a target-class Intel HD 530):
  the `race_track` circuit **renders** (road, buildings, ground, sky, car); **4-player city holds
  60 fps** at `scale=1.0`; network mode creates a room, and a controller page **joined and drove
  host P1** via GAS. Method + numbers: `docs/BENCH.md` §7, `host/scripts/browser_bench.mjs`.
- **Race rules core** (`host/src/race/race.ts`, pure + Node-tested): checkpoint gates (correct
  direction/width, next-gate ordering), lap counting, live standings, countdown → racing →
  finished, finish order. Wired into the host: cars freeze on the grid during the countdown,
  HUD shows `pos x/y lap x/y` and a big `3/2/1/GO` banner (verified live in the browser).
- **Building collision**: the OSM converter now emits buildings as a `col_wall_buildings` trimesh
  barrier (cars no longer drive through them); both tracks rebuilt. **Handling fix**: brake/reverse
  now use signed forward speed (reverse was broken — stalled at ~0.3 m/s), plus rolling resistance
  so releasing the throttle slows the car. Details + numbers: D056/D057.
- **Main menu** (`host/src/ui/menu.ts`, `host/src/content/manifest.ts`, `osmconv manifest`): `/game/`
  now opens a start screen — track (from `content/manifest.json`), player count, network vs local
  mode, render scale — then boots in place. Manifest parsing is Node-tested; invalid/missing
  manifest degrades to the arena. `?start=1` skips the menu (bench).
- **Current content: five tracks** — `race_track` ("Race Track Circuit", 2.5 km, traced GeoJSON,
  313 buildings); **`paris_cite`** ("Cité & Latin Quarter", 3.3 km, **28 sharp corners**, 1338
  buildings); **`invalides`** (the Formula E **Circuit des Invalides**, 1.84 km / 14 gates, clockwise
  around Les Invalides); **`linas`** (the **Autodrome de Linas-Montlhéry** 2.55 km banked oval,
  built from OSM `highway=raceway`); and **`laguna_seca`** (3.35 km, `route_raceway` auto-detect).
  The converter learned **LineString route specs** (`is_closed_loop`), snaps to the **largest
  connected** drivable component, can **generate** a twisty loop (D067), and can **auto-detect a
  raceway circuit** (D069). A wish-list of famous circuits is in [`docs/TRACKS.md`](TRACKS.md).
- **Stylized building materials** (`tools/osm`): buildings are flat tag-driven colours
  (`building_walls`/`building_roofs`, `COLOR_0`) with a small **procedurally generated emissive
  window texture** embedded in the GLB (`TEXCOORD_0` + `images`/`textures`, stdlib PNG). Keeps
  buildings at **2 draws** (vertex colours, not per-material). Host only sets texture anisotropy.
  Verified 60 fps 4-player on the reference iGPU; details D064.
- **Overture buildings + real roofs** (`tools/osm`): footprints can come from an **Overture Maps
  bbox GeoJSON** (`buildings_geojson`), normalised into a `Building` model shared with OSM.
  `building_roofs` are now actual gable/hip/**mansard**/pyramid geometry, driven by a configurable
  default policy (`default_roof_shape` + `roof_bands`) because roof tags are sparse in the data.
  Collision stays flat-topped. `fetch --roads-only` avoids Overpass timeouts. `paris_cite` is a
  deliberately twisty central-Paris loop verified at **60 fps** 4-player, 92 draws / 156k tris;
  details D065.

**Still unverified:**

- Phone end-to-end on **real iOS/Android hardware** over TLS (desktop Chromium is now covered).
- Vehicle **subjective feel** (the envelope is measured and now locked by `dynamics.test.ts`, but a
  human still needs to drive the custom model, D066).

## Roadmap

**Phase C — verify + tune the city host** — **done**
1. ~~Browser-verify the city track renders + spawn/no fall-through/snagging~~ **done (D041, D049)**.
2. ~~Bench 4-player city FPS~~ **done: 60 fps on the reference iGPU (D049, BENCH.md §7)**.
3. ~~Rapier handling tuning pass~~ **done: replaced Rapier's controller with a custom raycast
   vehicle (D066); envelope locked (D044–D046)**. Subjective feel still wants a human pass.
4. ~~Check `trimesh` collider build time~~ **done: ~7 ms, no worker (D041)**.

**Phase D — more tracks + track select**
5. ~~Per-route configs~~ **done: GeoJSON route spec (`route_geojson`) + `preview`, snap +
   Dijkstra loop (D054)**.
6. ~~Track-select UI + loading screen~~ **done: `/game/` main menu (`host/src/ui/menu.ts`) —
   track discovery from `content/manifest.json` (`osmconv manifest`), player count, network vs
   local mode, render scale, loading/error state. `?start=1` skips it (bench).** The
   `host/content/<id>/` layout was already in place.
7. Detail pass: ~~road smoothing, markings, curbs, surrounding streets~~ **done (D058)**;
   ~~building textures~~ **done: flat colour buckets + emissive window facade (D064)**;
   ~~real roofs + Overture building source~~ **done (D065)**; CC0 landmark assets remain.

**Phase E — gameplay**
8. Race rules from `track.json`: ~~checkpoints, lap counting, positions, countdown~~
   **core done (`host/src/race/race.ts`, D052)**; remaining: results screen, and host→phone
   `status` / `finished` / `vibrate` events (protocol already supports `event`).
9. Optional: police AI, pickups, effects, phone vibrate events (protocol already supports
   `event`).

**Phase F — polish**
10. QR join flow, lobby, car select.
11. Real-device phone pass over TLS.

## How to run / verify

```sh
# host
cd host && npm install && npm run typecheck && npm test && npm run build

# converter (stdlib, no pip)
cd tools/osm && python -m unittest discover -s tests
python -m osmconv fetch --bbox 44.7660,17.1860,44.7735,17.1940 --out city.json
python -m osmconv build --osm city.json --config configs/race_track.json --out ../../host/content/race_track
python -m osmconv manifest --dir ../../host/content

# Paris: roads from OSM (highways only), buildings from Overture (external fetch, not a repo dep)
python -m osmconv fetch --bbox 48.8480,2.3380,48.8640,2.3570 --roads-only --out data/paris_center_roads.json
python3 -m venv /tmp/ov && /tmp/ov/bin/pip install overturemaps        # one-off, isolated
/tmp/ov/bin/overturemaps download --bbox=2.3380,48.8480,2.3570,48.8640 -f geojson \
    --type=building -o data/paris_cite_buildings.geojson
python -m osmconv build --osm data/paris_center_roads.json \
    --config configs/paris_cite.json --out ../../host/content/paris_cite
python -m osmconv manifest --dir ../../host/content

# Curated circuits: Invalides (hand-traced street circuit) and Linas-Montlhery (OSM raceway oval)
python -m osmconv fetch --bbox 48.8500,2.3050,48.8610,2.3200 --roads-only --out data/invalides_roads.json
/tmp/ov/bin/overturemaps download --bbox=2.3050,48.8500,2.3200,48.8610 -f geojson \
    --type=building -o data/invalides_buildings.geojson
python -m osmconv build --osm data/invalides_roads.json \
    --config configs/invalides.json --out ../../host/content/invalides
python -m osmconv fetch --bbox 48.6180,2.2330,48.6330,2.2560 --roads-only --out data/linas_roads.json
/tmp/ov/bin/overturemaps download --bbox=2.2340,48.6190,2.2520,48.6300 -f geojson \
    --type=building -o data/linas_buildings.geojson
python -m osmconv build --osm data/linas_roads.json \
    --config configs/linas.json --out ../../host/content/linas
python -m osmconv manifest --dir ../../host/content

# relay (serves /  /game/  /godot/  /ws)
cd relay && npm install && npm test && npm run build
TLS_CERT=./cert.pem TLS_KEY=./cert-key.pem PORT=8443 npm start   # or plain npm start

# browser
#   host:   http://localhost:8443/game/            (main menu: pick a track + start)
#   host:   http://localhost:8443/game/?track=race_track&local=1&start=1   (skip the menu)
#   phone:  https://<lan-ip>:8443/?room=CODE   (needs TLS, see docs/HTTPS.md)
```

## Gotchas (hard-won — do not rediscover)

- The served host is **network mode by default** (hosts a room) but `/game/` shows the **main
  menu** first. Use `?local=1` for keyboard, `?start=1` to skip the menu. Other params:
  `?players=1..4`, `?scale=0..2`, `?track=<id>`, `?relay=host:port`,
  `?camDist`/`?camHeight`/`?camFov`/`?camSpeedFov`.
- The menu's track list comes from `content/manifest.json` (`osmconv manifest --dir host/content`);
  missing/invalid entries are skipped, never a crash.
- **Car forward is −Z.** The custom vehicle applies forces directly (no Rapier controller), so the
  engine/steering sign lives in `host/src/physics/vehicle.ts` and is regression-tested
  (`throttle drives forward (-Z) and steer +1 turns right`) — don't flip it.
- **Rapier user forces persist across steps**: the vehicle calls `resetForces`/`resetTorques` each
  step and applies **impulses** (force × dt), not `addForce`.
- `@dimforge/rapier3d-compat` inlines its wasm → the host bundle is ~5.5 MB (acceptable).
- No pip/numpy in the dev environment: **`tools/osm` is stdlib-only by design.** A minimal
  hand-written GLB writer lives in `tools/osm/osmconv/gltf.py`.
- Godot (archived) needs `godot --headless --path game --import` before headless runs, or new
  `class_name` scripts are invisible.
- Generated content is git-ignored: `host/content/` and `game/content/nfs/`.
- **Rendering is testable headlessly**: this box has a target-class Intel HD 530 + hardware
  WebGL2. Chromium headless must use `--use-angle=vulkan` (plain headless falls back to
  SwiftShader → software FPS). `host/scripts/browser_bench.mjs` / `npm run bench` wrap this;
  it prints the real GL renderer string so software runs are obvious. See `docs/BENCH.md` §7.
- WebGL2 is the floor; do not assume WebGPU (Skylake iGPU).

## Open decisions

- Route selection: **resolved** — `route_geojson` points (preferred); `route_ways` / `auto_loop`
  are fallbacks.
- Building detail/textures and landmark curation level.
- Whether to move Rapier physics into a Web Worker.
- Whether 4-up split stays the target or a 2-up/shared fallback is offered per machine.
