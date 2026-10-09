/**
 * Host-role WebSocket client: hosts a room, receives phone input, sends events. Ported from
 * the Godot NetClient; same protocol, browser WebSocket.
 */
import { Emitter } from "../util/emitter";
import { PROTOCOL_VERSION, type IncomingMessage } from "./protocol";

export class NetClient {
  readonly events = new Emitter();

  private ws: WebSocket | null = null;
  private url = "";
  private manualClose = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;

  hostRoom(url: string): void {
    this.url = url;
    this.manualClose = false;
    this.open();
  }

  close(): void {
    this.manualClose = true;
    this.clearTimers();
    this.ws?.close();
    this.ws = null;
  }

  sendEvent(playerId: string, name: string, extra: Record<string, unknown> = {}): void {
    this.send({ type: "event", playerId, name, ...extra });
  }

  private open(): void {
    this.events.emit("state", "connecting");
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.reconnectAttempts = 0;
      this.events.emit("state", "open");
      this.send({ type: "host_create" });
      this.startHeartbeat();
    };
    ws.onmessage = (event) => this.handle(event.data);
    ws.onclose = () => {
      this.stopHeartbeat();
      this.events.emit("state", "closed");
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      // onclose follows.
    };
  }

  private handle(raw: unknown): void {
    let message: IncomingMessage;
    try {
      message = JSON.parse(String(raw)) as IncomingMessage;
    } catch {
      return;
    }
    switch (message.type) {
      case "room_created":
        this.events.emit("room_created", message.code);
        break;
      case "player_joined":
        this.events.emit("player_joined", message);
        break;
      case "player_left":
        this.events.emit("player_left", message);
        break;
      case "input":
        this.events.emit("input", message);
        break;
      case "error":
        this.events.emit("error", message);
        break;
      case "ping":
        this.send({ type: "pong", t: message.t });
        break;
      case "pong":
        break;
    }
  }

  private send(message: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ v: PROTOCOL_VERSION, ...message }));
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.pingTimer = window.setInterval(() => {
      this.send({ type: "ping", t: Math.round(performance.now()) });
    }, 2000);
  }

  private stopHeartbeat(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.manualClose || this.url === "") {
      return;
    }
    this.reconnectAttempts += 1;
    if (this.reconnectAttempts > 10) {
      this.events.emit("state", "reconnect failed");
      return;
    }
    const delay = Math.min(500 * 2 ** (this.reconnectAttempts - 1), 5000);
    this.events.emit("state", `reconnecting in ${Math.round(delay / 1000)}s`);
    this.reconnectTimer = window.setTimeout(() => this.open(), delay);
  }

  private clearTimers(): void {
    this.stopHeartbeat();
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
