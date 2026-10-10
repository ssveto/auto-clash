# PLAN-ONLINE.md — Online (remote) multiplayer — **PROPOSAL, FOR REVIEW**

> **Status: draft.** This is a *potential* plan captured for later review. It is **not** part of
> the committed roadmap, and it does **not** change any contract yet. `docs/PLAN.md` and
> `docs/PROTOCOL.md` stay authoritative until this is approved — at which point the contract rule
> applies: **edit `PROTOCOL.md` first, then the code.**
>
> Scope of this pass: **race mode only**, **player-hosted authority**, **remote browser client
> (single chase camera)**, **interpolation-first** (client-side prediction deferred).

## 1. The gap

The game is couch-first **by architecture**, not just by UI:

- One browser (`host/`) runs **all** physics (Rapier) and renders **all** views (4 scissored
  viewports, one chase camera each).
- Phones (`controller/`) are pure **input peripherals** — they send `input` and receive only
  `vibrate`/`status`/`finished`. They never learn car positions.
- The relay (`relay/`) is a **dumb router**: rooms + `playerId` routing, no game state.
  `docs/DEPLOY-VPS.md` §0: *"There is no server-side physics, matchmaking or database."*

A remote phone can already **drive** through a tunnel/VPS today. What's missing for playing
*against* someone elsewhere is that each remote player has **no view** and **no local
simulation** — so they can't see their own car or the others. Fixing that = giving each remote
player their own screen fed by **replicated world state**.

## 2. Chosen direction (decisions taken)

| Decision | Choice |
|---|---|
| Who is authoritative | **Player-hosted browser** — reuse the existing host sim as authority. |
| How a remote player sees the game | **Own browser tab, single chase camera** (a thin client). |
| Latency strategy, first version | **Interpolation-first**; client-side prediction later. |
| Game modes replicated now | **Race mode only** (combat/pursuit stay local for now). |

These choices keep the first state payload small (car transforms + race timing), so the existing
**1 KB frame cap likely survives** — a deliberate simplification.

## 3. Target architecture

```
Host browser (host/)   runs physics + race, serialises snapshots
      |  wss:// (host role)
Relay (relay/)         rooms + routing + static; now also fans out state
      |  wss:// (client role)              \  wss:// (controller role, unchanged)
Remote player (host/ "play" entry)         Phone (controller/)
      one chase camera, keyboard/gamepad     input only, same room
```

- Everything stays on the relay over WSS → **no STUN/TURN/NAT work needed.**
- The relay stays **logic-free**; it only gains one fan-out path (host `state` → all clients).
- Remote clients and phones **share the same grid slots** (max 4 cars total, alongside AI).

## 4. What changes (component map)

| Component | Change |
|---|---|
| `docs/PROTOCOL.md` | **New version `"v":2`**: `client` role, `state` + `session` messages. |
| `relay/` | Broadcast `state` to clients; `client_join` validation; `client` roster/reconnect. |
| `host/` | Serialise + emit snapshots; handle client join/leave. |
| `host/` (new "play" entry) | Remote player client: single chase camera, interpolated rendering, keyboard/gamepad input. |
| `controller/` | Unchanged in behaviour; **bump duplicated protocol to v2**. |

`host/` gets **two esbuild entry points**: `main.js` (host, as today) and `play.js` (client). The
client imports shared `render/`, `content/`, `input/`, `ui/` but **not** `physics/vehicle.ts`, so
tree-shaking drops the ~5.5 MB Rapier wasm — a deliberately light bundle. The car **visual** is
already procedural (`render/vehicle_view.ts`, the box-kit hatchback, D127), so the client loads
no car model either. Served at `/play/` via the relay static router, same origin, same
`content/<id>/` (`CONTENT_FORMAT.md`).

## 5. Protocol sketch — v2 (PROPOSAL ONLY, not implemented)

Illustrative shapes; exact fields are finalised when `PROTOCOL.md` is edited.

**Role** — a socket's role is fixed by its first message: `host_create`, `join` (controller), or
`client_join` (viewing player). *Open question 2 below: distinct `client_join` vs `join` + `role`.*

```json
// client → relay (first message)
{ "v":2, "type":"client_join", "code":"A3X9K", "name":"Rival", "resumeToken":"optional" }

// relay → client (mirrors the controller join path)
{ "v":2, "type":"joined", "playerId":"p2", "slot":1, "resumeToken":"..." }

// host → relay → all clients, on join (once)
{ "v":2, "type":"session", "track":"suzuka", "mode":"race", "players":4 }

// host → relay → all clients, ~20-30 Hz (rate-limited)
{ "v":2, "type":"state", "seq":1234, "t":987654,
  "phase":"racing", "countdownMs":0,
  "cars":[ { "slot":0, "x":1.2,"y":0.4,"z":-30.1, "yaw":1.57, "vx":0,"vy":0,"vz":-22 },
           { "slot":1, ... } ] }
```

- `input` (client → relay → host) reuses the existing controller message verbatim; the relay
  already injects `playerId` and clamps fields.
- `seq` + `t` let clients interpolate with a small buffer (target ~100 ms).
- Race timing (lap/position/phase) rides in `state`; richer per-race HUD detail is a later refinement.

