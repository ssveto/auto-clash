/**
 * Shared wire contract for the relay.
 *
 * Source of truth: docs/PROTOCOL.md. Keep this file in sync with that document before changing
 * anything here.
 */
export const PROTOCOL_VERSION = 1 as const;

// Limits and rules shared by the relay, mirrored from docs/PROTOCOL.md.
export const MAX_MESSAGE_BYTES = 1024;
export const MAX_PLAYERS = 4;
export const SLOT_COUNT = 4;
export const RECONNECT_WINDOW_MS = 30_000;
export const RATE_LIMIT_PER_SECOND = 120;
export const RATE_LIMIT_MAX_OFFENCES = 3;
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 5;
export const NAME_MAX_LENGTH = 16;

// Transport & resource limits (docs/PROTOCOL.md §5.1). These bound inbound work: the frame cap is
// enforced by `ws` *before* a frame is buffered (validation.ts still re-checks MAX_MESSAGE_BYTES),
// and the room/socket caps keep the relay safe when it is exposed beyond a trusted LAN.
export const MAX_FRAME_BYTES = MAX_MESSAGE_BYTES;
export const MAX_ROOMS = 64;
export const MAX_CONNECTIONS = 256;
export const MAX_CONNECTIONS_PER_IP = 16;
/** A socket silent for this long is closed (§4.5); every client pings every 2 s. */
export const SOCKET_IDLE_TIMEOUT_MS = 10_000;

export interface BaseMessage {
  v: typeof PROTOCOL_VERSION;
  type: string;
}

export interface HostCreateMessage extends BaseMessage {
  type: "host_create";
}

export interface RoomCreatedMessage extends BaseMessage {
  type: "room_created";
  code: string;
}

export interface JoinMessage extends BaseMessage {
  type: "join";
  code: string;
  name: string;
  resumeToken?: string;
}

export interface JoinedMessage extends BaseMessage {
  type: "joined";
  playerId: string;
  slot: number;
  resumeToken: string;
}

export interface PlayerJoinedMessage extends BaseMessage {
  type: "player_joined";
  playerId: string;
  slot: number;
  name: string;
  resumed?: boolean;
}

export interface PlayerLeftMessage extends BaseMessage {
  type: "player_left";
  playerId: string;
  slot: number;
  reason: string;
}

export interface InputMessage extends BaseMessage {
  type: "input";
  /** Added by the relay when forwarding to the host; absent from the phone's message. */
  playerId?: string;
  t: number;
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  nitro: boolean;
  /** Action button (item/fire). Optional for older clients; defaults to false. */
  use: boolean;
  /** Lobby "press play" flag. Optional for older clients; defaults to false. */
  ready: boolean;
}

export type EventName = "vibrate" | "status" | "finished" | "tilt";

export interface EventMessage extends BaseMessage {
  type: "event";
  playerId: string;
  name: EventName;
  [field: string]: unknown;
}

export interface PingMessage extends BaseMessage {
  type: "ping";
  t: number;
}

export interface PongMessage extends BaseMessage {
  type: "pong";
  t: number;
}

export type ErrorCode =
  | "bad_message"
  | "room_not_found"
  | "room_full"
  | "room_closed"
  | "name_invalid"
  | "rate_limited"
  | "server_busy"
  | "not_allowed";

export interface ErrorMessage extends BaseMessage {
  type: "error";
  code: ErrorCode;
  message: string;
}

export type ControllerToRelay = JoinMessage | InputMessage | PingMessage | PongMessage;

export type HostToRelay = HostCreateMessage | EventMessage | PingMessage | PongMessage;

export type RelayToHost =
  | RoomCreatedMessage
  | PlayerJoinedMessage
  | PlayerLeftMessage
  | InputMessage
  | PingMessage
  | PongMessage
  | ErrorMessage;

export type RelayToController =
  | JoinedMessage
  | EventMessage
  | PingMessage
  | PongMessage
  | ErrorMessage;
