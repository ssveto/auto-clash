/**
 * Incoming message parsing and validation. Mirrors the rules in docs/PROTOCOL.md §5.
 * Unknown or malformed messages are rejected, never forwarded.
 */
import {
  MAX_MESSAGE_BYTES,
  NAME_MAX_LENGTH,
  PROTOCOL_VERSION,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type ErrorCode,
} from "./protocol.js";

export interface ValidationError {
  code: ErrorCode;
  message: string;
}

export type Validated<T> =
  | { ok: true; value: T }
  | { ok: false; error: ValidationError };

function fail(code: ErrorCode, message: string): { ok: false; error: ValidationError } {
  return { ok: false, error: { code, message } };
}

const KNOWN_TYPES = new Set(["host_create", "join", "input", "event", "ping", "pong"]);

export type WireMessage = Record<string, unknown> & { v: number; type: string };

/** Parse, size-check and version-check a raw frame. Does not validate per-type fields. */
export function parseJson(raw: string | Buffer): Validated<WireMessage> {
  const text = typeof raw === "string" ? raw : raw.toString("utf8");
  if (Buffer.byteLength(text, "utf8") > MAX_MESSAGE_BYTES) {
    return fail("bad_message", "message exceeds 1 KB");
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail("bad_message", "invalid JSON");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return fail("bad_message", "message must be a JSON object");
  }
  const obj = data as Record<string, unknown>;
  if (obj.v !== PROTOCOL_VERSION) {
    return fail("bad_message", "unsupported protocol version");
  }
  if (typeof obj.type !== "string" || !KNOWN_TYPES.has(obj.type)) {
    return fail("bad_message", "unknown message type");
  }
  return { ok: true, value: obj as WireMessage };
}

export interface JoinFields {
  code: string;
  name: string;
  resumeToken?: string;
}

export function validateJoin(msg: WireMessage): Validated<JoinFields> {
  if (typeof msg.code !== "string") {
    return fail("bad_message", "join.code must be a string");
  }
  const code = msg.code.trim().toUpperCase();
  const validChars = [...code].every((char) => ROOM_CODE_ALPHABET.includes(char));
  if (code.length !== ROOM_CODE_LENGTH || !validChars) {
    return fail("bad_message", "invalid room code format");
  }
  if (typeof msg.name !== "string") {
    return fail("name_invalid", "join.name must be a string");
  }
  const name = msg.name.trim();
  if (name.length < 1 || name.length > NAME_MAX_LENGTH) {
    return fail("name_invalid", `name must be 1..${NAME_MAX_LENGTH} characters`);
  }
  const value: JoinFields = { code, name };
  if (msg.resumeToken !== undefined) {
    if (typeof msg.resumeToken !== "string") {
      return fail("bad_message", "resumeToken must be a string");
    }
    value.resumeToken = msg.resumeToken;
  }
  return { ok: true, value };
}

export interface InputFields {
  t: number;
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  nitro: boolean;
  use: boolean;
  ready: boolean;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function validateInput(msg: WireMessage): Validated<InputFields> {
  if (!isFiniteNumber(msg.t) || msg.t < 0 || !Number.isInteger(msg.t)) {
    return fail("bad_message", "input.t must be a non-negative integer");
  }
  if (!isFiniteNumber(msg.steer) || !isFiniteNumber(msg.throttle) || !isFiniteNumber(msg.brake)) {
    return fail("bad_message", "input steer/throttle/brake must be finite numbers");
  }
  const handbrake = msg.handbrake ?? false;
  const nitro = msg.nitro ?? false;
  const use = msg.use ?? false;
  const ready = msg.ready ?? false;
  if (
    typeof handbrake !== "boolean" ||
    typeof nitro !== "boolean" ||
    typeof use !== "boolean" ||
    typeof ready !== "boolean"
  ) {
    return fail("bad_message", "handbrake/nitro/use/ready must be booleans");
  }
  return {
    ok: true,
    value: {
      t: msg.t,
      steer: clamp(msg.steer, -1, 1),
      throttle: clamp(msg.throttle, 0, 1),
      brake: clamp(msg.brake, 0, 1),
      handbrake,
      nitro,
      use,
      ready,
    },
  };
}

export interface EventFields {
  playerId: string;
  name: string;
  /** The sanitised message to forward; `v` is (re)added by `encode` when it is sent. */
  message: Record<string, unknown>;
}

/** Clamp/trim the fields of the known events to docs/PROTOCOL.md §4.4 ranges. Unknown event names
 *  are forwarded verbatim — the doc lets the host add events later and phones ignore unknown names. */
function sanitizeEvent(msg: WireMessage): Record<string, unknown> {
  const playerId = msg.playerId as string;
  const name = msg.name as string;
  switch (name) {
    case "vibrate": {
      const ms = isFiniteNumber(msg.ms) ? clamp(Math.round(msg.ms), 1, 500) : 60;
      return { type: "event", playerId, name, ms };
    }
    case "status": {
      const text = typeof msg.text === "string" ? msg.text.slice(0, 40) : "";
      return { type: "event", playerId, name, text };
    }
    case "finished": {
      const message: Record<string, unknown> = { type: "event", playerId, name };
      if (isFiniteNumber(msg.position)) {
        message.position = msg.position;
      }
      return message;
    }
    default:
      return { ...msg };
  }
}

export function validateEvent(msg: WireMessage): Validated<EventFields> {
  if (typeof msg.playerId !== "string" || msg.playerId.length === 0) {
    return fail("bad_message", "event.playerId is required");
  }
  if (typeof msg.name !== "string" || msg.name.length === 0) {
    return fail("bad_message", "event.name is required");
  }
  return {
    ok: true,
    value: { playerId: msg.playerId, name: msg.name, message: sanitizeEvent(msg) },
  };
}

export function validateTimestamp(msg: WireMessage): Validated<{ t: number }> {
  if (!isFiniteNumber(msg.t) || msg.t < 0) {
    return fail("bad_message", "t must be a non-negative number");
  }
  return { ok: true, value: { t: msg.t } };
}
