# Deploying the browser build (LAN)

The primary target is **browser-first**: the host runs the **three.js + Rapier** app in a
browser and phones join as controllers. Everything is served from one HTTPS origin by the
relay, which avoids CORS and mixed content (an `https://` page may only open `wss://`).

```
Host PC browser ── https://<lan-ip>:8443/game/          (three.js host)
Phones          ── https://<lan-ip>:8443/?room=CODE     (controller page)
Both            ── wss://<lan-ip>:8443/ws
```

The archived Godot web export (fallback/reference) is served at `/godot/` — see §5.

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
| `/godot/` | archived Godot web export | `GAME_ROOT` (default `game/export/web`) |
| `/ws` | WebSocket endpoint (host + phones) | — |

## 3. Verify

1. Host: `https://<lan-ip>:8443/game/` loads, shows a room code.
2. Phone: `https://<lan-ip>:8443/?room=CODE`, tap **Enable tilt**, join.
3. Tilt the phone; the car on the host screen steers.

## 4. Notes

- The three.js host bundle includes Rapier's wasm inline (`@dimforge/rapier3d-compat`), so no
  extra `.wasm` request is needed.
- WebGL2 is the floor; WebGPU is a future progressive enhancement, not a requirement.
- Movement outside the LAN later needs a public TLS endpoint (tunnel or VPS). The same-origin
  design is unchanged; only how the relay is exposed changes.

## 5. Godot fallback (archived)

Only needed to run the old Godot web build for comparison. It requires web export templates
matching the engine exactly (`4.7.2.stable`):

```sh
mkdir -p ~/.local/share/godot/export_templates/4.7.2.stable
unzip -j Godot_v4.7.2-stable_export_templates.tpz \
  'templates/web_*' -d ~/.local/share/godot/export_templates/4.7.2.stable

cd game
godot --headless --import
godot --headless --export-release "Web" export/web/index.html
```

Output lands in `game/export/web/` (git-ignored) and is served at `/godot/`. The Web preset
uses the **Compatibility** renderer and starts single-threaded, so no COOP/COEP headers are
required. If threads are enabled later, the relay must send
`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` or
the build will not start.
