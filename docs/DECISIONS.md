# DECISIONS.md

Running log of decisions and open issues. Update this at the end of every session.
**Current roadmap, status and next steps: `docs/PLAN.md`.**

## Handoff snapshot (read this first in a new session)

- **Architecture:** browser host `host/` (three.js + Rapier, 4 scissored viewports, one chase
  camera per player) ⇄ relay `relay/` (rooms + static server) ⇄ phone `controller/`.
  Offline: `tools/osm/` turns OSM into `CONTENT_FORMAT.md` track content in `host/content/`.
- **Where things are:** the host is three.js + Rapier (`host/`); the OSM converter, host track
  loader, race rules and `/game/` main menu are implemented. The earlier Godot host has been
  **removed** (D117). Current content: the arena + built OSM circuits in `host/content/`.
- **Verified:** relay 33 tests, host 174 tests; a loaded circuit renders 4-player at **60 fps** on
  the reference iGPU (`docs/BENCH.md` §7).
- **Next gate (needs a browser):** real-device phone pass over TLS; results screen + host→phone
  race events. See `docs/PLAN.md`.
- **Do not regress:** the Rapier forward-axis sign fix (engine/steering negated in
  `host/src/physics/vehicle.ts`); the `?local=1` switch for keyboard mode; `?start=1` skips the
  menu (bench); route snapping uses the largest connected component; no real-time shadows in
  split-screen.

## 2026-10-09 — Phase 0: repo, contracts, skeleton

- **D001** Repo layout fixed to `/docs`, `/relay`, `/controller`, `/game`, `/tools/nfs`.
- **D002** Transport is plain WebSocket (`ws`), **not** Socket.IO, because Godot's
  `WebSocketPeer` cannot speak the Socket.IO protocol. See `docs/PROTOCOL.md`.
- **D003** The relay is TypeScript compiled with `tsc`, ESM (`NodeNext`). Relative imports
  need explicit `.js` extensions. Phone controller is TypeScript bundled with `esbuild`.
- **D004** Godot project targets Godot 4.3+ with the Forward+ renderer for native desktop.
  A web export (if ever needed) must use the Compatibility renderer.
- **D005** `docs/PROTOCOL.md` and `docs/CONTENT_FORMAT.md` are the single contracts. Change
  the doc before the code. Additive changes keep `"v":1`; breaking changes bump `"v"`.
- **D006** NFS content is never committed or shipped. `game/content/nfs/` is git-ignored and
  the game must run on placeholder content alone.

## 2026-10-09 — Phase 1: Godot core (vehicle + split-screen)

- **D007** Vehicle is a `RigidBody3D` with four raycast wheels (custom suspension, tire
  friction with a friction-circle cap and handbrake grip loss). Deliberately not
  `VehicleBody3D`, per the plan.
- **D008** Vehicles read only a `PlayerInput` resource. `InputRouter` + `InputSource`
  subclasses (keyboard/gamepad) fill it; the phone source will be another subclass in
  Phase 2 with no vehicle changes.
- **D009** Local keyboard layouts use raw key polling (WASD and arrows) rather than InputMap
  actions, so the bindings are self-contained and remappable from one table.
- **D010** Split-screen uses one shared `World3D`; each `SubViewport` points `world_3d` at
  the root world and holds its own `ChaseCamera`. Layout adapts for 1–4 players.
- **D011** The installed and verified Godot is **4.7.2** (`/usr/bin/godot`); the plan's
  "4.3+" still holds. `project.godot` was rewritten by the editor to `config/features` 4.7.
- **D012** New `class_name` scripts need a project import scan before headless runs:
  `godot --headless --path game --import`. Phase 1 was verified with a headless smoke test:
  the car settles (4 wheels grounded) and reaches ~49 km/h under throttle.

## 2026-10-09 — Phase 2: relay + phone controller

- **D013** Relay `RoomManager` is transport-agnostic (`Connection` interface); `index.ts`
  adapts `ws` sockets and tests use fakes. Routing, validation, rate limiting and reconnect
  live in `relay/src/{room,validation}.ts`. 11 unit tests pass.
- **D014** The relay serves the controller page and `/ws` from one origin. TLS is enabled by
  `TLS_CERT`/`TLS_KEY` (HTTPS + wss); otherwise plain HTTP for desktop dev. See
  `docs/HTTPS.md` for mkcert and phone trust steps. Default port is **8443**.
- **D015** The controller is a standalone static bundle; it duplicates the protocol types
  rather than importing the relay package, mirroring how Godot keeps `net_messages.gd`.
- **D016** Steering is tilt-only (gamma/beta remapped by `screen.orientation.angle`), with a
  calibrate step, deadzone, expo curve and smoothing. Pedals/buttons are multi-touch pointer
  zones. Inputs send on change and at most every ~16 ms; reconnect reuses `resumeToken`.
- **D017** Godot `NetClient` (WebSocketPeer, polled in `_process`) emits typed signals and is
  wired in `main.gd`; `PhoneInputSource` drops stale packets by `t`. Network mode is enabled
  by setting `network_url` on the Main node; otherwise local keyboard mode is used.
- **D018** Verified end-to-end headless: a Godot `NetClient` hosted a room through the real
  relay, a raw `WebSocketPeer` joined and sent input, and the host received it. The relay
  static server was verified with `curl` (200 for `/` and `/dist/main.js`).

## 2026-10-09 — Plan revision: browser-first + OSM city

- **D019** Target is **browser-first**: the host runs the Godot **web export** in a browser;
  phones join as controllers (couch split-screen, phones send input only). The Compatibility
  renderer is now the primary renderer and native desktop is the dev/fallback target. This
  supersedes the priority half of D004 (the web-renderer requirement of D004 still stands).
  Goal is **4-player** couch play.
- **D020** One HTTPS origin serves everything: the relay serves the controller page at `/`,
  the Godot web build at `/game/`, and the WebSocket at `/ws`. This avoids CORS and mixed
  content (an `https://` page may only open `wss://`). LAN-only for now (mkcert); moving to
  friends outside the LAN later changes only the hosting (tunnel or VPS), not the architecture.
- **D021** The web export uses the **non-threaded** template initially to avoid needing
  `Cross-Origin-Opener-Policy`/`Cross-Origin-Embedder-Policy` headers. Revisit threads only
  if the split-screen frame budget demands it.
- **D022** On web, `network_url` is auto-derived from `window.location` (`wss://<host>/ws`)
  so a served build hosts a room with no configuration. Empty `network_url` still means
  local keyboard mode on native.
- **D023** OSM becomes a standalone converter at `tools/osm/` producing `CONTENT_FORMAT.md`
  content, parallel to `tools/nfs/`. The NFS asset pipeline is **deferred** — it does not
  serve the browser-first city goal.
- **D024** City scope is a **small familiar slice of Banja Luka**, flat ground (Y=0), and
  minimal collision: a road ribbon as `col_road*` plus a boundary `col_wall`. Buildings are
  mostly visual; full-city trimesh collision is out of scope.

## 2026-10-09 — Phase 3A: browser export + serving

- **D025** Web export templates (4.7.2, non-threaded) installed; `game/export_presets.cfg`
  added (Compatibility renderer, threads off). `godot --headless --export-release "Web" …`
  produces ~39 MB in `game/export/web/` (git-ignored). `game/export/.gdignore` stops Godot
  scanning its own export output.
- **D026** The relay's static server is now a mount router (`relay/src/static.ts`): `/` →
  controller, `/game/` → Godot build, `/ws` → sockets; `.wasm` served as `application/wasm`.
  Verified through a live relay (`/game/`, `index.js`, `index.wasm`, `index.pck` all 200).
  8 new router tests (19 total).

## 2026-10-09 — Phase 3B: web performance measurement rig

- **D027** The build carries a parameterised bench rig (`game/scripts/bench/`) driven by web
  URL query params or native `--` args: `players`, `scale`, `stress`, `drive`, `perf`,
  `bench`, `seed`. No recompiles per run; `BenchConfig` parses both sources.
- **D028** `StressCity` is a deterministic proxy for the city slice (merged MultiMesh visuals
  + box colliders) and `BenchAutoInput` drives the cars so cameras move; both are placeholders
  to be swapped for the real `TrackLoader`/OSM output. The rig and protocol are in
  `docs/BENCH.md`, including the decision thresholds (30 fps floor, 60 fps target at 4 players).
- **D029** Godot's `JavaScriptBridge` singleton is present but non-functional on native, so
  all JS access is guarded by `OS.has_feature("web")`; eval results are null-checked.

## 2026-10-09 — Phase 3 pivot: host moves to three.js + Rapier

- **D030** The browser host is migrated from the Godot web export to a **three.js + Rapier**
  app in `host/`. Rationale: the Phase 3B bench showed the frame is **CPU/geometry-bound**,
  and Godot web is single-threaded WebGL2 with per-viewport submission. A JS engine gives
  direct control over draw calls/LOD, easy Web Workers for physics/culling, no WASM payload,
  and WebGPU as a later progressive enhancement. Goal remains 4-player, one camera per player.
  The Godot project is **archived** (reference for the vehicle model + bench) and served at
  `/godot/`, not deleted.
- **D031** `host/` ports the seams, not the engine: `PlayerInput` + `InputRouter` +
  keyboard/gamepad/phone sources, the relay `NetClient` (host role), and the HUD. The wire
  protocol, relay, controller and `CONTENT_FORMAT.md` are unchanged.
- **D032** Rendering is one `WebGLRenderer` with N scissored viewports (`render/renderer.ts`),
  one `ChaseCamera` per player. Viewport count and per-view `renderScale` live in
  `src/config.ts`; **no real-time shadows** (baked/ambient + directional) since the world is
  submitted once per viewport.
- **D033** Physics uses Rapier's `DynamicRayCastVehicleController` (suspension, engine, brake,
  steering, tire friction). Tuning mirrors the Godot `VehicleTuning`. Verified headless in
  Node (`host/test/vehicle.test.ts`): the car settles on its wheels and accelerates.
- **D034** The relay mount router now serves `/game/` → three.js host (`HOST_ROOT`, default
  `host/`), `/godot/` → Godot fallback (`GAME_ROOT`), `/` → controller, `/ws` → sockets.
- **D035** `tools/osm/` remains the planned engine-neutral OSM → `CONTENT_FORMAT` converter;
  the host will consume it via `content/track_loader.ts` (Phase B).

## 2026-10-09 — Phase B: OSM converter + host track loader

- **D036** `tools/osm/` is a **stdlib-only** Python CLI (no pip/venv): `fetch` (Overpass → JSON),
  `inspect`, `build` (→ `track.glb` + `track_collision.glb` + `track.json`). It parses Overpass
  JSON / OSM XML, chains explicit `route_ways` into a loop (auto-loop is best-effort), projects
  to metres with **north = -Z**, builds a mitred road ribbon, and extrudes building footprints
  (ear-clipping, height from tags). A minimal hand-written GLB writer avoids third-party deps.
- **D037** Verified against a real Banja Luka extract (~1.2 MB, 768 buildings): auto-loop found
  a **2.5 km** loop; output has `col_road_01` + `col_off_ground` collision nodes and a valid
  `track.glb`. A synthetic unit test (`tools/osm/tests`) runs offline.
- **D038** Host `content/track_loader.ts` loads `content/<id>/` via `GLTFLoader`; the visual
  scene is added as-is and `track_collision.glb` meshes become Rapier `trimesh` colliders.
  Selected with `?track=<id>`; otherwise the procedural arena is used. Generated content lives
  in `host/content/` (git-ignored) and is served at `/game/content/`.
- **D039** `.glb` is served as `model/gltf-binary`.

## 2026-10-09 — Phase C: headless verification of the real track

- **D040** `content/track_loader.ts` exposes two synchronous, engine-neutral seams —
  `extractCollisionMeshes(root)` (glTF → world-space trimesh data) and `buildTrack(meta,
  visual, meshes)` — so the collision path can run in Node as well as the browser.
  `loadTrack(id)` is now just fetch + `GLTFLoader` + `buildTrack`.
- **D041** `host/test/track.test.ts` (Node, no GPU) verifies the real `banja_luka` track:
  `track.json` and both GLBs parse; the collision GLB builds one Rapier trimesh per mesh;
  a downward ray finds ground under **every** spawn point; the car settles on its wheels at
  every spawn; and it drives off the spawn under throttle without falling through. Measured
  collider build: **2 trimeshes / 284 triangles → ~7 ms**, so building colliders on the main
  thread is a non-issue and a physics Web Worker is **not** justified for this reason.
- **D042** The test logs per-mesh triangle counts (informational) and the host `npm test`
  script now bundles every `test/*.test.ts` (`rm -rf dist-tests && esbuild … --outdir`), so
  suite count is 8. Rendering and 4-player frame rate still require a real browser.
- **D043** Observation from the collision mesh: `col_road_01` (282 tris) and `col_off_ground`
  (2 tris, a large quad) are both flat at **y = 0** — the converter currently ignores
  elevation, so the road and the safety ground plane are coplanar. Spawn/no-fall-through is
  therefore verified against a flat track; terrain relief will need `tools/osm` support.

## 2026-10-09 — Phase C: handling tuning pass

- **D044** `host/test/handling.test.ts` measures the handling envelope headlessly (large ground
  plane) and asserts it: 0–100 km/h, top speed, turn radius at 50 km/h, max roll in a hard
  turn, braking distance, and a handbrake slide. Current values:
  **0–100 ≈ 4.6 s, top 140 km/h (nitro 166), radius@50 ≈ 8.5 m, brake 100→5 ≈ 31 m, roll ≈ 2°**.
- **D045** Tuning changes: `engineForce` 2600 → **3600** (0–100 from 6.4 s to 4.6 s; top speed
  is capped by `maxSpeed` so it is unchanged). Added `handbrakeFrictionScale` (0.4): the
  handbrake now drops rear-tire grip in `vehicle.ts`, producing a controlled **~18° slide**
  instead of the old ~1° (verified not to spin out or lift a wheel). Note `handbrakeForce`
  turned out to be negligible next to the grip change — the slide is grip-driven.
- **D046** The tuning comment no longer claims to mirror the archived Godot resource; the host
  is primary and has diverged. Final "feel" still needs a browser; these are envelope/lock-in
  checks, not subjective ones.

## 2026-10-09 — Phase C: bench instrumentation in the HUD

