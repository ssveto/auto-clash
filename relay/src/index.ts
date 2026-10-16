import { readFileSync } from "node:fs";
import { createServer as createHttpServer, type IncomingMessage } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { resolve } from "node:path";

import { WebSocket, WebSocketServer } from "ws";

import {
  MAX_CONNECTIONS,
  MAX_CONNECTIONS_PER_IP,
  MAX_FRAME_BYTES,
  PROTOCOL_VERSION,
  SOCKET_IDLE_TIMEOUT_MS,
} from "./protocol.js";
import { RoomManager, type Connection } from "./room.js";
import { createStaticRouter } from "./static.js";

const PORT = Number(process.env.PORT ?? 8443);
// Interface to bind. Unset keeps Node's default (all interfaces) for direct LAN use; behind a
// reverse proxy set BIND=127.0.0.1 so only nginx can reach it (docs/DEPLOY-VPS.md §4.2).
const BIND = process.env.BIND;
// Key the per-IP connection cap off X-Forwarded-For instead of the proxy's address. The proxy
// must *set* the header (`proxy_set_header X-Forwarded-For $remote_addr`), not append to a
// client-supplied one: only the last hop is trusted (docs/DEPLOY-VPS.md §4.2).
const TRUST_PROXY = process.env.TRUST_PROXY === "1";
/** How often the idle sweep runs (and the granularity of SOCKET_IDLE_TIMEOUT_MS). */
const HEARTBEAT_INTERVAL_MS = 5_000;

// The relay holds no state worth dying for: a bug handling one frame or one request must never
// take down every room on the box. The real fixes are the validation and the per-handler
// try/catch below; this is the last line of defence.
process.on("uncaughtException", (error) => {
  console.error("relay uncaught exception:", error);
});
process.on("unhandledRejection", (reason) => {
  console.error("relay unhandled rejection:", reason);
});

const CONTROLLER_ROOT =
  process.env.CONTROLLER_ROOT ?? resolve(import.meta.dirname, "..", "..", "controller");
const HOST_ROOT = process.env.HOST_ROOT ?? resolve(import.meta.dirname, "..", "..", "host");

