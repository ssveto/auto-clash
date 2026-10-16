# AGENTS.md

## Current state (important)

The host is a **three.js + Rapier app in `host/`** (renderer, vehicle, input/net/HUD, arena and an
OSM track loader). The earlier Godot host has been **removed** (git history keeps it). The OSM
converter (`tools/osm`) is implemented; the NFS pipeline is deferred.

- `host/` — **primary host**: three.js renderer (N scissored viewports, one chase camera
  per player) + a custom raycast vehicle on a Rapier body (D066); the input router, net client and
  HUD live here. Bundled
  with esbuild; physics has Node tests (`npm test`). `src/config.ts` holds player count,
  render scale and the network URL (auto-derived from the page origin on web). `/game/` opens a
  **main menu** (`src/ui/menu.ts`): pick a circuit from a **dropdown** (from `content/manifest.json`)
  with a side **layout preview**, player count, game mode (race/combat/pursuit), connection
  (Network / Keyboard) and render scale, then start. Network mode opens a **lobby popup**
  (`src/ui/lobby.ts`) with the join QR + the roster of joined players.
- `relay/` — Node + TS: `RoomManager` (rooms, slots, reconnect), validation, rate limiting,
  connection/frame caps, a 10 s idle eviction, a failed-join lockout and an origin-checked `/ws`
  (`docs/PROTOCOL.md` §5.1), tests, and an HTTP/HTTPS static server (dotfile/symlink-safe,
  allow-listed to `index.html` + `dist/` + `content/` so project files and keys are unreachable,
  CSP headers) serving controller
  (`/`), host (`/game/`) and `/ws`.
- `controller/` — TS + esbuild phone app: tilt steering, touch pedals, reconnect. The tilt feel is
  tunable live with `?tune=1` (sliders) — see `docs/TUNING.md`.
- `tools/nfs/` — CLI subcommand stubs (deferred).
- `tools/osm/` — OSM → `CONTENT_FORMAT.md` converter (stdlib-only). `fetch` (Overpass),
  `inspect`, `preview` (route GeoJSON), `build` (→ `track.glb`/`track_collision.glb`/
  `track.json`), `manifest` (→ `content/manifest.json` for the host menu). Preferred route spec
  is `route_geojson` (typed points; snap + Dijkstra); `route_ways`/`auto_loop` are fallbacks.
  Collision output includes `col_road_01`, `col_off_ground`, `col_wall_buildings` (building
  barriers) and `col_wall_barriers` (red/white striped track-side walls beyond the sidewalk, with a
  self-overlap guard so a figure-8 crossover isn't fenced off). Buildings are styled (`building_walls`/`building_roofs`: flat tag-driven vertex
  colours + a procedurally generated embedded matte window texture, `textures:false` opts out)
  with **roofs** (gable/hip/mansard/pyramid via `roof_bands`); footprints can come from an
  **Overture Maps** bbox GeoJSON (`buildings_geojson`) instead of OSM. `fetch --roads-only` keeps
  Overpass light when buildings come from Overture; `genroute` generates a twisty loop from the
  road graph; `raceway` (real circuits) is drivable and `route_raceway` auto-detects a permanent
  circuit's loop. Spawn headings in `track.json` are the **local road tangent** at the start line
  (`forward_tangent`), so the grid sits on the line pointing down the road — not the chord to the
  next checkpoint (which cut corners, D125). Tests: `python -m unittest discover -s tests`.
  Output goes to `host/content/<id>/` (git-ignored) and loads with `?track=<id>`. `_raw.json`
  spacings are clamped where the file is read (`resample` cannot advance at ≤ 0 — it would loop).
- `tools/car_prep/` — dev-only Blender CLI (`prepare_car.py`) that turns a raw car `.glb` into
  `CONTENT_FORMAT.md` car content (strip materials/images, find the 4 wheels, orient nose to −Z,
  scale to 4.5 m, write `car.glb` + `car.json`). See D126.
