# Driving Lab — value reference

Everything the Driving Lab's sliders change, and how raising or lowering each value affects the
car. This is a self-contained copy of `../docs/TUNING.md` (the repo source of truth) with paths
adjusted for this folder — so you can read it right here while you tune.

The Lab embeds **two slider panels**, both live (a change applies on the next physics step, no
restart):

| Panel | Side | What it tunes | Values shown below |
|---|---|---|---|
| **Handling** | bottom-left (or `` ` ``) | the car's physical steering/braking | §2 |
| **Tilt** | top-right | how tilt/mouse maps to the `steer` command | §1 |

Both **persist to `localStorage`** (`autoclash.handling-tune`, `autoclash.tilt-tune`), the same keys
the game uses — so a tune you find here carries over to the real game on the same browser.

---

## Courses — tune on a real track

The Lab's **Course** dropdown (top-left) switches from the flat test course to any track the game
ships (`../host/content/`, built by `../tools/osm`). **Circuit de Monaco** is the tightest circuit
and the best place to feel steering/turn-in and braking-point changes. The pick is also a URL param:

```
http://localhost:8000/?track=monaco
```

The car starts on the track's first grid slot with the real road/kerb/wall collision loaded by the
game's `loadTrack`; switching reloads the page (your sliders survive). If no tracks are built, the
dropdown only shows the flat course. On a flat, short test course you're measuring the car in
isolation; Monaco shows how those numbers behave on real corners — use both.

---

## 1. Tilt panel — how tilt becomes `steer`

This is the phone's tilt curve (`../controller/src/motion.ts`). In the Lab you tune it with the
mouse, and the values are **pushed live to the connected phone** (see `INSTRUCTION.md`) — it is the
exact code the phone runs, so tuning it here tunes the phone.

**The pipeline:** tilt (degrees, zeroed by Calibrate) → divided by **Max tilt** → **Deadzone** →
`pow(|v|, Curve)` → × **Max steer** → low-pass smoothing with **Response** → the `steer` value sent
to the car.

| Knob | Default | Range | Raise it → | Lower it → |
|---|---|---|---|---|
| **Max tilt (°)** | `30` | 15–60 | You must tilt *further* to reach full input — **calmer, easier to hold a line** | Full input arrives with a small tilt — **twitchy, very sensitive** |
| **Max steer** | `0.9` | 0.3–1.0 | Full tilt commands *more* of the car's steering lock — **sharper, more turn** | Tilt can never ask for full lock — **gentle ceiling, harder to overdo** |
| **Deadzone** | `0.04` | 0–0.15 | Small tilts near centre are ignored — **steadier on a straight, less jitter** | Even tiny tilts steer — **very responsive but nervous** |
| **Response** | `9` | 2–20 | The output chases your tilt faster — **snappier, but twitchier** | Slower low-pass — **smooth and calm, a touch of lag** |
| **Curve** | `1.5` | 1.0–2.5 | `1.0` is linear; higher makes *small* tilts produce *very* little steering and only big tilts bite — **soft centre, progressive, the main anti-twitch lever** | Toward linear/aggressive at small tilts |

**Suggested starting points**
- *"Overdoes it, hard to control"*: Max tilt `40–45`, Max steer `0.7`, Curve `2.0`, Response `6`.
- *"Too slow to react"*: lower Max tilt (`22–25`) and/or raise Response (`12–16`).

**Bake it in:** `DEFAULT_TILT_TUNING` in `../controller/src/motion.ts`, then
`cd ../controller && npm run build`.

---

## 2. Handling panel — the car's physics

These are the car's real handling numbers (`../host/src/physics/vehicle_tuning.ts`). They affect
**every** input (keyboard, gamepad, phone, AI) because they're the vehicle itself, not the input.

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
- *"Brake-to-steer should react more"*: Brake yaw cut `0–0.1`, Steer response `18–22`, Steer min `10–12`.
- *"Too darty / spins when I brake"*: Brake yaw cut `0.2–0.3`, Yaw damping `800–1100`, Tyre grip `1.9`.

**Bake it in:** `defaultTuning()` in `../host/src/physics/vehicle_tuning.ts`, then
`cd ../host && npm run build`. Several values are covered by regression tests in
`../host/test/dynamics.test.ts` (braking distance, "still steers while braking", "braking into a
turn stays planted") — run `cd ../host && npm test` after changing them.

---

## 3. Reading the Lab's telemetry

The top-left readout is your measuring stick — watch it while you drag sliders:

| Line | Meaning | What to look for |
|---|---|---|
| **speed** | km/h | pace through a corner |
| **yaw** | rad/s, sign = turn direction | brake+turn responsiveness; the dynamics tests use ~`0.5 rad/s` as the "still steers while braking" floor |
| **slip** | ° between nose and travel | how planted vs how slidey; the "braking into a turn" test wants `< 12°` |
| **lat g** | lateral acceleration | how much cornering grip you're using (≈ `Max lateral G` when at the limit) |
| **steer / throttle / brake** | the live input the car is receiving | confirm your source is doing what you think |
| **wheels** | grounded count /4 | the car shouldn't lift under braking/turn (tests want `>= 3`) |

**A good brake-to-steer test:** drive to ~100 km/h down the straight, then hold brake + full steer
into the skidpad. Watch **yaw** (want it clearly above ~0.5 rad/s) and **slip** (want it low but
nonzero — planted, not plowing).

---

## 4. Where every value is defined (quick index)

| Value | File | Symbol |
|---|---|---|
| Lab entry / steer-source switch | `src/main.ts` | `main()` |
| Lab build (dedupes three/rapier) | `scripts/build.mjs` | `dedupeHostDeps` |
| Lab dev server (serves `host/content`) | `scripts/build.mjs` | `serveLab` |
| Track loading (`?track=`) | `../host/src/content/track_loader.ts` | `loadTrack` |
| Phone tilt knobs | `../controller/src/motion.ts` | `DEFAULT_TILT_TUNING` |
| Phone tilt panel ranges | `../controller/src/tune.ts` | `SLIDERS` |
| Host handling knobs | `../host/src/physics/vehicle_tuning.ts` | `defaultTuning()` |
| Host handling panel ranges | `../host/src/ui/handling_tune.ts` | `KNOBS` |
| Steering lock + response | `../host/src/physics/vehicle.ts` | `updateSteering()` |
| Braking yaw cap | `../host/src/physics/vehicle.ts` | `applyYawGripLimit()` |
| Tyre friction circle | `../host/src/physics/tyre.ts` | `clampLongitudinal()` |

---

## 5. Clearing a saved tune

In the browser console, then reload:

```js
localStorage.removeItem("autoclash.handling-tune"); // handling panel
localStorage.removeItem("autoclash.tilt-tune");     // tilt panel
```
