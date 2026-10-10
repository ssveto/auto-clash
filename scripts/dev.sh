#!/usr/bin/env bash
# Development launcher: same one origin as serve.sh, but it WATCHES the source and rebuilds
# automatically, so the phone/tunnel/driving loop is: save -> (auto rebuild) -> reload the tab.
#
#   scripts/dev.sh [--tunnel|--lan|--http] [--no-open]
#
#   --tunnel (default)  cloudflared quick tunnel: a real publicly-trusted HTTPS cert, so any
#                       phone on any network works with no CA install (Android tilt included).
#                       Needs `cloudflared` + internet; adds some latency. The URL is PUBLIC and
#                       the relay is unauthenticated — treat the URL as a secret.
#   --lan               local TLS via mkcert: lowest latency. iOS/desktop trust the CA; Android
#                       Chrome may reject it (Certificate Transparency) — prefer --tunnel there.
#   --http              plain HTTP: touch controls only (no tilt), zero setup.
#
# Differences from serve.sh (this is a DEV-ONLY script):
#   - initial build, then background watchers: host/controller via esbuild `--watch` (the
#     controller also gets `--sourcemap` for debugging the phone over the tunnel) and relay via
#     `tsc -w`; the relay runs under `node --watch` so relay edits respawn it on the same port.
#   - the tunnel is started once and kept for the whole session (a quick-tunnel hostname is
#     random per launch, so restarting it would force every phone to re-scan the QR).
# Edits still need a browser reload — there is no HMR/auto-reload.
set -euo pipefail

MODE="tunnel"
OPEN=1
for arg in "$@"; do
  case "$arg" in
    --tunnel) MODE="tunnel" ;;
    --lan) MODE="lan" ;;
    --http) MODE="http" ;;
    --no-open) OPEN=0 ;;
    -h|--help) sed -n '2,/^[^#]/p' "$0" | sed '$d'; exit 0 ;;
    *) echo "unknown flag: $arg" >&2; exit 2 ;;
  esac
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8443}"
CERT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/auto-clash"
CERT="$CERT_DIR/host.pem"
KEY="$CERT_DIR/host-key.pem"
CF_CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/auto-clash"
METRICS_PORT="${METRICS_PORT:-55555}"

log() { printf '\033[1;36m[dev]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[dev]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31m[dev]\033[0m %s\n' "$*" >&2; exit 1; }

# --- LAN IP ---------------------------------------------------------------
IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}' || true)"
[ -n "$IP" ] || IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
[ -n "$IP" ] || die "could not determine the LAN IP"

# --- Toolchain check (dev.sh runs the compiler binaries directly, not via npm) -------------
ESBUILD_HOST="$ROOT/host/node_modules/.bin/esbuild"
ESBUILD_CONTROLLER="$ROOT/controller/node_modules/.bin/esbuild"
TSC_RELAY="$ROOT/relay/node_modules/.bin/tsc"
[ -x "$ESBUILD_HOST" ] || die "host deps missing — run: (cd host && npm install)"
[ -x "$ESBUILD_CONTROLLER" ] || die "controller deps missing — run: (cd controller && npm install)"
[ -x "$TSC_RELAY" ] || die "relay deps missing — run: (cd relay && npm install)"

# --- Initial build --------------------------------------------------------
# Build once up front so dist/ exists before the watchers and `node --watch` start.
log "initial build (host, controller, relay)…"
( cd "$ROOT/host" && npm run --silent build >/dev/null )
( cd "$ROOT/controller" && npm run --silent build >/dev/null )
( cd "$ROOT/relay" && npm run --silent build >/dev/null )

# --- Port check -----------------------------------------------------------
if command -v ss >/dev/null && ss -ltn 2>/dev/null | awk '{print $4}' | grep -q ":$PORT\$"; then
  die "port $PORT is already in use — stop the other relay first (e.g. pkill -f 'dist/index.js')"
fi

