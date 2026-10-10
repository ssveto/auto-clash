# Deploying on a VPS (nginx front, custom domain)

> **Status: PLAN — not executed.** This is a proposal for hosting the browser-first stack on an
> existing VPS alongside another site (`remi.ba`), behind the nginx that already terminates TLS
> on that box. No code changes to `host/`, `controller/` or `relay/` are required.

## 0. Why this is cheap

The game **does not run on the server**. The three.js + Rapier simulation runs in the host's
browser (`host/`); the relay (`relay/`) is a pure message router with no game logic and no
persistence (`relay/src/room.ts`, `docs/PROTOCOL.md` §5). A VPS therefore only has to:

1. serve static files (the host bundle, track GLBs and the tiny controller page), and
2. route ≤ 1 KB JSON WebSocket frames between one host socket and up to 4 phone sockets.

There is no server-side physics, matchmaking or database. Compute is effectively free; the real
costs are **bandwidth** and **latency**, not CPU/RAM.

A real domain also removes the worst part of the current LAN setup: the mkcert CA install on
every phone (`docs/HTTPS.md` §3). A proper CA certificate over `https://` provides the secure
context `DeviceOrientationEvent` requires with zero trust fiddling.

## 1. Target topology

```
                 DNS: auto.remi.ba  ->  <VPS IP>
                              |
   phones / host browser  ──https://auto.remi.ba──►  nginx :443 (TLS, gzip, static)
                                                       │
                        /            controller/  ◄────┤ static
                        /game/       host/        ◄────┤ static
                        /game/content/  host/content/ ◄┤ static
                        /ws          proxy 127.0.0.1:8443
                                                       │
                                          auto-clash-relay (node, WS only)
```

| URL path | Served by | Source |
|---|---|---|
| `/` | nginx static | `controller/index.html` + `controller/dist/` |
| `/game/` | nginx static | `host/index.html` + `host/dist/` |
| `/game/content/` | nginx static | `host/content/` |
| `/ws` | relay (proxied) | `relay/dist/index.js` |

The host browser derives `wss://<host>/ws` from `location.host`
(`host/src/config.ts::resolveNetworkUrl`), so once it is served on `auto.remi.ba` no `?relay=`
parameter is needed. Same-origin means no CORS and no mixed-content problems.

> **Canonical URL is `/game/` (with trailing slash).** The host fetches content with
> **relative** paths (`fetch("content/manifest.json")`, `content/<id>/track.json` in
> `host/src/content/`), so the page must be opened at `/game/`. A bare `/game` must redirect to
> `/game/`.

## 2. Resource impact (per this game)

| Resource | Footprint | Notes |
|---|---|---|
| CPU | ~0 % idle, negligible under load | No server-side game logic |
| RAM | ~50–80 MB (one Node process) | Grows KB-scale per open socket |
| Disk | ~70 MB (`host/dist` 11 MB + `host/content` 59 MB) | |
| Bandwidth | burst ~2 MB per host load (gzipped), then ~0.22 Mbit/s per active 4-player room | The only thing worth watching |

Measured assets (this repo):

| Asset | Raw | gzip |
|---|---|---|
| `host/dist/main.js` | 5.93 MB | 1.95 MB (brotli 1.42 MB) |
| `host/content/macau/track.glb` | 3.85 MB | 0.71 MB |
| `host/content/macau/track_collision.glb` | 1.64 MB | 0.31 MB |
| controller page | ~20 KB | — |

Steady state for a full room: 4 controllers × ~30 msg/s × ~120 B, forwarded both ways ≈
**~28 KB/s (~0.22 Mbit/s)**. Ping keepalive is one message per 2 s per client; events are rare.

On a 2 vCPU / 4 GB VPS this coexists with `remi.ba`'s occasional traffic with no contention.

## 3. Prerequisites