- **D047** `ViewportRenderer` now accumulates draw statistics across all scissored viewports:
  `renderer.info.autoReset = false` and a single `info.reset()` per frame (three otherwise
  resets per `render()` call, so with N views you'd only see the last). `renderViews()` also
  times each `renderer.render()` and `stats()` returns `{ drawCalls, triangles, viewMs }`.
- **D048** The HUD shows a `draws / tris / colliders` line and a per-view `views … ms` line
  alongside FPS and per-player speed/wheels; `colliders = world.colliders.len()`. The line
  builder is a pure `hudLines(players, metrics)` so it is unit-tested in Node
  (`host/test/hud.test.ts`) without a DOM. This is prep for the Phase C item 2 browser bench —
  one run now yields frame rate *and* the draw/triangle/collider budget.

## 2026-10-09 — Phase C: browser verification (the gate closes)

- **D049** The "there is no headless GPU here" assumption was **wrong** (it came from §7 of the
  old docs and was never tested). The box is an Intel **Core i5-6500** + **HD Graphics 530**,
  Mesa 26.2.4, 8 GB, Chromium 153 — i.e. the **target hardware class** — with working hardware
  WebGL2. Headless Chromium reaches the real iGPU only with `--use-angle=vulkan`; plain
  headless (and `--use-angle=gl`) falls back to **SwiftShader** (software). `host/scripts/
  browser_bench.mjs` (`npm run bench`) wraps launch + HUD scrape + optional drive + screenshot,
  and prints the **unmasked GL renderer** so software runs are self-evident.
- **D050** **Measured, browser, reference machine:** the `banja_luka` track **renders** (road,
  extruded buildings, ground, sky, car on the road). 1-player = 60 fps (draws 8, tris 4.3k) and
  **4-player = 60 fps** at `scale=1.0` (draws 70–92, tris 19–20k, `views` ≈ 0.1–0.4 ms each;
  whole city is merged to ~4k tris). Frames sit on the 16.7 ms vsync boundary → **ship as-is**
  per the §5 thresholds, with headroom. Full matrix in `docs/BENCH.md` §7.
- **D051** Network path verified in-browser: the host created a room; a second headless page
  loaded the controller, joined as **p1/slot 0**, and holding **GAS** drove host **P1 to
  74 km/h** (phone → relay → host). Docs corrected: `AGENTS.md`, `PLAN.md` and `BENCH.md`
  replaced the stale "no headless GPU / needs a real browser" claims with the bench method.

## 2026-10-09 — Phase E: race rules core
- **D052** `host/src/race/race.ts` implements the race as a **pure, engine-agnostic module**
  (no Rapier/three): it consumes car positions each fixed step and produces countdown → racing
  → finished, per-player laps/next checkpoint, live standings and finish order. Checkpoints
  (`track.json`) are **gates**: `forward` is the direction arriving from the previous checkpoint;
  a lap counts when gate 0 (start/finish) is crossed after the rest of the loop. Ordering,
  wrong-direction and wide crossings are rejected (unit-tested, `host/test/race.test.ts`, 6 tests).
- **D053** `LoadedTrack` now exposes `lapCount` + `checkpoints`. `main.ts` builds a `Race` when a
  track has ≥2 checkpoints, **freezes throttle/steer on the grid during the countdown** (physics
  still settles the cars), feeds positions after each `world.step()`, and passes a race view to
  the HUD. The HUD adds `pos x/y lap x/y` per player and a centred `3/2/1/GO/FINISHED` banner
  (`hudLines`/`bannerText`, unit-tested). Verified live in the browser via `npm run bench`:
  banner `3→2→1→GO`, cars frozen until green, then `pos`/`lap` update while driving.

## 2026-10-09 — Phase D: GeoJSON route spec

- **D054** `tools/osm` gains a **route GeoJSON** spec (`route_geojson` in the config): a
  FeatureCollection of Points with `properties.type` (`spawn`/`checkpoint`/`finish_line`/`via`)
  and `index`. The converter snaps each point to the nearest drivable node and connects
  consecutive points (closing the loop) with Dijkstra over an undirected metre-weighted road
  graph (`route.py`: `build_graph`/`nearest_node`/`shortest_path`/`resolve_route`). Typed points
  become the `track.json` gates (spawn = start/finish gate 0); a `finish_line` elsewhere is the
  last gate, not a second finish. New `preview` command writes the resolved centreline + gates
  as GeoJSON for <https://geojson.io>. `route_ways`/`auto_loop` remain fallbacks. Verified: a
  custom 5.3 km Banja Luka route (8 typed points) resolves and passes all 22 host tests via
  `TRACK_ID=banja_luka_route npm test`; synthetic test added (`tools/osm/tests/test_route.py`).
- **D055** `host/test/track.test.ts` reads `TRACK_ID` (default `race_track`) so any generated
  track can be validated headlessly with `TRACK_ID=<id> npm test`.

## 2026-10-09 — Phase E: handling fixes + building collision

- **D056** The `vehicle.ts` throttle/brake/reverse switch used **speed magnitude**, so the moment
  the car started rolling back it re-applied the brake — reverse oscillated at ~0.3 m/s and never
  engaged, and holding brake after stopping felt uncontrollable. It now uses **signed forward
  speed** (`forwardSpeed()`, local −Z projected on XZ): brake while moving forward, reverse once
  past `reverseThreshold`, and continuous reverse up to a new `reverseMaxSpeed` (12 m/s). Added
  `coastBrake` so releasing the throttle actually slows the car (it previously coasted forever).
  Measured: coast 100→66 km/h in 8 s; reverse reaches 43 km/h; brake 100→2 km/h in 31 m. Tests in
  `host/test/handling.test.ts` (coast, reverse from rest, brake→reverse).
- **D057** **Building collision** was missing — the converter only emitted `col_road_01` +
  `col_off_ground`, so cars drove through buildings. `tools/osm/osmconv/build.py` now also writes
  the (closed) extruded buildings as a `col_wall_buildings` trimesh barrier (CONTENT_FORMAT
  §4 `col_wall`); the host already trimeshes every collision mesh. Rebuilt `banja_luka` (3704
  building tris) and `banja_luka_route` (7486) from the cached OSM extracts. Verified: OSM
  synthetic test asserts the node; host tests assert 3 collision meshes, a ray hits a building
  triangle, and a moving ball is **blocked** by a wall; browser bench shows `colliders 4`
  (road+ground+buildings+car) at 60 fps. Collider build ~19 ms for banja_luka → still no worker.

## 2026-10-09 — Phase D: road appearance + surrounding streets

- **D058** The converter builds a richer road, **all geometry** (no shaders/textures):
  - a **smoothed centreline** (Chaikin, `smooth_iterations`) resampled to `centerline_spacing_m`,
    shared by the road, markings, curbs and collision so the car drives what it sees;
  - **markings** — edge lines, dashed centre, start/finish band — merged into one `markings` mesh;
  - **curbs + sidewalks** (`curbs`, `sidewalks` meshes);
  - **background streets** — all drivable ways within `streets_radius_m` merged into `streets`;
  - per-highway widths (`road_width_by_highway`) applied to background streets.
  New config flags (default on): `markings`, `curbs`, `streets` plus dimensions. The race road
  stays uniform (`road_width_m`). Collision is unchanged. Verified: 27 host tests pass against
  the rebuilt custom route; the browser bench renders it at **60 fps** 4-player (draws ~85,
  tris ~158k, real Intel HD 530). Also fixed a decision-number collision (previous D054/D055
  renumbered to D056/D057).

## 2026-10-09 — Phase E: 140 km/h speed cap + nitro overspeed

- **D059** Top speed was **198 km/h** — too fast for 9 m city streets with solid buildings (you
  cross a 2.5 km lap in ~1:05 and corners are untakeable). `maxSpeed` is now **39 m/s (140 km/h)**
  with **nitro overspeed to 46 m/s (166 km/h)**: the throttle ceiling is `nitro ? nitroMaxSpeed :
  maxSpeed`, so nitro stays meaningful at the top end. A **soft limiter** tapers engine force over
  the last ~20% of the range (full punch below that, so 0–100 is unchanged at 4.6 s) and bleeds
  back proportionally when over the cap, so releasing nitro settles to 140. `steerSpeedLimit`
  retuned 45 → 35 to match the new range (radius@50 ≈ 8.5 m). Tests: envelope updated, plus a
  nitro-exceeds-then-bleeds-back test (`host/test/handling.test.ts`, 28 total). Measured headless:
  0–100 4.63 s, top 140.4, nitro 165.6, back to 140.4. **Superseded by D072** (the car now tops out
  at ~170/195 km/h at the user's request; the city is correspondingly harder to drive fast).
- **D060** `host/scripts/browser_bench.mjs` drives the car with a synthetic DOM `KeyboardEvent`
  (`window.dispatchEvent`) instead of CDP `Input.dispatchKeyEvent`, which is focus-dependent and
  was not reaching the page; it also launches Chromium with the target URL directly.

## 2026-10-09 — Phase E: chase camera

- **D061** `ChaseCamera` now sets a **fixed offset** behind the car each frame instead of
  `lerp`-ing world position. The old first-order lag trailed ~`speed/6` metres behind, so at
  speed the car shrank toward the vanishing point (worse after the top-speed cap). Defaults
  pulled in (`distance` 8→6, `height` 3.2→2.6, `lookHeight` 0.7→0.9, `speedFov` 18→6) and made
  tunable via `?camDist`/`?camHeight`/`?camFov`/`?camSpeedFov`. Verified with the headless bench
  (screenshot + 60 fps).

## 2026-10-09 — Phase D: main menu + track manifest

- **D062** `/game/` now opens a **main menu** (`host/src/ui/menu.ts`) before physics/render init.
  It picks **track**, **players (1–4)**, **network vs local** mode and **render scale**, then boots
  the game **in place** (no reload): `main.ts` splits into `main()` (menu vs `?start=1` auto-boot)
  and `startGame(config)`. URL params still prefill the menu; `?start=1` skips it (the headless
  bench uses this). Track discovery follows CONTENT_FORMAT §2 `content/manifest.json`
  (`host/src/content/manifest.ts`); `parseManifest` is pure + Node-tested, skips invalid entries,
  and disambiguates duplicate names with the track id. `osmconv` gains a **`manifest`** subcommand
  (stdlib-only) that scans `content/*/track.json` and writes the file. A missing/invalid manifest
  degrades to the arena — never a crash. `trackPath` lets a manifest entry point under a
  subdirectory (`loadTrack(id, basePath)`).

## 2026-10-09 — Phase D: single traced circuit

- **D063** Replaced all generated tracks with **one** circuit, `race_track` ("Race Track
  Circuit"), built from a user-traced GeoJSON `LineString` (`tools/osm/configs/race_track.geojson`,
  bbox `44.7660,17.1860,44.7735,17.1940`). `osmconv` route specs now accept a **LineString**:
  each vertex becomes a `via` waypoint (first = `spawn`), and `is_closed_loop: true` drops the
  repeated closing vertex (`geojson.load_route_points`, tested). Route snapping now targets the
  **largest connected** drivable component (`route.largest_component`, tested) — extracts contain
  tiny disconnected fragments (a 9-node island near vertex 9 made the loop unresolvable otherwise).
  Result: 2.5 km loop, 14 gates, 313 buildings; `host/test/track.test.ts` default `TRACK_ID` is now
  `race_track`; browser-verified 4-player 60 fps. The old `configs/*` (`example.json`,
  `banja_luka_route.geojson`) were removed.

## 2026-10-09 — Phase D: stylized building materials (flat + emissive windows)

- **D064** Buildings are no longer untextured grey extrusions. The converter emits two visual
  meshes: **`building_walls`** (per-building colour baked as `COLOR_0` vertex colours +
  `TEXCOORD_0` into a small **embedded emissive window texture**) and **`building_roofs`**
  (vertex colours only). Colour buckets come from OSM `building=*` / `building:material` tags
  (`geometry.BUILDING_COLORS`). The texture is **procedurally generated** with stdlib only
  (`zlib`/`struct`/`binascii` → PNG: `osmconv/png.py` + `osmconv/textures.py`), tiled one window
  per `facade_tile_m` (3 m), so no copyrighted assets are shipped. `gltf.py` gained optional
  `TEXCOORD_0`/`COLOR_0` and embedded `images`/`samplers`/`textures`. The build stays at **2 draws**
  for buildings (walls + roofs) by using vertex colours rather than one material per bucket.
  Collision is unchanged (`col_wall_buildings`). Host work is minimal: it only sets texture
  **anisotropy** once the renderer exists (`applyTextureQuality`). Config: `textures` (default on),
  `facade_tile_m`, `texture_size`; `textures:false` restores the old flat mesh. Verified: 17
  converter tests, 35 host tests (`host/test/materials.test.ts` guards the served GLB), and the
  headless bench — **60 fps** 4-player (Intel HD 530), 92 draws / 71k tris.

## 2026-10-09 — Phase D: Overture buildings + roofs + Paris circuit

- **D065** Buildings can now come from an **Overture Maps bbox export** instead of OSM:
  `config.buildings_geojson` points at a locally-downloaded GeoJSON (the `tools/osm` converter
  stays stdlib-only; the CLI fetch is an external step — see README). `osmconv/overture.py`
  normalises Overture `building` polygons (`num_floors`, `height`, `roof_shape`/`roof_height`/
  `roof_direction`, `facade_color`/`roof_color`, `class`/`subtype`) into a neutral `Building`
  record shared with OSM (`geometry.osm_buildings`). Height is mostly `num_floors * 3` (Overture
  `height` is sparse; in Paris ~58% have floors, ~1.7% have a roof shape). **Roofs** are now real
  geometry (`building_roofs`): gable/hip/mansard/pyramid/skillion via a scale-the-footprint-toward-
  its-centroid roof top, with a **configurable default policy** (`default_roof_shape` +
  `roof_bands` by floor count) because the data rarely tags roofs — Paris uses
  `3→gable, 8→mansard, else flat`. Collision stays the flat-topped `col_wall_buildings` solid.
  `osmconv fetch --roads-only` avoids Overpass timeouts by fetching highways alone when buildings
  come from Overture. New content: **`paris_cite`** ("Cité & Latin Quarter"; 3.3 km, **28 sharp
  corners**, 39 gates, 1338 buildings) — a deliberately **technical** loop through the dense
  central-Paris streets (Louvre/Saint-Germain/Latin Quarter), found by walking the road graph
  (two disjoint random shortest paths form a simple cycle) and rotated so the start/finish is on
  the longest straight. The earlier wide-boulevard "Champs-Élysées" loop was removed: it was
  effectively a drag strip (no corners). Verified: 24 converter tests + 35 host tests
  (`TRACK_ID=paris_cite`), and the headless bench — **60 fps** 4-player, 92 draws / 156k tris
  (Intel HD 530). Details: this is the "existing maps, baked offline" path; CC0 landmark assets
  are the planned next step.

## 2026-10-09 — Phase E: custom raycast vehicle (replaces Rapier's controller)

- **D066** The car no longer uses Rapier's `DynamicRayCastVehicleController`. That class exposes only
  suspension/engine/brake/steering and a scalar `frictionSlip` — no tyre model — so the car felt
  floaty, bounced, and slid unpredictably. `Vehicle` (`host/src/physics/vehicle.ts`) now casts a
  suspension ray per wheel (`world.castRayAndGetNormal`, sensors excluded) and applies spring+damper,
  engine, brake, and tyre forces at the contact point; a pure `host/src/physics/tyre.ts` provides a
  slip curve and a friction circle so longitudinal and lateral share one grip budget. A low centre of
  mass (`setAdditionalMassProperties`) keeps it planted. Longitudinal demand still uses the *signed*
  forward speed (D056); reverse is capped (`reverseMaxSpeed` 9 m/s ≈ 32 km/h); rolling resistance +
  engine braking + quadratic drag make the car slow when the keys are released and cap top speed
  naturally (the reported "continues going straight" bug). Tuning (`vehicle_tuning.ts`) is now SI with
  per-axle grip. Two bugs found and fixed while building it: (a) Rapier user forces persist across
  steps, so we `resetForces`/`resetTorques` and apply **impulses** (force × dt); (b) the suspension
  damper could inject upward energy when a wheel was at full droop, launching the car at high speed —
  force is now clamped to ≥ 0 and ground beyond the wheel's reach is treated as airborne. Envelope
  after the change (Node, `host/test/handling.test.ts`): 0–100 ≈ **4.9 s**, top **137 km/h**, nitro
  **161 km/h**, radius@50 ≈ **14.6 m**, brake 100→0 ≈ **26 m** (≈1.4 g), roll ≈ 6°, handbrake slide
  ≈ 21°. Making it feel right took three passes. (1) Brakes are sized to **saturate the tyres**, and
  `steerFrictionReserve` holds back part of each wheel's grip while steering so the car stops hard
  *and* still turns (trail-braking) instead of plowing. (2) The same reserve applies to drive
  (traction control). (3) The front/rear grip are **balanced neutral** with a low centre of mass and
  a `yawDamping` stability net, so hard cornering settles at a small slip angle instead of spinning
  out — earlier it reached 60–160° slip under brake+turn/lift+turn (a spin). Braking into a corner
  now **induces a drift** on purpose: `brakeDriftGripScale` cuts rear grip while braking *and*
  steering, and a slip-based grip recovery (`driftMaxSlipDeg` + `driftRecoveryRangeDeg`, with extra
  yaw damping) makes the drift self-limit (~48° at 100 km/h) and settle back to ~15° once off the
  brake — so you can brake, drift and carry on without spinning. `host/test/dynamics.test.ts` locks
  in the stable suspension, the no-launch guarantee, the nitro boost, a strong stop,
  steering-under-braking, no-spin for throttle/lift+turn, and the recovering brake-drift: **42 host
  tests**, all green.

## 2026-10-09 — tools/osm: genroute helper

- **D067** Added `osmconv genroute`: generate a **twisty closed route** from the drivable road
  graph and write it as a route GeoJSON (`route_geojson`-compatible, `is_closed_loop`). It searches
  for a compact **simple** cycle via two node-disjoint randomised shortest paths between a nearby
  node pair, keeps the best by corner count / enclosed area / target length, then decimates short
  segments and **rotates the loop so start/finish sits on the longest clear straight** (otherwise
  cars spear the first wall). Deterministic per seed, stdlib-only. It is a convenience for spinning
  up technical circuits (`paris_cite` was produced this way); it is **not** a substitute for a
  curated layout. CLI: `--osm --center lat,lon --radius --min/-max length --name --out`.
  Tests: `tools/osm/tests/test_generate.py` (synthetic grid).

## 2026-10-09 — Phase D: curated circuits (Invalides + Linas-Montlhéry)

- **D068** Added two **curated** circuits, both built from real layouts rather than generated:
  - **`invalides`** — the Formula E **Circuit des Invalides** (Paris ePrix 2016–2019): a 1.84 km,
    14-gate clockwise loop around Les Invalides (Rue de Grenelle → Boulevard des Invalides →
    Avenue de Tourville/Place Vauban → Boulevard de la Tour Maubourg), hand-traced as a route
    GeoJSON. Close to the real 1.93 km / 14-turn street circuit; rotated so the start is on the
    north straight (Rue de Grenelle).
  - **`linas`** — the **Autodrome de Linas-Montlhéry** 2.55 km banked oval, built **directly** from
    the closed OSM `highway=raceway` way (`route_ways: [144379800]`). `raceway` was added to
    `route.DRIVABLE` so racetrack ways are usable by the graph/backdrop too.
  Buildings come from Overture for both. Verified: 40 host tests each (spawn/roll/drive), and the
  headless bench — **60 fps** 4-player (Invalides 60k tris, Linas 71k tris). Caveat: elevation is
  ignored (D043), so Linas' banking and any hills are flat.

## 2026-10-09 — Phase D: raceway auto-detect + circuit wish-list

- **D069** Added `route_raceway`: build a permanent circuit from OSM `highway=raceway` by
  auto-detecting the main loop (`route.longest_cycle`). It merges raceway nodes within 8 m (OSM
  often leaves adjacent segments unconnected) and picks the edge-removal cycle enclosing the
  largest **area** (pit lanes/kart tracks enclose little). Built **`laguna_seca`** (3.35 km vs the
  real 3.60 km; 60 fps 4-player, 79k tris). **Caveat:** reliable only for single-layout circuits —
  multi-layout venues (Monza's oval + GP, Brands' Indy + GP) or fragmented ones (Spa, Suzuka,
  Interlagos) need `route_ways` or a trace. Also added **`docs/TRACKS.md`**, a catalogue of ~35
  famous circuits with a fun rating and the build method for each, and fixed `host/test/track.test.ts`
  to find the building collider by name (`col_wall*`) instead of "the largest mesh" — a sparse
  circuit has a bigger road mesh than its buildings.

## 2026-10-09 — Phase D: six real circuits + raceway-loop resolver

- **D070** Replaced the area heuristic (`route.longest_cycle`) with **`route.raceway_loop`** for both
  `route_raceway` and `route_ways`. OSM maps a circuit as `highway=raceway` ways with pit lanes and
  alternate layouts attached as chords, and the start/finish often split. A lap is a **closed
  trail** (each edge once), so the resolver builds the largest connected Eulerian subgraph: join the
  open ends (two wherever they are; more when they cluster at one point), peel dangling spurs to the
  2-core, remove a minimum **T-join** (the odd-degree vertices left by the pit chords), choosing the
  join that leaves the largest connected component, then Hierholzer. This gets Suzuka's
  **figure-of-eight** (5.74 km vs 5.81 real) and multi-layout venues the old heuristic missed.
  Six corner-dense circuits added (built length / real): **`suzuka`** 5.96/5.81 km,
  **`brands_hatch`** 3.90/3.92, **`interlagos`** 4.27/4.31, **`imola`** 4.77/4.91,
  **`monaco`** 3.32/3.34, **`macau`** 6.10/6.12. Monaco/Macau build from the OSM `type=circuit`
  relation's explicit member ways (`monaco.json`/`macau.json`); the permanent circuits use
  `route_raceway: true`. **Deleted `paris_cite`** — a `genroute` loop whose 28 "corners" were
  mostly shallow, so it drove as a long straight; fun is corners, so it was removed rather than
  padded out. `docs/TRACKS.md` is updated with the built list and the next fun-first batch.
- **D071** Building–**road clearance**: `building_road_clearance_m` (default 2.5 m) drops any
  building whose footprint covers the racing line (a route point inside it) or comes within
  road-half + margin of it, in both the visual and collision meshes. This fixes **Laguna Seca**,
  where a converted footprint sat across the start straight. `_overlaps_route` uses
  point-in-polygon plus point-to-edge distance.
  Tests: `tools/osm/tests/test_route.py` adds the raceway-loop cases (pit chord removed, figure-8,
  open start/finish closed) — **30 converter tests**, all green.

## 2026-10-09 — Phase E: no-spin governor + deeper drift + faster car

- **D072** Three handling changes (`host/src/physics/vehicle.ts` + `vehicle_tuning.ts`):
  **(1) Spinning is now impossible.** A **slip governor** hard-caps how far the chassis can point from
  its direction of travel (`maxSlipDeg` 58°): past the cap it rotates the body back toward travel and
  clamps the yaw rate (`slipClampFactor`, `yawRateLimit`). Gated to **forward** travel so it never
  fights reverse or parking (where slip is legitimately ~180°). This is a guarantee, not a tune:
  `host/test/dynamics.test.ts` hammers brake/handbrake/throttle/slalom cornering at 150 km/h and
  asserts forward slip stays under the cap. **(2) Deeper, holdable drifts.** With the guarantee in
  place, `brakeDriftGripScale` 0.7 → 0.6, `driftMaxSlipDeg` 30 → 42, and base `yawDamping` 1400 →
  900, so a brake-drift reaches ~60° and can be **held with counter-steer** before it hooks up as
  speed bleeds off (test: sustained drift). **(3) Faster car, ~170/195 km/h.** `enginePower` 160 →
  300 kW (top speed is drag-limited, `v³ = P/c`); `maxSpeed`/`nitroMaxSpeed` now 47/54 m/s. This
  **supersedes D059** (140 km/h for the 9 m city streets) at the user's request — the city is now
  harder to drive fast, traded for a fun top end on the wide circuits (D070). Envelope: 0–100 ≈ 4.2 s,
  top **170**, nitro **195**, radius@50 ≈ 14 m, brake 100→0 ≈ 26 m, roll ≈ 6°, brake-drift ~60° that
  recovers. **44 host tests**, all green. (The cap was later lowered 58 → 40 and throttle made to end
  a drift — see D082.)

## 2026-10-09 — Phase F: visual quality budget (measurement rig first)

- **D073** Started the "push the look" pass with the **measurement rig**, because the recorded
  60 fps numbers are vsync-capped and hide GPU headroom. `host/scripts/browser_bench.mjs` gained
  `--uncapped` (Chromium `--disable-gpu-vsync --disable-frame-rate-limit`) plus a `summary:` line
  (average fps / frame ms / draws / tris), and `HostConfig` gained a `quality: "low" | "medium" |
  "high"` preset parsed from `?quality=` (default `high`) that the later visual phases gate effects
  on. Measured **uncapped, 4 players, `scale=1.0`, reference iGPU**: `race_track` **~550 fps /
  1.7 ms / 71k tris**, `suzuka` **~560 / 1.4 / 144k**, `macau` **~460 / 2.8 / 161k** — i.e.
  **6–12×** headroom under the 16.7 ms vsync budget. Config parsing is unit-tested (**48 host
  tests**). The visual plan (day + dusk presets; post FX gated by quality) is in `docs/PLAN.md`
  Phase F; no visual effect is added yet, so the shipped look is unchanged.

## 2026-10-09 — Phase F: 3D look pass (sky, fog, tone mapping, car, shadows)

- **D074** First visual pass, built on the D073 budget. New `host/src/render/environment.ts`
  replaces the flat `scene.background` with a **generated equirect sky gradient** (with a sun glow)
  used both as the background (renders in every scissored viewport without a per-camera sky mesh)
  and as a one-time **PMREM environment map** for PBR reflections; matching **linear fog** fades
  geometry into the horizon, and the hemisphere/directional lights are retuned. The renderer now
  uses **ACES filmic tone mapping** (`exposure 1.05`, sRGB). `vehicle_view.ts` was rewritten: the
  placeholder box+cylinders is now a **low-poly coupe** (tapered greenhouse, spoiler, bumpers,
  emissive head/tail lights) merged into one vertex-coloured mesh, with **per-player paint**
  (`PLAYER_COLORS`), plus a **fake contact-shadow decal** — we render no real-time shadows
  (hard constraint), so a soft elliptical blob is placed flat under each car and faded when it is
  airborne. `quality=low` keeps the sky/fog but drops the env map; `medium`/`high` include it.
  Measured uncapped, 4 players, `scale=1.0` (reference iGPU): `race_track` **~545 fps / 2.0 ms**,
  `monaco` **~460 / 1.3**, `macau` **~390 / 2.6** — draws rose **92 → 132** (car detail + shadows)
  but the frame cost is essentially unchanged and still **6–9×** under the 16.7 ms budget. 48 host
  tests still green; verified by headless screenshot (split-screen cars are now distinguishable and
  shadows read on the road).

## 2026-10-09 — Phase F: dusk preset

- **D075** Added a **time-of-day** preset. `HostConfig.timeOfDay` (`"day" | "dusk"`, parsed from
  `?time=`, default `day`) selects a palette in `host/src/render/environment.ts`: dusk uses an
  indigo zenith with a **warm orange horizon**, a **low sun** (long light, lower intensity),
  `exposure 1.25` and muted mauve fog. A first cut also boosted the baked building window emissive
  at dusk, but that was **removed at the user's request** — the windows keep their converter-baked
  emissive (D064) unchanged. No new geometry or draw calls; uncapped 4-player cost is unchanged
  (`monaco` dusk **~460 fps / 2.3 ms**, 132 draws, 90k tris). Config parsing unit-tested
  (**51 host tests**); verified by headless dusk screenshot. A menu control for `?time=` is part of
  the Phase F UI pass.

## 2026-10-09 — Phase F: post-processing (bloom)

- **D076** Added a **bloom** post chain, gated to `quality=high` (medium/low stay on the direct
  forward path). `host/src/render/post.ts` adds `MultiViewPass` — the split-screen equivalent of
  `RenderPass`: it renders the scene into the composer's read buffer with the same N scissored
  viewports, then `UnrealBloomPass` (strength 0.6, radius 0.45, threshold 0.85) blooms the bright
  pixels and `OutputPass` applies ACES tone mapping + sRGB on output. The composer target is
  **HalfFloat + 4× MSAA** (the canvas `antialias` no longer applies once we render to a target).
  Two gotchas cost a debug pass: (a) the scene pass must set `needsSwap = false` (like `RenderPass`)
  or the following passes read an empty buffer (black screen); (b) after the per-view renders the
  **viewport/scissor must be restored to full** or the full-screen bloom/output quads draw into the
  last small viewport. Cost: uncapped 4-player `monaco` dusk **~250 fps / ~3.5 ms** (bloom ≈
  1.5–2.5 ms), and the **capped** frame still holds **60 fps** on the densest circuit (`macau`,
  163k tris) and on dusk. The dusk **window-glow** boost from D075 was **removed** at the user's
  request, so windows keep only their converter-baked emissive.

## 2026-10-09 — Phase F: racing HUD overhaul

- **D077** Replaced the debug-text overlay with a designed **racing HUD** (`host/src/ui/hud.ts`,
  class `RacingHud`). Each player gets a panel placed in its split-screen cell: race **position**,
  **lap**, a large **speed** number, an **SVG arc gauge** (per-player accent colour) and a
  **minimap** (the track centreline + coloured car dots, own car ringed). The countdown/GO banner
  is a CSS pop animation that now holds via `animation-fill-mode: forwards`, and a **results
  screen** lists finishers with times on `finished`. Data plumbing: `LoadedTrack` now exposes
  `aiPath` (from `track.json`) for the minimap, `RacePlayerView` exposes `finishTime`, and
  `HostConfig.debug` (`?debug=1`) reveals the old frame-stats readout — which is **kept in the DOM
  for the headless bench** but hidden by default. **Perf gotcha:** updating the DOM + redrawing the
  minimap every frame cost **~9 ms/frame** (uncapped 141 vs ~300 fps); fixed by pre-rendering the
  static map layer once per panel and throttling the readout to ~20 Hz (`HUD_REFRESH_MS`). Back to
  **267 fps / 3.9 ms** uncapped and **60 fps** capped, 4-player. Menu redesign is the remaining UI
  sub-task. 51 host tests still green; verified by headless screenshots (split-screen panels,
  minimap, countdown, `?debug=1`).

## 2026-10-09 — Phase F: main-menu redesign

- **D078** Rebuilt `/game/`'s start screen (`host/src/ui/menu.ts` + `host/index.html`). The single
  column of `<select>`s is now a **track-card grid** (Arena + every `content/manifest.json` entry,
  click-to-select with an accent border), **segmented** player-count and mode controls, and
  **quality** + **time-of-day** pickers alongside render scale — so the D074/D075/D076 looks are
  selectable without editing the URL. `MenuSelection`/`selectionToConfig` now carry `quality` and
  `timeOfDay` (menu test updated). Purely DOM/CSS (the menu is torn down before the game renders,
  so it costs nothing in-frame). Verified by headless screenshot.

## 2026-10-09 — remove the building window glow

- **D079** Disabled the converter's baked building **window emissive** (D064) in the host
  (`disableWindowGlow`, called after the track loads). The warm facade texture read as sunlight
  glinting off the windows, which the user asked to remove. Because the window map is
  **emissive-only** (the material has vertex-colour `baseColorFactor`, no base-colour texture),
  zeroing the emissive turns the facades into **plain tag-driven colours** — the window pattern is
  gone entirely, not just its glow. Car head/tail lights (no `emissiveMap`) are untouched, and no
  content rebuild is needed (the GLB still carries the now-unused texture). Verified by headless
  day + dusk screenshots; 51 host tests still green.

## 2026-10-09 — keep the windows; fix the bloom halo; wider chase camera

- **D080** **Supersedes D079** — the building **windows are kept**. The "glow shine" was not the
  window emissive itself but **bloom** (D076) catching it: the baked window emissive is ~0.84
  luminance, right at the old bloom threshold (0.85), so every window bloomed. `disableWindowGlow`
  is removed and the bloom **threshold raised to 1.05** — above the windows but below the car
  lights (~1.6–2.4) — so windows read as flat lit glass and only the lights (and other genuinely
  bright pixels) bloom. Verified day + dusk.
- **D081** Chase-camera default distance **6 → 7** (`HostConfig.camDistance` and the `ChaseCamera`
  fallback) for a slightly wider view; `?camDist` still overrides.

- **D082** Two feel changes requested after driving (a D072 follow-up): **(1) Coasting no longer slows
  the car.** `engineBraking` and `rollingResistance` are now 0 and `dragCoefficient` is 0; top speed is
  held by an explicit **speed limiter** (`speedLimiterGain`) that only resists *above* the cap, and the
  engine is cut at the cap. So releasing the throttle keeps the car rolling (120 → 120 km/h over 4 s);
  the old "release-throttle-slows" test became "releasing the throttle keeps the car rolling".
  **(2) Throttle ends a drift.** Pressing the gas cancels the brake-drift grip cut and tightens the
  spin-governor cap (`throttleStraighten`), so a slide hooks up — a 100 km/h brake-drift (~43°) drops
  to ~12° within ~0.1 s of throttle (test: "pressing the throttle ends a drift"). To stop the drift
  reading as "on ice", the hard cap was lowered (`maxSlipDeg` 58 → 40), base `yawDamping` raised
  900 → 1100, and the governor's per-step rotation is bounded (`maxSlipCorrectionDeg`) so straightening
  is fast but not a snap. **52 host tests**, all green.

## 2026-10-09 — always-on FPS counter + fix 4-player frame drops

- **D083** Two things after the user reported frame drops with 4 players. **(1) Always-on FPS
  counter** — a `.hud-fps` badge in the top-right shows `FPS · frame ms · max`, turning red when
  fps < 50 or max > 25 ms. `FrameMetrics`/`hudLines` now carry **p95 and max** frame time over a
  90-frame window (the EMA fps alone hid the spikes). **(2) The drops were the composer's 4× MSAA
  HDR target** (D076): at `quality=high`, 4 players, `race_track`, p95 was **33.3 ms** (one dropped
  vsync every ~20 frames) while `quality=medium`/`low` (no composer) were rock-stable at p95 16.8.
  The minimap/HUD was ruled out (disabling it changed nothing). Lowering the target to **2× MSAA**
  fixed it: high 4-player now **p95 16.7 / max 16.8** on both `race_track` and `macau` dusk, with a
  barely-perceptible AA difference; uncapped high 4-player is **~253 fps / 5.4 ms**. The env-map,
  car and HUD changes are unaffected.

## 2026-10-09 — real circuit geometry (relations) + corner-density tooling

- **D084** Circuits are now built from their OSM `type=circuit` **relation**, not a bbox raceway
  guess. New `osmconv fetch --relation <id>` pulls a relation and every member way/node (an exact,
  complete extract); configs set `route_relation` (relations are parsed in `osm` as a first-class
  ordered member list). This removes the **fabricated start/finish straights** the raceway-loop had
  spliced across gaps — Suzuka needed a 534 m chord that passed 2 m from the track, Imola 361 m
  across the infield, Interlagos 303 m. `raceway_loop` also now closes a gap through a **real
  drivable road path** when one exists (`close_via: roads`), falling back to a chord otherwise (and
  warning when it is > 400 m, so an incomplete extract is obvious). Suzuka / Interlagos / Imola /
  Brands Hatch **GP** / Monaco / Macau all build from relations now (Brands uses the GP relation
  explicitly, not the Indy loop). Built lengths now match reality: Suzuka 5.81, Interlagos 4.31,
  Imola 4.93, Brands 3.90, Monaco 3.32, Macau 6.10 km.
- **D085** Track "fun" tooling + a first pass at making corners bite. `osmconv report --dir
  host/content` prints corners, **corners/km**, longest straight, tightest-5% radius and total turn
  per track (optionally gating on `--min-corners-per-km` / `--max-straight`). The permanent circuits
  were **narrowed** (`road_width_m` 12–14 → 9–10) and **de-smoothed** (`smooth_iterations` 2 → 1) so
  corners stay sharp. Diagnosis of "the tracks feel straight": the corners are **broad** (tightest
  5% ≈ 30–50 m) and long straights dominate — not a lack of them (Suzuka turns ~2,300°). Corner-dense
  circuits are being added next.

## 2026-10-09 — matte building windows (no glow)

- **D086** **Supersedes the look in D080** — the building **windows no longer glow**. D080 kept the
  converter's emissive window facade and only raised the bloom threshold, but the warm-yellow
  **emissive** still read as sunlight glinting off the glass, so at the user's request the windows
  are now **matte (basic, unlit)**. The converter bakes the window grid into the material's
  **base colour** texture instead of `emissiveTexture`: `textures.facade_png` is now white walls +
  dark grey cells, `gltf.py` gained `Mesh.base_color_texture` →
  `pbrMetallicRoughness.baseColorTexture`, and `buildings_visual` sets it on `building_walls`
  (roofs unchanged). The host needs **no code change** — `applyTextureQuality` already touches
  `standard.map`, and the bloom threshold (1.05) sits well above the matte facades. All **15
  tracks were rebuilt** from the cached OSM/Overture extracts in `tools/osm/data` and the manifest
  refreshed; `race_track`'s extract was re-fetched (the original `city.json` was gone) and
  reproduces the previous 254-point / 14-gate layout. Converter tests updated (33 green); the host
  material test + **52 host tests** green. Windows are still visible, just flat and grey.

## 2026-10-09 — CTR-style steering drift (replaces brake/handbrake drift)

- **D087** Drift rework, requested after the old slides glitched. The old model fought itself: a
  `setRotation` snap governor, yaw damping, a grip-recovery blend and a yaw clamp all pushed the
  yaw rate at once, and drift was tied to braking. The new model, in `host/src/physics/vehicle.ts`:
  **(1) Steering starts and holds the drift.** `updateDrift` ramps `driftAmount` (0..1) toward the
  steer magnitude (past `driftSteerDeadzone` 0.2) at or above `driftMinSpeed` (25 km/h), with a
  `driftFadeSeconds` (0.2 s) fade in and out. The drift direction latches from the steer sign at
  entry. Braking and the handbrake only add longitudinal force now; the handbrake no longer cuts
  rear grip on its own. **(2) Low rear grip.** Rear lateral `mu` scales by
  `1 + (driftGripScale − 1)·driftAmount` with `driftGripScale` 0.3; front grip is unchanged.
  **(3) Angular steering (CTR).** `applyAngularSteering` drives the nose toward a target yaw rate
  `−dir · (speed / driftRadius) · (1 + driftTightenGain · steer·dir)`, capped at `driftMaxYawRate`,
  using a torque impulse (gain `driftYawGain`) so the chassis is never teleported. Steering into the
  slide tightens the arc (×1.5); steering away widens it (×0.5) without ending the drift. Positive
  steer turns right (yaw −Y), matching the existing steering-sign test. **(4) Soft slip cap.**
  `applySlipCap` replaces the `setRotation` governor: slip beyond `maxSlipDeg` (now 60°, was 40°) is
  removed by a yaw torque at `slipCapRate` (15/s), so there is no snap. The yaw clamp
  (`yawRateLimit`) and the grip recovery (`recovery`, `driftMaxSlipDeg`) are gone, and the yaw
  damping fades out during a drift (`yawDamping · (1 − driftAmount)`). **(5) Throttle keeps the
  drift** (CTR power slide); `throttleStraighten` is removed. Removed tuning: `throttleStraighten`,
  `brakeDriftGripScale`, `handbrakeGripScale`, `driftMaxSlipDeg`, `driftRecoveryRangeDeg`,
  `slipClampFactor`, `maxSlipCorrectionDeg`, `yawRateLimit`. Added: `driftGripScale`,
  `driftSteerDeadzone`, `driftMinSpeed`, `driftFadeSeconds`, `driftRadius`, `driftMaxYawRate`,
  `driftTightenGain`, `driftYawGain`, `slipCapRate`. Measured in tests: a sustained drift holds
  59–61° (cap 60°, transient peak ~67°); slip changes ~1.6° per step (the jitter guard asserts < 3°);
  steering below 25 km/h stays within normal body slip (~14°). `dynamics.test.ts` updated: the
  throttle/lift no-spin test now allows drift (< 70°); "brake+turn" now ends with the steering;
  "throttle keeps a drift"; plus new yaw-direction/jitter and below-drift-speed tests. **54 host
  tests** green, typecheck and build clean. Feel still wants a human pass (the drift reaches the
  60° cap at speed, which is the largest knob to re-tune).

## 2026-10-09 — grip-limited drift (supersedes D087's trigger)

- **D088** D087 made every steer input above 25 km/h a drift, so the car felt like ice at 50 km/h:
  a half turn broke the rear loose and the yaw target rotated the nose regardless of grip. Replaced
  with a **physical trigger**, as in racing tyre models (slip angle → grip peak): `updateDrift` starts
  a drift only when (a) speed ≥ `driftMinSpeed` (40 km/h) and (b) the largest rear-wheel slip angle
  (measured last step, `rearSlipDeg`) exceeds `driftEntrySlipDeg` (9°), or the driver brakes hard
  (`driftBrakeInput` 0.7) while steering (`driftBrakeSteer` 0.5). An active drift holds until the
  rear slip falls under `driftExitSlipDeg` (4°); the two thresholds stop it chattering at the edge.
  Rear grip still fades with `driftFadeSeconds` (0.2 s). **Angular steering** now adds yaw only when
  steering into the slide (`into = max(0, steer·dir)`), so steering away or off lets the slide carry
  on under its own grip rather than being steered. The yaw target is still `speed / driftRadius`
  (20 m), capped at `driftMaxYawRate`. Removed: `driftSteerDeadzone`, `driftTightenGain`. Measured:
  50 km/h half turn slides **1°**, full lock **6°** (was ~60° on any steer); a full-lock 100 km/h
  turn still drifts (~63°, by the trigger); jitter 0.17° per step; the slip cap (60°) still holds.
  Tests: "ordinary cornering at 50 km/h keeps full grip" replaces the below-speed test; **54 host
  tests** green. Feel still wants a hands-on pass; the thresholds are the knobs to re-tune.

## 2026-10-09 — slip-angle drift control

- **D089** The speed-based yaw assist (D087/D088) and the grip recovery window (B) could not hold a
  drift: the nose kept rotating from momentum, so the slide overshot to the cap and then unwound
  (14–54° oscillation when tuned tighter), and the player "lost control". Replaced with a
  **slip-angle controller** in `applyDriftControl`. Slide angle `β` = heading − travel direction
  (both as yaw angles about +Y). The wanted angle is `−dir · (driftHoldDeg + driftSteerSlipDeg · steer·dir)`,
  so steering into the slide asks for more angle (tighter), steering away for less (wider, not cancelled).
  The nose's wanted yaw rate is the travel direction's own turn rate (feed-forward, finite difference)
  plus `driftSlipGain` · (wanted − β), applied through `driftYawGain` as a torque impulse. Only
  active while drifting (`amount`, and the recovery taper). Drift **ends on releasing the steering**
  (`driftSteerDeadzone` 0.2), as the user asked, with the `driftFadeSeconds` fade; the slip exit
  (`driftExitSlipDeg`) still applies. Removed: `driftRadius`, `driftMaxYawRate`, the speed-based yaw
  target. Measured: throttle+turn peak **43°** (was 63°), sustained hold **19–43°**, jitter 0.17°/step,
  the 60° cap still a backstop. Counter-steer test threshold 20° → 12°, cap 45°, because steering away
  targets ~15°. **54 host tests** green. **Open:** a 5 s drift with no throttle bled speed from 100 to
  9 km/h: the sideways tyre force at a 25–40° slide acts as a brake along the travel direction. This
  needs a drift speed-preservation decision (see Open issues).

- **D090** Drift speed assist, the fix for the speed loss D089 left open. A sideways tyre force at a
  wide slide brakes the car along its travel (100 → 9 km/h in 5 s of holding a slide). `applyDriftSpeedAssist`
  now applies a forward force along the horizontal velocity while drifting: `mass · driftSpeedAssistGain
  · deficit`, capped at `driftSpeedAssistMaxForce` (9 kN) and scaled by `driftAmount`. The reference is the
  speed at drift entry (`driftSpeedRef`), and the assist only acts below it, so it can't add speed. Gain
  6/s (was 2/s, too weak: kept 78%). Measured: a 2 s coasting slide at 100 km/h keeps **90%** of its speed
  (test "a drift keeps most of its speed"). **55 host tests** green. Margin to watch: the release test
  recovers to 14° against its 15° limit.

- **D091** "Plastic, on ice" feel at speed. Measured steady lateral acceleration at speed: at 80–100
  km/h a 30% stick input already gave **1.2–1.3 g** and full lock **3.5–4.3 g**, far above the tyres'
  1.55 g. The cause was the steering lock: the old linear factor (`steerSpeedLimit` / `minSteerFactor`)
  left ~10° of lock at 100 km/h, so the car turned far harder than its grip. Replaced with a
  **lateral-g limit**: `lock = atan(maxLateralG · g · wheelbase / v²)`, clamped to `[steerMinDeg 2°, maxSteerDeg]`.
  `maxLateralG` 1.4 g gives a 15 m radius at 50 km/h (test: 5–16 m). Consequences: steering alone no longer
  slides the car at speed (the lateral demand stays under grip), so slides start from **braking** into a turn
  or the **handbrake** + steer (the handbrake is now a drift trigger again, while steering). Tests that
  started drifts with steering alone now use brake/handbrake. A slide at ~44° takes **~1.2 s** to regrip after
  the wheel is released (the old test wanted 1 s). **55 host tests** green. Feel is still unverified by hand.

- **D092** Braking into a turn at speed broke the car loose. The brake trigger added in D088 (hard brake
  + steer starts a drift) dropped the rear grip, so a 100 km/h brake-and-turn slid to ~44° and the car
  lost only ~5 km/h in 1.5 s. Two fixes: **(1) the brake trigger is removed.** Only the tyres' own grip limit
  (`driftEntrySlipDeg`) or the handbrake + steer starts a slide, so braking into a turn stays planted
  (slip 2.4°, test "braking into a turn at 100 km/h keeps the car planted"). Removed `driftBrakeInput`.
  **(2) The drift speed assist (D090) is off while braking.** It pulled toward the 100 km/h entry speed
  and fought the brakes. The steering reserve (`steerFrictionReserve` 0.5) still limits braking at full lock
  (100 → 55 km/h in 1.5 s, versus 100 → 38 at half lock). That's the "heavy" trade-off, tunable by
  `steerFrictionReserve`. Tests that started drifts with the brake now use the handbrake. **56 host tests**
  green. The handbrake slide regrips in ~1.2 s after release.

- **D093** Braking felt weak, and the car moved sideways too fast when braking into a turn; steering felt
  heavy at speed. Measured: at 100 km/h a 30% stick gave only 0.13 rad/s (~0.4 g), and braking was pinned
  at ~28 m by grip. Changes: **(1)** `steerMinDeg` floor 2° → 5° (stick response at speed roughly doubles:
  0.13 → 0.24 rad/s). **(2)** New **yaw grip limit** (`applyYawGripLimit`): ω ≤ `maxLateralG`·g / v, lowered by
  `brakeYawCut` 0.3 at full brake, so braking makes the car heavier, and the nose can't whip round at speed.
  Off during a drift (the slip controller owns yaw). **(3)** `steerFrictionReserve` 0.5 → 0.4 (more brake
  while turning: brake + full lock 35 m, was ~40 m). **(4)** Grip stays 1.55 g → **raised to 1.9 g** and the
  centre of mass lowered −0.33 → −0.45 so the car brakes shorter (100 → 0 in 24.6 m, was 28) without rolling.
  A first attempt at 2.0 g with the old centre of mass **rolled the car over (177°)**, so the centre of mass
  had to move too. **(5)** Drift speed assist gain 6 → 9, max force 9 → 12 kN (keeps 93% over 2 s). Tests:
  the sustained-drift peak bound 45° → 50° (entry overshoot ~46°; the 60° cap is the backstop). **56 host
  tests** green. Caveat: steering at 100 km/h is still lighter-than-before but not as twitchy as at 50 km/h
  (grip-limited); feel is still unverified by hand. **Final values** (supersede the D091 numbers): `maxLateralG`
  1.4 → **1.7** (steering lock and yaw limit; the 50 km/h radius is 12.6 m, inside the 5–16 m test range).

- **D094 (reverted in D095)** Tried a gentle rear-grip cut under brake × steer (`brakeRearCut` 0.25) for a
  "little drift" when braking into a turn. At 100 km/h the slide peaked at ~15°, but it built only after
  the car slowed, passed the 9° drift-entry threshold, and then overshot. The user found it either too
  little or too much, arriving too late, so it was reverted.
- **D095** Revert of D094: `brakeRearCut`, its test change and its docs are removed. Braking into a turn is
  back to D092 behaviour (slip < 12°, planted). **56 host tests** green. Braking into a turn is now almost
  slide-free. The open question is a slide that starts on time and at a controllable size; the next attempt
  should act on entry, not on the slide's build-up.

- **D096** User request: a **140 km/h speed limit**, slightly **quicker steering**, and a **more
  interactive car** that slows down when you lift off. **(1) Top speed** `maxSpeed` 47 → **39 m/s
  (140.4 km/h)** and `nitroMaxSpeed` 54 → **46 m/s (166 km/h)**; this reinstates the D059 cap and
  supersedes the D072 raise (170/195). **(2) Steering** `steerMinDeg` 5 → **6** (a touch more
  high-speed authority, the D093 lever) and `steerResponse` 8 → **10** (the wheel reaches the lock
  sooner), with `maxLateralG` raised 1.7 → **1.9 g** (at the 1.9 g tyre grip, so the 50 km/h radius
  tightens 12.6 → 11.6 m). **(3) Coast-down restored** (supersedes D082's "coast without slowing"):
  `rollingResistance` 0 → **400 N** and `dragCoefficient` 0 → **1.8**, so releasing the throttle
  now brakes the car (~10 km/h over 2 s from 100 km/h). The engine is still cut at the cap and the
  `speedLimiterGain` still holds top speed. Measured: 0–100 4.12 s, top **140**, nitro **166**,
  r@50 11.6 m, brake 100→0 **23.1 m**, coast 98→88 km/h in 2 s, hard-turn roll 5.1°. `handling.test.ts`
  coast test updated to assert the car *does* slow (was "keeps rolling"). **56 host tests** green.
  Note: source edits only reach the browser after `npm run build` (the `/game/` page loads
  `host/dist/main.js`).

- **D097** User request: **track-side barriers** down the whole lap, both as a turn cue and to keep
  the car on the road. Implemented in the converter (`tools/osm`), not the host: the host already
  builds a trimesh collider for every mesh in `track_collision.glb` (it ignores node names), so a
  new `col_wall_barriers` mesh is contained with **no host change**. `geometry.barriers_mesh` emits
  one closed-solid ribbon per side at `road_half_width + curb_width + sidewalk_width + barrier_gap`
  (so curb+sidewalk remain a ~2 m runoff strip), `barrier_height_m` 1.0, `barrier_thickness_m` 0.3.
  Red/white stripes are baked as `COLOR_0` vertex colours alternating every `barrier_segment_m`
  (4 m), so the visual barrier is **one draw call**. A segment is dropped only where its wall would
  intrude on another part of the road (within a road half-width of a non-adjacent centreline
  segment) — so a **figure-8** (Suzuka) crossover isn't fenced off, while an out-and-back that
  merely shares a street keeps its (coincident) walls. Config: `barriers` (default on) + the four
  dimensions. Contract first (`CONTENT_FORMAT.md` `col_wall*`), then `README.md` + a
  `test_synthetic` assertion + a `host/test/track.test.ts` case (a moving body is blocked by the
  wall). All fifteen tracks rebuilt; `col_wall_barriers` is ~7k triangles on `race_track` (max ~18k
  on the 6 km `macau`).

- **D098** User request: make the cars **2× smaller**. Added `CAR_SCALE` (0.5) to
  `vehicle_tuning.ts`; `defaultTuning()` scales every **geometric** dimension by it — `bodySize`,
  `wheelRadius`/`wheelWidth`, the four wheel offsets, `suspensionRest`/`suspensionTravel` and
  `centerOfMassOffset` (1.9→0.95 m wide, 4.5→2.25 m long, wheel radius 0.34→0.17). Mass, engine /
  brake forces, grip and speeds are **unchanged**, so the envelope is preserved (measured 0–100
  4.32 s, top 141 km/h, nitro 165, r@50 11.9 m, brake 100→0 22.5 m — all within a hair of the
  reference). Three geometry-coupled constants are scaled so the car drives the same, only smaller:
  **(1) suspension stiffness ∝ 1/`s`** (30000→60000) and **damping ∝ 1/√`s`** (3400→4808): halving
  the track length quartered the roll stiffness, so a hard turn rolled to **48°** (> the 45° anti-flip
  bound); with the stiffer springs roll is back to **4.9°** and ride height is exactly half
  (0.797→0.399 m). **(2) yaw inertia × `1/s`** (new `yawInertiaScale`): at fixed speeds a smaller
  car yaws faster (the tyre yaw moment scales with size while the geometric inertia scales with
  size²), which widened drifts (peak 46→50°, handbrake slide 46→62°); restoring the yaw inertia
  returns the drift figures to reference (sustained 24–45°, handbrake 45°, 2 s drift keeps 86%).
  The renderer (`vehicle_view.ts`) scales its absolute light/glass/spoiler sizes by `CAR_SCALE` too,
  so the model stays proportionate. **66 host tests** green. Source edits need `npm run build` to
  reach the browser.

- **D099** User report: **glitches on the road, worst where two roads meet and at sharp turns**
  ("surfaces flicker, two of them overlap/fold onto itself, everywhere"). Two independent causes,
  both in the converter (D043/D058 ribbon):
  **(1) Coplanar double-draw z-fighting.** `streets_mesh` built a backdrop ribbon for *every*
  drivable way at y=0.01 — including the race road's own ways (because `raceway` isn't in
  `DEFAULT_WIDTH_BY_HIGHWAY`, a dedicated circuit's street copy was the *same width* as the road).
  So the road (y=0.05) was redrawn 4 cm above an identical, slightly-different-grey copy, along the
  entire circuit, plus the thin ground(0.00)/streets(0.01) gap — flickering everywhere. Fix:
  `streets_mesh` now **skips ways that are the race road itself** (≥60% of nodes within
  `road_half_width+2 m` of the centreline), and the flat layers are **spaced apart**:
  `GROUND_Y 0.00 < STREET_Y 0.03 < ROAD_Y 0.08 < MARKING_Y 0.12`. The host adds the second half:
  `applyDepthLayers()` (`track_loader.ts`) sets a `polygonOffset` per mesh name (ground pushed back
  → markings pulled forward), which is view-independent and beats z-fighting at any distance.
  **(2) Ribbon fold-over.** `strip_mesh` offset each centreline point by the raw **unit chord
  normal**, which pointed the corner vertices off the road and folded the ribbon whenever the
  adjoining segments were uneven or the turn was sharp — and on the markings/curbs/barriers that
  share the offset. Fix: `_offset_rings` now offsets **each segment by its own normal** and joins
  corners explicitly — a **round arc** on the outer side, the **miter intersection** on the inner —
  and `_remove_spikes` drops stray nodes that double the line back (a Monaco hairpin node survived
  smoothing as a 164° kink). Measured folded triangles (old → new): Monaco 1→0, Suzuka 0→0,
  Brandscheap/Imola/Estoril/Hungaroring/Interlagos/Zandvoort 0→0; the 2–3 remaining on Macau/Pau/
  Singapore are corners whose **inner radius is smaller than the road half-width** (inherent — the
  offset genuinely self-overlaps), unchanged from before. All fifteen tracks rebuilt. New tests:
  `tools/osm/tests/test_road_surface.py` (hairpin + uneven corner do not fold, streets skip the
  race road, layers ordered/separated) and `host/test/depth.test.ts` (per-layer bias). `osm` 40
  tests + host 66 green.

- **D100** First **gameplay-groundwork** slice (PLAN Phase E step 9). Adds an **action-button seam**:
  a boolean `use` flag (use held item / fire) flows end-to-end — `PlayerInput`
  (`host/src/input/player_input.ts`), the wire `input` message (relay `validation.ts`/`room.ts`, host
  `net/protocol.ts`, controller `protocol.ts`), and every input source: phone touch (`USE ITEM`
  button, `controller/index.html` + `controls.ts`), keyboard (`E` for WASD, right `Shift` for
  arrows), gamepad (RB, button 5) and `PhoneInputSource`. **Additive** — the field is optional and
  defaults to `false`, so `v:1` is unchanged and old clients keep working (`PROTOCOL.md` §4.3
  updated). No gameplay reads it yet; the HUD item slot and the shield/oil/front-shot effects land
  in the next slices. **70 host tests** (3 new in `host/test/input.test.ts`), **20 relay tests**
  (one updated + one new default-false case). Source edits only reach the browser after
  `npm run build`.

- **D101** Second gameplay-groundwork slice (PLAN Phase E step 9): **game-mode plumbing**. Added
  `GameMode` (`"race" | "combat" | "pursuit"`) to `HostConfig` + `?mode=` (`config.ts`), a **Game
  mode** segmented picker in the main menu (the Network/Local toggle is renamed **Connection** so
  "mode" is unambiguous), and `MenuSelection.gameMode` folds through `selectionToConfig`. A new
  `GameDirector` (`host/src/gameplay/director.ts`, DOM/Rapier-free) owns the `Race` and is stepped
  once per fixed tick in `main.ts` — `race` was threaded through it (`director.race` for the HUD and
  the countdown freeze, `director.update` for the sim). **Race is behaviourally unchanged**; Combat
  (items) and Pursuit (police) add their layers inside the director in the next slices. The status
  line shows the active mode. **76 host tests** (3 new in `host/test/director.test.ts`, 3 in
  `config.test.ts`, `menu.test.ts` updated).

- **D102** Third gameplay-groundwork slice (PLAN Phase E step 9): the **Combat items core**. A pure,
  engine-free `host/src/gameplay/items.ts` owns pickup pads, each car's held item, projectiles and
  shields, and returns **events** the host applies. Two items ship: **shield** (absorbs the next
  hit) and **front shot** (a straight projectile along the car's forward that **shoves** whoever it
  hits — no spin/slow). Pickup order is **deterministic** (`ITEM_ORDER`, fairer and testable). Use
  is **edge-triggered** so holding the button does not machine-gun, with a short cooldown. A hit
  applies an impulse along the shot plus a **lateral kick relative to the victim's heading** (so it
  knocks them off line); a shield consumes the hit instead. Pads are placed evenly by arc length
  along the track's `aiPath` (`pickupPadsFromPath`), **offset half a step so none sits on the start
  line**, alternating left/right of the centreline. The director builds the items layer **only in
  Combat mode** and only runs it **while racing**. New host hooks: `Vehicle.forward()` and
  `Vehicle.applyImpulse()`; the fixed loop now runs mode logic **before `world.step()`** so a hit
  impulse survives the vehicle's per-step force reset. Rendering is two instanced meshes (pads +
  shots) plus one shield bubble per car (`render/item_view.ts`); the HUD gains a per-player **item
  slot** (`hud-item`). **85 host tests** (9 new in `host/test/items.test.ts`, 3 in
  `director.test.ts`). Verified in the headless browser: `?mode=combat` boots on `invalides`,
  **60 fps** on the reference iGPU (Intel HD 530), and the item slot shows `SHIELD`.

- **D103** Fourth gameplay-groundwork slice (PLAN Phase E step 9): the **oil slick** item + the
  vehicle grip hook. `ItemType` gains `"oil"` (`ITEM_ORDER` shield → shot → oil); using it drops a
  static **slick** just behind the car (`oilDropOffset` 2.6 m). Any car other than its **owner**
  that sits on a slick (radius 2.6 m) gets a **grip cut** (`oilGripScale` 0.35 for
  `oilGripSeconds` 1.5 s), rate-limited by a per-car `slipCooldownSeconds` (1.2 s) so it can't
  retrigger every step; slicks live `oilLifeSeconds` (8 s) and are emitted as `SlipEvent`s the host
  applies. New vehicle hook `Vehicle.applyGripScale(scale, duration)`: a temporary multiplier on the
  tyre `mu` (both axles, so lateral **and** longitudinal grip drop), decaying after the timer, with
  the strongest overlapping cut winning — **bounded to ≥ 0.1 so the no-spin governor still holds**.
  Rendered as a flat dark disc (`render/item_view.ts`, one more instanced draw). New tests: two oil
  cases in `items.test.ts` and a `dynamics.test.ts` case proving the cut **increases slip** (the car
  slides instead of gripping). **88 host tests**. Headless re-check: combat still **60 fps** with
  cars at 100+ km/h.

- **D104** Fifth gameplay-groundwork slice (PLAN Phase E step 9): **Pursuit-mode police**. Pure
  modules: `gameplay/ai_driver.ts` (pure-pursuit — aims a look-ahead point on the `aiPath`, switches
  to the nearest player within `pursueRangeM`, and sets a curve-based speed so the cop brakes for
  corners) and `gameplay/pursuit.ts` (per-car **heat** rises within `heatRadiusM` of any cop and
  decays otherwise; full heat **busts** → the player is **held** (input frozen) for `bustSeconds`
  then **graced** for `graceSeconds`). `input/ai_input_source.ts` adapts an `AiDriver` to the
  `InputSource` seam, so **a cop is just a `Vehicle` driven like a human** — no special vehicle code.
  The director owns the `Pursuit` layer and gates it to **while racing**; `isHeld(player)` freezes a
  busted car in the fixed loop. Cops are **2** extra cars spawned **behind the grid** on the racing
  line (`pointBehind`, so they never overlap a player spawn), rendered with `VehicleView`'s new
  **siren** option (roof light bar, red/blue flash driven by a per-frame phase). The HUD item slot
  shows **HEAT %** in Pursuit. **95 host tests** (3 `ai_driver`, 3 `pursuit`, 1 director). Verified
  headless: `?mode=pursuit` spawns the squad, they chase and bust (colliders 6 → 8), **60 fps** on
  the reference iGPU.

- **D105** Sixth gameplay-groundwork slice (PLAN Phase E step 9): **host → phone events** (the
  protocol already carried them; nothing was sending). The host now tracks `playerIdBySlot`
  (filled on `player_joined`, cleared on `player_left`) and, in network mode, sends: **`vibrate`**
  to the victim on an item hit (80 ms) and on a bust (250 ms); a **`finished`** event once per
  player with their position; and a **`status`** line on change — `Lap x/y` plus the held item or
  `HEAT %` (`gameplay/phone_status.ts`, pure + tested, ≤ 40 chars per §4.4). The phone already
  handled all three names, so its `event-text` now shows the item/HEAT readout and buzzes on hits.
  `startNetwork` returns the `NetClient` and populates `playerIdBySlot`. Events are sent **on change
  only**, never per frame. **96 host tests** (1 new `phone_status`). Verified: network mode hosts a
  room and runs clean at **60 fps** headless.

- **D106** Phase E **polish**. (1) **Effect pulses**: `render/effects.ts` (`EffectView`) — one
  instanced draw of expanding rings for a **hit** (orange), **shield block** (blue), **pickup**
  (green) and **bust** (red); the items layer now reports `shieldBlocks` so a block can flash.
  (2) **Per-mode results**: the HUD results header shows the mode (`RESULTS — COMBAT`).
  (3) **Bug fix (latent)**: `applyTextureQuality` assumed every material's `emissiveMap` is `null`
  when absent, but a `MeshBasicMaterial` (the new pulse mesh, added before the pass) has it
  `undefined` → `undefined.anisotropy` threw and the host never booted. Guarded for
  `null | undefined`. **Final 4-player bench** (1280×720, reference Intel HD 530, `macau`, the
  densest circuit): **race 137 draws / 305k tris**, **combat 149 / 340k**, **pursuit 174 / 306k** —
  all **60 fps** capped. **96 host tests** green.
- **D107** **Phone-driving session** (LAN TLS + controller UI + host room code). (1) **LAN TLS**: the
  relay runs HTTPS with a cert covering `localhost`, `::1`, the mDNS name and the LAN IP; it now
  serves `.crt/.cer/.pem` as `application/x-x509-ca-cert` so a phone can install the mkcert root CA
  from the same origin (`/dist/rootCA.crt`, staged in the git-ignored `dist/`). **No IP is hardcoded
  in the app** — the host derives `wss://${location.host}/ws` and the controller uses
  `location.host`; the phone must use the LAN IP because mDNS `.local` does not resolve from it.
  (2) **Controller join bug**: the join/drive screens are toggled with `hidden`, but author
  `display:flex` on `.overlay`/`#drive` beat the UA `[hidden]{display:none}`, so **both screens
  showed at once** and the Join button sat behind the drive pads — the phone never joined, so no
  input was sent (reported as "gas does nothing"). Added `[hidden]{display:none!important}`.
  (3) **Join layout**: room-code input + **Join** on one row. (4) **Drive layout**: the right half is
  **GAS over BRAKE** (each ~50% of the controls height, thumb-sized), the left half one big **ITEM**
  button; the tilt pills moved to a slim top bar. (5) **Handbrake gesture**: holding **both pedals**
  engages the handbrake (no handbrake pad); nitro has no pad (see D108). (6) **Room code always
  visible**: `.hud-status` is no longer debug-gated and moved to a top-right pill clear of the
  minimaps; only `.hud-stats` stays `?debug=1`. Verified end-to-end in headless Chromium (a
  simulated phone joined a room and GAS moved the host car 6→21 km/h) and on a phone.
- **D108** **Nitro is a pickup item** (user request), alongside shield/shot/oil. `ItemType` gains
  `"nitro"` and `ITEM_ORDER` becomes `[shield, shot, oil, nitro]`; using it emits a `use` event (no
  in-layer world state) and the host calls the new **`Vehicle.applyBoost(nitroSeconds = 3)`**, which
  raises the speed cap and engine force exactly like the held `input.nitro` flag for its duration.
  `isBoosting()` drives a HUD/phone **"NITRO"** readout and a blue use pulse (`NITRO_COLOR`). Nitro
  stays **Combat-only**, like the other items. **98 host tests** green (`items.test.ts` +1;
  `handling.test.ts` +1: item nitro reaches **165 km/h** vs the 140 cap, then bleeds back).
- **D109** **One-command launcher + QR join + tunnel** (user request: easy setup "anywhere"). New
  `scripts/serve.sh` builds host/controller/relay, starts the relay and opens the host, with three
  modes: **`--tunnel`** (default; `cloudflared` quick tunnel, auto-fetched to `~/.cache/nfs-godot/`),
  **`--lan`** (mkcert TLS) and **`--http`** (touch-only). The host is opened at **localhost** and the
  phone-facing origin is passed via a new additive `?join=` param (`HostConfig.joinOrigin`), so the
  **QR code** the host renders (`host/src/ui/qr.ts`, vendored MIT `qrcode-generator` in
  `host/src/ui/vendor/`) encodes the right URL; it is hidden once the race is green. Rationale:
  Chrome on Android rejects manually-added CAs (Certificate Transparency since Chrome 99), so the
  tunnel's publicly-trusted cert is what makes **Android tilt work with no install**. **100 host
  tests** (+1 `config` `?join=`; QR decode verified with `zbarimg`).
- **D110** **Network lobby (ready-up)** (user request). Starting a networked race with **more than
  one player** now creates the `Race` in a new **`waiting`** phase; `Race.begin()` is called only
  once every configured slot has a controller sending `ready:true`. The host shows
  `WAITING FOR PLAYERS x/N` (a smaller-font banner) and pushes a `status` `Ready x/N`; cars stay
  frozen until the countdown. The phone gained a **PLAY** overlay (`#ready`) and sends an additive
  `input.ready` boolean, validated + forwarded by the relay (`validation.ts`, `room.ts`) and read by
  `PhoneInputSource.isReady()`. Verified end-to-end in headless Chromium with two simulated phones
  (`0/2 → 1/2 → 3 2 1 GO`). Protocol `v1` unchanged (additive field).
- **D111** **Menu redesign + layout preview + lobby popup** (user request). (1) The main-menu track
  grid became a **dropdown** (`host/src/ui/menu.ts`); selecting a circuit fetches its `track.json`
  and draws the **road centreline** to the side, using the same code as the HUD minimap — a shared
  **`ui/track_map.ts`** (`renderTrackMap`/`computeTrackBounds`/`projectPoint`) plus a light
  **`content/track_path.ts`** reader (`parseTrackPreview`/`loadTrackPreview`, no glTF/Rapier). The
  panel is now a two-column grid and the **Connection** buttons carry plain-language help, with
  *Local* renamed **Keyboard / Gamepad**. (2) Network mode shows a **lobby popup** (`ui/lobby.ts`)
  over the running game: QR + room code, one row per configured slot (joined name → `Ready` /
  `On phone…`, otherwise "Waiting for a phone…"), a ready counter, a host **Start now** fallback,
  and the phone-PLAY hint. It is visible while the race is in `waiting` (or, in arena mode, until the
  grid fills) and hides at the countdown; the host fallback calls `Race.begin()`. The HUD's small
  join QR was removed in favour of the popup. Tests: `track_map.test.ts` + `lobby.test.ts`
  (**107 host tests**).
- **D112** **Relay hardening for public exposure** (security audit). The relay is the only
  network-exposed component and is published by `serve.sh --tunnel` / the VPS plan, so it now bounds
  inbound work *before* parsing: `ws` `maxPayload` = **1 KB** (`MAX_FRAME_BYTES`, so an oversized
  frame is dropped by the transport with close 1009 instead of being buffered), binary frames
  rejected (1003), **≤ 64 rooms** (new `server_busy` error beyond), **≤ 256 sockets** and
  **≤ 16 per IP** (1013; proxy-aware via `TRUST_PROXY=1` + `X-Forwarded-For`), and a **10 s
  idle-socket eviction** implementing the §4.5 rule the doc always stated but the code never did
  (every client already pings every 2 s). Room codes now come from `crypto.randomInt`, not
  `Math.random` — the code is the only secret guarding a room. New `BIND` env sets the listen
  interface (`BIND=127.0.0.1` for the VPS). Docs: `PROTOCOL.md` §3/§4.6/§5.1, `DEPLOY.md`,
  `DEPLOY-VPS.md` §4.2/§8. Additive to protocol `v1` (new `server_busy` error code). Tests:
  relay **25** (max-rooms + CSPRNG-code cases added).
- **D113** **Static server hardening** (same audit). `relay/src/static.ts` no longer serves
  dotfiles/dot-directories (`.env`, `.git/…`), checks containment after `realpath` (a symlink inside
  a mount root can no longer point outside it — the previous check was lexical only), and sends
  `X-Content-Type-Options: nosniff`. Lexical `..` traversal still yields 403 (unchanged behaviour).
  Tests: relay adds dotfile, symlink-escape and nosniff cases.
- **D114** **Verify `cloudflared` before running it** (audit F5). `serve.sh --tunnel` no longer
  curls the unpinned `releases/latest/download/cloudflared-linux-amd64` and executes it. It now
  pins a release (`CF_VERSION`, currently `2026.10.0`), selects the asset by `uname -m`
  (amd64/arm64) and verifies the file's SHA-256 (from the release's published checksums) with
  `sha256sum -c` *before* `chmod +x`. A mismatch or failed download deletes the partial file and
  falls back to `--lan`. A system-installed `cloudflared` on `PATH` is still preferred.
