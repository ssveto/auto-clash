/**
 * RoomManager: rooms, slots, reconnect and message routing. Transport-agnostic — the
 * `ws` server in index.ts adapts sockets to the Connection interface, and tests use fakes.
 *
 * The relay holds no game state and no persistence. See docs/PROTOCOL.md.
 */
import { randomBytes, randomInt } from "node:crypto";

import {
  MAX_PLAYERS,
  MAX_ROOMS,
  PROTOCOL_VERSION,
  RATE_LIMIT_MAX_OFFENCES,
  RATE_LIMIT_PER_SECOND,
  RECONNECT_WINDOW_MS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  SLOT_COUNT,
  type ErrorCode,
} from "./protocol.js";
import {
  parseJson,
  validateEvent,
  validateInput,
  validateJoin,
  validateTimestamp,
  type ValidationError,
  type WireMessage,
} from "./validation.js";

export interface Connection {
  send(payload: string): void;
  close(): void;
}

type Role = "host" | "controller";

interface ClientState {
  role: Role | null;
  code: string | null;
  playerId: string | null;
  windowStartedAt: number;
  messageCount: number;
  offences: number;
}

interface PlayerRecord {
  playerId: string;
  slot: number;
  name: string;
  resumeToken: string;
  connection: Connection | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
}

interface RoomState {
  code: string;
  host: Connection;
  players: Map<string, PlayerRecord>;
  nextPlayerNumber: number;
}

export interface RoomManagerOptions {
  reconnectWindowMs?: number;
  maxRooms?: number;
  now?: () => number;
  randomCode?: () => string;
  randomToken?: () => string;
}

function encode(message: Record<string, unknown>): string {
  return JSON.stringify({ ...message, v: PROTOCOL_VERSION });
}

function send(connection: Connection, message: Record<string, unknown>): void {
  connection.send(encode(message));
}

function sendError(
  connection: Connection,
  error: ErrorCode | ValidationError,
  message?: string
): void {
  if (typeof error === "string") {
    send(connection, { type: "error", code: error, message: message ?? error });
  } else {
    send(connection, { type: "error", code: error.code, message: error.message });
  }
}

export class RoomManager {
  private readonly rooms = new Map<string, RoomState>();
  private readonly clients = new Map<Connection, ClientState>();

  private readonly reconnectWindowMs: number;
  private readonly maxRooms: number;
  private readonly now: () => number;
  private readonly randomCode: () => string;
  private readonly randomToken: () => string;

  constructor(options: RoomManagerOptions = {}) {
    this.reconnectWindowMs = options.reconnectWindowMs ?? RECONNECT_WINDOW_MS;
    this.maxRooms = options.maxRooms ?? MAX_ROOMS;
    this.now = options.now ?? Date.now;
    this.randomCode = options.randomCode ?? (() => this.generateCode());
    this.randomToken = options.randomToken ?? (() => randomBytes(16).toString("hex"));
  }

  roomCount(): number {
    return this.rooms.size;
  }

  /** Entry point for every frame received on a socket. */
  handleMessage(connection: Connection, raw: string | Buffer): void {
    const state = this.stateFor(connection);
    if (!this.allowMessage(connection, state)) {
      return;
    }
    const parsed = parseJson(raw);
    if (!parsed.ok) {
      sendError(connection, parsed.error);
      return;
    }
    const msg = parsed.value;

    if (state.role === null) {
      this.handleFirstMessage(connection, msg);
      return;
    }
    if (state.role === "host") {
      this.handleHostMessage(connection, state, msg);
    } else {
      this.handleControllerMessage(connection, state, msg);
    }
  }

