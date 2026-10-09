# AGENTS.md

## Current state (important)

Phases 0–2 are done. The target is now **browser-first** (Phase 3A done): the host runs the
Godot web export in a browser and phones join as controllers. Phase 3B (the web perf
measurement rig) is implemented and awaiting a browser run. OSM city content (Phase 3C–E) is
planned; the NFS pipeline is deferred.

- `game/` — Godot 4.7.2: raycast vehicle, split-screen, placeholder arena, and a `NetClient`
  that can host a relay room. Network mode = set `network_url` on the Main node; empty =
  local keyboard mode. On web, `network_url` is auto-derived from the page URL, so a served
  web build hosts a room with no configuration.
- `game/export/web/` — Godot web export output (git-ignored; see `docs/DEPLOY.md`).
- `relay/` — Node + TS: `RoomManager` (rooms, slots, reconnect), validation, rate limiting,
  unit tests, and an HTTP/HTTPS server that serves the controller page, the Godot web build,
  and `/ws`.
- `controller/` — TS + esbuild phone app: tilt steering, touch pedals, reconnect.
- `tools/nfs/` — CLI subcommand stubs (deferred).
- `tools/osm/` — planned OSM → `CONTENT_FORMAT.md` converter (Phase 3C+).
- Git repo initialised on branch `main`. Commit after each passing sub-task.

Godot is installed at `/usr/bin/godot` (4.7.2). See "Verifying Godot changes" below.

## Sources of truth

- `docs/nfs-godot-plan.txt` — the execution plan and roadmap (Phases 0–4), directory
  layout, stack choices, and session rules. Read this first.
- `docs/PROTOCOL.md` — binding contract for relay ⇄ host ⇄ controller messages.
- `docs/CONTENT_FORMAT.md` — binding contract for car/track loading (`glb` + JSON sidecar).
- `docs/DEPLOY.md` — browser-first LAN serving (relay serves `/`, `/game/`, `/ws`).
- `docs/BENCH.md` — Phase 3B web performance measurement pass (the bench rig and thresholds).

**Contract rule:** the docs are the contract. If a change needs something not described,
change the doc first, then the code. Never silently deviate. Breaking protocol changes bump
`"v"`; additive changes keep `"v":1`.

## Layout (actual)

`/docs` · `/relay` (Node + TS + `ws`, implemented) · `/controller` (TS + esbuild, implemented) ·
`/game` (Godot 4.7, implemented; primary target is the web export) · `/tools/nfs` (Python, deferred) ·
`/tools/osm` (Python, planned).

## Verifying Godot changes

Godot is at `/usr/bin/godot`. New `class_name` scripts are not visible to headless runs
until the project rescans, so always import first:

```sh
godot --headless --path game --import      # rescan class_name cache
godot --headless --path game --quit-after 240   # run main scene ~4s, surfaces errors
```

Headless has no rendering but runs the full physics simulation, so script/runtime errors and
physics blow-ups are caught. Interactive testing (camera, input, split-screen layout) still
needs the editor (`game/project.godot`, F5). `game/.godot/` is generated and git-ignored.

## Running the full stack (browser-first)

One HTTPS origin serves everything: the host browser loads the Godot web export, phones load
the controller page, and both use the same `wss://` endpoint. Phones (and the host browser)
need TLS — see `docs/HTTPS.md` and `docs/DEPLOY.md`.

```sh
cd controller && npm install && npm run build
cd ../relay && npm install && npm run build
cd ../game && godot --headless --export-release "Web" export/web/index.html   # needs web export templates
cd ../relay && TLS_CERT=./cert.pem TLS_KEY=./cert-key.pem PORT=8443 npm start  # or plain `npm start`
```

Then open `https://<lan-ip>:8443/game/` in the host browser (it derives the `wss://` URL and
hosts a room automatically) and `https://<lan-ip>:8443/?room=CODE` on each phone. Relay logic
is tested with `cd relay && npm test`. Native editor mode still works: set `network_url` on the
Main node to `wss://<lan-ip>:8443/ws`, or leave it empty for local keyboard play.

## Hard constraints (each fix cost a session in the plan — don't regress)

- **Plain WebSocket (`ws`), NOT Socket.IO.** Godot's `WebSocketPeer` cannot speak Socket.IO.
- **Phone sensors need a secure context.** Controller served over HTTPS and connects via
  `wss://`. iOS requires `DeviceOrientationEvent.requestPermission()` from a user gesture.
- **Godot web export must use the Compatibility renderer.** Forward+ does not run on web.
  **Browser is the primary target; native desktop is the dev/fallback target.** Develop and
  profile against Compatibility so the web build is representative.
- **Do NOT use `VehicleBody3D`.** Build the car on a `RigidBody3D` with custom raycast
  suspension so handling is tunable and deterministic.
- **Separation of concerns (do not break):**
  - Game never knows the input source — vehicles read a `PlayerInput` resource; keyboard,
    gamepad, and phone all fill it identically.
  - Game never knows the content source — cars/tracks load via a manifest pointing at
    glTF + JSON; placeholder and converted NFS content share one format.
  - Relay holds **no game logic and no persistence**; it only routes rooms and messages.
  - Converter is a standalone CLI with **no Godot dependency**.
- **Use typed GDScript**, small single-responsibility scripts. Manifest entries that are
  invalid/missing are skipped with a warning, never a crash. Loader validation rules are in
  `CONTENT_FORMAT.md` §5.
- **Car forward direction is `-Z`** (glTF Y-up); converters own all axis/scale conversion,
  the game does none.

## Legal / assets

NFS III assets are handled offline and must **never be committed or shipped**.
`game/content/nfs/` is git-ignored; the game must run on placeholder content alone.
Do not embed game data in the repo; converter tests use synthetic inputs, not copyrighted data.
Check the license of any parser you reference (e.g. OpenNFS) before copying code.

OSM data is © OpenStreetMap contributors, licensed **ODbL**. Personal use is fine; if the
generated city is ever distributed, show the attribution. `tools/osm/` output is generated
content, git-ignored like NFS content (see `game/content/`).

## Session conventions (from the plan)

- Work **one sub-task per session**; keep changes scoped to one component folder.
- Update `docs/DECISIONS.md` at the end of a session and commit after each passing sub-task.
  Revert rather than patch if a session goes sideways.