- **D115** **Validate `?track=` before building content URLs** (audit F7). New pure
  `host/src/content/content_path.ts::isSafeContentPath` accepts one-or-more `/`-separated segments
  of `[A-Za-z0-9._-]` with no empty/dot-prefixed segment and no leading `/`. `configFromLocation`
  uses it on `?track=` (an unsafe value degrades to the arena), and both fetch sinks —
  `loadTrack` (throws) and `loadTrackPreview` (returns null) — re-check the path so a bad manifest
  `path` can't traverse either. Tests: `content_path.test.ts` + a `?track=` case in `config.test.ts`
  (host **111** tests).
- **D116** **Relay & served-page hardening, part 2** (audit F8/F9/F10). **F8:** `/ws` now has a
  `verifyClient` origin policy — a browser handshake is accepted only when its `Origin` host equals
  the request `Host` (or is in `ALLOWED_ORIGINS`); clients with no `Origin` (the native Godot host)
  are allowed. Blocks cross-site WebSocket hijacking without breaking same-origin or `?relay=`
  (allowlist the extra origin). **F9:** `validateEvent` clamps the known events to §4.4 ranges —
  `vibrate.ms` 1..500, `status.text` ≤ 40 chars, `finished.position` numeric — while unknown event
  names still pass through verbatim for forward-compat (playerId membership was already enforced by
  `room.players.get`). **F10:** served pages get a `Content-Security-Policy` plus
  `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY` (`relay/src/static.ts` gains per-mount
  headers): the host policy allows `'wasm-unsafe-eval'` (Rapier) and inline styles; the archived
  Godot export gets no CSP (it would need a looser policy). Verified with the browser bench — the
  host still renders at 60 fps on the reference iGPU. Tests: relay **27**.
