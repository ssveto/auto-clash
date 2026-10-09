#!/usr/bin/env node
/**
 * Headless browser bench for the three.js host.
 *
 * Launches Chromium (headless, hardware WebGL via ANGLE/Vulkan), loads the host, optionally
 * drives P1/P2 from the keyboard, and prints the HUD frame stats (FPS, draw calls, triangles,
 * colliders, per-view ms) plus the actual GL renderer string. Optional screenshot.
 *
 * No dependencies: uses Node's global `fetch`/`WebSocket` (Node >= 22) and `child_process`.
 *
 *   cd host && npm run build
 *   # relay serving host at :8443 (see docs/BENCH.md)
 *   node scripts/browser_bench.mjs \
 *     --url "http://localhost:8443/game/?track=banja_luka&local=1&players=4&start=1" \
 *     --drive 5000 --out /tmp/city4.png
 *
 * `&start=1` skips the main menu so the bench boots straight into the game.
 *
 * The printed `renderer` must contain your GPU (e.g. "Intel ... HD Graphics 530"); if it says
 * "SwiftShader" the number is software and NOT the real frame rate.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const args = { settle: 8000, drive: 0, port: 9333, samples: 3, chromium: "chromium" };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith("--")) continue;
    const value = argv[i + 1];
    args[key.slice(2)] = value;
    i += 1;
  }
  if (!args.url) {
    console.error("usage: browser_bench.mjs --url <host-url> [--out shot.png] [--settle ms] [--drive ms] [--port n]");
    process.exit(2);
  }
  return args;
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      const p = this.pending.get(m.id);
      if (p) {
        this.pending.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
      }
    });
  }
  send(method, params = {}) {
    const id = (this.id += 1);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const { result } = await this.send("Runtime.evaluate", { expression, returnByValue: true });
    return result.value;
  }
}

const args = parseArgs(process.argv.slice(2));
const profile = mkdtempSync(join(tmpdir(), "racer-bench-"));
const chrome = spawn(
  args.chromium,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--use-angle=vulkan", // hardware GL; the printed renderer confirms it
    "--enable-unsafe-swiftshader", // never hard-fail; renderer string reveals a software fallback
    "--force-device-scale-factor=1",
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${args.port}`,
    "--window-size=1280,720",
    args.url,
  ],
  { stdio: "ignore", detached: true }
);

let cdp;
let exitCode = 0;
try {
  // Wait for the DevTools endpoint, then attach to the page.
  let page = null;
  for (let i = 0; i < 80 && !page; i += 1) {
    try {
      const list = await (await fetch(`http://localhost:${args.port}/json/list`)).json();
      page = list.find((t) => t.type === "page");
    } catch {
      /* not up yet */
    }
    if (!page) await sleep(250);
  }
  if (!page) throw new Error("Chromium DevTools endpoint did not come up");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res);
    ws.addEventListener("error", rej);
  });
  cdp = new CDP(ws);
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");

  // Wait for the HUD to exist (the app booted), then let it settle.
  for (let i = 0; i < 60; i += 1) {
    const ready = await cdp.eval("!!document.querySelector('.hud-stats')");
    if (ready) break;
    await sleep(250);
  }
  await sleep(Number(args.settle));

  const KEYS = [
    { code: "KeyW", key: "w" },
    { code: "ArrowUp", key: "ArrowUp" },
  ];
  const keyEvent = (type, code, key) =>
    cdp.eval(
      `window.dispatchEvent(new KeyboardEvent('${type}', { code: '${code}', key: '${key}' }))`
    );
  if (Number(args.drive) > 0) {
    // Re-assert periodically: a window blur clears held keys in KeyboardSource.
    const deadline = Date.now() + Number(args.drive);
    while (Date.now() < deadline) {
      for (const k of KEYS) {
        await keyEvent("keydown", k.code, k.key);
      }
      await sleep(200);
    }
  }

  const probe = `(() => {
    const c = document.getElementById('game');
    const gl = c && c.getContext('webgl2');
    const dbg = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return JSON.stringify({
      status: document.querySelector('.hud-status')?.textContent,
      banner: document.querySelector('.hud-countdown')?.textContent,
      stats: document.querySelector('.hud-stats')?.textContent,
      canvas: c ? [c.width, c.height] : null,
      renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : String(gl && gl.getParameter(gl.RENDERER)),
    });
  })()`;
  for (let i = 0; i < Number(args.samples); i += 1) {
    console.log(`sample ${i}:`, await cdp.eval(probe));
    if (i + 1 < Number(args.samples)) await sleep(1000);
  }

  if (args.out) {
    const cap = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(args.out, Buffer.from(cap.data, "base64"));
    console.log(`screenshot: ${args.out}`);
  }

  if (Number(args.drive) > 0) {
    for (const k of KEYS) {
      await keyEvent("keyup", k.code, k.key);
    }
  }
} catch (err) {
  console.error("bench failed:", err);
  exitCode = 1;
} finally {
  try {
    process.kill(-chrome.pid, "SIGTERM"); // kill the whole detached group
  } catch {
    /* already gone */
  }
  await sleep(600); // let Chromium release the profile before removing it
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}
process.exit(exitCode);