- Git repo initialised on branch `main`. Commit after each passing sub-task.

**Status, roadmap and next steps live in `docs/PLAN.md`.** The city host is verified in a browser
(renders, 4-player holds **60 fps** on the reference iGPU — `docs/BENCH.md` §7). Phase E (gameplay)
has started: race rules core + countdown/lap/position HUD are in (`host/src/race/`). Phase D
track-select: the `/game/` main menu + `content/manifest.json` track discovery are in; more
curated tracks remain.

## Sources of truth

- `docs/PLAN.md` — **current roadmap, status and next steps. Read this first.**
- `docs/PROTOCOL.md` — binding contract for relay ⇄ host ⇄ controller messages.
- `docs/CONTENT_FORMAT.md` — binding contract for car/track loading (`glb` + JSON sidecar).
- `docs/TRACKS.md` — catalogue of famous circuits we could build, with a fun rating + method.
- `docs/DEPLOY.md` — LAN serving (relay serves `/`, `/game/`, `/ws`).
- `docs/HTTPS.md` — TLS/mkcert and phone CA trust.
- `docs/BENCH.md` — perf measurement rig and the host budget (thresholds).
- `docs/TUNING.md` — the live phone/host steering-tuning sliders and every knob they expose
  (the Driving Lab's phone walkthrough is `driving-lab/INSTRUCTION.md`).
- `docs/DECISIONS.md` — decision log (D001–D134).
- `docs/nfs-godot-plan.txt` — original draft plan, **historical**; superseded by `PLAN.md`.

**Contract rule:** the docs are the contract. If a change needs something not described,
change the doc first, then the code. Never silently deviate. Breaking protocol changes bump
`"v"`; additive changes keep `"v":1`.

## Layout (actual)

`/docs` · `/host` (three.js + Rapier, primary) · `/relay` (Node + TS + `ws`) ·
`/controller` (TS + esbuild) · `/driving-lab` (standalone tuning sandbox, `docs/TUNING.md`) ·
`/tools/nfs` (Python, deferred) ·
`/tools/osm` (Python, stdlib-only) · `/tools/car_prep` (Blender helper, dev-only).

## Verifying host changes

`host/` is TS; `npm run typecheck` catches most issues. Physics is testable in Node without a
browser:

```sh
cd host
npm run typecheck
npm test          # vehicle + track + handling + dynamics + HUD + race rules + menu + materials + config + input + director + items + ai/pursuit + ai-on-track + phone + track map + lobby + content path + draft + obstacles + gaps + track projector + track metadata + render layout + render views + vehicle view + qr (174 tests)
npm run build     # esbuild bundle -> host/dist/main.js
npm run bench -- --url "http://localhost:8443/game/?track=race_track&local=1&players=4&start=1" --drive 5000
```

**Rendering *is* testable headlessly here.** The box has an Intel HD 530 (target-class iGPU) and
working hardware WebGL2, so `host/scripts/browser_bench.mjs` (via `npm run bench`) launches
Chromium headless, loads the host, optionally drives P1/P2, and prints the HUD budget plus the
actual GL renderer. **Use the hardware flags it passes** (`--use-angle=vulkan`); plain headless
falls back to SwiftShader and gives software FPS. Confirm the printed `renderer` names your GPU.
Open `/game/` in a real browser for hands-on feel; the bench covers render + perf + layout.

### Host gotchas

- The served host is **network mode by default** (it hosts a room), but `/game/` now shows the
  **main menu** first. `?start=1` skips the menu and boots directly (the bench uses this).
  Add `?local=1` for keyboard. Params: `?players=1..4`, `?scale=0..2`, `?track=<id>`,
  `?mode=race|combat|pursuit`, `?relay=host:port`, `?camDist` / `?camHeight` / `?camFov` /
  `?camSpeedFov` (chase camera), `?tune=1` (live handling sliders — `docs/TUNING.md`). The
  **controller** page has its own `?tune=1` for the phone tilt feel; see `docs/TUNING.md` for both.
- The menu lists tracks from `content/manifest.json` (CONTENT_FORMAT.md §2). Regenerate it after
  building tracks: `cd tools/osm && python -m osmconv manifest --dir ../../host/content`.
  A missing/invalid manifest degrades to the arena only — never a crash. `track.json` is
  validated too (`parseTrackMetadata` in `content/track_loader.ts`, D137): malformed entries are
  dropped and a payload that is not an object is reported by name, so a hand-edited sidecar cannot
  crash the grid (an empty `spawnPoints` falls back to the arena spawns). The menu's **layout
  preview** fetches `content/<path>/track.json` on selection (`content/track_path.ts`, no glTF) and
  draws it with the shared `ui/track_map.ts` (the same code as the HUD minimap). Network mode shows
  the **lobby popup** (`ui/lobby.ts`) while the race is `waiting`; its host **Start now** button
  calls `Race.begin()` as a fallback to the phone ready-up.
- **Race-day pack (D121):** the menu's **AI rivals** (0–3, `?ai=`) fill the grid up to 4 cars using
  `AiInputSource`/`AiDriver` (`racerAiConfig()`); AI are ordinary `Race` entries but get **no
  viewport/panel** (`RacingHudOptions.panelCount`) — they only show as dots on the minimaps. **Slipstream**
  is `gameplay/draft.ts` → `Vehicle.setDraft()` (raises the cap + cuts drag). **Gaps/best laps** come
  from `race/track_position.ts` + `Race` lap timing. **Catch-up items**: last place always draws nitro.
  **Hazards** (`gameplay/obstacles.ts`, on by default, `?hazards=0`) are seeded **construction
  sites** — a chevron barricade + a cone triangle + an amber beacon, all one instanced draw
  (`render/hazard_view.ts`) sized to read from 150 m. Each only appears once the leader is within
  150 m, then gets a matching fixed Rapier collider. Params: `?ai=0..3`, `?hazards=0`.
  **Track projection** (gaps, hazard reveal) uses the windowed `TrackProjector`
  (`race/track_position.ts`, D136): it seeds each car's search from last step's segment, so the
  old per-car-per-step full centreline scan (`projectToTrack`) and per-frame `trackLength` are gone.
- **Live handling tuning (D131):** `?tune=1` adds a bottom-left **Tune** pill (or `` ` ``) opening
  sliders for the car's steering/braking physics. It works because `main.ts` builds **one shared
  `VehicleTuning`** (`defaultTuning()`) passed to every car, and the panel (`ui/handling_tune.ts`)
  **mutates that object live** — the vehicle reads it each step, so no restart. Values persist in
  `localStorage` (`autoclash.handling-tune`), range-clamped. Baked defaults live in
  `defaultTuning()`; D131 set `brakeYawCut` 0.3→**0.15**, `steerResponse` 12→**16**,
  `steerMinDeg` 6→**8** (superseding D093/D096's planted-under-braking feel). The phone's own
  tilt panel (`?tune=1` on the controller) shares the same doc: **`docs/TUNING.md`**. Phone-side
  knobs are clamped to `TILT_RANGES` (`controller/src/motion.ts`, D136) — the panel, `localStorage`
  and the Lab's pushed values all share those bounds, so a pushed `NaN`/`0` can't freeze steering.
- **AI + pursuit state machine (D124):** `gameplay/ai_driver.ts` is a pure-pursuit controller with a
  **speed-scaled look-ahead**, a **grip-limited corner speed** (sharpest radius over an arc →
  `sqrt(maxLateralG·g·R)`), **separation** steering, **stuck reverse-recovery**, open/closed paths,
  lead pursuit and a `setSpeedScale` (also driven >1 to boost). `copAiConfig()` pins a cop to
  **140 km/h** (`maxSpeedMs` 39) with rival-level cornering (`cornerSafety` 0.7). Pursuit
  (`gameplay/pursuit.ts`) is a **per-cop state machine** — `IDLE →(player >120, past 3 s grace)→
  CHASE →(catchRadius 4.5 m)→ CAUGHT → RETREAT →(gap >60 m, after 3.5 s)→ despawn → IDLE` — not a
  continuous freeze: a cop **deploys ~70 m behind** on `aiPath`, chases (boost only when far >35 m
  *and* on a straight, else pinned to the player's 140), and a **catch** applies the **only** speed
  penalty (`applySlow(0.7, 2 s)`, 140 → ~98) plus feedback; a clean break (>45 m for 13 s) makes it
  give up. The old continuous governor/side-drag are gone; pit **nudges** remain as physics flavour.
  `copPlan()` gains a **retreat** tactic (pulls to the outer side, hazards on). `Vehicle.setEnabled`
  / `placeAt` and `VehicleView.setVisible` implement the **pool** (2 cops, created disabled + hidden).
  `VehicleView.setHazard()` blinks the siren amber while retreating.
- The car is a **custom four-wheel raycast vehicle** (`src/physics/vehicle.ts` + `tyre.ts`), not
  Rapier's `DynamicRayCastVehicleController` (which has no tyre model and felt floaty). Forward is
  **−Z**; engine/steering sign lives in `vehicle.ts` and is regression-tested — don't flip it.
  Brakes are sized above the grip limit (stop ≈ 26 m from 100) and `steerFrictionReserve` holds back
  part of each wheel's grip while steering (drive *and* brake) so the car still turns instead of
  plowing. **Yaw grip limit (D093/D096):** the nose can't rotate faster than `maxLateralG` (1.9 g)·g / v
  (lowered by `brakeYawCut` while braking), so the car stays planted when you brake and turn. **Grip and
  centre of mass are coupled:** tyre grip 1.9 g is only safe with `centerOfMassOffset` −0.45; 2.0 g with
  the old −0.33 rolled the car over (D093). **Steering lock follows a lateral-g limit (D091, now `maxLateralG`):** the lock that keeps
  sideways force under that limit shrinks with 1/v², so at speed a small input can't demand more grip
  than the tyres have (the old linear factor let a 30% input reach 1.3 g at 100 km/h). Slides at speed
  now start from braking or the handbrake, not from steering alone. **A drift is physical, not input-driven (D088):** it starts above `driftMinSpeed`
  (40 km/h) when the rear tyres pass `driftEntrySlipDeg` (9°) of slip, or when the handbrake is pulled
  with steering (braking alone never starts one, D092). Then rear lateral grip drops to `driftGripScale` (0.3) and fades
  back over `driftFadeSeconds`. Letting go of the steering (`driftSteerDeadzone`) ends a drift. Ordinary
  cornering keeps full grip. While drifting, `applyDriftControl` holds a **slip angle** (D089): steering
  sets the wanted angle (`driftHoldDeg` 25° ± `driftSteerSlipDeg` 10°) and yaw torque (never
  `setRotation`) drives the nose toward it, with the travel direction's own turn rate as feed-forward.
  A drift speed assist (`applyDriftSpeedAssist`, D090) pulls the car back toward its entry speed. The
  throttle does **not** end a drift. **Spinning is impossible**:
  `applySlipCap` limits the chassis slip to `maxSlipDeg` (60°) with a yaw torque — do not remove it.
  The car **slows when the throttle is released** (restored in D096: `rollingResistance` 400 N +
  quadratic `dragCoefficient` 1.8, ~10 km/h over 2 s at 100 km/h); top speed is held by
  `speedLimiterGain` above the cap (`enginePower` 300 kW → ~140/166 km/h; D096 supersedes D072/D059).
- **Rapier user forces persist across steps** — the vehicle resets forces/torques each step and
  applies impulses (force × dt). The suspension damper is clamped to push-only; ground beyond a
  wheel's reach is airborne, else it can launch the car at speed.
- Brake-vs-reverse must use **signed** forward speed (`forwardSpeed()`), not speed magnitude, or
  reverse stalls the instant it starts rolling back. Rolling resistance + aero drag slow the car when
  the throttle is released (D056/D096).
- `@dimforge/rapier3d-compat` inlines its wasm → the bundle is ~5.5 MB.
- `host/content/` is git-ignored; tracks come from `tools/osm`.

## Verifying the OSM converter

`tools/osm` is stdlib-only Python (no pip/venv). Its test is synthetic (no network):

```sh
cd tools/osm && python -m unittest discover -s tests
python -m osmconv inspect --osm city.json          # node/way/building counts
python -m osmconv manifest --dir ../../host/content  # refresh the host menu's track list
```

## Running the full stack (browser-first)

One HTTPS origin serves everything: the host browser loads the three.js build, phones load the
controller page, and both use the same `wss://` endpoint. Phones (and the host browser) need
TLS — see `docs/HTTPS.md` and `docs/DEPLOY.md`.

```sh
cd host && npm install && npm run build
cd ../controller && npm install && npm run build
cd ../relay && npm install && npm run build
cd ../relay && TLS_CERT=./cert.pem TLS_KEY=./cert-key.pem PORT=8443 npm start  # or plain `npm start`
```

Then open `https://<lan-ip>:8443/game/` in the host browser (it derives the `wss://` URL and
hosts a room automatically) and `https://<lan-ip>:8443/?room=CODE` on each phone. Tests:
`cd host && npm test`, `cd relay && npm test`.

## Hard constraints (each fix cost a session in the plan — don't regress)

- **Plain WebSocket (`ws`), NOT Socket.IO.** The relay speaks a tiny JSON protocol over plain
  `ws`; Socket.IO is not used.
- **Phone sensors need a secure context.** Controller served over HTTPS and connects via
  `wss://`. iOS requires `DeviceOrientationEvent.requestPermission()` from a user gesture.
- **The primary host is three.js + Rapier** (`host/`). The car is a **custom raycast vehicle** on a
  Rapier dynamic body (`host/src/physics/vehicle.ts`); one chase camera per player via scissored
  viewports on a single renderer. The car's **visual** is a procedural box kit shaped like a boxy
  1985 hatchback (`render/vehicle_view.ts`, D127) — one merged vertex-coloured mesh, not a loaded
  model. **No real-time shadows in split-screen** (baked/ambient +
  directional): the world is submitted once per viewport, so merged geometry/LOD and low draw
  calls matter more than triangle count.
- **Separation of concerns (do not break):**
  - The host never knows the input source — vehicles read a `PlayerInput`; keyboard, gamepad
    and phone all fill it identically.
  - The host never knows the content source — cars/tracks load via `CONTENT_FORMAT.md`
    (glTF + JSON); placeholder and converted OSM content share one format.
  - Relay holds **no game logic and no persistence**; it only routes rooms and messages.
  - Converters are standalone CLIs with **no engine dependency**.
- **Typed TS** in `host/`, `controller/` and `relay/`.
  Content that is invalid/missing is skipped with a warning, never a crash (`CONTENT_FORMAT.md`
  §5).
- **Car forward direction is `-Z`** (glTF Y-up); converters own all axis/scale conversion,
  the game does none.

## Legal / assets

NFS III assets are handled offline and must **never be committed or shipped**.
Do not embed game data in the repo; converter tests use synthetic inputs, not copyrighted data.
Check the license of any parser you reference (e.g. OpenNFS) before copying code.

OSM data is © OpenStreetMap contributors, licensed **ODbL**. Personal use is fine; if the
generated city is ever distributed, show the attribution. `tools/osm/` output is generated
content, git-ignored like NFS content (see `.gitignore`).

## Session conventions (from the plan)

- Work **one sub-task per session**; keep changes scoped to one component folder.
- Update `docs/DECISIONS.md` at the end of a session and commit after each passing sub-task.
  Revert rather than patch if a session goes sideways.