- **D117** **Remove the archived Godot host** (user decision: the three.js setup works; no plan to
  switch back). `game/` (the Godot 4.7 project + bench rig) is deleted — git history keeps it. The
  relay drops the `/godot` mount and `GAME_ROOT`; `game/` is removed from `.gitignore`. All live
  docs (`AGENTS`, `README`, `PLAN`, `DEPLOY`, `DEPLOY-VPS`, `HTTPS`, `PROTOCOL`, `BENCH`) are pruned
  of the fallback; genuinely historical records (`docs/nfs-godot-plan.txt`, earlier DECISIONS
  entries) are left intact. Net effect: one fewer served surface.
- **D118** **Security audit closed out (F4/F13).** F4: `--tunnel` now warns at runtime and in
  `DEPLOY.md`/`serve.sh` help that the origin is public and unauthenticated — treat the URL as a
  secret. F13: the bench keeps `--no-sandbox` by default but it is gated by `BENCH_SANDBOX=1` for
  hosts that need the sandbox. With D112–D118 every audit finding is handled: **fixed** — F1
  (frame cap), F2 (connection/room caps + idle eviction), F3 (CSPRNG room codes), F5 (verified
  `cloudflared`), F6 (dotfile/symlink-safe static server), F7 (`?track=` validation), F8 (WS origin
  check), F9 (event clamping), F10 (CSP/headers); **documented** — F4; **prevented** — F11
  (root assets git-ignored); **moot/removed** — F12 (Godot gone); **accepted dev-only** — F13.