  handleDisconnect(connection: Connection): void {
    const state = this.clients.get(connection);
    if (state === undefined) {
      return;
    }
    this.clients.delete(connection);

    if (state.role === "host" && state.code !== null) {
      this.closeRoom(state.code);
      return;
    }
    if (state.role === "controller" && state.code !== null && state.playerId !== null) {
      const room = this.rooms.get(state.code);
      if (room === undefined) {
        return;
      }
      const player = room.players.get(state.playerId);
      if (player === undefined || player.connection !== connection) {
        return;
      }
      player.connection = null;
      this.sendHost(room, {
        type: "player_left",
        playerId: player.playerId,
        slot: player.slot,
        reason: "disconnect",
      });
      player.reconnectTimer = setTimeout(
        () => this.freePlayer(room, player),
        this.reconnectWindowMs
      );
    }
  }

  private stateFor(connection: Connection): ClientState {
    let state = this.clients.get(connection);
    if (state === undefined) {
      state = {
        role: null,
        code: null,
        playerId: null,
        windowStartedAt: this.now(),
        messageCount: 0,
        offences: 0,
      };
      this.clients.set(connection, state);
    }
    return state;
  }

  private allowMessage(connection: Connection, state: ClientState): boolean {
    const now = this.now();
    if (now - state.windowStartedAt >= 1000) {
      state.windowStartedAt = now;
      state.messageCount = 0;
    }
    state.messageCount += 1;
    if (state.messageCount > RATE_LIMIT_PER_SECOND) {
      state.offences += 1;
      sendError(connection, "rate_limited", "sending too fast");
      if (state.offences >= RATE_LIMIT_MAX_OFFENCES) {
        connection.close();
      }
      return false;
    }
    return true;
  }

  private handleFirstMessage(connection: Connection, msg: WireMessage): void {
    if (msg.type === "host_create") {
      this.createRoom(connection);
      return;
    }
    if (msg.type === "join") {
      this.join(connection, msg);
      return;
    }
    sendError(connection, "not_allowed", "first message must be host_create or join");
  }

  private createRoom(connection: Connection): void {
    if (this.rooms.size >= this.maxRooms) {
      sendError(connection, "server_busy", "relay is at room capacity; try again later");
      return;
    }
    const code = this.allocateCode();
    const room: RoomState = {
      code,
      host: connection,
      players: new Map(),
      nextPlayerNumber: 1,
    };
    this.rooms.set(code, room);

    const state = this.stateFor(connection);
    state.role = "host";
    state.code = code;
    send(connection, { type: "room_created", code });
  }

  private join(connection: Connection, msg: WireMessage): void {
    const validated = validateJoin(msg);
    if (!validated.ok) {
      sendError(connection, validated.error);
      return;
    }
    const { code, name, resumeToken } = validated.value;
    const room = this.rooms.get(code);
    if (room === undefined) {
      sendError(connection, "room_not_found", `no room ${code}`);
      return;
    }

    if (resumeToken !== undefined) {
      for (const player of room.players.values()) {
        if (player.resumeToken === resumeToken) {
          this.resumePlayer(connection, room, player);
          return;
        }
      }
    }

    if (room.players.size >= MAX_PLAYERS) {
      sendError(connection, "room_full", "room already has 4 controllers");
      return;
    }
    this.addPlayer(connection, room, name);
  }

  private addPlayer(connection: Connection, room: RoomState, name: string): void {
    const slot = this.lowestFreeSlot(room);
    const playerId = `p${room.nextPlayerNumber}`;
    room.nextPlayerNumber += 1;
    const player: PlayerRecord = {
      playerId,
      slot,
      name,
      resumeToken: this.randomToken(),
      connection,
      reconnectTimer: null,
    };
    room.players.set(playerId, player);

    const state = this.stateFor(connection);
    state.role = "controller";
    state.code = room.code;
    state.playerId = playerId;

    send(connection, {
      type: "joined",
      playerId,
      slot,
      resumeToken: player.resumeToken,
    });
    this.sendHost(room, { type: "player_joined", playerId, slot, name });
  }

  private resumePlayer(connection: Connection, room: RoomState, player: PlayerRecord): void {
    if (player.reconnectTimer !== null) {
      clearTimeout(player.reconnectTimer);
      player.reconnectTimer = null;
    }
    player.connection = connection;

    const state = this.stateFor(connection);
    state.role = "controller";
    state.code = room.code;
    state.playerId = player.playerId;

    send(connection, {
      type: "joined",
      playerId: player.playerId,
      slot: player.slot,
      resumeToken: player.resumeToken,
    });
    this.sendHost(room, {
      type: "player_joined",
      playerId: player.playerId,
      slot: player.slot,
      name: player.name,
      resumed: true,
    });
  }

