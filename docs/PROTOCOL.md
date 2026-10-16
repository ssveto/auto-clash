# PROTOCOL.md (v1)

The single contract between the **browser host**, the **relay server** and the **phone controller**.
If any component needs something not described here, change this file first, then the code.

## 1. Transport

- Plain WebSocket (RFC 6455) using the `ws` library on the relay. **Not Socket.IO.**
- Served over TLS in practice: `wss://<lan-ip>:<port>/ws`. Phone sensors require a secure context.
- Every message is one UTF-8 JSON text frame, max 1 KB. Binary frames are rejected.
- Every message has `"v": 1` and `"type": "<name>"`. Unknown `type` or wrong `v` → `error`.
- Numbers are plain JSON numbers (no NaN/Infinity). Timestamps `t` are milliseconds from the sender's
  own monotonic clock; they are only compared with earlier `t` values from the same sender.

## 2. Roles

| Role | Who | Count per room |
|---|---|---|
| `host` | browser game | exactly 1 |
| `controller` | phone | 1 to 4 |

A socket's role is fixed by its first message (`host_create` or `join`). Anything else sent first → `error`.

## 3. Room codes

- 5 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no `0 O 1 I`).
- Drawn from a **cryptographically secure** RNG: the code is the only secret guarding a room.
- Case-insensitive on join; the relay normalises to uppercase.
- A room exists only while its host socket is connected. Host disconnect closes the room and
  disconnects all controllers with `error {code:"room_closed"}`.

## 4. Messages

### 4.1 Host → Relay

```json
{ "v":1, "type":"host_create" }
```
Relay replies:
```json
{ "v":1, "type":"room_created", "code":"A3X9K" }
```

### 4.2 Controller → Relay

```json
{ "v":1, "type":"join", "code":"A3X9K", "name":"Sveto", "resumeToken":"optional" }
```
- `name`: 1 to 16 chars, trimmed.
- `resumeToken`: sent on reconnect to reclaim the same slot (see 6).

Relay replies to the controller:
```json
{ "v":1, "type":"joined", "playerId":"p1", "slot":0, "resumeToken":"c0ffee..." }
```
Relay also notifies the host:
```json
{ "v":1, "type":"player_joined", "playerId":"p1", "slot":0, "name":"Sveto" }
{ "v":1, "type":"player_left",   "playerId":"p1", "slot":0, "reason":"disconnect" }
```
`slot` is 0 to 3 and maps to the player's split-screen position and car.

### 4.3 Input (Controller → Relay → Host)

```json
{ "v":1, "type":"input", "t":123456,
  "steer":-0.42, "throttle":1, "brake":0, "handbrake":false, "nitro":false, "use":false, "ready":false }
```

| Field | Type | Range | Meaning |
|---|---|---|---|
| `t` | int | ≥ 0 | sender ms timestamp |
| `steer` | float | -1..1 | -1 full left, +1 full right (already calibrated, smoothed, curved by the phone) |
| `throttle` | float | 0..1 | gas |
| `brake` | float | 0..1 | brake / reverse |
| `handbrake` | bool | | |
| `nitro` | bool | | |
| `use` | bool | | action button: use the held item / fire (optional; absent means `false`) | |
| `ready` | bool | | lobby "press play" flag (optional; absent means `false`) | |

The relay adds `"playerId"` when forwarding to the host. It clamps out-of-range values rather than
rejecting them. Sending rate: on change, and at least every 33 ms while a control is active, max 120 msgs/s.
The host ignores any `input` whose `t` is lower than the last one it processed for that player.

