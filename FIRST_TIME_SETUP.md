# First-time setup (Ubuntu, TV PC)

Get AUTO: Clash running on a fresh Ubuntu machine with two phones as controllers.
Copy-paste the commands in order. Everything is served from one origin by the relay:
`/` = phone controller, `/game/` = TV host, `/ws` = WebSocket.

---

## 0. What you need

- Ubuntu 24.04 or newer, on the same Wi-Fi as the phones.
- Node.js **20+** (Ubuntu's apt `nodejs` is 18 — too old, see §2).
- The project files, either a **local copy over USB** (§1A, recommended) or the **GitHub zip**
  (§1B).
- Two phones (iOS or Android) with a browser.

## 1. Get the files onto the TV PC

You only need one of these two paths. Option A is faster and already includes every track.

### Option A — copy the folder from your other PC (USB, recommended)

Copy the whole `auto-clash` folder to a USB stick, then on the TV PC:

```sh
cp -a /media/$USER/<stick>/auto-clash ~/auto-clash
cd ~/auto-clash
```

Check: `ls host relay controller scripts/serve.sh` and `ls host/content/manifest.json` exist.

> `node_modules/` was deliberately left out, so no platform-specific binaries travel; the
> dependencies are installed on the TV PC in §4. Because the tracks come along too, **skip §3**.

### Option B — download the GitHub zip

```sh
mkdir -p ~/auto-clash
unzip ~/Downloads/auto-clash-main.zip -d ~/auto-clash
# the archive unpacks into auto-clash-main/ — flatten it so host/ and relay/ are siblings:
mv ~/auto-clash/auto-clash-main/* ~/auto-clash/ && rmdir ~/auto-clash/auto-clash-main
cd ~/auto-clash
```

Check: `ls host relay controller scripts/serve.sh` exists.

> A GitHub zip has **no `node_modules/`, no `.git/` and no `host/content/`**. Dependencies are
> installed in §4; **the tracks must be copied separately in §3**.

## 2. Install Node 20+

```sh
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v    # must print v20.x or newer (v22 is fine)
npm -v
```

No compiler toolchain is needed: `ws` is pure JS, esbuild ships a prebuilt binary, and Rapier's
wasm is inlined.

## 3. Copy the track content (**Option B only** — skip if you used §1A)

`host/content/` is **git-ignored**, so it is not in the GitHub zip. Without it the menu only
offers the arena. It is ~61 MB across 15 tracks. From the machine that already has them:

```sh
# run on the source machine (adjust user/host):
scp -r ~/GitHub/auto-clash/host/content tvpc:~/auto-clash/host/
```

or copy the `host/content` folder over a USB stick, or pack just that folder into the zip.

Check on the TV PC:

```sh
ls ~/auto-clash/host/content/manifest.json     # must exist
ls ~/auto-clash/host/content | head            # track folders, e.g. imola, macau, linas
```

`manifest.json` ships inside `content/`, so the menu picks the tracks up automatically. Only if
you add/remove tracks by hand:

```sh
cd ~/auto-clash/tools/osm && python3 -m osmconv manifest --dir ../../host/content
```

## 4. Install dependencies (once)

`scripts/serve.sh` builds but does **not** install. Run:

```sh
cd ~/auto-clash
for d in host controller relay; do
  (cd "$d" && npm ci) || exit 1
done
```

`npm ci` uses the committed `package-lock.json` and is faster/reproducible than `npm install`.

## 5. Start the game

Two TLS modes. Start with **LAN** (lowest latency); switch to **tunnel** if a phone refuses
the certificate.

### Option A — LAN with a local certificate (recommended for two phones on the same Wi-Fi)

```sh
sudo apt install -y mkcert libnss3-tools
mkcert -install                    # trusts the CA in this machine's browsers
scripts/serve.sh --lan
```

If the archive lost the executable bit, run `bash scripts/serve.sh --lan` (or `chmod +x
scripts/serve.sh scripts/dev.sh`).

It builds all three packages, makes a cert for `localhost` + this PC's LAN IP, starts the relay
on `:8443`, and opens the host on the TV at
`https://localhost:8443/game/?join=https://<lan-ip>:8443`.

**Each phone must trust the mkcert CA** (iOS: install the profile, then Settings → General →
About → Certificate Trust Settings → enable it; Android: install as a CA certificate — Chrome
Android may still reject it, in which case use Option B). While the relay runs, the CA is also
downloadable at `https://<lan-ip>:8443/dist/rootCA.crt`.

### Option B — Cloudflare tunnel (no CA install, works with Android)

```sh
scripts/serve.sh --tunnel          # the default if you omit the flag
```

It auto-downloads a checksum-pinned `cloudflared` on first run and prints a
`https://<random>.trycloudflare.com` origin. Phones open/scan that URL. Requires internet and
adds latency. **The URL is public and the relay has no authentication** — treat it as a secret
and stop the script when you're done.

### Start/stop

- Ctrl-C in that terminal stops everything.
- Restart later with the same command — no rebuild needed, but `serve.sh` rebuilds anyway
  (it's quick).
- No phones at all? Run the stack, then open `https://localhost:8443/game/?local=1` and drive
  with the keyboard (P1 WASD + Space handbrake, P2 arrows + `.`/`/`).

## 6. Join the two phones

1. On the host screen, the lobby shows a **QR code** (and a room code).
2. Phone 1 scans it, taps **Enable tilt** (iOS only shows its motion-permission prompt after
   that tap), then **Join**. Phone 2 does the same.
3. When both are on the roster, start from the phones' ready-up, or press the host's **Start
   now** button.

Anything missing on the host menu (no circuits) means the content didn't come along (§1A or §3).

## 7. Optional knobs

Append these to the host URL (address bar) and reload:

| Param | Effect |
|---|---|
| `&ai=1..3` | Fill the grid up to 4 cars with AI rivals |
| `&scale=0..2` | Per-view render scale; lower it if the frame rate dips |
| `&track=<id>` | Skip the menu and load a track directly |
| `&mode=race\|combat\|pursuit` | Game mode |
| `&hazards=0` | Disable the construction-site hazards |
| `&players=1..4` | Player count |
| `&tune=1` | Live handling-tuning sliders (bottom-left pill) |

The reference target is 60 fps for 4 players on an Intel HD 530, so most TV boxes are fine.

## 8. Troubleshooting

| Symptom | Fix |
|---|---|
| `port 8443 is already in use` | `pkill -f 'dist/index.js'`, then retry |
| Phone can't reach the LAN URL | `sudo ufw allow 8443/tcp`; confirm both devices are on the same network; host page itself must load from that URL |
| Phone loads the page but tilt does nothing | Not a secure context: use `--lan` with the CA trusted, or `--tunnel`. Without either, only touch pedals work |
| Android shows a certificate warning | Chrome Android rejects locally-installed CAs (CT). Use `--tunnel` |
| Menu has no tracks | `host/content/` is missing — redo §1A (USB copy) or §3 (zip path) |
| `permission denied: scripts/serve.sh` | `bash scripts/serve.sh --lan` |
| Low frame rate | Add `&scale=1` (or `0`) to the URL; close other GPU apps |
| `npm ci` fails on a missing lockfile | Re-download the zip; all three lockfiles are committed |

## 9. Verify the install

```sh
cd ~/auto-clash/host && npm run typecheck    # optional sanity check
cd ~/auto-clash && scripts/serve.sh --lan    # serves host + controller + relay
```

Then: host page loads on the TV, one phone shows up in the lobby, tilt moves the steering value
in the HUD. Two phones = two cars.
