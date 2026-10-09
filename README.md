# NFS Godot — Phone-Controlled Split-Screen Racer

Local multiplayer arcade racer: a Godot 4 host (split-screen), a Node.js/TypeScript
WebSocket relay, and a phone web controller. An optional offline Python tool converts
Need for Speed III assets to glTF.

> **Status: Phase 3A** — Phases 0–2 done. The target is now **browser-first**: the host runs
> the Godot web export in a browser and phones join as controllers. See
> [`docs/nfs-godot-plan.txt`](docs/nfs-godot-plan.txt) and [`docs/DEPLOY.md`](docs/DEPLOY.md).

## Layout

| Path | Component | Stack |
|---|---|---|
| `docs/` | Contracts and plan | Markdown |
| `relay/` | WebSocket relay | Node 20+, TypeScript, `ws` |
| `controller/` | Phone web controller | Static page, TypeScript, esbuild |
| `game/` | Godot host | Godot 4.3+, typed GDScript |
| `tools/nfs/` | Offline NFS asset converter (deferred) | Python 3.11+ |
| `tools/osm/` | Offline OSM → content converter (planned) | Python 3.11+ |

## Prerequisites

- Node.js 20+ and npm
- Godot 4.3+ (native editor; not installed by this repo)
- Python 3.11+ (only for the optional NFS asset converter)

## Commands

Relay (also serves the controller page and the `/ws` endpoint):

```sh
cd relay
npm install
npm test           # builds, then runs the RoomManager unit tests
npm start          # http://localhost:8443, override with PORT
```

HTTPS/wss (required for phone motion sensors) — see [`docs/HTTPS.md`](docs/HTTPS.md):

```sh
TLS_CERT=./cert.pem TLS_KEY=./cert-key.pem PORT=8443 npm start
```

Browser host (primary target) — build the Godot web export and serve it at `/game/` from the
same relay. Full details in [`docs/DEPLOY.md`](docs/DEPLOY.md):

```sh
cd game && godot --headless --export-release "Web" export/web/index.html
cd ../relay && TLS_CERT=./cert.pem TLS_KEY=./cert-key.pem PORT=8443 npm start
# host browser: https://<lan-ip>:8443/game/   phone: https://<lan-ip>:8443/?room=CODE
```

Controller:

```sh
cd controller
npm install
npm run build      # bundles to controller/dist/main.js
npm run typecheck
```

With the relay running, open `https://<computer-lan-ip>:8443/?room=CODE` on the phone.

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
