# AGENTS.md

## Current state (important)

Phases 0–2 are done; Phase 3+ not started.

- `game/` — Godot 4.7.2: raycast vehicle, split-screen, placeholder arena, and a `NetClient`
  that can host a relay room. Network mode = set `network_url` on the Main node; empty =
  local keyboard mode.
- `relay/` — Node + TS: `RoomManager` (rooms, slots, reconnect), validation, rate limiting,
  unit tests, and an HTTP/HTTPS server that also serves the controller page and `/ws`.
- `controller/` — TS + esbuild phone app: tilt steering, touch pedals, reconnect.
- `tools/nfs/` — CLI subcommand stubs only (Phase 3).
- Git repo initialised on branch `main`. Commit after each passing sub-task.

Godot is installed at `/usr/bin/godot` (4.7.2). See "Verifying Godot changes" below.

## Sources of truth

- `docs/nfs-godot-plan.txt` — the execution plan and roadmap (Phases 0–4), directory
  layout, stack choices, and session rules. Read this first.
- `docs/PROTOCOL.md` — binding contract for relay ⇄ host ⇄ controller messages.
- `docs/CONTENT_FORMAT.md` — binding contract for car/track loading (`glb` + JSON sidecar).

**Contract rule:** the docs are the contract. If a change needs something not described,
change the doc first, then the code. Never silently deviate. Breaking protocol changes bump
`"v"`; additive changes keep `"v":1`.

## Layout (actual)

`/docs` · `/relay` (Node + TS + `ws`, skeleton) · `/controller` (TS + esbuild, skeleton) ·
`/game` (Godot 4.7, implemented) · `/tools/nfs` (Python CLI stubs).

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

## Running the full stack (Phase 2)

```sh
cd controller && npm install && npm run build
cd ../relay && npm install && npm run build
TLS_CERT=./cert.pem TLS_KEY=./cert-key.pem PORT=8443 npm start   # or plain `npm start`
```

Then open `https://<lan-ip>:8443/?room=CODE` on the phone, and in Godot set `network_url`
on the Main node to `wss://<lan-ip>:8443/ws` (or `ws://…` for desktop-only). Phones need
TLS for motion sensors — see `docs/HTTPS.md`. Relay logic is tested with `cd relay && npm test`.

## Hard constraints (each fix cost a session in the plan — don't regress)

- **Plain WebSocket (`ws`), NOT Socket.IO.** Godot's `WebSocketPeer` cannot speak Socket.IO.
- **Phone sensors need a secure context.** Controller served over HTTPS and connects via
  `wss://`. iOS requires `DeviceOrientationEvent.requestPermission()` from a user gesture.
- **Godot web export must use the Compatibility renderer.** Forward+ does not run on web.
  Native desktop is the primary target.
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

## Session conventions (from the plan)

- Work **one sub-task per session**; keep changes scoped to one component folder.
- Update `docs/DECISIONS.md` at the end of a session and commit after each passing sub-task.
  Revert rather than patch if a session goes sideways.
