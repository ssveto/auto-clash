/**
 * Shared wire contract for the relay.
 *
 * Source of truth: docs/PROTOCOL.md. Keep this file in sync with that document (and with
 * the Godot mirror, game/scripts/net/net_messages.gd) before changing anything here.
 */
export const PROTOCOL_VERSION = 1 as const;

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
}

export type EventName = "vibrate" | "status" | "finished";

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