RELAY_PID=""
CF_PID=""
WATCH_PIDS=()
cleanup() {
  [ -n "$CF_PID" ] && kill "$CF_PID" 2>/dev/null || true
  [ -n "$RELAY_PID" ] && kill "$RELAY_PID" 2>/dev/null || true
  for pid in "${WATCH_PIDS[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT INT TERM

# --- Resolve cloudflared (before starting the relay, so we know the mode) ---
# Pinned release + its published SHA-256. Never run an unverified binary. (Kept in sync with
# serve.sh; if you bump one, bump both.)
CF_VERSION="2026.10.0"

# "asset sha256" for this CPU (from the release's SHA256 Checksums block), or fail if unsupported.
cf_asset_and_sha() {
  case "$(uname -m)" in
    x86_64|amd64) echo "cloudflared-linux-amd64 d33ff2d14475178d2012c2c56beba87389ac5ded27649519f198a7d3134a99db" ;;
    aarch64|arm64) echo "cloudflared-linux-arm64 e6422b9d4f72d3194bc5a38676f13667c06666523217b842a877d72a80b5ac08" ;;
    *) return 1 ;;
  esac
}

# Download the pinned asset and verify it against the published checksum before it touches $dest.
download_cloudflared() {
  local dest="$1" pair asset sha tmp url
  pair="$(cf_asset_and_sha)" || return 1
  asset="${pair%% *}"
  sha="${pair##* }"
  tmp="${dest}.part"
  url="https://github.com/cloudflare/cloudflared/releases/download/${CF_VERSION}/${asset}"
  if ! curl -fsSL -o "$tmp" "$url"; then
    rm -f "$tmp"
    return 1
  fi
  if ! printf '%s  %s\n' "$sha" "$tmp" | sha256sum -c - >/dev/null 2>&1; then
    warn "cloudflared checksum mismatch — refusing to run the download"
    rm -f "$tmp"
    return 1
  fi
  mv -f "$tmp" "$dest"
}

if [ "$MODE" = "tunnel" ]; then
  CF_BIN="$(command -v cloudflared || true)"
  if [ -z "$CF_BIN" ]; then
    mkdir -p "$CF_CACHE"
    CF_BIN="$CF_CACHE/cloudflared"
    if [ ! -x "$CF_BIN" ]; then
      log "cloudflared not found — downloading v$CF_VERSION to $CF_BIN…"
      if download_cloudflared "$CF_BIN"; then
        chmod +x "$CF_BIN"
      else
        warn "could not fetch a verified cloudflared — falling back to --lan"
        MODE="lan"
      fi
    fi
  fi
fi

# --- Cert (lan only) ------------------------------------------------------
if [ "$MODE" = "lan" ]; then
  command -v mkcert >/dev/null || die "--lan needs mkcert (or use --tunnel / --http)"
  mkdir -p "$CERT_DIR"
  log "generating TLS cert for localhost, $(hostname).local, $IP…"
  mkcert -cert-file "$CERT" -key-file "$KEY" \
    localhost 127.0.0.1 ::1 "$(hostname).local" "$IP" >/dev/null
  # Stage the CA so a phone can install it from the same origin (Android Chrome may still reject).
  mkdir -p "$ROOT/controller/dist"
  cp "$(mkcert -CAROOT)/rootCA.pem" "$ROOT/controller/dist/rootCA.crt"
fi

# --- Watchers -------------------------------------------------------------
# Run the compiler binaries directly (via exec, so the recorded PID IS the tool) and kill them
# on exit. host/controller rebuild on save; relay's tsc -w feeds `node --watch` below.
# esbuild needs `--watch=forever`: a backgrounded watcher has stdin closed, and plain `--watch`
# exits as soon as stdin closes.
log "starting watchers (host, controller, relay) — edits rebuild automatically…"
( cd "$ROOT/host" && exec "$ESBUILD_HOST" src/main.ts --bundle --format=esm \
    --outfile=dist/main.js --sourcemap --watch=forever >/dev/null ) &
