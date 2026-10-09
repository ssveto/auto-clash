# Deploying the browser build (LAN)

The primary target is **browser-first**: the host runs the Godot **web export** in a browser
and phones join as controllers. Everything is served from one HTTPS origin by the relay, which
avoids CORS and mixed content (an `https://` page may only open `wss://`).

```
Host PC browser ── https://<lan-ip>:8443/game/          (Godot web export)
Phones          ── https://<lan-ip>:8443/?room=CODE     (controller page)
Both            ── wss://<lan-ip>:8443/ws
```

## 1. Web export templates

The export needs templates that match the engine exactly (`4.7.2.stable`). They are **not**
installed by default. Download the `.tpz` for your Godot version from the official release
page and extract the `web_*` entries into the versioned folder:

```sh
mkdir -p ~/.local/share/godot/export_templates/4.7.2.stable
unzip -j Godot_v4.7.2-stable_export_templates.tpz \
  'templates/web_*' -d ~/.local/share/godot/export_templates/4.7.2.stable
```

Only the non-threaded `web` templates are needed (see D015). Verify the folder now contains
`web_release.zip` and `web_debug.zip`.

## 2. Build the export

```sh
cd game
godot --headless --import                                    # rescan class_name cache
godot --headless --export-release "Web" export/web/index.html
```

Output lands in `game/export/web/` (git-ignored). The Web preset in `game/export_presets.cfg`
uses the **Compatibility** renderer.

To run a local, unsaved smoke build without the relay:

```sh
cd game/export/web && python3 -m http.server 8000
# open http://localhost:8000/ — the page auto-detects no server and stays in local mode
```

## 3. Serve everything from the relay

```sh
cd relay && npm install && npm run build
TLS_CERT=./192.168.1.20+3.pem TLS_KEY=./192.168.1.20+3-key.pem PORT=8443 npm start
```

Generate the certificate as in [`docs/HTTPS.md`](HTTPS.md), and **install the mkcert CA on
the host machine too**, not only the phones — the host browser also loads the page over HTTPS.

The relay serves three things from one origin:

| Path | Content |
|---|---|
| `/` | controller page (phones) |
| `/game/` | Godot web build (host) |
| `/ws` | WebSocket endpoint (host + phones) |

Set `GAME_ROOT` to override the game build directory (default `game/export/web`).

## 4. Verify

1. Host: `https://<lan-ip>:8443/game/` loads with a progress bar, then shows a room code.
2. Phone: `https://<lan-ip>:8443/?room=CODE`, tap **Enable tilt**, join.
3. Tilt the phone; the car on the host screen steers.

## Notes

- Web builds start **single-threaded**, so no `Cross-Origin-Opener-Policy` /
  `Cross-Origin-Embedder-Policy` headers are required. If threads are enabled later, the relay
  must send both (`same-origin` / `require-corp`) or the build will not start.
- `.wasm` is served as `application/wasm` by `relay/src/static.ts`.
- Movement outside the LAN later needs a public TLS endpoint (tunnel or VPS). The same-origin
  design is unchanged; only how the relay is exposed changes.