- The repo present on the VPS (e.g. `/srv/auto-clash`), built.
- Node.js and `npm` (to build `relay/`, `host/`, `controller/`).
- The existing nginx (already terminating TLS for `remi.ba`).
- `certbot` (already used for `remi.ba`, presumably).
- DNS access to add an `A`/`AAAA` record for `auto.remi.ba`.
- Track content in `host/content/` (git-ignored → copy it over or run `tools/osm` on the VPS).

## 4. Steps

### 4.1 Build the three components

```sh
git clone <repo> /srv/auto-clash      # or rsync the working tree
cd /srv/auto-clash/host && npm ci && npm run build
cd ../controller && npm ci && npm run build
cd ../relay && npm ci && npm run build
# tracks: copy host/content/ over, or regenerate with tools/osm:
#   cd tools/osm && python -m osmconv manifest --dir ../../host/content
chown -R www-data:www-data /srv/auto-clash   # nginx + the relay user must read it
```

### 4.2 Run the relay as a WS-only backend

No TLS here — nginx terminates it. Unit file `/etc/systemd/system/auto-clash-relay.service`:

```ini
[Unit]
Description=AUTO: Clash WebSocket relay
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/srv/auto-clash/relay
ExecStart=/usr/bin/node dist/index.js
Environment=PORT=8443
Environment=HOST_ROOT=/srv/auto-clash/host
Environment=CONTROLLER_ROOT=/srv/auto-clash/controller
Environment=BIND=127.0.0.1
Environment=TRUST_PROXY=1
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
```

```sh
systemctl daemon-reload
systemctl enable --now auto-clash-relay
```

> `BIND=127.0.0.1` keeps the relay off the public interface (only nginx reaches it). Set
> `TRUST_PROXY=1` so the relay's per-IP connection cap reads `X-Forwarded-For` instead of seeing
> every client as `127.0.0.1`. Without it, the default 16-sockets-per-IP cap applies to nginx as a
> single peer (≈3 rooms).

### 4.3 nginx vhost

Add the WebSocket upgrade map to the `http {}` block (e.g.
`/etc/nginx/conf.d/websocket.conf`):

```nginx
map $http_upgrade $connection_upgrade { default upgrade; '' close; }
```

Then `/etc/nginx/sites-available/auto.remi.ba`:

```nginx
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name auto.remi.ba;

    ssl_certificate     /etc/letsencrypt/live/auto.remi.ba/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/auto.remi.ba/privkey.pem;

    gzip on;
    gzip_comp_level 5;
    gzip_min_length 1024;
    gzip_types text/css application/javascript application/json
               image/svg+xml application/wasm model/gltf-binary;

    # Track assets: large and stable -> long cache. nginx still sends ETag/Last-Modified.
    location /game/content/ {
        alias /srv/auto-clash/host/content/;
        access_log off;
        expires 1d;
    }

    # WebSocket (a more specific prefix than "/", so it wins).
    location /ws {
        proxy_pass http://127.0.0.1:8443;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_read_timeout 120s;
    }

    # three.js host build.
    location /game/ {
        alias /srv/auto-clash/host/;
        index index.html;
    }

    # Controller page (phones) — catch-all.
    location / {
        root /srv/auto-clash/controller;
        index index.html;
    }
}
```

```sh
ln -s /etc/nginx/sites-available/auto.remi.ba /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

Notes:
- Neither app uses client-side path routing (the host uses `?track=`/`?start=`, the controller uses
  `?room=`), so **no SPA `try_files` fallback is needed** — and avoiding `try_files` also dodges
  nginx's long-standing `alias` + `try_files` pitfall.
- Optionally add `model/gltf-binary glb;` to `/etc/nginx/mime.types`. Not required: GLTFLoader
  reads the response as an arraybuffer regardless of content-type.

### 4.4 DNS + TLS

1. Add a DNS **A record** `auto.remi.ba` → VPS IP (and `AAAA` if the box has IPv6). Direct to the
   VPS — no Cloudflare in the path.
2. Issue the certificate:

   ```sh
   certbot --nginx -d auto.remi.ba
   ```

   This writes the `ssl_certificate*` paths above and sets up auto-renewal. The existing
   `remi.ba` config is untouched. Add `--dry-run` first if you want to preview.

### 4.5 Verify

1. Host: open `https://auto.remi.ba/game/` — no cert warning, main menu lists tracks, a room code
   is shown.
