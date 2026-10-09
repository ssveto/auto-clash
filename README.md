# City Racer — phone-controlled split-screen racer

Local multiplayer arcade racer. A **browser host** (three.js + Rapier) renders 4-player
split-screen; phones act as tilt/button controllers; a small Node WebSocket relay connects
them. An offline Python tool converts OpenStreetMap data into city routes.

> **Status: browser host live; city tracks working.** Host is three.js + Rapier (`host/`);
> Godot is archived as a fallback. Roadmap and status: [`docs/PLAN.md`](docs/PLAN.md).
> Serving: [`docs/DEPLOY.md`](docs/DEPLOY.md).

## Layout

| Path | Component | Stack |
|---|---|---|
| `docs/` | Contracts, plan, deploy/HTTPS/bench docs | Markdown |
| `host/` | Browser host (primary) | TypeScript, three.js, Rapier, esbuild |
| `relay/` | WebSocket relay + static server | Node 20+, TypeScript, `ws` |
| `controller/` | Phone web controller | TypeScript, esbuild |
| `game/` | Godot host (archived reference) | Godot 4.7+, typed GDScript |
| `tools/osm/` | OSM → city track converter | Python 3.11+ (stdlib only) |
| `tools/nfs/` | NFS asset converter (deferred) | Python 3.11+ |

## Prerequisites

- Node.js 20+ and npm
- Python 3.11+ (only for the converters)
- Godot 4.7+ (only for the archived fallback build)

## Commands

Host (primary):

```sh
cd host
npm install
npm run typecheck
npm test           # Rapier vehicle physics, headless in Node
npm run build      # bundles to host/dist/main.js
```

Controller:

```sh
cd controller
npm install
npm run build
npm run typecheck
```

Relay (also serves the controller page, the host build and `/ws`):

```sh
cd relay
npm install
npm test           # RoomManager unit tests
npm start          # http://localhost:8443, override with PORT
```

### Run the whole stack

```sh
cd host && npm install && npm run build
cd ../controller && npm install && npm run build
cd ../relay && npm install && npm run build
TLS_CERT=./cert.pem TLS_KEY=./cert-key.pem PORT=8443 npm start   # or plain `npm start`
```

- Host browser: `https://<lan-ip>:8443/game/`
- Phone: `https://<lan-ip>:8443/?room=CODE`
- Godot fallback: `https://<lan-ip>:8443/godot/` (build per [`docs/DEPLOY.md`](docs/DEPLOY.md))

The served host is **network mode by default** (it hosts a room and waits for phones). Host
URL params need no rebuild: `?local=1` forces local keyboard/gamepad mode, `?players=1..4`,
`?scale=0..2` (per-view render scale), `?track=<id>` loads `content/<id>/`, `?relay=host:port`,
`?camDist` / `?camHeight` / `?camFov` / `?camSpeedFov` (chase camera).
For a quick local test without phones: `http://localhost:8443/game/?local=1`.

HTTPS/wss is required for phone motion sensors — see [`docs/HTTPS.md`](docs/HTTPS.md).

### Local controls (no phones)

| Player | Steer | Throttle | Brake / reverse | Handbrake | Nitro |
|---|---|---|---|---|---|
| P1 (`WASD`) | A / D | W | S | Space | Left Shift |
| P2 (`Arrows`) | Left / Right | Up | Down | `.` | `/` |

Players 3 and 4 fall back to gamepads 0 and 1.

### City tracks (OSM)

```sh
cd tools/osm
python -m osmconv fetch --bbox 44.7660,17.1860,44.7735,17.1940 --out city.json
python -m osmconv inspect --osm city.json
python -m osmconv build --osm city.json --config configs/race_track.json --out ../../host/content/race_track
python -m osmconv manifest --dir ../../host/content
```

Then open `https://<lan-ip>:8443/game/` and pick the track (add `&local=1` to drive with the
keyboard). See [`tools/osm/README.md`](tools/osm/README.md).

## Contracts

- [`docs/PLAN.md`](docs/PLAN.md) — current roadmap, status and next steps.
- [`docs/PROTOCOL.md`](docs/PROTOCOL.md) — relay ⇄ host ⇄ controller wire protocol (v1).
- [`docs/CONTENT_FORMAT.md`](docs/CONTENT_FORMAT.md) — car/track content format (`glb` + JSON).
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — running log of decisions and open issues.

If any component needs something the contracts do not describe, change the doc first,
then the code.
