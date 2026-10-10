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

> `serve.sh` stays running. Leave this terminal open.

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
| `?join=https://…` | makes the on-screen QR/link point at the **tunnel** (so the phone can reach it) |
| `&source=phone` | starts with the Phone steer source selected (optional) |

A **join card** appears at the top-centre with a room code and a QR code.

## 4. Join from the phone

Scan the QR (or open the link it shows). The phone opens the normal controller
(`https://<tunnel>/?room=CODE&tune=1`):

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

---

## Notes

- **Two ways to tune tilt:** the Lab panel (fast, mouse) *or* the phone's own panel
  (tap **Tune** on the phone). Both edit the same five knobs; the Lab simply pushes them over the
  network. The Lab is the faster path.
- **Persisting:** the phone's tilt values persist on the phone only when you move the *phone's* own
  sliders. Lab pushes apply for the session. To make a tune permanent, bake it into
  `DEFAULT_TILT_TUNING` in `../controller/src/motion.ts` (see `TUNING.md`).
- **The Lab's tilt sliders are independent per browser.** The Lab keeps its own copy in
  `localStorage` (`autoclash.tilt-tune` on the Lab origin); the phone keeps its own. The network
  push is what keeps them in sync while connected.

## Troubleshooting

| Symptom | Fix |
|---|---|
| No join card / "relay: reconnecting" | the relay isn't up, or `?relay=` is wrong; check terminal 1 |
| Phone can't open the QR link | you forgot `?join=` — the QR pointed at `localhost` |
| Tilt does nothing on the phone | must be `https` (tunnel/LAN) and you tapped **Enable tilt** (iOS needs that tap) |
| Lab says "source phone (waiting)" | the phone hasn't joined; check the room code matches |
| Sliders move but the car doesn't steer | tap **Enable tilt** and **Calibrate** on the phone |

## No phone? Skip the tunnel

Use **Keyboard** as the steer source — the Lab runs fine on its own. (The old mouse-analog steering
was removed; the Lab's tilt panel is now for pushing values to a real phone.)
