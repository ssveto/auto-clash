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
| `host/` | Primary host | TS, three.js, Rapier, esbuild | `npm test` (52) |
| `relay/` | Rooms + static server | Node, TS, `ws` | `npm test` (19) |
| `controller/` | Phone controller | TS, esbuild | typecheck |
| `tools/osm/` | OSM → track content | Python (stdlib only) | `unittest` (30) |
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
- **Handling envelope** measured + locked in (`host/test/handling.test.ts`): 0–100 ≈ 4.2 s,
  top **170 km/h** (nitro **195 km/h**), radius@50 ≈ 14 m, brake 100→0 ≈ 26 m, roll ≈ 6°, and it
  **coasts without slowing** (D082). The custom raycast vehicle (D066/D072) replaced Rapier's
  controller: a stable suspension, no phantom launch, a **hard no-spin governor** (slip capped at
  40°, proven by a stress test), and a **brake-drift** that reaches ~44°, can be held with
  counter-steer, and **ends when you press the throttle** — all regression-locked
  (`host/test/dynamics.test.ts`).
- **Bench HUD**: draws / triangles / live colliders / per-view render ms, accumulated across
  all scissored viewports (`renderer.stats()` + `hudLines()`), so the browser bench is one run.
- **Browser-verified** (headless Chromium, hardware GL — the box has a target-class Intel HD 530):
  the `race_track` circuit **renders** (road, buildings, ground, sky, car); **4-player city holds
  60 fps** at `scale=1.0`; network mode creates a room, and a controller page **joined and drove
  host P1** via GAS. Method + numbers: `docs/BENCH.md` §7, `host/scripts/browser_bench.mjs`.
- **Uncapped headroom probe** (D073): `npm run bench -- --uncapped` disables vsync so the real GPU
  cost is visible (a `summary:` line averages fps/frame/draws/tris). At 1280×720, 4 players,
  `scale=1.0` the reference iGPU runs `race_track` **~550 fps / 1.7 ms**, `suzuka` **~560 / 1.4**,
  `macau` **~460 / 2.8** — **6–12×** under the 16.7 ms vsync budget, i.e. real room for a visual
  pass. `HostConfig.quality` (`?quality=low|medium|high`, default `high`) is in place to gate it.
- **3D look pass** (D074): generated **sky gradient + fog**, **ACES tone mapping**, a one-time
  **PMREM env map**, a **low-poly car** (tapered greenhouse, emissive lights, **per-player paint**)
  and **fake contact shadows** (no real-time shadows — hard constraint). Uncapped 4-player frame
  cost is unchanged (`race_track` ~545 fps / 2.0 ms, `macau` ~390 / 2.6) with draws 92 → 132.
  `?quality=low` keeps sky/fog but drops the env map. Verified by headless split-screen screenshot.
- **Dusk preset** (D075): `?time=dusk` — indigo sky, warm horizon, low sun, `exposure 1.25`.
  Same cost (`monaco` dusk ~460 fps / 2.3 ms).
- **Bloom post FX** (D076, `quality=high`): an MSAA HDR target + `MultiViewPass` + `UnrealBloomPass`
  + `OutputPass`. Uncapped 4-player `monaco` dusk ~250 fps / ~3.5 ms; the **capped** frame still
  holds **60 fps** on the densest circuit (`macau`, 163k tris). `medium`/`low` skip the composer.
