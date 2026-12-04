# Connecting your phone to the Driving Lab

Use this to drive the Lab with a real phone and tune the tilt **live from the Lab** — you drag the
tilt sliders on the desktop with the mouse, and the phone's tilt curve updates instantly. No need to
open the tune panel on the phone.

---

## 1. Start the relay (+ tunnel) — terminal 1

The phone connects through the existing relay, which also serves the controller. The Cloudflare
tunnel gives the phone HTTPS, which tilt needs.

```sh
scripts/serve.sh --tunnel
```

Copy the **tunnel origin** it prints, e.g. `https://something-random.trycloudflare.com`
(the line that says `phones: https://…/?room=CODE`).

> `serve.sh` stays running. Leave this terminal open. It allowlists the Lab's dev origin
> (`http://localhost:8000`) for the relay, which a cross-origin `/ws` handshake needs.

## 2. Start the Lab — terminal 2

```sh
cd driving-lab
npm install     # first time only
npm run dev     # serves http://localhost:8000/
```

## 3. Open the Lab pointed at the relay

Open this URL in your desktop browser (fill in your tunnel origin from step 1):

```
http://localhost:8000/?relay=localhost:8443&join=https://something-random.trycloudflare.com&source=phone
```

| Param | Why |
|---|---|
| `?relay=localhost:8443` | the Lab hosts a room on the relay |
| `?join=https://…` | the origin shown under the room code — where the phone should go (the tunnel origin) |
| `&source=phone` | starts with the Phone steer source selected (optional) |
| `&track=<id>` | load a real circuit (needed for lap timing) |

> Serving the Lab on a different port? Restart `serve.sh` with
> `LAB_ORIGINS=http://localhost:<port>` so the relay accepts that origin.

A **join card** appears at the top-centre with the room **code** (and a **Copy code** button) plus
the origin to open on the phone. There is no QR code — type the five characters on the phone.

## 4. Join from the phone

Open the origin shown under the code (e.g. `https://<tunnel>/`), enter your name and the room
**code**, then tap **Connect**. The phone opens the normal controller with its tune panel
available:

1. Tap **Enable tilt** → **Calibrate** (hold the phone how you'd drive).
2. That's it — you do **not** need to open the phone's tune panel.

## 5. Tune the tilt from the Lab

1. In the Lab, make sure **Steer source → Phone** is highlighted (top-left).
2. Open the **Tilt sliders** panel (top-right, or the "Tilt sliders" button).
3. Drag a slider with the mouse. The value is sent to the phone **immediately** (about 10×/second)
   and applied to its tilt curve on the fly — the phone's steering changes as you tilt, live.
4. Drive with the phone and watch the Lab's telemetry (speed / yaw / slip / lat g) to judge it.

When a phone connects, the Lab pushes its current tilt values to the phone right away, so they start
in sync.

## 6. Find the right values — the fast loop

The **Tune compare** panel (bottom-right) is built for A/B testing a tune instead of guessing:

1. **Save a baseline.** Set a tune you like (or leave the defaults) and click **save → A**.
2. **Save a variant.** Change one knob, then **save → B**.
3. **Flip between them while driving.** Click **A** / **B** / **C**, or press **1** / **2** / **3**.
   The whole tune is pushed to the phone instantly, including past the normal drag throttle. Flip
   mid-corner and the difference is obvious; the sliders and the phone both follow.
4. **Score it on the clock.** On a real circuit (`&track=…`) the panel shows the current lap, the
   last lap and the best lap. Each **slot** keeps its own best lap for that circuit
   (`localStorage`), so "B is 0.4 s faster around Monaco" replaces "B feels better".
5. **Watch the steering trace.** The green line is the last 10 s of steering; under it,
   **twitch** = direction changes per second (over the last 5 s) and **mean |steer|**. High twitch
   means the deadzone/smoothing are too aggressive (you are sawing at it); a large mean |steer|
   with a slow lap usually means max tilt is too big to reach the useful range.

Moving any slider clears the slot highlight — the tune is now "custom" — so a slot always means
exactly what you saved. **Copy** puts the five values on the clipboard to bake into
`DEFAULT_TILT_TUNING`; **Defaults** restores the built-in tune.

---

## Notes

- **Two ways to tune tilt:** the Lab panel (fast, mouse) *or* the phone's own panel
  (tap **Tune** on the phone). Both edit the same five knobs; the Lab simply pushes them over the
  network. The Lab is the faster path.
- **Persisting:** the phone's tilt values persist on the phone only when you move the *phone's* own
  sliders. Lab pushes apply for the session. To make a tune permanent, bake it into
  `DEFAULT_TILT_TUNING` in `../controller/src/motion.ts` (see `TUNING.md`).
- **The Lab's tilt sliders are independent per browser.** The Lab keeps its own copy in
  `localStorage` (`autoclash.tilt-tune` on the Lab origin) and restores it on load — so a tune
  survives a course switch, which reloads the page. The phone keeps its own copy. The network push
  is what keeps them in sync while connected.

## Troubleshooting

| Symptom | Fix |
|---|---|
| No join card at all | the Lab was opened without `?relay=`; reopen with `?relay=localhost:8443` — the card appears immediately and shows the relay state |
| "relay: connecting…" then "reconnecting in …" / "cannot reach" | terminal 1 isn't up, `?relay=` is wrong, or the relay predates the Lab-origin allowlist — restart `scripts/serve.sh` |
| "this page is only reachable here" | add `&join=<tunnel origin>` from terminal 1 so the phone knows where to go |
| Phone can't open the origin under the code | it points at `localhost` (or a LAN IP the phone can't route); use the tunnel origin |
| Tilt does nothing on the phone | must be `https` (tunnel/LAN) and you tapped **Enable tilt** (iOS needs that tap) |
| Lab says "source phone (waiting)" | the phone hasn't joined; check the room code matches |
| Sliders move but the car doesn't steer | tap **Enable tilt** and **Calibrate** on the phone |
| Lap line says "pick a real track" | the flat test course has no checkpoints; add `&track=monaco` (or pick a Course) |
| Slots A/B/C stay greyed out | click **save → A** first — an empty slot has nothing to apply |

## No phone? Skip the tunnel

Use **Keyboard** as the steer source — the Lab runs fine on its own. (The old mouse-analog steering
was removed; the Lab's tilt panel is now for pushing values to a real phone.)