// Security headers for served pages (docs/DEPLOY.md). The host needs `wasm-unsafe-eval` for
// Rapier's inline wasm and inline styles for its HUD; the controller page is a plain bundle.
const COMMON_HEADERS = {
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
};
const CONTROLLER_HEADERS = {
  ...COMMON_HEADERS,
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'; " +
    "base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
const HOST_HEADERS = {
  ...COMMON_HEADERS,
  "content-security-policy":
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; " +
    "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
    "connect-src 'self' ws: wss:; worker-src 'self' blob:; object-src 'none'; " +
    "base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};

const manager = new RoomManager();
// One origin serves the controller (/) and the three.js host build (/game/), plus /ws.
const serveStatic = createStaticRouter([
  { prefix: "/game", root: HOST_ROOT, headers: HOST_HEADERS },
  { prefix: "/", root: CONTROLLER_ROOT, headers: CONTROLLER_HEADERS },
]);

// wss:// (TLS) when TLS_CERT and TLS_KEY are provided; otherwise plain http/ws for dev.
// Phones need TLS for DeviceOrientation, so production/LAN use requires the cert paths.
const certPath = process.env.TLS_CERT;
const keyPath = process.env.TLS_KEY;
const server =
  certPath && keyPath
    ? createHttpsServer(
        { cert: readFileSync(certPath), key: readFileSync(keyPath) },
        serveStatic
      )
    : createHttpServer(serveStatic);

// `maxPayload` is enforced by ws *before* a frame is buffered, so an oversized frame can never
// exhaust memory (the 1 KB contract check in validation.ts stays as the second layer).
const wss = new WebSocketServer({
  server,
  path: "/ws",
  maxPayload: MAX_FRAME_BYTES,
  perMessageDeflate: false,
  verifyClient: (info: { origin?: string; req: IncomingMessage }) =>
    originAllowed(info.origin, info.req.headers.host),
});

// Browser WebSocket handshakes carry an Origin; allow only the same host, or an operator allowlist,
// so a page on another site cannot open a socket here (cross-site WebSocket hijacking). Native
// clients send no Origin. Set ALLOWED_ORIGINS="https://a,https://b" to permit a cross-origin host
// page that points at this relay with `?relay=`.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter((value) => value !== "");

function originAllowed(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (origin === undefined || origin === "") {
    return true; // non-browser client (no Origin header)
  }
  if (ALLOWED_ORIGINS.includes(origin)) {
    return true;
  }
  try {
    return new URL(origin).host === hostHeader;
  } catch {
    return false;
  }
}

/** Per-socket bookkeeping for the connection caps and the idle sweep. */
interface SocketState {
  ip: string;
  lastSeen: number;
}
const socketStates = new Map<WebSocket, SocketState>();
const connectionsByIp = new Map<string, number>();
let connectionCount = 0;

/** The peer address to gauge the per-IP cap by, honouring a trusted proxy's X-Forwarded-For. */
function clientIp(request: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const header = request.headers["x-forwarded-for"];
    const value = Array.isArray(header) ? header[header.length - 1] : header;
    const hops = (value ?? "")
      .split(",")
      .map((hop) => hop.trim())
      .filter((hop) => hop !== "");
    // A trusted proxy appends the peer it saw last; earlier entries are client-supplied and
    // would let an attacker pick their own bucket (evading the per-IP cap and the join limiter).
    const last = hops[hops.length - 1];
    if (last !== undefined) {
      return last;
    }
  }
  return request.socket.remoteAddress ?? "unknown";
}

if (BIND !== undefined && BIND !== "") {
  server.listen(PORT, BIND, onListening);
} else {
  server.listen(PORT, onListening);
}

function onListening(): void {
  const scheme = certPath && keyPath ? "https" : "http";
  console.log(
    `relay listening on ${scheme}://${BIND ?? "localhost"}:${PORT}  (wss: /ws, ` +
      `controller: ${CONTROLLER_ROOT}, host: ${HOST_ROOT}, ` +
      `protocol v${PROTOCOL_VERSION}, max ${MAX_CONNECTIONS} sockets, ` +
      `${MAX_CONNECTIONS_PER_IP} per IP)`
  );
}

wss.on("connection", (socket: WebSocket, request: IncomingMessage) => {
  const ip = clientIp(request, TRUST_PROXY);
  const perIp = connectionsByIp.get(ip) ?? 0;
  if (connectionCount >= MAX_CONNECTIONS || perIp >= MAX_CONNECTIONS_PER_IP) {
    socket.close(1013, "server busy"); // 1013 = try again later
    return;
  }
  connectionCount += 1;
  connectionsByIp.set(ip, perIp + 1);
  socketStates.set(socket, { ip, lastSeen: Date.now() });

  const connection: Connection = {
    key: ip,
    send(payload: string): void {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(payload);
      }
    },
    close(): void {
      socket.close();
    },
  };

  const cleanup = (): void => {
    if (!socketStates.delete(socket)) {
      return; // 'close' and 'error' can both fire; only clean up once.
    }
    connectionCount -= 1;
    const remaining = (connectionsByIp.get(ip) ?? 1) - 1;
    if (remaining <= 0) {
      connectionsByIp.delete(ip);
    } else {
      connectionsByIp.set(ip, remaining);
    }
    manager.handleDisconnect(connection);
  };

  socket.on("message", (data, isBinary) => {
    const state = socketStates.get(socket);
    if (state !== undefined) {
      state.lastSeen = Date.now();
    }
    if (isBinary) {
      // docs/PROTOCOL.md §1: only UTF-8 JSON text frames are accepted.
      socket.close(1003, "binary frames are not supported");
      return;
    }
    try {
      manager.handleMessage(connection, data as Buffer);
    } catch (error) {
      // One malformed frame must not kill the relay (an escaped throw is an uncaughtException).
      console.error("relay frame handler error:", error);
      socket.close(1011, "internal error");
    }
  });
  socket.on("close", cleanup);
  socket.on("error", cleanup);
});

// Close sockets that have gone quiet (docs/PROTOCOL.md §4.5). Every client pings every 2 s, so a
// silent socket is either dead or misbehaving; `terminate` frees it immediately.
const idleSweep = setInterval(() => {
  const now = Date.now();
  for (const [socket, state] of socketStates) {
    if (now - state.lastSeen >= SOCKET_IDLE_TIMEOUT_MS) {
      socket.terminate();
    }
  }
}, HEARTBEAT_INTERVAL_MS);
idleSweep.unref();

wss.on("error", (error) => {
  console.error("relay error:", error.message);
  process.exitCode = 1;
});

server.on("error", (error) => {
  console.error("relay server error:", error.message);
  process.exitCode = 1;
});