- **D119** **Calmer phone tilt steering** (user request: keyboard and phone felt too different).
  The phone already owns its own curve (`controller/src/motion.ts`; `PROTOCOL.md` §4 documents
  `steer` as "calibrated, smoothed, curved by the phone"), so the fix lives there with **no host or
  protocol change** (no `"v"` bump). Three one-line knobs: `maxTiltDeg` 25 → **30** (more tilt
  needed for full lock — less sensitive), `smoothing` 12 → **9** (gentler reaction; still cascaded
  with the vehicle's own `steerResponse` 12), and a new `steerGain` **0.9** (max tilt commands 90%
  of full lock — a mild ceiling). Keyboard stays binary full-lock; the two converge by calming the
  phone, not by changing keyboard. Values are conservative first guesses pending a real-phone feel
  test (the controller has no DOM-free test for `motion.ts`; `npm run typecheck && npm run build`
  pass). Tuning is a one-line change per knob.
- **D120** **Controller split-thumb layout** (user request: eliminate missed buttons while
  tilting). Replaced the old "left half = ITEM, right half = GAS-over-BRAKE" grid with a
  **split-thumb** layout: the **right** half is one full-height **GAS** zone; the **left** half is
  **BRAKE on top, ITEM below**. Rationale: the lower region is where a thumb naturally settles, so
  it should hold the low-regret control — `use` is edge-triggered (`gameplay/items.ts:237`, one fire
  per press) and a no-op with no item — while **brake is continuous** and a settling thumb must not
  engage it. The both-pedals handbrake gesture is unchanged (now one thumb per side).
  **`index.html` only** — `controls.ts` binds every `[data-control]` generically, so no TS, protocol
  or host change. (`controller/src/motion.ts` D119 tweak unaffected.) `npm run typecheck &&
  npm run build` pass.
