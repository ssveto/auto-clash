/** Host-role wire types. Mirrors docs/PROTOCOL.md; the doc is the contract. */
export const PROTOCOL_VERSION = 1 as const;

export interface RoomCreated {
  v: 1;
  type: "room_created";
  code: string;
}

export interface PlayerJoined {
  v: 1;
  type: "player_joined";
  playerId: string;
  slot: number;
  name: string;
  resumed?: boolean;
}

export interface PlayerLeft {
  v: 1;
  type: "player_left";
  playerId: string;
  slot: number;
  reason: string;
}

export interface InputMessage {
  v: 1;
  type: "input";
  playerId: string;
  t: number;
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  nitro: boolean;
  use: boolean;
  /** Lobby "press play" flag (optional; absent means false). */
  ready?: boolean;
}

export interface PingMessage {
  v: 1;
  type: "ping";
  t: number;
}

export interface PongMessage {
  v: 1;
  type: "pong";
  t: number;
}

export interface ErrorMessage {
  v: 1;
  type: "error";
  code: string;
  message: string;
}

export type IncomingMessage =
  | RoomCreated
  | PlayerJoined
  | PlayerLeft
  | InputMessage
  | PingMessage
  | PongMessage
  | ErrorMessage;
