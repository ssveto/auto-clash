/**
 * WebSocket client for the controller. Owns join, the 60 Hz input send loop, heartbeat and
 * auto-reconnect (reusing resumeToken so the relay gives back the same slot).
 */
import { Emitter } from "./events";
import { PROTOCOL_VERSION, type InputMessage, type ServerMessage } from "./protocol";

export interface JoinedInfo {
  playerId: string;
  slot: number;
  resumeToken: string;
}

export class Net {
  readonly events = new Emitter();

  private ws: WebSocket | null = null;
  private url = "";
  private code = "";
  private name = "";
  private resumeToken: string | null = null;
  private info: JoinedInfo | null = null;
  private manualClose = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private lastSent: InputMessage | null = null;
  private lastSendAt = 0;
  private readonly minIntervalMs = 1000 / 60;

  connect(url: string, code: string, name: string): void {
    this.url = url;
    this.code = code.toUpperCase();
    this.name = name;
    this.manualClose = false;
    try {
      this.resumeToken = sessionStorage.getItem("resumeToken");
    } catch {
      this.resumeToken = null;
    }
    this.open();
  }

  isJoined(): boolean {
    return this.info !== null;
  }

  disconnect(): void {
    this.manualClose = true;
    this.clearTimers();
    this.ws?.close();
    this.ws = null;
    this.info = null;
  }

  /** Sends immediately when a control changes, otherwise at most every ~16 ms. */
  sendInput(input: InputMessage): void {
    if (!this.isJoined() || this.ws?.readyState !== WebSocket.OPEN) {
      return;
    }
    const now = performance.now();
    const changed = this.lastSent === null || differs(this.lastSent, input);
    if (changed || now - this.lastSendAt >= this.minIntervalMs) {
      this.lastSent = input;
      this.lastSendAt = now;
      this.ws.send(JSON.stringify(input));
    }
  }

  private open(): void {
    this.events.emit("status", "connecting");
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.reconnectAttempts = 0;
      this.lastSent = null;
      this.events.emit("status", "connected");
      this.sendJoin();
      this.startHeartbeat();
    };
    ws.onmessage = (event) => this.handle(event.data);
    ws.onclose = () => {
      this.stopHeartbeat();
      this.info = null;
      this.events.emit("status", "disconnected");
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      // onclose follows and drives the retry.
    };
  }

  private sendJoin(): void {
    const message: Record<string, unknown> = {
      v: PROTOCOL_VERSION,
      type: "join",
      code: this.code,
      name: this.name,
    };
    if (this.resumeToken !== null) {
      message.resumeToken = this.resumeToken;
    }
    this.ws?.send(JSON.stringify(message));
  }

  private handle(raw: unknown): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(String(raw)) as ServerMessage;
    } catch {
      return;
    }
    switch (message.type) {
      case "joined": {
        this.info = {
          playerId: message.playerId,
          slot: message.slot,
          resumeToken: message.resumeToken,
        };
        this.resumeToken = message.resumeToken;
        try {
          sessionStorage.setItem("resumeToken", message.resumeToken);
          sessionStorage.setItem("room", this.code);
        } catch {
          // sessionStorage may be unavailable in private mode; resume will just be new.
        }
        this.events.emit("joined", this.info);
        break;
      }
      case "event":
        this.events.emit("event", message);
        break;
      case "error":
        this.events.emit("error", message);
        break;
      case "ping":
        this.ws?.send(JSON.stringify({ v: PROTOCOL_VERSION, type: "pong", t: message.t }));
        break;
      case "pong":
        this.events.emit("pong", message.t);
        break;
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      this.ws?.send(
        JSON.stringify({ v: PROTOCOL_VERSION, type: "ping", t: Math.round(performance.now()) })
      );
    }, 2000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.manualClose) {
      return;
    }
    this.reconnectAttempts += 1;
    if (this.reconnectAttempts > 10) {
      this.events.emit("status", "reconnect failed");
      return;
    }
    const delayMs = Math.min(500 * 2 ** (this.reconnectAttempts - 1), 5000);
    this.events.emit("status", `reconnecting in ${Math.round(delayMs / 1000)}s`);
    this.reconnectTimer = window.setTimeout(() => this.open(), delayMs);
  }

  private clearTimers(): void {
    this.stopHeartbeat();
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

function differs(a: InputMessage, b: InputMessage): boolean {
  return (
    a.steer !== b.steer ||
    a.throttle !== b.throttle ||
    a.brake !== b.brake ||
    a.handbrake !== b.handbrake ||
    a.nitro !== b.nitro
  );
}
