import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { IncomingMessage, ServerResponse } from "node:http";

import { createStaticRouter, matchMount } from "./static.js";

test("matchMount: longer prefix wins", () => {
  const mounts = [
    { prefix: "/", root: "/controller" },
    { prefix: "/game", root: "/game" },
  ];
  const matched = matchMount(mounts, "/game/index.html");
  assert.equal(matched?.mount.root, "/game");
  assert.equal(matched?.relative, "/index.html");
});

test("matchMount: prefix root becomes /index.html target", () => {
  const mounts = [{ prefix: "/game", root: "/game" }];
  assert.equal(matchMount(mounts, "/game")?.relative, "/");
  assert.equal(matchMount(mounts, "/game/")?.relative, "/");
});

test("matchMount: does not match a prefix on a partial segment boundary", () => {
  const mounts = [
    { prefix: "/", root: "/controller" },
    { prefix: "/game", root: "/game" },
  ];
  const matched = matchMount(mounts, "/gamer");
  assert.equal(matched?.mount.root, "/controller");
});

test("matchMount: falls back to the / mount", () => {
  const mounts = [
    { prefix: "/game", root: "/game" },
    { prefix: "/", root: "/controller" },
  ];
  assert.equal(matchMount(mounts, "/main.js")?.mount.root, "/controller");
});

function makeFixture(): { controller: string; game: string } {
  const base = mkdtempSync(join(tmpdir(), "relay-static-"));
  const controller = join(base, "controller");
  const game = join(base, "game");
  mkdirSync(controller);
  mkdirSync(game);
  writeFileSync(join(controller, "index.html"), "controller-home");
  writeFileSync(join(controller, "main.js"), "controller-js");
  writeFileSync(join(game, "index.html"), "game-home");
  writeFileSync(join(game, "index.wasm"), "wasm-bytes");
  return { controller, game };
}

class FakeResponse {
  status = 0;
  headers: Record<string, string> = {};
  body = "";
  private settle!: (value: FakeResponse) => void;
  readonly done: Promise<FakeResponse>;
  constructor() {
    this.done = new Promise((resolve) => {
      this.settle = resolve;
    });
  }
  writeHead(status: number, headers?: Record<string, string>): this {
    this.status = status;
    if (headers) this.headers = headers;
    return this;
  }
  end(data?: string | Buffer): this {
    this.body = data === undefined ? "" : String(data);
    this.settle(this);
    return this;
  }
}

async function request(handler: ReturnType<typeof createStaticRouter>, url: string): Promise<FakeResponse> {
  const res = new FakeResponse();
  handler({ url } as IncomingMessage, res as unknown as ServerResponse);
  return res.done;
}

test("router: serves /game/ from the game root and / from the controller root", async () => {
  const { controller, game } = makeFixture();
  const handler = createStaticRouter([
    { prefix: "/game", root: game },
    { prefix: "/", root: controller },
  ]);

  assert.equal((await request(handler, "/game/")).body, "game-home");
  assert.equal((await request(handler, "/")).body, "controller-home");
  assert.equal((await request(handler, "/main.js")).body, "controller-js");
});

test("router: sets application/wasm for .wasm", async () => {
  const { controller, game } = makeFixture();
  const handler = createStaticRouter([
    { prefix: "/game", root: game },
    { prefix: "/", root: controller },
  ]);
  const res = await request(handler, "/game/index.wasm");
  assert.equal(res.status, 200);
  assert.equal(res.headers["content-type"], "application/wasm");
});

test("router: blocks traversal out of a mount root", async () => {
  const { controller, game } = makeFixture();
  const handler = createStaticRouter([
    { prefix: "/game", root: game },
    { prefix: "/", root: controller },
  ]);
  const res = await request(handler, "/game/../controller/index.html");
  assert.equal(res.status, 403);
});

test("router: missing file is 404", async () => {
  const { controller, game } = makeFixture();
  const handler = createStaticRouter([
    { prefix: "/game", root: game },
    { prefix: "/", root: controller },
  ]);
  assert.equal((await request(handler, "/nope.js")).status, 404);
});

test("router: never serves dotfiles", async () => {
  const { controller } = makeFixture();
  writeFileSync(join(controller, ".env"), "SECRET=1");
  const handler = createStaticRouter([{ prefix: "/", root: controller }]);
  assert.equal((await request(handler, "/.env")).status, 404);
});

test("router: blocks a symlink escaping the mount root", async () => {
  const base = mkdtempSync(join(tmpdir(), "relay-static-"));
  const root = join(base, "root");
  const outside = join(base, "outside.txt");
  mkdirSync(root);
  writeFileSync(outside, "OUTSIDE");
  symlinkSync(outside, join(root, "link.txt"));
  const handler = createStaticRouter([{ prefix: "/", root }]);
  assert.equal((await request(handler, "/link.txt")).status, 403);
});

test("router: sets X-Content-Type-Options: nosniff", async () => {
  const { controller } = makeFixture();
  const handler = createStaticRouter([{ prefix: "/", root: controller }]);
  const res = await request(handler, "/main.js");
  assert.equal(res.status, 200);
  assert.equal(res.headers["x-content-type-options"], "nosniff");
});
