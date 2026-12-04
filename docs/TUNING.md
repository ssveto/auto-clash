# TUNING — live steering & handling sliders

AUTO: Clash ships a **standalone tuning sandbox** (`driving-lab/`) plus **two dev-only slider
panels** for dialling in the driving feel without editing code or rebuilding:

| Tool | Where it runs | What it tunes | Enable with |
|---|---|---|---|
| **Driving Lab** | its own page (desktop; phone can connect) | everything, on a test course + telemetry | `cd driving-lab && npm run dev` |
| **Controller (tilt)** | the phone | how tilt maps to the `steer` command | `?tune=1` (add `&tune=1` if the URL already has params) |
| **Host (car)** | the desktop/browser host | the car's physical handling (steer/brake grip) | `?tune=1` |

All of them **persist to `localStorage`** so a setting survives a reload. Nothing is sent over the
network: the phone tunes how it *builds* `steer`, the host tunes what the car *does* with it. They
stack — a phone input passes through both.

> All of these are **dev tools**. The two `?tune=1` panels only appear when you pass `?tune=1`, and
> normal play (the menu, the HUD, phones) is unaffected.
>
> A self-contained copy of this whole reference lives in **`driving-lab/TUNING.md`** (paths adjusted
> for that folder) so you can read it right next to the Lab.

---

## 0. Driving Lab — the standalone sandbox (recommended)

`driving-lab/` is a self-contained project for finding the best balance between **keyboard**
driving, **analog** steering and **phone tilt**. It reuses the *real* code — the car
(`host/src/physics/*`), its view, the host handling panel and the phone tilt curve
(`controller/src/motion.ts`) — so anything you find here transfers 1:1 to the game.

```sh
cd driving-lab
npm install
npm run dev        # serves http://localhost:8000/ (rebuilds on change)
```

It opens a flat test course (skidpad circle, a braking straight, a cone slalom) with one car, live
**telemetry** (speed, yaw rate, slip angle, lateral g, inputs) and both slider panels open.