  private freePlayer(room: RoomState, player: PlayerRecord): void {
    player.reconnectTimer = null;
    if (player.connection !== null) {
      return; // reconnected within the window
    }
    room.players.delete(player.playerId);
  }

  private handleHostMessage(connection: Connection, state: ClientState, msg: WireMessage): void {
    const room = state.code === null ? undefined : this.rooms.get(state.code);
    if (room === undefined) {
      sendError(connection, "room_closed", "room no longer exists");
      return;
    }
    switch (msg.type) {
      case "event": {
        const validated = validateEvent(msg);
        if (!validated.ok) {
          sendError(connection, validated.error);
          return;
        }
        const player = room.players.get(validated.value.playerId);
        if (player?.connection) {
          player.connection.send(encode(validated.value.message));
        }
        break;
      }
      case "ping": {
        const validated = validateTimestamp(msg);
        if (validated.ok) {
          send(connection, { type: "pong", t: validated.value.t });
        } else {
          sendError(connection, validated.error);
        }
        break;
      }
      case "pong":
        break;
      default:
        sendError(connection, "not_allowed", `host cannot send ${msg.type}`);
    }
  }

  private handleControllerMessage(
    connection: Connection,
    state: ClientState,
    msg: WireMessage
  ): void {
    const room = state.code === null ? undefined : this.rooms.get(state.code);
    if (room === undefined || state.playerId === null) {
      sendError(connection, "room_closed", "room no longer exists");
      return;
    }
    switch (msg.type) {
      case "input": {
        const validated = validateInput(msg);
        if (!validated.ok) {
          sendError(connection, validated.error);
          return;
        }
        const fields = validated.value;
        this.sendHost(room, {
          type: "input",
          playerId: state.playerId,
          t: fields.t,
          steer: fields.steer,
          throttle: fields.throttle,
          brake: fields.brake,
          handbrake: fields.handbrake,
          nitro: fields.nitro,
          use: fields.use,
          ready: fields.ready,
        });
        break;
      }
      case "ping": {
        const validated = validateTimestamp(msg);
        if (validated.ok) {
          send(connection, { type: "pong", t: validated.value.t });
        } else {
          sendError(connection, validated.error);
        }
        break;
      }
      case "pong":
        break;
      default:
        sendError(connection, "not_allowed", `controller cannot send ${msg.type}`);
    }
  }

  private closeRoom(code: string): void {
    const room = this.rooms.get(code);
    if (room === undefined) {
      return;
    }
    this.rooms.delete(code);
    for (const player of room.players.values()) {
      if (player.reconnectTimer !== null) {
        clearTimeout(player.reconnectTimer);
      }
      const connection = player.connection;
      if (connection === null) {
        continue;
      }
      sendError(connection, "room_closed", "host left");
      const state = this.clients.get(connection);
      if (state !== undefined) {
        state.code = null;
      }
      connection.close();
    }
  }

  private sendHost(room: RoomState, message: Record<string, unknown>): void {
    room.host.send(encode(message));
  }

  private lowestFreeSlot(room: RoomState): number {
    for (let slot = 0; slot < SLOT_COUNT; slot += 1) {
      let taken = false;
      for (const player of room.players.values()) {
        if (player.slot === slot) {
          taken = true;
          break;
        }
      }
      if (!taken) {
        return slot;
      }
    }
    return SLOT_COUNT - 1;
  }

  private allocateCode(): string {
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      const code = this.randomCode();
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    throw new Error("could not allocate a free room code");
  }

  private generateCode(): string {
    let code = "";
    for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
      // The code is the only secret guarding a room — draw it from a CSPRNG, not Math.random.
      code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
    }
    return code;
  }
}