- **Racing HUD** (D077): per-player panels (position/lap/speed/**arc gauge**/**minimap**), an
  animated countdown/GO banner and a **results screen** — all DOM/canvas (no WebGL cost). The
  frame-stats readout moved behind `?debug=1` (kept in the DOM for the bench). A per-frame minimap
  redraw cost ~9 ms/frame; cached + throttled to ~20 Hz → 60 fps holds. Menu redesign remains.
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
- **Current content: ten tracks** — five city/curated layouts (`race_track` 2.5 km,
  `invalides` 1.84 km ePrix, `linas` 2.55 km oval, `laguna_seca` 3.60 km, plus the traced
  Banja-Luka `race_track`) and **six real circuits** added for their corner density (D070):
  **`suzuka`** (5.96 km, the figure-of-eight), **`monaco`** (3.32 km street circuit),
  **`brands_hatch`** (3.90 km GP), **`interlagos`** (4.27 km), **`imola`** (4.77 km) and
  **`macau`** (6.10 km, the tightest street circuit). The permanent circuits resolve through the
  new **raceway-loop** algorithm (D070) — a closed-trail search robust to pit chords, a split
  start/finish and figure-of-eights; `monaco`/`macau` use the OSM `type=circuit` relation's
  explicit ways. Tracks without many corners were rejected ([`docs/TRACKS.md`](TRACKS.md));
  `paris_cite` was **deleted** (too few meaningful corners for its size). The converter also
  learned a **building–road clearance** filter (D071) so nothing is ever extruded onto the racing
  line (fixes the blocker at Laguna Seca's start).
- **Stylized building materials** (`tools/osm`): buildings are flat tag-driven colours
  (`building_walls`/`building_roofs`, `COLOR_0`) with a small **procedurally generated emissive
  window texture** embedded in the GLB (`TEXCOORD_0` + `images`/`textures`, stdlib PNG). Keeps
  buildings at **2 draws** (vertex colours, not per-material). Host only sets texture anisotropy.
  Verified 60 fps 4-player on the reference iGPU; details D064.
- **Overture buildings + real roofs** (`tools/osm`): footprints can come from an **Overture Maps
  bbox GeoJSON** (`buildings_geojson`), normalised into a `Building` model shared with OSM.
  `building_roofs` are now actual gable/hip/**mansard**/pyramid geometry, driven by a configurable
  default policy (`default_roof_shape` + `roof_bands`) because roof tags are sparse in the data.
  Collision stays flat-topped. `fetch --roads-only` avoids Overpass timeouts. The circuit tracks
  (D070) all use Overture buildings; details D065.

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

**Phase F — look & UI (in progress)**
10. ~~Measurement rig: uncapped headroom probe + `quality` preset~~ **done (D073)**.
11. 3D pass: ~~tone mapping, gradient sky + fog, fake contact shadows, low-poly car, PMREM env~~
    **done (D074)**; ~~dusk preset~~ **done (D075)**.
12. Post FX gated by `quality`: ~~half-res bloom + colour grade~~ **bloom done (D076,
    `quality=high`)**; a colour-grade pass remains.
13. UI overhaul: ~~per-player HUD (speed/gauge/lap/pos/minimap), animated countdown + results~~
    **done (D077)**; ~~menu redesign (track cards, quality + time-of-day pickers)~~ **done (D078)**.

**Phase G — polish**
14. QR join flow, lobby, car select.
15. Real-device phone pass over TLS.

## How to run / verify

```sh
# host
cd host && npm install && npm run typecheck && npm test && npm run build

# converter (stdlib, no pip)
cd tools/osm && python -m unittest discover -s tests
python -m osmconv fetch --bbox 44.7660,17.1860,44.7735,17.1940 --out city.json
python -m osmconv build --osm city.json --config configs/race_track.json --out ../../host/content/race_track
python -m osmconv manifest --dir ../../host/content

# Real circuits (D070). Permanent circuits: an Overpass extract + Overture buildings; the config
# sets `route_raceway: true` and the new raceway-loop resolver finds the lap. Street circuits
# (Monaco/Macau) build from the OSM `type=circuit` relation's explicit ways (`route_ways`).
python3 -m venv /tmp/ov && /tmp/ov/bin/pip install overturemaps       # one-off, isolated
# Suzuka / Brands Hatch: roads+buildings straight from Overpass (full extract)
python -m osmconv fetch --bbox 34.8349,136.5203,34.8594,136.5559 --out data/suzuka_full.json
python -m osmconv build --osm data/suzuka_full.json --config configs/suzuka.json --out ../../host/content/suzuka
python -m osmconv fetch --bbox 51.3363,0.2357,51.3808,0.2823 --out data/brands_hatch_full.json
python -m osmconv build --osm data/brands_hatch_full.json --config configs/brands_hatch.json --out ../../host/content/brands_hatch
# Interlagos / Imola: light roads-only extract + Overture buildings
python -m osmconv fetch --bbox -23.7135,-46.7118,-23.6649,-46.6823 --roads-only --out data/interlagos_roads.json
/tmp/ov/bin/overturemaps download --bbox=-46.7118,-23.7135,-46.6823,-23.6649 -f geojson \
    --type=building -o data/interlagos_buildings.geojson
python -m osmconv build --osm data/interlagos_roads.json --config configs/interlagos.json --out ../../host/content/interlagos
python -m osmconv fetch --bbox 44.3044,11.6924,44.3521,11.7373 --roads-only --out data/imola_roads.json
/tmp/ov/bin/overturemaps download --bbox=11.6924,44.3044,11.7373,44.3521 -f geojson \
    --type=building -o data/imola_buildings.geojson
python -m osmconv build --osm data/imola_roads.json --config configs/imola.json --out ../../host/content/imola
# Monaco (OSM roads+buildings) and Macau (OSM roads + Overture buildings); way ids live in the configs
python -m osmconv fetch --bbox 43.7300,7.4150,43.7420,7.4350 --out data/monaco_full.json
python -m osmconv build --osm data/monaco_full.json --config configs/monaco.json --out ../../host/content/monaco
/tmp/ov/bin/overturemaps download --bbox=113.5350,22.1850,113.5600,22.2050 -f geojson \
    --type=building -o data/macau_buildings.geojson
python -m osmconv build --osm data/macau_roads.json --config configs/macau.json --out ../../host/content/macau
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
- **Permanent circuits use the raceway-loop resolver** (`route.raceway_loop`, D070), not a plain
  way chain: it closes a split start/finish, peels spurs to the 2-core, removes a min **T-join**
  (pit chords) and returns the largest connected **closed trail** (so figure-of-eights like Suzuka
  work). `route_ways` routes through it too, so explicit relation ways (Monaco/Macau) build cleanly.
- **Buildings are kept off the racing line** (`building_road_clearance_m`, D071): a footprint that
  covers the road (or comes within road-half + margin) is dropped, so no OSM/Overture building is
  extruded over the start straight.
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