2. Phone: open `https://auto.remi.ba/?room=CODE`, tap **Enable tilt**, join.
3. Tilt the phone; the car on the host steers.
4. Reload the page and confirm 304s (no re-download) in the browser network tab.
5. Check `systemctl status auto-clash-relay` and `journalctl -u auto-clash-relay` for clean logs.

Optionally run the host bench against the deployed origin (from a dev machine):

```sh
cd host && npm run bench -- \
  --url "https://auto.remi.ba/game/?track=race_track&local=1&players=4&start=1" --drive 5000
```

## 5. Compression & caching — no app change needed

**Correct: `relay/src/static.ts` does not need compression or caching added.** In this topology
nginx serves the files directly, so the relay's built-in static server is entirely out of the
request path (only `/ws` reaches it). nginx provides:

- **gzip** for the JS/JSON/WASM/GLB listed above (≈5.9 MB bundle → ≈2 MB over the wire);
- **ETag / Last-Modified** revalidation, so a repeat visit gets `304 Not Modified` instead of
  re-downloading the bundle — this is the fix for the "re-download on every reload" problem;
- **HTTP Range** support (useful if large assets are ever resumed).

Adding compression/caching to `static.ts` would only matter for the **standalone/LAN relay mode**
(`docs/DEPLOY.md`), where nginx is not present. That is a separate, optional follow-up.

## 6. Coexistence with `remi.ba`

- Separate `server_name` / vhost and separate `root` directories → no conflict with the existing
  site.
- The relay is a second small Node process on its own port (`8443`); `remi.ba` keeps its own port.
  Both are fronted by the same nginx `:443`.
- Cost delta: +~70 MB disk, +~50–80 MB RAM, ~0 CPU.
- LAN play still works: keep the relay's TLS path for local use (`docs/DEPLOY.md`,
  `docs/HTTPS.md`), or point a host at the LAN relay with `?relay=<lan-ip>:8443`.

## 7. Later: a separate domain

Register the domain, add its `A` record, then either extend the existing block:

```nginx
server_name auto.remi.ba newdomain.example;
```

or clone the block, then `certbot -d newdomain.example`. Nothing in the app changes: the host
derives `wss://<host>/ws` from whatever hostname it is served on.

## 8. Hardening (before wider exposure)

The relay now self-limits (docs/PROTOCOL.md §5.1): a 1 KB transport frame cap, ≤ 64 rooms,
≤ 256 sockets (≤ 16 per IP, proxy-aware via `TRUST_PROXY`), and a 10 s idle-socket eviction.
Remaining, nginx-side:

- Bind the relay to `127.0.0.1` (`BIND=127.0.0.1`; or firewall 8443) so `/ws` is only reachable
  through nginx.
- Optional belt-and-braces: a per-IP connection cap in nginx (`limit_conn_zone` / `limit_conn`) on
  top of the relay's own cap, and `limit_req` on `/ws`.
- `client_max_body_size` can stay tiny (protocol frames are ≤ 1 KB).

## 9. Follow-ups / open items

- [ ] Execute the deploy and verify the steps in §4.5.
- [x] Add `BIND`/loopback support to `relay/src/index.ts` (set `BIND=127.0.0.1` for the VPS).
- [x] Relay-side resource caps (frame size, connections, rooms, idle eviction) — `relay/src/index.ts`.
- [ ] Optional: add gzip/caching to `relay/src/static.ts` for standalone LAN mode.
- [x] Record a decision entry in `docs/DECISIONS.md` (D112).
- [ ] Note the added latency vs LAN: traffic goes phone → VPS → host even when players are
      co-located; pick a VPS region near the players, or keep LAN mode for local play.
