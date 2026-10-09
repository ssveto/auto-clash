import { WebSocket, WebSocketServer } from "ws";

import { PROTOCOL_VERSION } from "./protocol.js";
import { RoomManager, type Connection } from "./room.js";

const PORT = Number(process.env.PORT ?? 8080);

const manager = new RoomManager();
const wss = new WebSocketServer({ port: PORT });

wss.on("listening", () => {
  console.log(`relay listening on ws://localhost:${PORT} (protocol v${PROTOCOL_VERSION})`);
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
