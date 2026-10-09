# DECISIONS.md

Running log of decisions and open issues. Update this at the end of every session
(see the session rules in `docs/nfs-godot-plan.txt`).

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

## Open issues

- Godot is not installed in the dev environment, so `game/project.godot` is unverified.
- Relay TLS (`wss://`) and the controller HTTPS/mkcert setup land in Phase 2.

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
