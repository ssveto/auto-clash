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
 * `--uncapped` disables vsync + the frame-rate limit (`--disable-gpu-vsync
 * --disable-frame-rate-limit`), so the HUD reports the real, un-throttled frame rate and the
 * headroom above 60 fps becomes visible. Without it the numbers sit on the 16.7 ms vsync
 * boundary and hide the GPU cost of a change.
 *
 * The printed `renderer` must contain your GPU (e.g. "Intel ... HD Graphics 530"); if it says
 * "SwiftShader" the number is software and NOT the real frame rate.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Flags that take no value (`--uncapped`), so the parser must not eat the next arg. */
const BOOLEAN_FLAGS = new Set(["uncapped"]);

function parseArgs(argv) {
  const args = {
    settle: 8000,
    drive: 0,
    port: 9333,
    samples: 3,
    duration: 0,
    chromium: "chromium",
    uncapped: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith("--")) continue;
    const name = key.slice(2);
    if (BOOLEAN_FLAGS.has(name)) {
      args[name] = true;
      continue;
    }
    args[name] = argv[i + 1];
    i += 1;
  }
  if (!args.url) {
    console.error(
      "usage: browser_bench.mjs --url <host-url> [--uncapped] [--out shot.png] [--settle ms] [--drive ms] [--duration ms] [--samples n] [--port n]"
    );
    process.exit(2);
  }
  return args;
}

/** Pull the numeric frame budget out of the HUD text. `tris` may be "71.0k" or a plain count. */
function parseStats(text) {
  if (typeof text !== "string") return null;
  const frame = /FPS\s+(\d+)\s+frame\s+([\d.]+)\s*ms/.exec(text);
  const draws = /draws\s+(\d+)\s+tris\s+([\d.]+)\s*(k?)/.exec(text);
  const tris = draws ? Number(draws[2]) * (draws[3] === "k" ? 1 : 0.001) : null;
  return {
    fps: frame ? Number(frame[1]) : null,
    frameMs: frame ? Number(frame[2]) : null,
    draws: draws ? Number(draws[1]) : null,
    trisK: tris,
  };
}

const average = (values) => {
  const usable = values.filter((value) => value !== null && Number.isFinite(value));
  return usable.length > 0 ? usable.reduce((sum, value) => sum + value, 0) / usable.length : null;
};

const format = (value, digits = 1) => (value === null ? "n/a" : value.toFixed(digits));

/** Nearest-rank percentile on an ascending array. */
const percentile = (sorted, p) => {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[index];
};

/** Print the long-run frame series: percentiles, dropped-frame counts, long tasks, heap sawtooth. */
function printFrameReport(data, durationMs) {
  const frames = (data.frames ?? []).filter((value) => Number.isFinite(value) && value > 0);
  if (frames.length === 0) {
    console.log("frame series: no frames captured");
    return;
  }
  const sorted = [...frames].sort((a, b) => a - b);
  const mean = frames.reduce((sum, value) => sum + value, 0) / frames.length;
  const over1 = frames.filter((value) => value > 16.7).length;
  const over2 = frames.filter((value) => value > 33.3).length;
  console.log(
    `frame series: ${frames.length} frames over ${(durationMs / 1000).toFixed(1)}s  ` +
      `mean ${mean.toFixed(2)}ms (${(1000 / mean).toFixed(0)} fps)  ` +
      `p50 ${percentile(sorted, 0.5).toFixed(2)}  p95 ${percentile(sorted, 0.95).toFixed(2)}  ` +
      `p99 ${percentile(sorted, 0.99).toFixed(2)}  max ${sorted[sorted.length - 1].toFixed(2)}`
  );
  console.log(
    `  hitches: >16.7ms ${over1} (${((over1 / frames.length) * 100).toFixed(1)}%)  ` +
      `>33.3ms ${over2} (${((over2 / frames.length) * 100).toFixed(1)}%)`
  );
  const long = data.long ?? [];
  if (long.length > 0) {
    const sortedLong = [...long].sort((a, b) => a - b);
    const total = long.reduce((sum, value) => sum + value, 0);
    console.log(
      `  long tasks: ${long.length}  total ${total.toFixed(0)}ms  worst ${sortedLong[sortedLong.length - 1].toFixed(0)}ms`
    );
  } else {
    console.log("  long tasks: none > 50ms");
  }
  const mem = (data.mem ?? []).map((value) => value / 1048576);
  if (mem.length > 1) {
    const lo = Math.min(...mem);
    const hi = Math.max(...mem);
    console.log(`  heap: ${lo.toFixed(1)}-${hi.toFixed(1)} MB (sawtooth ${(hi - lo).toFixed(1)} MB)`);
  }
  if (typeof data.scale === "number") {
    console.log(`  render scale: ${data.scale.toFixed(2)}`);
  }
}

