# Driving Lab

A standalone tuning sandbox for AUTO: Clash. It builds and runs on its own, but **imports the real
code** — the car (`../host/src/physics/*`), its view, the host handling-slider panel and the phone's
tilt curve (`../controller/src/motion.ts`) — so any value you find here transfers 1:1 to the game.

It gives you a flat test course (skidpad circle, braking straight, cone slalom), one car, live
**telemetry** (speed, yaw rate, slip angle, lateral g, inputs) and both slider panels, with two
steer sources:

| Steer source | What steers |
|---|---|
| **Keyboard** | WASD/arrows (binary full lock, like real P1) |
| **Phone** | the real controller over the network (hosts a room, shows a join QR) |

The **Phone** source is also how you tune tilt fast: the Lab's tilt panel pushes its values to the
connected phone **live**, so you drag sliders with the mouse and the phone's steering changes
instantly. See **`INSTRUCTION.md`** for the step-by-step phone setup.

See **`TUNING.md`** in this folder for what every slider does and how changing it affects driving
(a self-contained copy of `../docs/TUNING.md`).

## Courses

A **Course** dropdown in the top-left panel switches between the flat test course and any real
track the game ships (`host/content/`, built by `tools/osm`). Pick one to drive the actual circuit —
**Circuit de Monaco** is the sharpest test of steering and turn-in. The value you set is carried in
the URL as `?track=<id>`, so you can also deep-link it:

```
http://localhost:8000/?track=monaco          # Circuit de Monaco
http://localhost:8000/?track=brands_hatch    # any id from content/manifest.json
```

The car starts on the track's first grid slot (its `spawnPoints[0]`), with the track's collision
mesh (road, kerbs, walls, buildings) loaded by the game's own `loadTrack`. Switching courses reloads
the page; the tuning values live in `localStorage`, so they survive. If a track has no
`content/manifest.json` (nothing built yet), the dropdown just shows the flat course.

The Lab's dev server maps `/content/*` to `../host/content/`, which is what makes this work without
touching the game or copying files.

## Run

```sh
cd driving-lab
npm install
npm run dev          # http://localhost:8000/  (rebuilds on change)
```

Other scripts: `npm run build` (one-shot → `dist/main.js`), `npm run watch`, `npm run typecheck`.

## Controls

| Key | Action |
|---|---|
| WASD / arrows | drive (Space = handbrake, E = item) |
| R | reset the car |
| `` ` `` | toggle the handling panel |

## Driving from a phone

The Lab hosts a room on the existing relay and shows a QR. Start the relay first (it also serves the
controller), then open the Lab with `?relay=` and (for the QR) `?join=` set to the public origin:

```sh
scripts/serve.sh --tunnel                                  # terminal 1 (relay + Cloudflare tunnel)
cd driving-lab && npm run dev                              # terminal 2
# open: http://localhost:8000/?relay=localhost:8443&join=https://<tunnel>.trycloudflare.com
```

The phone loads the normal controller (`?room=CODE&tune=1`) and drives the Lab car; toggle **Phone**
as the steer source. Use the tunnel origin for `?join=` so the phone gets HTTPS (needed for tilt).
While connected, the Lab's **tilt panel pushes its values to the phone live** — tune with the mouse
on the desktop and the phone responds immediately. Full walkthrough: **`INSTRUCTION.md`**.

## Note on the build

The Lab has its own `three` / `@dimforge/rapier3d-compat` (for typechecking), but `scripts/build.mjs`
resolves those from `../host/node_modules` so only **one** instance of each is bundled — otherwise
you get two Rapier wasm instances and the host's stays uninitialised.

## URL params

| Param | Meaning |
|---|---|
| `?source=keyboard\|phone` | initial steer source (default `keyboard`) |
| `?track=<id>` | load a real track (e.g. `monaco`) instead of the flat test course |
| `?relay=host:port` | relay to host a room on, for Phone mode |
| `?join=https://origin` | public origin the join QR points at (e.g. a Cloudflare tunnel) |
| `?room=CODE` | informational; shown on the join card |
