import assert from "node:assert/strict";
import test from "node:test";

import { RECONNECT_WINDOW_MS, ROOM_CODE_ALPHABET } from "./protocol.js";
import { RoomManager, type Connection, type RoomManagerOptions } from "./room.js";

class FakeConnection implements Connection {
  readonly sent: Record<string, unknown>[] = [];
  closed = false;

  send(payload: string): void {
    this.sent.push(JSON.parse(payload) as Record<string, unknown>);
  }

  close(): void {
    this.closed = true;
  }

  messages(type: string): Record<string, unknown>[] {
    return this.sent.filter((message) => message.type === type);
  }

  last(type: string): Record<string, unknown> {
    const list = this.messages(type);
    assert.ok(list.length > 0, `expected a ${type} message, got ${JSON.stringify(this.sent)}`);
    return list[list.length - 1];
  }
}

function frame(body: Record<string, unknown>): string {
  return JSON.stringify({ v: 1, ...body });
}

function codeAt(n: number): string {
  let value = n;
  let code = "";
  for (let i = 0; i < 5; i += 1) {
    code += ROOM_CODE_ALPHABET[value % ROOM_CODE_ALPHABET.length];
    value = Math.floor(value / ROOM_CODE_ALPHABET.length);
  }
  return code;
}

function makeManager(options: Partial<RoomManagerOptions> = {}): RoomManager {
  let code = 0;
  let token = 0;
  return new RoomManager({
    reconnectWindowMs: 50,
    randomCode: () => codeAt(code++),
    randomToken: () => `token-${token++}`,
    ...options,
  });
}