**Courses.** A **Course** dropdown in the Lab's panel switches to any real track the game ships
(`host/content/`) — **Circuit de Monaco** is the tightest and the best test of steering/turn-in. The
choice is also a URL param: `?track=monaco` (see the game's `content/manifest.json` for ids). The
car starts on the track's first grid slot and the game's own `loadTrack` supplies the visuals +
collision; switching reloads the page (tuning lives in `localStorage`, so it survives). The Lab dev
server maps `/content/*` to `../host/content/`, so no copy or game change is needed.

**Steer source** (top-left buttons):

| Button | What steers | Use it to tune |
|---|---|---|
| **Keyboard** | WASD/arrows (binary full lock, like real P1) | keyboard feel |
| **Phone** | the real controller over the network | real tilt on a real phone |

**Tuning tilt from the Lab (fast path):** with a phone connected, the Lab's **tilt panel pushes its
values to the phone live** — drag the sliders with the mouse and the phone's steering updates
immediately, no need to open the tune panel on the phone. The **Tune compare** panel makes it an
A/B loop instead of guesswork: **slots A/B/C** hold whole tunes and re-apply with a click or
**1/2/3** (pushed to the phone instantly), **lap timing** off the track's own checkpoint gates
scores a slot on the clock (best lap per slot, per circuit), and a **steering trace** reports a
**twitch** rate (direction changes per second) plus mean |steer| — the fastest read on whether the
deadzone/smoothing/curve are fighting you. Full walkthrough: `driving-lab/INSTRUCTION.md`.

**Driving from the phone:** start the Lab with a relay, then type the join **code** it shows on your
phone's controller (there is no QR). The phone loads the normal controller and its tilt panel.

```sh
# terminal 1: the existing relay (also serves the controller)
scripts/serve.sh --tunnel
# terminal 2: the Lab, pointed at the relay; ?join= is the origin to open on the phone
cd driving-lab && npm run dev
# then open:  http://localhost:8000/?relay=localhost:8443&join=https://<tunnel>.trycloudflare.com
```

`?relay=host:port` makes it host a room; `?join=<origin>` is the origin shown under the room code
(use the Cloudflare tunnel origin so the phone gets HTTPS → tilt works). Without a relay the Lab
still runs in Keyboard + Analog.

`serve.sh` starts the relay with the Lab's dev origin (`http://localhost:8000`) allowlisted —
`/ws` otherwise rejects the Lab's cross-origin handshake. Serving the Lab elsewhere? Start the
relay with `LAB_ORIGINS=http://localhost:<port>`.

**Controls:** WASD/arrows drive, **Space** handbrake, **E** item, **R** reset, **`** toggle the
handling panel.

The Lab's two panels are the *same* panels documented in §1 and §2 below — same knobs, same
`localStorage` keys. Bake final values into `DEFAULT_TILT_TUNING` (`controller/src/motion.ts`) and
`defaultTuning()` (`host/src/physics/vehicle_tuning.ts`).

---

## 1. Controller panel — phone tilt feel

**How to open (on the phone):**

1. Open the controller with the tune flag, e.g.
   `https://<host>:8443/?room=ABCDE&tune=1` (or `https://<host>:8443/?tune=1`).
2. Tap **Enable tilt** → **Calibrate** (hold the phone where you like to hold it).
3. A **Tune** pill appears in the top bar — tap it to open the bottom sheet.
4. Adjust the sliders and watch the **live steer meter** update as you tilt. Close the sheet and
   drive.

Values live in `localStorage` under **`autoclash.tilt-tune`**. `Reset defaults` restores the
baked values. When you land on values you like, bake them into `DEFAULT_TILT_TUNING` in
`controller/src/motion.ts` and run `cd controller && npm run build`.

### Knobs

| Knob | Default | Range | Raise it → | Lower it → |
|---|---|---|---|---|
| **Max tilt (°)** | `30` | 15–60 | You must tilt *further* to reach full input — **calmer, easier to hold a line** | Full input arrives with a small tilt — **twitchy, very sensitive** |
| **Max steer** | `0.9` | 0.3–1.0 | Full tilt commands *more* of the car's steering lock — **sharper, more turn** | Tilt can never ask for full lock — **gentle ceiling, harder to overdo** |
| **Deadzone** | `0.04` | 0–0.15 | Small tilts near centre are ignored — **steadier on a straight, less jitter** | Even tiny tilts steer — **very responsive but nervous** |
| **Response** | `9` | 2–20 | The output chases your tilt faster — **snappier, but twitchier** | Slower low-pass — **smooth and calm, a touch of lag** |
| **Curve** | `1.5` | 1.0–2.5 | `1.0` is linear; higher makes *small* tilts produce *very* little steering and only big tilts bite — **soft centre, progressive, the main anti-twitch lever** | Toward linear/aggressive at small tilts |

**Reading the pipeline:** tilt (deg, zeroed by Calibrate) → divided by `Max tilt` → deadzone →
`pow(|v|, Curve)` → × `Max steer` → low-pass with `Response` → the `steer` sent to the host.

**Suggested starting points**
- *"Overdoes it, hard to control"*: Max tilt `40–45`, Max steer `0.7`, Curve `2.0`, Response `6`.
- *"Too slow to react"*: lower Max tilt (`22–25`) and/or raise Response (`12–16`).

---

## 2. Host panel — car handling

**How to open (in the browser):**

1. Load the host with the tune flag, e.g.
   `https://<host>:8443/game/?start=1&local=1&tune=1`.
   (Any `/game/` URL works — `?tune=1` is enough. Without `?start=1` you go through the menu as
   usual.)
2. A **Tune** pill appears bottom-left. Click it, or press the **`` ` ``** (backquote/tilde) key,
   to open the sheet.
3. Drag a slider — the change applies **live, on the next physics step**, to **every car**
   (players, AI rivals and police). No restart needed.
4. `Reset defaults` restores the baked values; `Copy values` copies the current set (`key=value …`)
   so you can paste it to bake in later.

Values live in `localStorage` under **`autoclash.handling-tune`**. Bake chosen values into
`defaultTuning()` in `host/src/physics/vehicle_tuning.ts` and run `cd host && npm run build`.

> **Scope:** these are *host-side physics*, so they affect **keyboard, gamepad, phone and AI
> equally**. AI *planning* (braking points) uses its own `ai_driver.ts` config, so a big
> `maxLateralG` change can make AI corner more conservatively than the car can.

### Knobs

| Knob | Default | Range | Raise it → | Lower it → |
|---|---|---|---|---|
| **Brake yaw cut** | `0.15` | 0–0.40 | Braking suppresses the turn rate more — **stays planted/understeers when you brake into a corner** | Braking stops costing you cornering — **brake-to-steer bites hard** (`0` = no penalty at all) |
| **Steer response** | `16` | 4–24 | The steering angle reaches your input faster — **snappier turn-in** | Steering builds slowly — **lazy, smooth, less instant** |
| **Steer min (°)** | `8` | 3–16 | More steering authority at high speed (sets the floor under the speed-scaled lock) — **high-speed corners respond** | Less lock at speed — **stable/easy on fast straights, slow to turn** |
| **Steer max (°)** | `32` | 20–45 | More low-speed lock — **tighter hairpins, twitchy at low speed** | Less low-speed lock — **calm at parking speeds, wider turns** |
| **Max lateral G** | `1.9` | 1.4–2.4 | The car is allowed to corner harder (raises both the steering lock and the yaw-rate cap) — **more grip-limited turn-in** | Grippier-feeling but the car plows earlier — **safe, understeery** |
| **Steer friction reserve** | `0.40` | 0–0.60 | Brake/engine force is held back more while steering — **less braking mid-corner, more lateral grip** | Brakes bite harder while turning — **stronger trail-braking, easier to overload the tyres** |
| **Yaw damping** | `550` | 200–2200 | Rotation is damped more — **settles fast, very stable, less lively** | The car rotates freely — **lively, quicker to change direction, more spin-prone** |
| **Tyre grip** | `1.9` | 1.2–2.6 | More mechanical grip front **and** rear — **more cornering + braking, but rollover risk** (see D093) | Slippery — **slides easily, good for drifting, slower** |
| **Brake force (N)** | `24000` | 12000–36000 | Shorter stopping distances | Longer stops, more coasting |

**How they combine for "steering while braking":** the nose can't rotate faster than
`Max lateral G · g / v`, and **Brake yaw cut** lowers that ceiling while the brake is held. So the
responsiveness you feel when you brake-and-turn is mainly **Brake yaw cut** (brake-specific) and
**Max lateral G** (overall), with **Steer response** setting how fast the turn-in arrives and
**Steer min/max** setting how much angle you can ask for.

**Suggested starting points**
- *"Brake-to-steer should react more"*: Brake yaw cut `0–0.1`, Steer response `18–22`, Steer min
  `10–12`.
- *"Too darty / spins when I brake"*: Brake yaw cut `0.2–0.3`, Yaw damping `800–1100`, Tyre grip
  back to `1.9`.

---

## 3. Baking values in (making them permanent)

The sliders are for finding values; the code holds the defaults.

- **Phone:** edit `DEFAULT_TILT_TUNING` in `controller/src/motion.ts`, then
  `cd controller && npm run build`.
- **Host:** edit `defaultTuning()` in `host/src/physics/vehicle_tuning.ts`, then
  `cd host && npm run build`. Keep the values sane — several are covered by regression tests in
  `host/test/dynamics.test.ts` (e.g. braking distance, "still steers while braking", "braking into
  a turn stays planted"). Run `cd host && npm test` after changing them.

To clear a saved tune without touching code, run this in the browser console and reload:
`localStorage.removeItem("autoclash.handling-tune")` (host) or
`localStorage.removeItem("autoclash.tilt-tune")` (phone).

---

## 4. Where the values are defined (quick index)

| Value | File | Symbol |
|---|---|---|
| Driving Lab entry | `driving-lab/src/main.ts` | `main()` |
| Driving Lab tuning aids (slots, laps, trace) | `driving-lab/src/compare_panel.ts` | `TuneComparePanel` |
| Driving Lab build (dedupes three/rapier) | `driving-lab/scripts/build.mjs` | `dedupeHostDeps` |
| Driving Lab dev server (serves `host/content`) | `driving-lab/scripts/build.mjs` | `serveLab` |
| Track loading (`?track=`) | `host/src/content/track_loader.ts` | `loadTrack` |
| Phone tilt knobs | `controller/src/motion.ts` | `DEFAULT_TILT_TUNING` |
| Phone panel ranges | `controller/src/tune.ts` | `SLIDERS` |
| Host handling knobs | `host/src/physics/vehicle_tuning.ts` | `defaultTuning()` |
| Host panel ranges | `host/src/ui/handling_tune.ts` | `KNOBS` |
| Steering lock + response | `host/src/physics/vehicle.ts` | `updateSteering()` |
| Braking yaw cap | `host/src/physics/vehicle.ts` | `applyYawGripLimit()` |
| Tyre friction circle | `host/src/physics/tyre.ts` | `clampLongitudinal()` |
