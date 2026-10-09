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
| `host/` | Primary host | TS, three.js, Rapier, esbuild | `npm test` (57) |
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
- **Handling envelope** measured + locked in (`host/test/handling.test.ts`): 0–100 ≈ 4.1 s,
  top **140 km/h** (nitro **166 km/h**), radius@50 ≈ 11.6 m, brake 100→0 ≈ 23 m, roll ≈ 5°, and it
  **slows when the throttle is released** (D096; supersedes D082's coast). The custom raycast vehicle (D066/D072) replaced Rapier's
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
- **Track-side barriers** (`tools/osm`, D097): a red/white striped wall (one draw, stripes baked as
  `COLOR_0` vertex colours) runs down both sides of every road edge, with a matching
  `col_wall_barriers` collider so the car cannot leave the track. **No host change** — the loader
  already collides every mesh in `track_collision.glb`. A self-overlap guard drops the wall at a
  figure-8 crossover (Suzuka). All fifteen tracks rebuilt; a `host/test/track.test.ts` case proves a
  moving body is blocked.
- **Main menu** (`host/src/ui/menu.ts`, `host/src/content/manifest.ts`, `osmconv manifest`): `/game/`
  now opens a start screen — track (from `content/manifest.json`), player count, network vs local
  mode, render scale — then boots in place. Manifest parsing is Node-tested; invalid/missing
  manifest degrades to the arena. `?start=1` skips the menu (bench).
- **Current content: fifteen tracks.** City/curated: `race_track` 2.5 km, `invalides` 1.8 km ePrix,
  `linas` 2.55 km oval, `laguna_seca` 3.60 km. **Real circuits from their OSM `type=circuit`
  relation** (D084): `suzuka` 5.81, `monaco` 3.32, `brands_hatch` 3.90 (GP), `interlagos` 4.31,
  `imola` 4.93, `macau` 6.10, plus the corner-dense additions `hungaroring` 4.37, `zandvoort` 4.26,
  `estoril` 4.19, `singapore` 4.95 and `pau` 2.78 (D085). The relation gives the exact racing line —
  no **fabricated start/finish straights** (Suzuka previously needed a 534 m chord that passed 2 m
  from the track) and the right layout (Brands **GP**, not Indy). The **raceway-loop** resolver
  (D070) still backs `route_raceway`/`route_ways`, now closing gaps through real roads first.
  `paris_cite` was **deleted** (too few meaningful corners). Every circuit is **narrowed (9–10 m) and de-smoothed** (D085) so corners bite; `osmconv report` measures corners/km,
  longest straight and tightest radius so straight tracks can be rejected. A **building–road
  clearance** filter (D071) keeps footprints off the racing line.
- **Stylized building materials** (`tools/osm`): buildings are flat tag-driven colours
  (`building_walls`/`building_roofs`, `COLOR_0`) with a small **procedurally generated base-colour
  window texture** embedded in the GLB (`TEXCOORD_0` + `images`/`textures`, stdlib PNG) — white
  walls, dark matte windows (no emission). Keeps
  buildings at **2 draws** (vertex colours, not per-material). Host only sets texture anisotropy.
  Verified 60 fps 4-player on the reference iGPU; details D064/D086.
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
   ~~building textures~~ **done: flat colour buckets + matte window facade (D064/D086)**;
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

# Real circuits (D084). Each is built from its OSM `type=circuit` relation (an exact, gap-free
# extract) with `route_relation` in the config + Overture buildings. Relation ids:
#   suzuka 284570 · monaco 148194 · brands_hatch(GP) 7218462 · interlagos 6781071 · imola 9291096
#   macau 8877949 · hungaroring 284557 · zandvoort 13545573 · estoril 11266675 · singapore 421263
#   pau 9954713   (laguna_seca has no relation — it stays on route_raceway)
python3 -m venv /tmp/ov && /tmp/ov/bin/pip install overturemaps       # one-off, isolated
# Example (Suzuka): relation extract + Overture buildings + build
python -m osmconv fetch --relation 284570 --out data/suzuka_circuit.json
/tmp/ov/bin/overturemaps download --bbox=136.5203,34.8349,136.5559,34.8594 -f geojson \
    --type=building -o data/suzuka_buildings.geojson
python -m osmconv build --osm data/suzuka_circuit.json \
    --config configs/suzuka.json --out ../../host/content/suzuka
# (repeat for each id above; bboxes + relation ids live in the configs)
python -m osmconv manifest --dir ../../host/content
python -m osmconv report --dir ../../host/content   # corners/km, longest straight, tightest radius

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
- **Real circuits build from their OSM `type=circuit` relation** (`route_relation` +
  `osmconv fetch --relation <id>`, D084) — an exact, gap-free extract. Don't fall back to a bbox
  raceway guess unless there is no relation: it splices **fabricated start/finish straights**
  (Suzuka needed a 534 m chord) and can pick the wrong layout.
- **The raceway-loop resolver** (`route.raceway_loop`, D070) backs `route_raceway`/`route_ways`:
  closes a split start/finish (through real roads first, D084), peels spurs to the 2-core, removes a
  min **T-join** (pit chords) and returns the largest connected **closed trail** (figure-of-eights).
- **Judge twistiness with `osmconv report`** (D085): corners/km, longest straight, tightest radius.
  Street circuits are tightest (~10–26 m radius); permanent-circuit corner tightness is limited by
  OSM mapping density, so keep `road_width_m` 9–10 and `smooth_iterations` 1 there.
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
