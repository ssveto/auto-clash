import { WebSocketServer } from "ws";

import { PROTOCOL_VERSION } from "./protocol.js";

const PORT = Number(process.env.PORT ?? 8080);

// Phase 0 skeleton: accept connections only. Room management, validation, rate limiting
// and HTTPS/wss land in Phase 2. See docs/PROTOCOL.md.
const wss = new WebSocketServer({ port: PORT });

wss.on("listening", () => {
  console.log(`relay listening on ws://localhost:${PORT} (protocol v${PROTOCOL_VERSION})`);
});

wss.on("connection", (socket) => {
  socket.on("message", () => {
    // Phase 2: validate against protocol.ts and route by room and playerId.
  });
});

wss.on("error", (error) => {
  console.error("relay error:", error.message);
  process.exitCode = 1;
});
