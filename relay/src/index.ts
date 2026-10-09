import { readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { resolve } from "node:path";

import { WebSocket, WebSocketServer } from "ws";

import { PROTOCOL_VERSION } from "./protocol.js";
import { RoomManager, type Connection } from "./room.js";
import { createStaticHandler } from "./static.js";

const PORT = Number(process.env.PORT ?? 8443);
const STATIC_ROOT = process.env.STATIC_ROOT ?? resolve(import.meta.dirname, "..", "..", "controller");

const manager = new RoomManager();
const serveStatic = createStaticHandler(STATIC_ROOT);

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

const wss = new WebSocketServer({ server, path: "/ws" });

server.listen(PORT, () => {
  const scheme = certPath && keyPath ? "https" : "http";
  console.log(
    `relay listening on ${scheme}://localhost:${PORT}  (wss: /ws, controller: ${STATIC_ROOT}, protocol v${PROTOCOL_VERSION})`
  );
});

wss.on("connection", (socket: WebSocket) => {
  const connection: Connection = {
    send(payload: string): void {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(payload);
      }
    },
    close(): void {
      socket.close();
    },
  };

  socket.on("message", (data) => {
    manager.handleMessage(connection, data as Buffer);
  });
  socket.on("close", () => {
    manager.handleDisconnect(connection);
  });
  socket.on("error", () => {
    manager.handleDisconnect(connection);
  });
});

wss.on("error", (error) => {
  console.error("relay error:", error.message);
  process.exitCode = 1;
});

server.on("error", (error) => {
  console.error("relay server error:", error.message);
  process.exitCode = 1;
});
