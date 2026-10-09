# AGENTS.md

## Current state (important)

This is a **plan-first, greenfield repo**: only `docs/` exists. There is no code, no
`package.json`, no Godot project, no README, and this directory is **not a git repo yet**.
Do not assume scaffolding, scripts, or CI exist. If you add a component, scaffold it fully
per the plan below rather than inventing a different layout.

## Sources of truth

- `docs/nfs-godot-plan.txt` — the execution plan and roadmap (Phases 0–4), directory
  layout, stack choices, and session rules. Read this first.
- `docs/PROTOCOL.md` — binding contract for relay ⇄ host ⇄ controller messages.
- `docs/CONTENT_FORMAT.md` — binding contract for car/track loading (`glb` + JSON sidecar).

**Contract rule:** the docs are the contract. If a change needs something not described,
change the doc first, then the code. Never silently deviate. Breaking protocol changes bump
`"v"`; additive changes keep `"v":1`.

## Planned layout (not created yet)

`/docs` · `/relay` (Node 20 + TS + `ws`) · `/controller` (static TS page, esbuild) ·
`/game` (Godot 4, GDScript) · `/tools/nfs` (Python asset converter).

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
- Update `docs/DECISIONS.md` at the end of a session (referenced by the plan; create it if
  missing) and commit after each passing sub-task. Revert rather than patch if a session
  goes sideways.