/**
 * Page-side frame recorder: pushes wall-clock rAF deltas into `window.__frames`, long tasks into
 * `window.__long` (a stutter that exceeds one vsync), and `usedJSHeapSize` samples into `window.__mem`
 * (rising heap between GCs = per-frame allocation churn). Read back with {@link RECORDER_READ}.
 */
const RECORDER_INSTALL = `(() => {
  window.__frames = [];
  window.__long = [];
  window.__mem = [];
  window.__rec = true;
  let last = performance.now();
  const tick = () => {
    const t = performance.now();
    window.__frames.push(t - last);
    last = t;
    if (window.__rec) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.__long.push(entry.duration);
    }).observe({ entryTypes: ['longtask'] });
  } catch (error) {}
  window.__memTimer = setInterval(() => {
    if (performance.memory) window.__mem.push(performance.memory.usedJSHeapSize);
  }, 250);
  return true;
})()`;

const RECORDER_READ = `(() => {
  window.__rec = false;
  clearInterval(window.__memTimer);
  return JSON.stringify({ frames: window.__frames, long: window.__long, mem: window.__mem, scale: window.__renderScale });
})()`;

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
const chromeFlags = [
  "--headless=new",
  // Chromium's sandbox needs host privileges that CI/dev boxes usually lack. Pass
  // BENCH_SANDBOX=1 to keep it on (e.g. a shared machine) at the cost of a possible launch failure.
  ...(process.env.BENCH_SANDBOX === "1" ? [] : ["--no-sandbox"]),
  "--disable-dev-shm-usage",
  "--use-angle=vulkan", // hardware GL; the printed renderer confirms it
  "--enable-unsafe-swiftshader", // never hard-fail; renderer string reveals a software fallback
  "--force-device-scale-factor=1",
  `--user-data-dir=${profile}`,
  `--remote-debugging-port=${args.port}`,
];
if (args.uncapped) {
  // Expose headroom: without these the frame sits on the 16.7 ms vsync boundary.
  chromeFlags.push("--disable-gpu-vsync", "--disable-frame-rate-limit");
}
chromeFlags.push("--window-size=1280,720", args.url);
const chrome = spawn(args.chromium, chromeFlags, { stdio: "ignore", detached: true });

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
  const durationMs = Number(args.duration) || 0;
  const driveMs = Number(args.drive) || 0;
  if (durationMs > 0) {
    await cdp.eval(RECORDER_INSTALL);
  }
  const runMs = Math.max(driveMs, durationMs);
  if (runMs > 0) {
    // Re-assert periodically: a window blur clears held keys in KeyboardSource.
    const deadline = Date.now() + runMs;
    while (Date.now() < deadline) {
      if (driveMs > 0) {
        for (const k of KEYS) {
          await keyEvent("keydown", k.code, k.key);
        }
      }
      await sleep(200);
    }
  }
  if (durationMs > 0) {
    const raw = await cdp.eval(RECORDER_READ);
    try {
      printFrameReport(JSON.parse(raw), durationMs);
    } catch (error) {
      console.error("frame report failed:", error);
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
      scale: window.__renderScale,
      renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : String(gl && gl.getParameter(gl.RENDERER)),
    });
  })()`;
  const rows = [];
  let renderer = "unknown";
  for (let i = 0; i < Number(args.samples); i += 1) {
    const raw = await cdp.eval(probe);
    console.log(`sample ${i}:`, raw);
    try {
      const json = JSON.parse(raw);
      rows.push(parseStats(json.stats));
      if (json.renderer) renderer = json.renderer;
    } catch {
      rows.push(null);
    }
    if (i + 1 < Number(args.samples)) await sleep(1000);
  }

  const summary = {
    fps: average(rows.map((row) => row?.fps ?? null)),
    frameMs: average(rows.map((row) => row?.frameMs ?? null)),
    draws: average(rows.map((row) => row?.draws ?? null)),
    trisK: average(rows.map((row) => row?.trisK ?? null)),
  };
  console.log(
    `summary${args.uncapped ? " (uncapped)" : ""}: fps=${format(summary.fps, 0)} frame=${format(summary.frameMs)}ms draws=${format(summary.draws, 0)} tris=${format(summary.trisK)}k`
  );
  console.log(`renderer: ${renderer}`);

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