## 6. Phased plan

**Phase 0 — Contract first (docs only).**
- Edit `PROTOCOL.md`: `v:2`, `client` role, `client_join`, `state`, `session`, frame-cap decision
  for `state`.
- Add DECISIONS entries (proposed numbering starts at the next free D-number, ~D128).
- Fold this approved plan into `PLAN.md` as **Phase H — online play**.

**Phase 1 — Relay fan-out (`relay/`).**
- `room.ts`: add the `client` role + roster entry (reuse the player record + 30 s reconnect
  window); on host `state`, broadcast to every client in the room; on client drop, notify host.
- `validation.ts`: `validateClientJoin`, `validateState` (schema + size).
- `protocol.ts`: `PROTOCOL_VERSION = 2`, new typed unions.
- Tests: `room.test.ts` broadcast + exclude-sender; validation tests.

**Phase 2 — Host emits state (`host/`).**
- `net/net_client.ts`: `sendState(snapshot)`.
- New `net/state.ts`: a **pure** serialiser — car transforms from `Vehicle`, phase/laps/positions
  from `Race`, packed with `seq`/`t`/slot mapping.
- `main.ts`: build + send in the fixed-step loop, **rate-limited ~20–30 Hz** and **skipped when no
  clients are present** so couch mode keeps zero overhead; handle client join/leave.
- *Optional:* `?headless=1` host flag (simulate without split-screen rendering) so a modest PC can
  host. *Open question 3.*
- Tests: `state.ts` unit test (deterministic input → expected payload); `sendState` wiring.

**Phase 3 — Remote client app (`host/` "play" entry).**
- `play.js` entry: room-code/name prompt → `client_join` → load track from `session` → interpolate
  `state` in a ~100 ms buffer → render **all** cars through **one** chase camera (reuse the chase
  camera, `ui/track_map.ts` minimap, single HUD panel) → send keyboard/gamepad `input`
  (`KeyboardSource`/`GamepadSource`, no physics dependency).
- **Tier 1:** the client's own car is rendered from snapshots too (input lag ≈ RTT).

**Phase 4 — Join UX.**
- Host lobby (already shows the phone roster + QR) gains a **second shareable link/QR for the
  player client** (`/play/?room=CODE`) alongside the controller one (`/?room=CODE`). Menu gets a
  "Host online race" affordance that surfaces the link.

**Phase 5 — Polish Tier 1, then stop.**
- Interpolation buffer / extrapolation cap, snapshot-loss handling, client reconnect via the
  existing `resumeToken`.
- Extend `host/scripts/browser_bench.mjs` to open a client and assert it receives `state` and
  renders (validates the online path headlessly).

**Deferred (documented, not built in this pass):**
- **H+1** Client-side prediction + reconciliation (ship `physics/vehicle.ts` to the client).
- **H+2** Migrate authority to a dedicated Node/Rapier server (no host migration, matchmaking,
  join-anytime, spectators, anti-cheat).
- **H+3** Replicate combat/pursuit; WebRTC P2P to cut trombone latency.

## 7. Verification

- `cd relay && npm test` — new broadcast/validation tests.
- `cd host && npm run typecheck && npm test` — new `state.ts` + net tests; existing suite green.
- `cd controller && npm run typecheck` — protocol bump compiles.
- Manual: host + a second browser at `/play/?room=CODE` on LAN, then via the tunnel/VPS; confirm the
  remote client renders both cars and its input moves its car (with one-way latency).
- Headless: extended `browser_bench.mjs` opens a client against a running host and prints that it
  received `state` (mirrors the existing bench harness).

## 8. Risks / constraints (accept for now)

- **Host quitting ends the online race** — host reconnection is unsupported (`PROTOCOL.md` §6).
  Fine for friends; **H+2** fixes it.
- **Max 4 cars** — remote clients compete with phones/AI for the same grid. More online racers needs
  a grid/renderer change (out of scope).
- **Trombone latency** — traffic goes player → relay → host; a VPS relay with a home host adds that
  RTT for everyone. WebRTC P2P (**H+3**) would cut it.
- **Player-host can cheat** locally — inherent to this authority model; **H+2** addresses it.
- **Vision shift** — the Vision in `PLAN.md` says "couch multiplayer racer"; this adds an online
  mode. Decide whether online becomes the primary direction or a parallel mode.

## 9. Open questions

1. **Client entry**: two esbuild entries in `host/` served at `/play/` (**recommended**), or a
   standalone `client/` package with a shared module? The former avoids a new package.
2. **`client_join` vs `join` + `role` field** — a distinct `client_join` is recommended for
   deterministic role assignment.
3. **Headless host** — include `?headless=1` in this first pass, or keep the host always a player?
4. **State frame budget** — confirm the 1 KB cap holds for race-mode car transforms, or reserve a
   larger cap for `state` up front.

## 10. Non-goals (this pass)

- Combat/pursuit replication, spectators, matchmaking, skill/ranking, persistence.
- More than 4 concurrent cars.
- Peer-to-peer transport (WebRTC).
- Client-side prediction (deferred to H+1).