- **D121** **Race-day arcade pack: AI rivals, slipstream, gap/best-lap HUD, catch-up items and
  random hazards** (user request: make races close and engaging "to the end"). (1) **AI rivals** —
  the menu gains an **AI rivals 0–3** control (`config.aiRivals`, `?ai=`); the grid is 4 cars, so
  humans + AI are clamped to 4. AI reuse `AiInputSource`/`AiDriver` with a new **`racerAiConfig()`**
  (max 36 m/s, no rubber-band) and are ordinary `Race` entries; only humans get a viewport/HUD panel
  (`RacingHudOptions.panelCount`) but AI dots still show on every minimap. Network: AI are added
  opponents and the ready gate is `readyPlayerCount() >= humanCount`; the host **Start now** button
  remains the fallback. (2) **Slipstream** — `gameplay/draft.ts` (`draftStrength`, cone+range+speed)
  drives a new `Vehicle.setDraft()`, which raises the speed cap by `draftCapBonus` (3 m/s), cuts aero
  drag 50% and adds `draftForce` (3500 N) — enough to slingshot past on a straight. (3) **Gap +
  best-lap HUD** — `Race` now times laps (`lastLapTime`/`bestLapTime` in `progress()`); gaps come from
  a pure arc-length projection (`race/track_position.ts`) over `GAP_REF_SPEED_MS`. (4) **Catch-up
  items** — Combat's `Items.update` takes race positions; the **last-place** car always draws
  **nitro** (longer, `catchupNitroSeconds` 4.5) instead of the rotating item. (5) **Hazards** —
  `gameplay/obstacles.ts` places seeded cone/construction spots along the centreline
  (`hazardSpotsFromPath`); a hazard only **appears** once the leader is within `leadVisibleM` (150 m),
  then a fixed Rapier collider is created and `render/hazard_view.ts` draws it (2 instanced draws).
  A hit fires a dust puff + phone buzz. Default **on** in every mode (`?hazards=0` / menu toggle).
  New tests: `draft`, `track_position`, `obstacles`, config `?ai`/`?hazards`, race lap timing
  (**127 host tests**). Verified 60 fps 4-car headless; real keyboard input reaches the car (the
  bench's *synthetic* `KeyboardEvent`s are ignored by this Chromium build — use `Input.dispatchKeyEvent`).

- **D122** **AI overhaul + "catch & slow" pursuit** (user request: "make the AI decent" and stop the
  pursuit spawn bug where a red ring + a one-second control freeze hit right off the line). (1) **AI
  driver** (`gameplay/ai_driver.ts`) rewritten: the look-ahead now **scales with speed**
  (`base + perSpeed·speed`, clamped) instead of a fixed 14 m; corner speed is **grip-limited** from
  the sharpest radius over an arc ahead (`sqrt(maxLateralG·g·cornerSafety·R)`, radius from the
  circumcircle of three sampled path points) rather than an index-count guess; the nearest-path-index
  search is a **local window** (bootstrapped by a full scan, re-scanned when teleported) so a
  figure-8 crossover can't flip branches; extra cars within `separationRangeM` are **steered around**
  and slower cars ahead aren't rammed; a car pinned below `stuckSpeedMs` while asking for throttle
  **reverses out** (`recoverS`); open paths no longer wrap; a `setSpeedScale` gives police a patrol
  pace; moving targets get **lead pursuit**. `raiserAiConfig`/`defaultAiConfig` retuned ("solid but
  beatable"). (2) **Pursuit reworked** (`gameplay/pursuit.ts`) from "full heat → freeze" to a
  **speed governor**: a near cop engages a player over `engageSpeedKph` (120), applies a
  `slowScale` engine/accel cap + drag (`Vehicle.applySlow`), a cop **alongside** cuts grip (**side
  drag**) and can **pit-nudge** (lateral impulse) to force a counter-steer; the police **disengage**
  (hazards on, patrol pace) below `disengageSpeedKph` (100) or after `disengageHoldSeconds` below
  120, with a `reengageCooldownS` anti-flicker. A **start grace** (3 s) plus cops spawning outside
  the governor radius fixes the spawn-time bust; "caught" is **feedback only** (buzz + red pulse, no
  freeze). (3) **Cop tactics** are a pure `copPlan()` (chase / ahead-interceptor / side-drag /
  patrol); cops get a **pursuit boost** so they can actually catch a player (everyone shares the
  140 km/h car cap). New tests: AI driver behaviour, pursuit rules + tactics, a **real-track AI lap**
  and a **pursuit-closure** sim (`macau`/`suzuka`); `race_track`'s generated centreline has a
  hairpin/spur artifact that can still trap an AI (content, not the driver). **136 host tests**;
  60 fps headless in pursuit (macau).

- **D123** **Project renamed to AUTO: Clash** (user request; the app will be served at
  `auto.remi.ba`). The repo/slug is **`auto-clash`**; **`AUTO: Clash`** is the display name. The
  earlier working title "City Racer" and the legacy `nfs-*` package prefix are retired — the
  packages are now `auto-clash-host` / `auto-clash-relay` / `auto-clash-controller` (lockfiles
  match, so `npm ci` stays happy). Branding updated: `README.md` + `docs/PLAN.md` titles,
  `host/index.html` `<title>`, the main-menu `<h1>` (`host/src/ui/menu.ts`), and the controller
  `<title>`/`<h1>`. Local paths moved with the repo name: `scripts/serve.sh` cert/cache dirs
  (`~/.config/auto-clash`, `~/.cache/auto-clash`), `docs/DEPLOY.md` cloudflared cache, and
  `docs/DEPLOY-VPS.md` (`/srv/auto-clash`, the `auto-clash-relay` systemd unit) — its deploy
  subdomain is now **`auto.remi.ba`** (was `race.remi.ba`). **Deliberately untouched:**
  `tools/nfs/` (the Need-for-Speed *game-asset* converter — its `nfs` is the game, not the
  project) and `docs/nfs-godot-plan.txt` (the historical draft; its references in `AGENTS.md`,
  `PLAN.md` and an earlier DECISIONS entry stay as history). No protocol change (`"v":1`); host
  136 / relay 27 tests and the controller build pass unchanged.

- **D124** **Pursuit reworked to a per-cop state machine + cop pool** (user request: replace the
  continuous "catch & slow" governor with a clear, per-cop AI that deploys, chases, catches once,
  and can be escaped). Supersedes the D122 pursuit rules (the AI driver and `copAiConfig` idea carry
  over). (1) **`gameplay/pursuit.ts`** is now a pure **state machine**, one per cop:
  `IDLE →(player > engageSpeedKph 120, past startGraceSeconds 3)→ CHASE →(≤ catchRadiusM 4.5 /
  physical contact)→ CAUGHT →(one-shot player applySlow(0.7, 2 s); 140 → ~98 km/h)→ RETREAT →
  (gap > despawnRangeM 60 after retreatSeconds 3.5, or retreatMaxSeconds 8)→ despawn → IDLE`.
  `CHASE → RETREAT` also fires on **LOST_CONTACT** (> farRangeM 45 for lostContactSeconds 13). The
  continuous **speed governor** and **side drag** are **removed** — the catch penalty is the *only*
  speed effect; a cop **alongside** may still **pit-nudge** as physics flavour. Accessors
  `stateOf(cop)` / `targetOf(cop)` / `heatOf` / `isEngaged`; events `slows / nudges / caught /
  deploy / despawn`. (2) **`gameplay/ai_driver.ts`**: new **`copAiConfig()`** — a cop corners like a
  rival (`cornerSafety` 0.7) and is **pinned to 140 km/h** (`maxSpeedMs` 39, the player cap), always
  aiming at the player; `setSpeedScale` accepts >1 for the boost; a public **`upcomingRadius()`**
  lets the host gate the boost to straights. `nearestIndex` now records its result so a bootstrap
  scan isn't repeated inconsistently. (3) **`copPlan()`** takes the cop **state** + target player;
  its **retreat** tactic pulls to the **outer side** (lateral offset away from the player) with
  hazards on. (4) **Pool** — `Vehicle.setEnabled()` (zeroes motion on enable) + `placeAt()`, and
  `VehicleView.setVisible()`; `main.ts` builds **2 cops disabled + hidden**, deploys each ~70 m
  behind the target on the `aiPath` when the machine says so (`pointBehind`), drives chase
  (`copPlan` + a boost only when far >35 m **and** on a straight), drives retreat (hazards + 80 km/h
  + outer offset) and parks them on despawn. (5) **Tests**: pursuit rules rewritten for the
  transitions (deploy over 120 / none below; catch → slow + retreat; despawn past 60 m; hard-cap
  despawn; lost-contact retreat; heat; `copPlan` chase/retreat), director updated to deploy + catch,
  and `ai_track` gained a deterministic **straight escape + catch-on-slow** sim plus a
  **deploy-and-engage** real-track check; `vehicle` gained a `setEnabled`/`placeAt` pool sanity test.
  **143 host tests**; `npm run typecheck`, `npm test`, `npm run build` pass.

- **D125** **Start-line spawn heading fixed: use the road tangent, not the checkpoint chord** (user
  report: "when the race starts the car is never exactly on the line, always turned to the left").
  Root cause was in the OSM converter (`tools/osm/osmconv/build.py: _metadata`): the spawn
  `yawDeg` was computed from the **chord from the start/finish gate to the next checkpoint**
  (`gates[1] - gates[0]`), and checkpoints are resampled ~150 m apart (`checkpoint_spacing_m`). On
  any circuit whose first 150 m bends, that chord **cuts the corner**, so the whole grid spawned
  angled off the start line (leaning left on most layouts; up to ~54° on Monaco). The grid was
  otherwise placed correctly. Fix: a new `geometry.forward_tangent(anchor, polyline, 15 m)` returns
  the **local centreline tangent** at the start, and `_metadata` uses it for both the spawn yaw and
  the grid's lateral `right` vector. (The checkpoint `yawDeg`s stay chord-based, matching
  `race/race.ts`, which derives each gate's forward from consecutive checkpoint positions and
  ignores the field.) Verified by rebuilding all 15 tracks and screenshotting the host: the car now
  sits on the start/finish line pointing straight down the road (Brands/Suzuka/Monaco/…). New
  `test_synthetic` assertion pins the spawn yaw to the centreline tangent (40 converter tests pass).
  Content is git-ignored, so the rebuilt `host/content/*` is not committed. **No host change** —
  the converter owns the conversion (hard constraint).

- **D126** **`tools/car_prep/prepare_car.py`: raw `.glb` → CONTENT_FORMAT car content** (user
  request: prepare the `1985_yugo_gv.glb` dev model without hand-editing it in Blender). A
  standalone, headless Blender CLI (`blender --background --python tools/car_prep/prepare_car.py --
  …`; dev-only, like `tools/osm`, no engine dependency) that imports the model, strips
  materials/images (shape only — the game paints flat player colours), finds the four wheels,
  auto-orients (long axis → nose at −Z) and scales to 4.5 m, names `Body` + `Wheel_FL/FR/RL/RR` with
  the origin at each wheel centre, writes `car.json` (`dimensions`/`mass`/`centerOfMass`/`wheels`)
  and exports a material-free `car.glb`. Wheels are found on a **welded** copy: many exporters
  (Sketchfab included) split every face's vertices, so a naive loose-part split sees ~46 k one-face
  islands — `bmesh.ops.remove_doubles` first, then the wheels are the four nearly-circular
  components (thin axis = the axle, i.e. lateral) low at the corners; name hints
  (`wheel|tyre|tire|rim`) seed the search. The nose sign is a heuristic (the tall cabin mass sits
  toward the rear) with a `--nose` override; the origin is placed at the track midpoint / wheelbase
  midpoint / ground so the wheel offsets are symmetric. Verified on the Yugo (4.50 × 2.14 × 1.79 m,
  wheels ±0.84 / ±1.40, r 0.358; `car.glb` 2.4 MB, zero materials) by re-importing and rendering it
  in Blender. Output lands in git-ignored `host/content/cars/<id>/`.

- **D127** **The car is now a boxy 1985 hatchback (procedural box kit)** (user request: make the
  in-game car take the shape of the prepared Yugo GV instead of the generic wedge, "the same way as
  the current one"). The car is **not** a loaded glb — it stays the procedural, single-mesh,
  vertex-coloured `VehicleView.buildShell` (`host/src/render/vehicle_view.ts`), with the boxes
  reshaped: a tall flat-sided body, a long flat hood, an upright cabin with a body-coloured roof
  panel over the glass, thin front/rear bumpers, a dark sill and a grille, plus repositioned
  head/tail lights and a roof siren. Proportions come from the measured `car.json` (× `CAR_SCALE`).
  The glb route (≈24k tris/car, a CC-BY asset and a loader) was rejected: the cost of this kit is
  negligible — a clean uncapped 4-player arena A/B on the reference iGPU measured **+0.4k tris
  total, identical 256 draws, 3.0 → 3.1 ms/frame**. Verified by rendering the kit in Blender
  (side/front/top/3-4) and in the headless host (`npm run bench`).

- **D128** **Hazards: grounded, correctly sized and readable** (user bug report: "hit area is not
  working well", "the cones look really bad and simple, often hovering on the ground", "when I pass
  close the yellow circle spawns but I just continue"). Two real bugs + a visual pass:
  (1) **Grounding** — `main.ts` took the hazard base height from the **spawn point's** Y (0.5, the
  car's start height), not the road surface (0.0). Every cone/barrier floated ~0.5 m and its fixed
  collider sat above the half-scale car's chassis, so a "hit" only fired the puff and the car drove
  through. The `aiPath` now carries Y through `track_path.ts`/`track_loader.ts`, each spot samples
  its own ground height and both the collider and the instance sit on it.
  (2) **Phantom hit ring** — the test used `hazard.radius + 2.6 m` from the hazard centre while
  hazards sit 2.6 m off the racing line, so passing on the road triggered a hit with no contact.
  `hitRadius` is now the effective **car** radius (0.7) and each spot's `radius` is its real
  footprint (cone cluster 0.45, barricade 0.8) — only a genuine contact fires.
  (3) **Look/orientation** — each cone spot is now **three cones in a triangle**, `construction`
  is a **red/white chevron barricade** (slats + legs, vertex-coloured, merged), everything is scaled
  to the half-size car, and `HazardSpot`/`Hazard` carry the road **yaw** (collider + instance are
  rotated so the barricade faces down the road). Grounded fixed colliders (solid bump only) — a hit
  is back to being physical. Same two instanced draws. Verified headlessly (`obstacles` +
  new `hazard_view` test: grounding, triangle spread, yaw, inactive-hidden) and in `npm run bench`
  (cones seen grounded in a triangle).
- **D129** **Dev watch launcher (`scripts/dev.sh`)** (user request: a debugging companion to
  `serve.sh` for the phone/Cloudflare-tunnel workflow, so a save is enough — no manual rebuild or
  relaunch). Same one origin (and default cloudflared quick tunnel) as `serve.sh`, but the one-shot
  build is replaced by **backgrounded watchers**: host and controller via the local `esbuild`
  binary with `--watch=forever` (the controller additionally gets `--sourcemap`, which its normal
  build lacks, so the phone bundle is debuggable through the tunnel page), and the relay via
  `tsc -w` feeding a relay process run under **`node --watch dist/index.js`** so relay edits
  respawn on the same port. Because the relay static server reads files from disk per request
  (D113, no cache validators), a rebuild is picked up on a browser reload; there is **no
  HMR/auto-reload**. The tunnel is started **once** and held for the session — a quick-tunnel
  hostname is random per launch, so restarting it would force every phone to re-scan the QR; the
  tunnel targets `localhost:$PORT`, so `node --watch` respawns don't move it. Two deliberate
  choices: (1) `dev.sh` is **self-contained** — it copies `serve.sh`'s cloudflared verify/download
  (pinned `CF_VERSION` + `--lan` fallback) and cert/cleanup blocks rather than refactoring the
  audited `serve.sh` (D109/D112/D114/D118); a "keep in sync" note flags the shared `CF_VERSION`.
  (2) `--watch=forever` is required because a backgrounded watcher has stdin closed and plain
  esbuild `--watch` exits immediately — caught in the smoke test. Watcher PIDs are tracked and
  killed on exit (the compiler binary is `exec`'d directly so the recorded PID *is* the tool).
  Docs: `DEPLOY.md` §0 gains a dev-watch subsection; `PLAN.md` notes it. Verified: `bash -n` +
  `--help`; running on a spare port, a source edit rebuilt the host and controller bundles and the
  served bundle reflected it, and the relay respawned via `node --watch`; cleanup leaves no
  processes and the user's running stack is untouched. `serve.sh` is unchanged.
- **D130** **Live phone tilt-tuning panel (`?tune=1`)** (user request: "where are the adjustments
  ... so that I can do them myself and see the best driving experience"). The D119 feel knobs were
  hardcoded privates and the curve exponent `1.5` was inline, so every experiment meant
  edit → `npm run build` → reload. Now `controller/src/motion.ts` exposes a `TiltTuning` object
  (`maxTiltDeg`, `steerGain`, `deadzone`, `smoothing`, new **`curveExponent`**) as the public
  `MotionController.tuning`, with `setTuning`/`setKnob`/`getTuning` and `DEFAULT_TILT_TUNING` =
  the D119 values. A new dev module `controller/src/tune.ts` (`TunePanel`) builds a bottom-sheet of
  range sliders (one per knob, live numeric readout), a **Reset defaults** button and a **live steer
  meter** driven from the render loop. It is **phone-side only** and gated behind **`?tune=1`**
  (adds `body.tuning`, revealing a `Tune` pill in the topbar) so normal play is unchanged; the host
  still just receives the normalized `steer` (`PROTOCOL.md` §4 unchanged, no `"v"` bump). Values
  **persist to `localStorage`** (`autoclash.tilt-tune`, range-clamped on load) and are applied in
  `start()` before the first frame, so a tune survives a reload/rebuild. Minimal CSS lives in
  `controller/index.html`. Host-side `vehicle_tuning.ts` (`steerResponse` etc.) is untouched — the
  user asked for strictly phone-side for now. Verified: `npm run typecheck && npm run build` pass.
  Once the user lands on final values, the plan is to fold them into `DEFAULT_TILT_TUNING` (superseding
  the D119 numbers) and keep the panel. Keyboard/overall (host-side) tuning remains future work.
- **D131** **Live host handling-tuning panel + balanced braking-steer defaults** (user: "steering
  while braking" felt unresponsive; "make the balanced values baked in, also create the sliders …
  so I can further optimize", plus a reference doc). **(1) Balanced defaults** in
  `host/src/physics/vehicle_tuning.ts`: `brakeYawCut` 0.3 → **0.15**, `steerResponse` 12 → **16**,
  `steerMinDeg` 6 → **8**. The yaw-grip governor (`vehicle.ts:applyYawGripLimit`) lowers the
  turn-rate ceiling by `brakeYawCut` while braking, so 0.3 made brake-to-steer feel dead; halving it
  keeps a modest "planted" feel while freeing cornering, and the other two sharpen turn-in and
  high-speed authority. `maxLateralG`/grip left at 1.9 to avoid the D093 rollover trade-off.
  Measured: `dynamics` brake-into-turn @100 km/h slip 3.6° → 5.2° (still < 12°), brake+steer yaw
  1.89 → 1.92 rad/s; **all 147 host tests pass with no threshold changes**. **(2) Live sliders**:
  new `host/src/ui/handling_tune.ts` (`HandlingTunePanel`) mutates the **shared** `VehicleTuning` —
  `main.ts` now builds one `defaultTuning()` object passed to every `Vehicle`/`VehicleView` (was one
  per car) — so a slider edit applies on the **next physics step, live, to all cars**. Gated by
  `?tune=1` (`config.tune`); toggled by a bottom-left pill or the backtick key; persists to
  `localStorage` (`autoclash.handling-tune`, range-clamped) with **Reset** + **Copy values**. Nine
  knobs: `brakeYawCut`, `steerResponse`, `steerMinDeg`, `maxSteerDeg`, `maxLateralG`,
  `steerFrictionReserve`, `yawDamping`, `grip` (sets front+rear), `brakeForce`. CSS in
  `host/index.html`. **(3) Docs:** new **`docs/TUNING.md`** documents *both* panels (host `?tune=1`
  and phone `&tune=1`) — how to enable each and a raise/lower explanation of **every** knob; linked
  from `AGENTS.md` (sources of truth, controller entry, host params + gotchas). No protocol change.
  Verified: `npm run typecheck && npm test` (147) `&& npm run build`.
- **D132** **Driving Lab: standalone steering/handling tuning sandbox** (`driving-lab/`) (user
  request: a separate folder project to "find the perfect balance between driving, steering on the
  keyboard and tilting with the phone", + "cloudflare it too"). A new top-level project (own
  `package.json`/tsconfig/build) that **imports the real code** — the car (`host/src/physics/*`),
  its view (`render/vehicle_view`, `chase_camera`, `environment`), the `HandlingTunePanel`,
  `KeyboardSource`/`PhoneInputSource`/`NetClient`, and the controller's `MotionController` +
  `TunePanel` — so tuned values transfer 1:1. It builds a flat test course (skidpad circle, braking
  straight, cone slalom), one car, chase camera, **live telemetry** (speed, yaw, slip angle,
  lateral g, inputs) and **both slider panels**, with three **steer sources**: Keyboard, Analog
  (mouse X through the *real* tilt curve) and Phone (hosts a relay room; the real controller at
  `?room=CODE&tune=1` drives it, join QR shown). `npm run dev` serves `:8000`; `?relay=host:port`
  hosts on the existing relay and `?join=<origin>` points the QR at a public origin, so
  `serve.sh --tunnel` + the Lab gives the phone HTTPS/tilt with **no relay change** — `serve.sh`
  and `dev.sh` are left untouched (user's request). **Build:** the Lab keeps its own three/rapier for
  typechecking, but `scripts/build.mjs` (a `dedupeHostDeps` plugin) resolves both from
  `host/node_modules` so only **one** instance is bundled — otherwise two Rapier wasm instances and
  the host's stays uninitialised (`rawshape_cuboid`). **Small real-code change:** added
  `MotionController.setOrientation(gamma, beta)` (`handleOrientation` delegates to it) so Analog
  mode feeds the mouse through the real curve. Dev-only: no game/protocol/CSP change; `dist/`
  git-ignored. Docs: `docs/TUNING.md` §0 + `driving-lab/README.md`; AGENTS layout. Verified:
  typecheck + build clean; headless Chromium (hardware ANGLE) loads it with **no page errors**, both
  panels render and the telemetry loop runs live (car settles 4/4 wheels grounded).
- **D133** **Driving Lab: real tracks (`?track=`, Monaco) + a Course picker** (user request: "implement
  the circuit de monaco track in this driving lab — it's the best one for testing driving and
  turning"). The Lab could only drive its flat test course; it now loads any **CONTENT_FORMAT**
  track via `?track=<id>` (e.g. `?track=monaco`) using the game's own `loadTrack`
  (`host/src/content/track_loader.ts`), adds the track scene + Rapier trimeshes, and starts the car
  on `spawnPoints[0]` (its `yawDeg`, same convention as the host). A **Course** `<select>` in the
  HUD lists the flat course + every `content/manifest.json` entry and switches by reloading with
  `?track=` (tuning persists in `localStorage`, so values survive). Also calls
  `applyDepthLayers`/`applyTextureQuality` so the loaded road/ground don't z-fight. **Serving:**
  the Lab had to reach the game's git-ignored `host/content/`, which its esbuild `ctx.serve(
  { servedir: labRoot })` could not mount. `scripts/build.mjs --serve` now starts a small static
  server instead: `/content/*` → `../host/content/` (dotfile + lexical-traversal guarded), everything
  else → the Lab folder — no game change, no committed copy/symlink; `PORT` overrides `:8000`.
  Scope: `driving-lab/` only — the game, relay, protocol and CSP are untouched. Docs: `driving-lab/README.md`
  (§Courses + params), `docs/TUNING.md` §0 + §4 and the `driving-lab/TUNING.md` copy. Verified:
  typecheck + build clean; headless Chromium loads `?track=monaco` with **no console errors**, the
  Course list shows all 15 tracks, the car spawns **4/4 wheels grounded** and drives/turns (matches
  the game's Monaco grid: accelerates ~13→73 km/h then meets the first corner, vs Brands Hatch
  reaching 104+ on its longer straight); raw `..`/`%2e%2e` traversal paths return 403.
- **D134** **Driving Lab: live tilt push to the phone + drop mouse-analog** (user request: "connect
  the tune tilt panel from the lab as the main one for phone … values modified in the lab be
  instantaneous for the phone … delete the analog(mouse) option"). **(1) Live tilt push:** the Lab's
  tilt panel now drives the connected phone. It sends a new additive host→phone `tilt` **event**
  (`docs/PROTOCOL.md` §4.4) carrying the five `TiltTuning` knobs; the relay forwards unknown event
  names verbatim, so **no relay logic change** (only `EventName` gained `"tilt"`). The controller
  (`main.ts`) applies it via `motion.setTuning` and refreshes its panel (`tune.ts` `sync`→public
  `refresh`); `protocol.ts` `ServerEvent` gains an optional `tuning`. The Lab pushes on change
  (throttled to ~10/s, well under the relay's 120 msg/s cap) and immediately when a phone joins.
  **2) Analog (mouse) removed:** the steer source is now just Keyboard | Phone; the `MotionController`
  hook added for it (`setOrientation`, D132) is reverted. **Docs:** new `driving-lab/INSTRUCTION.md`
  (full phone walkthrough); `driving-lab/README.md` + both `TUNING.md` copies updated. No `v` bump
  (additive event). Verified: controller + Lab typecheck/build clean; relay `npm test` 27 pass; the
  Lab loads and drives (0→61 km/h) headless with no errors. Scope: controller + relay protocol +
  Lab + docs — game untouched.

- **D135** **Hazards are one combined, larger construction site** (user: "the cones are barely
  visible from the distance, can we increase them, or maybe we combine cones with construction so
  that it's always together … no need to separate them"). **(1) One kind:** the `cone` /
  `construction` split is gone — `HazardType` and every `type` field (`Hazard`, `HazardSpot`,
  `HazardSpawn`, `HazardHit`) are removed. `hazardSpotsFromPath` no longer rolls a type. **(2) One
  combined site:** every spot is a chevron barricade + a 3-cone triangle in front + an amber beacon
  on top, merged into **a single vertex-coloured geometry** drawn by **one instanced mesh** (was two
  — draws 21→20), `HazardView(scene, count)`. **(3) Readable from the reveal distance:** the site is
  ~1.9 m wide × ~1.0 m tall (vs the old car-scale ~0.5 m cones), with a bright beacon and a warm
  `emissive` so it pops against the tarmac; `HAZARD_FOOTPRINT` is exported and `main.ts` builds a
  single matching `cuboid` collider (was a per-type cylinder/cuboid). Hit radius is the site
  footprint (1.0) + car radius (0.7). Verified: `host` typecheck + `npm test` **148 pass**
  (`hazard_view` rewritten for the single mesh + a "big enough to see" bounds check; `obstacles`
  updated for the dropped type); `npm run bench` on the reference iGPU shows the sites grounded and
  clearly legible on the road at 60 fps / 20 draws.

- **D136** **Security/correctness review fixes: static-server hardening, join backoff, sim-loop
  projection** (user request: "conduct a rigorous code review … execute the changes following the
  self audit"). **(1) Static server** (`relay/src/static.ts`): a **NUL byte** in the request path
  made `fs.realpath` throw *synchronously* inside a callback → uncaughtException → **the whole relay
  died from one unauthenticated `GET /%00`** (reproduced twice, exit 1). Control bytes (C0/DEL) are
  now rejected with 400 *before* anything touches `fs`; the handler is promise-based with one
  `try/catch` boundary, so no failure path can throw out of a request. The mounts (project roots)
  are now behind a **strict allow-list** — `index.html`/`favicon.ico` at the root plus real files
  under `dist/`/`content/` — which closes full source disclosure (`/src/main.ts`, `/package.json`,
  `/tsconfig.json`), the `node_modules/` mirror, sourcemaps, and accidental publication of a stray
  TLS private key (`.pem`/`.key` refused; `.crt`/`.cer` still served for phone trust, superseding
  the `.pem` part of D963). Non-GET/HEAD methods get 405, and mounts are normalized once instead of
  per request. **(2) Relay boundary** (`relay/src/index.ts`): `uncaughtException`/
  `unhandledRejection` guards (the relay is stateless routing — one bad frame or request must never
  take down every room), a `try/catch` around `handleMessage`, `Connection.key = ip`, and
  `X-Forwarded-For` now reads the **last** (trusted-proxy) hop instead of the first, which a client
  could spoof to evade the per-IP caps. **(3) `relay/src/room.ts`:** the room code is the only room
  secret, so a wrong code now costs the client — **8 failed `join`s per 10 s per IP → 5 s lockout
  doubling to 5 min**, with responses byte-identical to a wrong code (no oracle); `allocateCode`
  returns `""` → `server_busy` instead of throwing into the frame handler; and a second socket
  presenting a live `resumeToken` now takes the slot while the stale socket is closed (previously
  both sockets could drive the same car). **(4) Sim loop** (`host/src/main.ts`,
  `host/src/race/track_position.ts`): new `TrackProjector` (windowed, coherence-aware projection
  seeded by the previous segment + precomputed arc length, global-scan fallback on a >60 m jump)
  replaces the per-car per-step O(n) `projectToTrack` and the per-frame `trackLength`; the step
  snapshots are pooled and the per-step `filter`/"others" arrays precomputed; `progress()` is
  computed once per frame; the fixed-step accumulator is clamped to 0.25 s. **(5) Host boundaries:**
  relay frames are shape-checked before indexing arrays; a phone with no free car gets a `status`
  event instead of silence (the relay admits 4 controllers into any room); `phoneByPlayer` entries
  are deleted on `player_left` (was a slow leak); `?join=` is validated to an http(s) origin before
  it reaches the QR encoder; and wire-pushed tilt tuning is clamped
  (`motion.setTuning`/`setKnob` share `TILT_RANGES` with `tune.ts`), with the controller never
  emitting a non-finite `steer` (a `NaN` becomes `null` on the wire → every frame rejected).
  **(6)** `vehicle.ts`: pooled cops clear transient controller state on `placeAt`/re-enable (a
  redeployed cop could resume a stale drift/boost/governor, since idle cars are not updated), and
  the stale D092 comment is fixed. **Docs:** `docs/PROTOCOL.md` §5.1 (join backoff + slot
  exhaustion). **Deferred:** host reconnect (a host disconnect still ends the room) — `PROTOCOL.md`
  §6 documents it as unsupported in v1, so it needs its own session and a protocol decision, not a
  drive-by fix. Verified: relay **33 tests** + host **152 tests** pass, both typechecks clean,
  controller build clean; a live curl matrix on the real trees (NUL → 400 with the relay still
  serving after, sources/metadata/`node_modules`/sourcemap → 404, pages + bundle + `rootCA.crt` +
  `content/` → 200, POST → 405); and a live ws smoke (host creates a room → phone joins → input
  reaches the host → event reaches the phone → 12 wrong-code guesses refused → the same phone keeps
  driving). Scope: relay + host + controller + docs.

- **D137** **Review sweep of the unreviewed modules: `gameplay/`, `render/`, `ui/`, the content
  loaders, the Driving Lab and `tools/osm`** (user: "sweep all the other" modules, minus host
  reconnection). Findings fixed: **(1)** `tools/osm/geometry.resample` **looped forever (and then
  divided by zero)** for a zero/negative/NaN `spacing`, reachable from an operator's `_raw.json`
  via `checkpoint_spacing_m` — it now returns the input unchanged for a non-positive spacing, and
  `config.py` clamps `checkpoint_spacing_m` (≥1), `centerline_spacing_m` (≥0.5) and
  `smooth_iterations` (≥0) where the file is read. **(2)** `track_loader.loadTrack` **cast
  `track.json` with `as TrackMetadata`**, so a malformed sidecar crashed with a raw `TypeError`
  (`spawnPoints.map` of undefined) instead of the `CONTENT_FORMAT.md` §5 "log a clear message
  naming the file and field … never a crash" contract; new `parseTrackMetadata` coerces and drops
  malformed entries (a non-boolean `closed` is not trusted, a bogus gate `width` falls back to a
  usable default) and returns null for a non-object payload, which `loadTrack` reports by name.
  Counts are deliberately *not* hard-failed, so existing content keeps loading; `main.ts` keeps the
  arena spawns when a sidecar yields none (an empty array used to index `undefined` at grid build).
  **(3)** `main.ts` guards the cop `obstaclesFor[plan.player]` lookup, which is `-1` for a
  retreating cop with no target (it was only saved by `AiDriver`'s default parameter). **(4)**
  `draftStrength` rebuilt its default config (including `Math.cos`) **every physics step**; hoisted
  to a frozen module constant, with `defaultDraftConfig()` returning a fresh copy for callers/tests.
  **(5)** Both `Emitter`s now isolate a throwing listener, so one bad handler cannot stop the others
  or break the WebSocket message handler that dispatches into them. **(6)** `drawQr` returns false
  instead of throwing when the vendor encoder rejects the payload (it runs inside the
  `room_created` handler); the Lab also validates `?join=` to an http(s) origin, as the host now
  does (D136). **(7)** Per-frame allocations removed from `ChaseCamera.update` and
  `VehicleView.sync` (scratch quaternion/vector/Euler). **(8)** The Lab clamps its fixed-step
  accumulator like the host (D136). **Reviewed and found sound** (recorded so nobody "fixes" them):
  `race.ts` gate crossing/wrap and `standings` (note: `lastPos` stores the caller's `Vec3`
  reference, so callers must not pool that object), `pursuit.ts` (a `-1` target is handled in every
  state; heat is bounds-guarded), `items.ts` (`pickupPadsFromPath` guards a degenerate path; the
  catch-up nitro test is a correct last-place check), `obstacles.ts`, `hud.ts`/`lobby.ts`/`menu.ts`
  (player/manifest strings all go through `textContent`; the only `innerHTML` uses interpolate
  numerics or escaped text), `render/*` instancing/disposal (page-lifetime, no leaks), `input/*`,
  `vehicle_tuning.ts` (constants only), the `tools/osm` parsers (defensive `.get`/isinstance) and
  the dev tools (`browser_bench.mjs` spawns with an argv array — no shell; `prepare_car.py` writes
  JSON only). **Recorded, not done** (follow-ups; no contract change needed): `director.update`
  calls `race.progress()` (sort + allocation) once per physics step for the item catch-up ranks;
  `host/src/render/*`, `gameplay/*` and `ui/qr.ts` remain the least headlessly-tested host code.
  Verified: host **156 tests** (4 new `track_metadata` cases) + relay 33 + osm 40, all
  typechecks/builds clean, and `npm run bench` on the reference iGPU still **60 fps / sim 0.8 ms**
  with a real OSM circuit (`estoril`) loading through the new validator. Scope: host + controller +
  driving-lab + tools/osm + docs.

- **D138** **Follow-ups from D137: the mode layer's per-step allocations, and headless coverage for
  `render/*` + `ui/qr.ts`** (user: "go with follow ups"). **(1) Allocation:** the Items catch-up rule
  needs each car's rank once per **physics step**, and the director was getting it from
  `Race.progress()` — which sorts, builds a rank map and allocates one object per player per step —
  plus three fresh `map` views for race/items/pursuit and a fresh `PlayerFrame[]` in `main.ts`. Now:
  `Race.compare()` is the single ordering rule (used by both `standings()` and the new `ranks()`),
  `ranks()` fills a **reused buffer** with 1-based positions via an insertion sort (four cars, so it
  beats `Array#sort` here and allocates nothing), the director fills **pooled** race/items/pursuit
  views in place, and `main.ts` pools the frames + cop positions it hands the director. Ordering is
  unchanged (both sorts are stable) and no rule reads a view after the call, so the events are
  identical — the whole existing suite is green with no test changes. **(2) Coverage:** 18 new tests
  (**174 total**, was 156) for the previously untested modules: `render_layout` (`gridRects` /
  `screenCells` tile the canvas, stay in bounds, centre a trimmed view), `render_views`
  (`EffectView` pool cap + expiry, `ItemView` pads/shots/slicks and the shield driven through the
  *public* pickup→use flow, `ChaseCamera` offset + FOV that saturates at the reference speed),
  `vehicle_view` (body/wheels/shadow follow the physics pose, `setVisible` hides body *and* shadow, the
  siren/hazard blink), `qr` (`drawQr` returns false instead of throwing on an unencodable payload —
  the case the vendor encoder really does throw for: "code length overflow"), plus `ranks()`
  agreement/identity and a director frame-count clamp. `render/post.ts`, `render/environment.ts` and
  `ViewportRenderer` stay untested in Node by design (they need a real WebGL canvas) — `npm run bench`
  is their coverage. Verified: host **174 tests** + relay 33 + osm 40, typechecks/builds clean, and
  `npm run bench` on the reference iGPU **60 fps / sim 0.6–0.7 ms** (the change is allocation
  pressure, not frame rate). Scope: host + docs.

- **D139** **The Driving Lab could not join its own relay: a cross-origin `/ws` handshake was
  rejected, and the failure was invisible** (user: "no QR code in the driving lab, can't connect
  the phone"). Two causes, both confirmed against the running stack. **(1)** `scripts/serve.sh`
  started the relay without `ALLOWED_ORIGINS`, but the Lab is served from
  `http://localhost:8000` and hosts its room on `ws://localhost:8443/ws`; `originAllowed`
  (`relay/src/index.ts`) compares the `Origin` host with the request `Host`, so the handshake
  returned **401** (curl-verified). The relay now starts with
  `http://localhost:8000,http://127.0.0.1:8000` appended to `ALLOWED_ORIGINS` (override with
  `LAB_ORIGINS`), and the script header says why. **(2)** `driving-lab/src/main.ts` unhid
  `#join-card` only in `room_created`, so every `state`/`error` line was written into a hidden
  card — the user saw *no QR and no error*. The card is now revealed as soon as `?relay=` is
  present, shows the relay endpoint while connecting, turns "reconnect failed" into an actionable
  message, warns when a missing `?join=` makes the link localhost-only, and explains the missing
  relay when **Phone** is selected without one. Scope: relay launcher + driving-lab + docs.

- **D140** **Live tuning verified end to end; the Lab now restores the tilt tune it saves** (user:
  "check if live tuning really works correctly and changes the values immediately"). **Verified,
  not assumed.** A headless harness ran the Lab (`?relay=…&source=phone`) and the *real* controller
  page in two separate Chromium instances, emulated a 20° phone tilt with
  `DeviceOrientation.setDeviceOrientationOverride`, and dragged the Lab's sliders with real `input`
  events: `maxTiltDeg` 30 → 15 took the phone's steer **0.40 → 0.82**, `steerGain` 0.9 → 0.3 took
  it back to **0.40**, and the phone's own panel (closed at the time) showed the pushed values.
  Slider event → WebSocket `tilt` frame was **≈2 ms** when the send window was open; the 100 ms
  throttle (about 10 pushes/s, well under the relay cap) is the only delay, then the phone applies
  it synchronously on receipt. Cars are live too: a Node A/B run that halved `brakeForce` mid-stop
  lengthened the last 50 km/h from **5.6 m to 8.6 m**, and that is now a regression test in
  `host/test/handling.test.ts` (**175 tests**). **One real bug found:** the Lab's tilt panel writes
  `autoclash.tilt-tune` but the Lab constructed `MotionController` without `loadStoredTuning()`, so
  a reload (and every **course switch**, which reloads the page) silently reset the tune — and the
  next phone join pushed those defaults over the phone's tune. The Lab now restores the stored copy
  before building the panel, matching what `INSTRUCTION.md` already claimed. Scope: driving-lab +
  host tests + docs.

- **D141** **Driving Lab: the QR is gone and tuning became an A/B loop** (user: "delete the QR
  code… just leave the room code… any way to improve this and make it easier to find the most
  optimal settings for driving with phone tilt"). **Join card:** the QR canvas and the `drawQr`
  import are removed (`host/src/ui/qr.ts` itself stays for the host lobby). The card now shows the
  five-character code in large type, a **Copy code** button, and the `?join=` origin to open on the
  phone — the only two facts a phone needs. **New `driving-lab/src/compare_panel.ts`**
  (`TuneComparePanel`), three aids, each independently useful: **(1) slots A/B/C** snapshot the
  whole `TiltTuning`, apply with a click or **1/2/3** (ignored while a form control has focus), and
  push **immediately** via `sendTilt(true)` rather than waiting for the 100 ms drag throttle. Moving
  any slider clears the active highlight, so a slot never silently means something else. **(2) Lap
  timing** runs the game's own `Race` (`lapCount: 99`, so the Lab never finishes) over the loaded
  track's `checkpoints` — `?track=` circuits only, since the flat course has no gates; `R` restarts
  the lap. Each slot keeps its **best lap per circuit** in `localStorage`, so a tuning change is
  scored on the clock. **(3) A steering trace** (last 10 s, peak-preserving downsample) plus a
  **twitch** metric — direction changes per second over 5 s — which surfaces deadzone/smoothing
  problems that a lap time hides. Tune slots also let a later session pick up where it left off
  (`autoclash.tilt-slots`, `autoclash.tilt-bests`); the current tune still persists under the
  controller's own `autoclash.tilt-tune` key. **Verified headlessly**, Lab + real controller in two
  Chromium instances: save A=30°/B=20°, then key `1` took the phone to 30 and a click on **B** took
  it to 20; dragging a slider cleared the highlight; the trace painted 686 green pixels with
  `twitch 0.8/s`; on `?track=monaco` the lap line ticked 0:01.4 → 0:03.1 while driving. Scope:
  driving-lab + docs.

## Open issues (current)

- Phone end-to-end over **LAN TLS** is wired (D107: HTTPS relay + a phone-installable mkcert CA);
  a phone has connected and driven. mDNS `.local` does **not** resolve from the phone, so it must
  open the LAN IP.
- Vehicle **feel** (subjective) still wants a human pass; the envelope is measured (D044) and the
  custom model now has a hard no-spin guarantee + brake-drift (D066/D072). Per-surface grip (road vs
  off-road) is designed for but not yet wired to the loaded colliders.
- `auto_loop` is heuristic; prefer a `route_geojson` route spec for a deliberate circuit.
- Buildings are flat-coloured with a matte window facade (D064/D086); per-landmark curation and
  richer facades (roof shapes, window frames, signage) are future work.
- The converter emits **flat** tracks (elevation ignored, D043); hills/bridges are future work.
- Results screen per mode (Race/Combat/Pursuit) and effect polish (hit/slick/shield visuals) remain.
- Track select is in (`/game/` menu, D062); **fifteen tracks** load — the city layouts plus eleven
  real circuits from OSM relations (D084/D085). A **car select** and more cities remain.
- "The circuits feel straight": corners are broad (permanent circuits), which is partly the OSM
  raceway mapping density and partly the fast car (D072). Track-side fixes are in (narrowed,
  de-smoothed, tighter circuits added); the remaining lever is **car-side** (grip/speed) — deferred.
- The permanent-circuit laps are flat (elevation ignored, D043); Suzuka's crossover and Monaco's
  climb/tunnel lose their vertical character. Worth revisiting if/when elevation lands.
