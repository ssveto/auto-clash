# NFS Godot — Phone-Controlled Split-Screen Racer

Local multiplayer arcade racer: a Godot 4 host (split-screen), a Node.js/TypeScript
WebSocket relay, and a phone web controller. An optional offline Python tool converts
Need for Speed III assets to glTF.

> **Status: Phase 0** — contracts and scaffolding only. No gameplay yet.
> The full plan and roadmap live in [`docs/nfs-godot-plan.txt`](docs/nfs-godot-plan.txt).

## Layout

| Path | Component | Stack |
|---|---|---|
| `docs/` | Contracts and plan | Markdown |
| `relay/` | WebSocket relay | Node 20+, TypeScript, `ws` |
| `controller/` | Phone web controller | Static page, TypeScript, esbuild |
| `game/` | Godot host | Godot 4.3+, typed GDScript |
| `tools/nfs/` | Offline asset converter | Python 3.11+ |

## Prerequisites

- Node.js 20+ and npm
- Godot 4.3+ (native editor; not installed by this repo)
- Python 3.11+ (only for the optional NFS asset converter)

## Commands

Relay:

```sh
cd relay
npm install
npm run build
npm start          # listens on ws://localhost:8080 (override with PORT)
```

Controller:

```sh
cd controller
npm install
npm run build      # bundles to controller/dist/main.js
npm run typecheck
```

Godot host:

```sh
# Open game/project.godot in the Godot 4.7+ editor, then press F5 to run.
# Headless smoke check (no window), after any new class_name script:
godot --headless --path game --import
godot --headless --path game --quit-after 240
```

### Phase 1 controls (two local keyboard layouts)

| Player | Steer | Throttle | Brake / reverse | Handbrake | Nitro |
|---|---|---|---|---|---|
| P1 (`WASD`) | A / D | W | S | Space | Left Shift |
| P2 (`Arrows`) | Left / Right | Up | Down | `.` | `/` |

Players 3 and 4 fall back to gamepads 0 and 1 (left stick, triggers, A/B/X/Y).

Optional NFS converter:

```sh
cd tools/nfs
python -m nfsconv --help
```

## Contracts

- [`docs/PROTOCOL.md`](docs/PROTOCOL.md) — relay ⇄ host ⇄ controller wire protocol (v1).
- [`docs/CONTENT_FORMAT.md`](docs/CONTENT_FORMAT.md) — car/track content format (`glb` + JSON).
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — running log of decisions and open issues.

If any component needs something the contracts do not describe, change the doc first,
then the code.
