# Deploying the browser build (LAN)

The primary target is **browser-first**: the host runs the **three.js + Rapier** app in a
browser and phones join as controllers. Everything is served from one HTTPS origin by the
relay, which avoids CORS and mixed content (an `https://` page may only open `wss://`).

```
Host PC browser ── https://<lan-ip>:8443/game/          (three.js host)
Phones          ── https://<lan-ip>:8443/?room=CODE     (controller page)
Both            ── wss://<lan-ip>:8443/ws
```

## 0. Quick start (one command)

`scripts/serve.sh` builds everything, starts the relay, and opens the host:

```sh
scripts/serve.sh            # --tunnel (default)
scripts/serve.sh --lan      # local TLS (mkcert), lowest latency
scripts/serve.sh --http     # plain HTTP, touch controls only (no tilt)
```

| Mode | Cert | Tilt | Reach | Notes |
|---|---|---|---|---|
| `--tunnel` (default) | Cloudflare edge | ✅ all phones | any network | `cloudflared` quick tunnel; no CA install; adds latency |
| `--lan` | mkcert | iOS/desktop ✅, **Android ⚠️** | same LAN | lowest latency; Android Chrome may reject the CA (CT, see `HTTPS.md`) |
| `--http` | none | ❌ | same LAN | touch pedals/ITEM work; tilt needs a secure context |

The launcher opens the host at **localhost** (fast) and passes the phone-facing origin via
`?join=`, so the on-screen **QR code** encodes the right URL. Phones scan it to join — no typing.

> `--tunnel` publishes the whole origin on a **public, unauthenticated** URL: anyone with it can
> load `/game/` and open `/ws` (create rooms, join). Treat the tunnel URL as a secret; the relay
> self-limits (see §4) to blunt abuse. `--lan` stays on your network.

Tunnel mode fetches `cloudflared` to `~/.cache/auto-clash/` on first run if it is not installed: a
**pinned release with a verified SHA-256**, never an unverified `latest` binary.

### Development watch mode

`scripts/dev.sh` is a **dev-only** launcher that keeps the same one origin (and, by default, the
Cloudflare tunnel) up while you edit source:

```sh
scripts/dev.sh            # same --tunnel/--lan/--http flags as serve.sh
scripts/dev.sh --lan
```

It builds once, then watches: host/controller rebuild via esbuild `--watch=forever` (the
controller also gets `--sourcemap` so you can debug the phone over the tunnel) and the relay via
`tsc -w`, with the relay running under `node --watch` so relay edits respawn it on the same port.
Because the relay's static server reads from disk on every request, a save is enough — just
**reload the browser tab** (hard reload to be safe). There is **no HMR/auto-reload**.

The tunnel is started once and kept for the whole session, so the phone URL/QR is stable across
edits. A quick-tunnel hostname is still **random per launch**, so restarting the script means every
phone must re-scan. The `--tunnel` secret warning applies exactly as in §0. `serve.sh` remains the
one-shot "just run it" launcher; `dev.sh` is a self-contained copy of its tunnel/cert machinery.

## 1. Build the host and controller

```sh
cd host && npm install && npm run build          # -> host/dist/main.js
cd ../controller && npm install && npm run build # -> controller/dist/main.js
```

## 2. Start the relay

```sh
cd relay && npm install && npm run build
TLS_CERT=./192.168.1.20+3.pem TLS_KEY=./192.168.1.20+3-key.pem PORT=8443 npm start
```

Generate the certificate as in [`docs/HTTPS.md`](HTTPS.md), and **install the mkcert CA on
the host machine too**, not only the phones — the host browser also loads the page over HTTPS.

The relay serves everything from one origin:

| Path | Content | Override env |
|---|---|---|
| `/` | controller page (phones) | `CONTROLLER_ROOT` |
| `/game/` | three.js host build | `HOST_ROOT` (default `host/`) |
| `/ws` | WebSocket endpoint (host + phones) | — |

## 3. Verify

1. Host: `https://<lan-ip>:8443/game/` loads, shows a room code.
2. Phone: `https://<lan-ip>:8443/?room=CODE`, tap **Enable tilt**, join.
3. Tilt the phone; the car on the host screen steers.

## 4. Notes

- The relay self-limits (docs/PROTOCOL.md §5.1): 1 KB frames, ≤ 64 rooms, ≤ 256 sockets (16 per IP),
  10 s idle-socket eviction. `BIND=<ip>` restricts the listen interface; `TRUST_PROXY=1` keys the
  per-IP cap off `X-Forwarded-For` when behind a reverse proxy.
- Served pages carry a CSP + `Referrer-Policy`/`X-Frame-Options` (`relay/src/index.ts`); the host
  policy allows `wasm-unsafe-eval` for Rapier. `/ws` rejects cross-origin browser handshakes by
  default — set `ALLOWED_ORIGINS="https://a,https://b"` if a host page on another origin points at
  this relay with `?relay=`.
- The three.js host bundle includes Rapier's wasm inline (`@dimforge/rapier3d-compat`), so no
  extra `.wasm` request is needed.
- WebGL2 is the floor; WebGPU is a future progressive enhancement, not a requirement.
- Movement outside the LAN later needs a public TLS endpoint (tunnel or VPS). The same-origin
  design is unchanged; only how the relay is exposed changes. See [`docs/DEPLOY-VPS.md`](DEPLOY-VPS.md)
  for the nginx + custom-domain plan (static files served by nginx, relay as a `/ws` backend).
