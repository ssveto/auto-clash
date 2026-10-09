# HTTPS / TLS setup

Phone motion sensors (`DeviceOrientationEvent`) only work in a **secure context**. A plain
`http://192.168.x.x` page will silently deliver no sensor data on iOS Safari and Chrome for
Android. The controller page must therefore be served over HTTPS and connect over `wss://`.

The relay serves both the controller page and the `/ws` WebSocket from one origin. Without
cert paths it runs plain HTTP (desktop dev only); with `TLS_CERT` and `TLS_KEY` it serves
HTTPS/wss.

## 1. Generate a certificate with mkcert

Install [mkcert](https://github.com/FiloSottile/mkcert), then create a CA and a certificate
that includes your LAN IP:

```sh
mkcert -install                      # trust the local CA on this machine
mkcert localhost 127.0.0.1 ::1 192.168.1.20
# writes 192.168.1.20+3.pem and 192.168.1.20+3-key.pem
```

Replace `192.168.1.20` with this computer's LAN IP (`ip addr` / `ifconfig`). The certificate
must contain the exact host the phone will open.

## 2. Run the relay with TLS

```sh
cd relay && npm run build
TLS_CERT=./192.168.1.20+3.pem TLS_KEY=./192.168.1.20+3-key.pem PORT=8443 npm start
```

- Controller page: `https://192.168.1.20:8443/`
- WebSocket endpoint: `wss://192.168.1.20:8443/ws`

The Godot host connects to the same `wss://…/ws`. `NetClient` uses
`TLSOptions.client_unsafe()` for self-signed certs (set `allow_unsafe_tls = false` on the
`NetClient` node once you use a properly trusted certificate).

## 3. Trust the mkcert CA on the phones

The phone must trust the mkcert CA or it will refuse the certificate. Send it the CA file
printed by `mkcert -CAROOT` (usually `rootCA.pem`).

### iOS / iPadOS

1. Transfer `rootCA.pem` to the phone (AirDrop, email, or a temporary static server).
2. Tap it and install the profile: **Settings → General → VPN & Device Management**.
3. Enable full trust: **Settings → General → About → Certificate Trust Settings** and turn
   on the mkcert root.

### Android

1. Copy `rootCA.pem` to the phone.
2. **Settings → Security → Encryption & credentials → Install a certificate → CA
   certificate**, then pick the file. (Menu names vary slightly by vendor.)
3. Chrome may still warn on a user-installed CA for some versions; accept the warning once.

## 4. Verify

- Desktop: open `https://192.168.1.20:8443/` with no cert warning.
- Phone: same URL, tap **Enable tilt**, and accept the motion permission prompt (iOS only
  shows it in response to a tap). Tilt the phone and watch the HUD steering value move.

## Notes

- `ws://` / `http://` mode is only useful for local desktop testing; no phone sensors.
- Members of the same Wi-Fi network must be able to reach the computer's port 8443.
- Don't commit certificate or key files.
