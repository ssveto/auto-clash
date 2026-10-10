/**
 * Wire types for the phone controller. Mirrors docs/PROTOCOL.md. Deliberately duplicated
 * (not imported from the relay) so the controller stays a standalone static bundle — the
 * protocol doc is the shared contract, not a shared npm package.
 */
export const PROTOCOL_VERSION = 1 as const;

export interface InputMessage {
  v: typeof PROTOCOL_VERSION;
  type: "input";
  t: number;
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  nitro: boolean;
  use: boolean;
  ready: boolean;
}

export interface ServerJoined {
  v: 1;
  type: "joined";
  playerId: string;
  slot: number;
  resumeToken: string;
}

export interface ServerEvent {
  v: 1;
  type: "event";
  playerId: string;
  name: string;
  text?: string;
  ms?: number;
  position?: number;
}

export interface ServerError {
  v: 1;
  type: "error";
  code: string;
  message: string;
}

export interface ServerPing {
  v: 1;
  type: "ping";
  t: number;
}

export interface ServerPong {
  v: 1;
  type: "pong";
  t: number;
}

export type ServerMessage = ServerJoined | ServerEvent | ServerError | ServerPing | ServerPong;
