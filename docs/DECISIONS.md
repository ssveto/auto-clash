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

## 2026-10-09 — Plan revision: browser-first + OSM city

- **D013** Target is **browser-first**: the host runs the Godot **web export** in a browser;
  phones join as controllers (couch split-screen, phones send input only). The Compatibility
  renderer is now the primary renderer and native desktop is the dev/fallback target. This
  supersedes the priority half of D004 (the web-renderer requirement of D004 still stands).
- **D014** One HTTPS origin serves everything: the relay serves the controller page at `/`,
  the Godot web build at `/game/`, and the WebSocket at `/ws`. This avoids CORS and mixed
  content (an `https://` page may only open `wss://`). LAN-only for now (mkcert);
  moving to friends outside the LAN later changes only the hosting (tunnel or VPS), not the
  architecture.
- **D015** The web export uses the **non-threaded** template initially to avoid needing
  `Cross-Origin-Opener-Policy`/`Cross-Origin-Embedder-Policy` headers. Revisit threads only
  if the split-screen frame budget demands it.
- **D016** On web, `network_url` is auto-derived from `window.location` (`wss://<host>/ws`)
  so a served build hosts a room with no configuration. Empty `network_url` still means
  local keyboard mode on native.
- **D017** OSM becomes a standalone converter at `tools/osm/` producing `CONTENT_FORMAT.md`
  content, parallel to `tools/nfs/`. The NFS asset pipeline is **deferred** — it does not
  serve the browser-first city goal.
- **D018** City scope is a **small familiar slice of Banja Luka**, flat ground (Y=0), and
  minimal collision: a road ribbon as `col_road*` plus a boundary `col_wall`. Buildings are
  mostly visual; full-city trimesh collision is out of scope.

## 2026-10-09 — Phase 3A: browser export + serving (infrastructure)

- Web export templates (4.7.2, non-threaded) installed; `game/export_presets.cfg` added
  (Compatibility renderer, threads off). `godot --headless --export-release "Web" …` produces
  ~39 MB in `game/export/web/` (git-ignored).
- Relay now serves `/game/` (Godot build) alongside `/` and `/ws`; `.wasm` → `application/wasm`.
  Verified through a live relay: `/game/`, `index.js`, `index.wasm`, `index.pck` all return 200.
- `main.gd` derives `wss://<host>/ws` from `window.location` on web.
- Not yet verified in a real browser (no runtime here): needs a manual host-browser + phone
  check on the LAN.

## Open issues (updated)

- Compatibility-renderer performance with 4 split-screen `SubViewport`s on WebGL2 is unmeasured.
- Browser runtime check of the exported build is still pending (host browser + one phone).

## 2026-10-09 — Phase 2: relay + phone controller

- **D013** Relay `RoomManager` is transport-agnostic (`Connection` interface); `index.ts`
  adapts `ws` sockets and tests use fakes. Routing, validation, rate limiting and reconnect
  live in `relay/src/{room,validation}.ts`. 11 unit tests pass.
- **D014** The relay serves the controller page and `/ws` from one origin. TLS is enabled by
  `TLS_CERT`/`TLS_KEY` (HTTPS + wss); otherwise plain HTTP for desktop dev. See
  `docs/HTTPS.md` for mkcert and phone trust steps. Default port is **8443**.
- **D015** The controller is a standalone static bundle; it duplicates the protocol types
  rather than importing the relay package, mirroring how Godot keeps `net_messages.gd`.
- **D016** Steering is tilt-only (gamma/beta remapped by `screen.orientation.angle`), with a
  calibrate step, deadzone, expo curve and smoothing. Pedals/buttons are multi-touch pointer
  zones. Inputs send on change and at most every ~16 ms; reconnect reuses `resumeToken`.
- **D017** Godot `NetClient` (WebSocketPeer, polled in `_process`) emits typed signals and is
  wired in `main.gd`; `PhoneInputSource` drops stale packets by `t`. Network mode is enabled
  by setting `network_url` on the Main node; otherwise local keyboard mode is used.
- **D018** Verified end-to-end headless: a Godot `NetClient` hosted a room through the real
  relay, a raw `WebSocketPeer` joined and sent input, and the host received it. The relay
  static server was verified with `curl` (200 for `/` and `/dist/main.js`).