**Network lobby (host behaviour):** when the host starts a networked race with **more than one
player**, the race enters a `waiting` phase. The countdown does not begin until every configured slot
has a connected controller sending `ready:true` (the phone's PLAY button). The host shows
`WAITING FOR PLAYERS x/N` and pushes a `status` event `Ready x/N` to each phone. This is host-side
policy only — the relay is unaware of it.

### 4.4 Events (Host → Relay → Controller)

```json
{ "v":1, "type":"event", "playerId":"p1", "name":"vibrate", "ms":80 }
{ "v":1, "type":"event", "playerId":"p1", "name":"status", "text":"Lap 2/3" }
{ "v":1, "type":"event", "playerId":"p1", "name":"finished", "position":1 }
{ "v":1, "type":"event", "playerId":"p1", "name":"tilt", "tuning":{"maxTiltDeg":30,"steerGain":0.9,"deadzone":0.04,"smoothing":9,"curveExponent":1.5} }
```

| `name` | Extra fields | Phone behaviour |
|---|---|---|
| `vibrate` | `ms` (1..500) | `navigator.vibrate(ms)` if available |
| `status` | `text` (≤ 40 chars) | show on screen |
| `finished` | `position` | show result, release controls |
| `tilt` | `tuning` (the five tilt knobs) | apply live to the phone's tilt curve (Driving Lab → phone) |

The host may add events later; phones must ignore unknown `name` values. The relay clamps
`vibrate.ms` to 1..500 and truncates `status.text` to 40 chars before forwarding (unknown names
pass through verbatim, so `tilt` needs no relay change).

### 4.5 Keepalive

```json
{ "v":1, "type":"ping", "t":123456 }
{ "v":1, "type":"pong", "t":123456 }
```
Either side may send `ping`; the receiver answers `pong` echoing `t`. Controllers ping every 2 s. The relay
closes sockets silent for 10 s. Used for the debug latency overlay.

### 4.6 Errors

```json
{ "v":1, "type":"error", "code":"room_not_found", "message":"human readable" }
```

| `code` | When |
|---|---|
| `bad_message` | invalid JSON, schema failure, unknown type, wrong version |
| `room_not_found` | join with an unknown code |
| `room_full` | already 4 controllers |
| `room_closed` | host left |
| `name_invalid` | empty or too long |
| `rate_limited` | over 120 msgs/s (connection closed after repeated offences) |
| `server_busy` | relay at capacity (max rooms); retry later |
| `not_allowed` | wrong role for this message type |

## 5. Validation rules (relay)

1. Parse JSON; reject if > 1 KB or not an object.
2. Check `v === 1` and a known `type`.
3. Check the sender's role is allowed to send that `type`.
4. Check field types and ranges (clamp `input` numbers).
5. Never forward a message that failed any check.
6. The relay never inspects game state; it only routes by room and `playerId`.

### 5.1 Transport & resource limits

So the relay stays safe when exposed beyond a trusted LAN (tunnel/VPS), it bounds work *before*
parsing anything:

- A single frame is capped at **1 KB at the transport layer**; a larger frame is dropped and the
  socket closed (close code 1009). Binary frames are rejected (close code 1003).
- At most **64 rooms** may exist at once; a `host_create` beyond that gets
  `error {code:"server_busy"}`.
- At most **256 sockets** may be connected at once, and **16 per client IP** (sockets over the cap
  are closed with code 1013). Behind a reverse proxy, set `TRUST_PROXY=1` so the limit keys off
  `X-Forwarded-For` instead of the proxy's address.
- A socket that sends nothing for **10 s** is closed (§4.5). Every client pings every 2 s.
- The room code is the only secret guarding a room, so a wrong code must cost the client: **8
  failed or refused `join`s within 10 s lock the client out** for a growing interval (5 s, doubling,
  capped at 5 min). A locked-out client receives exactly the same
  `error {code:"room_not_found"}` a wrong code gets, so the lockout is never confirmed. The budget
  is per client IP (see `TRUST_PROXY` above) and never affects other players.
- The relay admits up to `MAX_PLAYERS` (4) controllers regardless of how many cars the host
  configured; a phone with no free car is told over the host's `status` event.

## 6. Reconnect

- On `joined` the relay issues `resumeToken` (random, 16+ chars). The phone keeps it in memory/sessionStorage.
- If a controller socket drops, the relay keeps its slot for **30 s** and tells the host
  `player_left {reason:"disconnect"}`.
- If the phone reconnects with the same `code` and `resumeToken`, it gets the same `playerId` and `slot`, and the
  host receives `player_joined` again with `"resumed": true`.
- After 30 s the slot is freed.
- Host reconnection is not supported in v1: a host disconnect ends the room.

## 7. Versioning

Additive changes (new optional fields, new event names) keep `v: 1`. Any breaking change bumps `v`
and the relay rejects mismatched clients with `bad_message`.
