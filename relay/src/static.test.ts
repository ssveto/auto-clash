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
  // Mirror the real layout: `index.html` at the mount root, build output under `dist/`.
  mkdirSync(join(controller, "dist"));
  mkdirSync(join(game, "dist"));
  writeFileSync(join(controller, "index.html"), "controller-home");
  writeFileSync(join(controller, "dist", "main.js"), "controller-js");
  writeFileSync(join(game, "index.html"), "game-home");
  writeFileSync(join(game, "dist", "index.wasm"), "wasm-bytes");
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

async function request(
  handler: ReturnType<typeof createStaticRouter>,
  url: string,
  method = "GET"
): Promise<FakeResponse> {
  const res = new FakeResponse();
  handler({ url, method } as IncomingMessage, res as unknown as ServerResponse);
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
  assert.equal((await request(handler, "/dist/main.js")).body, "controller-js");
});

test("router: sets application/wasm for .wasm", async () => {
  const { controller, game } = makeFixture();
  const handler = createStaticRouter([
    { prefix: "/game", root: game },
    { prefix: "/", root: controller },
  ]);
  const res = await request(handler, "/game/dist/index.wasm");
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
  assert.equal((await request(handler, "/dist/nope.js")).status, 404);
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
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(outside, "OUTSIDE");
  symlinkSync(outside, join(root, "dist", "link.txt"));
  const handler = createStaticRouter([{ prefix: "/", root }]);
  assert.equal((await request(handler, "/dist/link.txt")).status, 403);
});

test("router: sets X-Content-Type-Options: nosniff", async () => {
  const { controller } = makeFixture();
  const handler = createStaticRouter([{ prefix: "/", root: controller }]);
  const res = await request(handler, "/dist/main.js");
  assert.equal(res.status, 200);
  assert.equal(res.headers["x-content-type-options"], "nosniff");
});

test("router: a NUL or control byte is a bad request, never an uncaught exception", async () => {
  // Regression: `fs.realpath` throws *synchronously* on a NUL, which killed the whole relay.
  const { controller } = makeFixture();
  const handler = createStaticRouter([{ prefix: "/", root: controller }]);
  assert.equal((await request(handler, "/%00")).status, 400);
  assert.equal((await request(handler, "/%00.html")).status, 400);
  assert.equal((await request(handler, "/%0a")).status, 400);
  assert.equal((await request(handler, "/%7f")).status, 400);
  // The router still works on the same handler afterwards.
  assert.equal((await request(handler, "/")).status, 200);
});

test("router: refuses methods other than GET/HEAD", async () => {
  const { controller } = makeFixture();
  const handler = createStaticRouter([{ prefix: "/", root: controller }]);
  const posted = await request(handler, "/index.html", "POST");
  assert.equal(posted.status, 405);
  assert.equal(posted.headers["allow"], "GET, HEAD");
  assert.equal((await request(handler, "/index.html", "OPTIONS")).status, 405);
  assert.equal((await request(handler, "/index.html", "HEAD")).status, 200);
});

test("router: only the allow-listed web assets are reachable", async () => {
  const base = mkdtempSync(join(tmpdir(), "relay-static-"));
  const root = join(base, "app");
  mkdirSync(join(root, "dist"), { recursive: true });
  mkdirSync(join(root, "content", "city"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, "node_modules", "left-pad"), { recursive: true });
  writeFileSync(join(root, "index.html"), "home");
  writeFileSync(join(root, "package.json"), '{"name":"app"}');
  writeFileSync(join(root, "tsconfig.json"), "{}");
  writeFileSync(join(root, "dist", "main.js"), "js");
  writeFileSync(join(root, "dist", "main.js.map"), "{}");
  writeFileSync(join(root, "dist", "rootCA.crt"), "CERT");
  writeFileSync(join(root, "dist", "cert-key.pem"), "PRIVATE KEY");
  writeFileSync(join(root, "content", "manifest.json"), '{"tracks":[]}');
  writeFileSync(join(root, "content", "city", "track.json"), "{}");
  writeFileSync(join(root, "src", "main.ts"), "export {};");
  writeFileSync(join(root, "node_modules", "left-pad", "index.js"), "module.exports={}");
  const handler = createStaticRouter([{ prefix: "/", root }]);

  // Allowed: the page, the bundle, track content, and the public root CA.
  assert.equal((await request(handler, "/")).status, 200);
  assert.equal((await request(handler, "/dist/main.js")).status, 200);
  assert.equal((await request(handler, "/content/manifest.json")).status, 200);
  assert.equal((await request(handler, "/content/city/track.json")).status, 200);
  assert.equal((await request(handler, "/dist/rootCA.crt")).status, 200);

  // Refused: project metadata, sources, sourcemaps, dependency trees, private keys.
  assert.equal((await request(handler, "/package.json")).status, 404);
  assert.equal((await request(handler, "/tsconfig.json")).status, 404);
  assert.equal((await request(handler, "/src/main.ts")).status, 404);
  assert.equal((await request(handler, "/node_modules/left-pad/index.js")).status, 404);
  assert.equal((await request(handler, "/dist/main.js.map")).status, 404);
  assert.equal((await request(handler, "/dist/cert-key.pem")).status, 404);
});