HOST_WATCH_PID=$!
( cd "$ROOT/controller" && exec "$ESBUILD_CONTROLLER" src/main.ts --bundle --format=esm \
    --outfile=dist/main.js --sourcemap --watch=forever >/dev/null ) &
CONTROLLER_WATCH_PID=$!
( cd "$ROOT/relay" && exec "$TSC_RELAY" -w -p tsconfig.json ) &
RELAY_WATCH_PID=$!
WATCH_PIDS=("$HOST_WATCH_PID" "$CONTROLLER_WATCH_PID" "$RELAY_WATCH_PID")

# --- Relay ----------------------------------------------------------------
log "starting relay on :$PORT ($MODE)…"
if [ "$MODE" = "lan" ]; then
  ( cd "$ROOT/relay" && TLS_CERT="$CERT" TLS_KEY="$KEY" PORT="$PORT" exec node --watch dist/index.js ) &
else
  ( cd "$ROOT/relay" && PORT="$PORT" exec node --watch dist/index.js ) &
fi
RELAY_PID=$!
sleep 1
kill -0 "$RELAY_PID" 2>/dev/null || die "relay failed to start"

# --- Tunnel ---------------------------------------------------------------
SCHEME="http"; JOIN_HOST="$IP"
if [ "$MODE" = "lan" ]; then SCHEME="https"; fi
if [ "$MODE" = "tunnel" ]; then
  log "starting cloudflared quick tunnel…"
  mkdir -p "$CF_CACHE"
  "$CF_BIN" tunnel --url "http://localhost:$PORT" --no-autoupdate \
    --metrics "localhost:$METRICS_PORT" >"$CF_CACHE/tunnel.log" 2>&1 &
  CF_PID=$!
  TUNNEL_HOST=""
  for _ in $(seq 1 40); do
    TUNNEL_HOST="$(curl -fsS "http://localhost:$METRICS_PORT/quicktunnel" 2>/dev/null \
      | sed -n 's/.*"hostname":"\([^"]*\)".*/\1/p' || true)"
    [ -n "$TUNNEL_HOST" ] && break
    kill -0 "$CF_PID" 2>/dev/null || break
    sleep 0.5
  done
  if [ -z "$TUNNEL_HOST" ]; then
    warn "cloudflared reported no hostname (see $CF_CACHE/tunnel.log); the LAN URL still works."
    warn "phones: $SCHEME://$IP:$PORT   (tilt needs the CA in --lan; use --lan for that)"
  else
    SCHEME="https"; JOIN_HOST="$TUNNEL_HOST"
  fi
fi

JOIN_ORIGIN="$SCHEME://$JOIN_HOST:$PORT"
[ "$MODE" = "tunnel" ] && [ -n "${TUNNEL_HOST:-}" ] && JOIN_ORIGIN="https://$TUNNEL_HOST"
HOST_ORIGIN="http://localhost:$PORT"
[ "$MODE" = "lan" ] && HOST_ORIGIN="https://localhost:$PORT"

# --- Go -------------------------------------------------------------------
echo
log "host (this machine): $HOST_ORIGIN/game/?join=$JOIN_ORIGIN"
log "phones:              $JOIN_ORIGIN/?room=CODE   (or scan the on-screen QR)"
if [ "$MODE" = "lan" ]; then
  log "phone CA (install once): $JOIN_ORIGIN/dist/rootCA.crt"
fi
if [ "$MODE" = "http" ]; then
  warn "http mode: touch controls work, but phone tilt needs https — use --tunnel."
fi
if [ "$MODE" = "tunnel" ]; then
  warn "tunnel mode: the URL is public and unauthenticated — treat it as a secret."
fi
log "watch mode: edits rebuild automatically — reload the browser tab (hard reload) to see them."
echo

if [ "$OPEN" = 1 ] && command -v xdg-open >/dev/null; then
  xdg-open "$HOST_ORIGIN/game/?join=$JOIN_ORIGIN" >/dev/null 2>&1 || true
fi

log "serving — Ctrl-C to stop."
wait "$RELAY_PID"