function createRoom(manager: RoomManager): { host: FakeConnection; code: string } {
  const host = new FakeConnection();
  manager.handleMessage(host, frame({ type: "host_create" }));
  return { host, code: host.last("room_created").code as string };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("host_create replies with a valid 5-char room code", () => {
  const manager = makeManager();
  const { code } = createRoom(manager);
  assert.equal(code.length, 5);
  for (const char of code) {
    assert.ok(ROOM_CODE_ALPHABET.includes(char), `unexpected char ${char}`);
  }
  assert.equal(manager.roomCount(), 1);
});

test("two controllers join and both sides are notified", () => {
  const manager = makeManager();
  const { host, code } = createRoom(manager);
  const first = new FakeConnection();
  const second = new FakeConnection();

  manager.handleMessage(first, frame({ type: "join", code, name: "Sveto" }));
  manager.handleMessage(second, frame({ type: "join", code, name: "Alex" }));

  const joinedFirst = first.last("joined");
  const joinedSecond = second.last("joined");
  assert.equal(joinedFirst.playerId, "p1");
  assert.equal(joinedFirst.slot, 0);
  assert.equal(joinedSecond.playerId, "p2");
  assert.equal(joinedSecond.slot, 1);
  assert.equal(host.messages("player_joined").length, 2);
});

test("input is forwarded to the host with playerId and clamped values", () => {
  const manager = makeManager();
  const { host, code } = createRoom(manager);
  const controller = new FakeConnection();
  manager.handleMessage(controller, frame({ type: "join", code, name: "Sveto" }));

  manager.handleMessage(
    controller,
    frame({
      type: "input",
      t: 10,
      steer: 5,
      throttle: -2,
      brake: 0.5,
      handbrake: false,
      nitro: true,
    })
  );

  const forwarded = host.last("input");
  assert.equal(forwarded.playerId, "p1");
  assert.equal(forwarded.steer, 1);
  assert.equal(forwarded.throttle, 0);
  assert.equal(forwarded.brake, 0.5);
  assert.equal(forwarded.nitro, true);
});

test("host disconnect closes the room and evicts controllers", () => {
  const manager = makeManager();
  const { host, code } = createRoom(manager);
  const controller = new FakeConnection();
  manager.handleMessage(controller, frame({ type: "join", code, name: "Sveto" }));

  manager.handleDisconnect(host);

  assert.equal(manager.roomCount(), 0);
  assert.equal(controller.last("error").code, "room_closed");
  assert.equal(controller.closed, true);
});

test("malformed and disallowed messages are rejected", () => {
  const manager = makeManager();
  const host = new FakeConnection();

  // Wrong version and invalid JSON.
  manager.handleMessage(host, JSON.stringify({ v: 2, type: "host_create" }));
  assert.equal(host.last("error").code, "bad_message");
  manager.handleMessage(host, "not json");
  assert.equal(host.last("error").code, "bad_message");

  // First message must be host_create or join.
  const stray = new FakeConnection();
  manager.handleMessage(stray, frame({ type: "input", t: 1, steer: 0, throttle: 0, brake: 0 }));
  assert.equal(stray.last("error").code, "not_allowed");

  // Unknown room.
  const joiner = new FakeConnection();
  manager.handleMessage(joiner, frame({ type: "join", code: "AAAAA", name: "Sveto" }));
  assert.equal(joiner.last("error").code, "room_not_found");

  // Invalid name.
  const { code } = createRoom(manager);
  const badName = new FakeConnection();
  manager.handleMessage(badName, frame({ type: "join", code, name: "   " }));
  assert.equal(badName.last("error").code, "name_invalid");

  // Wrong role: host cannot send input, controller cannot send event.
  manager.handleMessage(
    host,
    frame({ type: "input", t: 1, steer: 0, throttle: 0, brake: 0 })
  );
  assert.equal(host.last("error").code, "not_allowed");
});

test("room rejects a fifth controller", () => {
  const manager = makeManager();
  const { code } = createRoom(manager);
  for (let i = 0; i < 4; i += 1) {
    manager.handleMessage(new FakeConnection(), frame({ type: "join", code, name: `P${i}` }));
  }
  const fifth = new FakeConnection();
  manager.handleMessage(fifth, frame({ type: "join", code, name: "late" }));
  assert.equal(fifth.last("error").code, "room_full");
});

test("a controller resumes its slot with a valid token", () => {
  const manager = makeManager({ reconnectWindowMs: 1000 });
  const { host, code } = createRoom(manager);
  const controller = new FakeConnection();
  manager.handleMessage(controller, frame({ type: "join", code, name: "Sveto" }));
  const token = controller.last("joined").resumeToken as string;

  manager.handleDisconnect(controller);
  assert.equal(host.last("player_left").reason, "disconnect");

  const reconnected = new FakeConnection();
  manager.handleMessage(
    reconnected,
    frame({ type: "join", code, name: "Sveto", resumeToken: token })
  );

  const joined = reconnected.last("joined");
  assert.equal(joined.playerId, "p1");
  assert.equal(joined.slot, 0);
  assert.equal(host.last("player_joined").resumed, true);
});

test("a slot is freed once the reconnect window expires", async () => {
  const manager = makeManager({ reconnectWindowMs: 20, randomCode: () => "AAAAA" });
  const { host, code } = createRoom(manager);
  const controller = new FakeConnection();
  manager.handleMessage(controller, frame({ type: "join", code, name: "Sveto" }));
  const token = controller.last("joined").resumeToken as string;

  manager.handleDisconnect(controller);
  await delay(60);

  const late = new FakeConnection();
  manager.handleMessage(late, frame({ type: "join", code, name: "Late", resumeToken: token }));

  const joined = late.last("joined");
  assert.notEqual(joined.playerId, "p1");
  assert.equal(host.messages("player_joined").length, 2);
});

test("rate limiting rejects and eventually closes a flooding socket", () => {
  const manager = makeManager();
  const { code } = createRoom(manager);
  const controller = new FakeConnection();
  manager.handleMessage(controller, frame({ type: "join", code, name: "Flood" }));

  for (let i = 0; i < 200; i += 1) {
    manager.handleMessage(controller, frame({ type: "ping", t: i }));
  }

  assert.equal(controller.last("error").code, "rate_limited");
  assert.equal(controller.closed, true);
});

test("ping is answered with a matching pong", () => {
  const manager = makeManager();
  const { host, code } = createRoom(manager);
  const controller = new FakeConnection();
  manager.handleMessage(controller, frame({ type: "join", code, name: "Sveto" }));
  manager.handleMessage(controller, frame({ type: "ping", t: 12345 }));
  assert.equal(controller.last("pong").t, 12345);

  manager.handleMessage(host, frame({ type: "ping", t: 7 }));
  assert.equal(host.last("pong").t, 7);
});

test("default reconnect window matches the protocol", () => {
  assert.equal(RECONNECT_WINDOW_MS, 30_000);
});
