# Driving Lab

A standalone tuning sandbox for AUTO: Clash. It builds and runs on its own, but **imports the real
code** — the car (`../host/src/physics/*`), its view, the host handling-slider panel and the phone's
tilt curve (`../controller/src/motion.ts`) — so any value you find here transfers 1:1 to the game.

It gives you a flat test course (skidpad circle, braking straight, cone slalom), one car, live
**telemetry** (speed, yaw rate, slip angle, lateral g, inputs) and both slider panels, with three
steer sources to compare:

| Steer source | What steers |
|---|---|
| **Keyboard** | WASD/arrows (binary full lock, like real P1) |
| **Analog (mouse)** | mouse X fed through the *real* phone tilt curve |
| **Phone** | the real controller over the network (hosts a room, shows a join QR) |

See **`TUNING.md`** in this folder for what every slider does and how changing it affects driving
(a self-contained copy of `../docs/TUNING.md`).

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
| Mouse | steer in Analog mode |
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

## Note on the build

The Lab has its own `three` / `@dimforge/rapier3d-compat` (for typechecking), but `scripts/build.mjs`
resolves those from `../host/node_modules` so only **one** instance of each is bundled — otherwise
you get two Rapier wasm instances and the host's stays uninitialised.

## URL params

| Param | Meaning |
|---|---|
| `?source=keyboard\|analog\|phone` | initial steer source (default `keyboard`) |
| `?relay=host:port` | relay to host a room on, for Phone mode |
| `?join=https://origin` | public origin the join QR points at (e.g. a Cloudflare tunnel) |
| `?room=CODE` | informational; shown on the join card |
