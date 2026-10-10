/**
 * Build script for the Driving Lab.
 *
 * The lab imports the real host/controller source, which imports `three` and
 * `@dimforge/rapier3d-compat` from `host/node_modules`. The lab also has its own copies (for
 * typechecking). If esbuild bundles both, you get TWO Rapier wasm instances and the host's stays
 * uninitialised (`Cannot read properties of undefined (reading 'rawshape_cuboid')`), plus two THREE
 * copies whose classes fail `instanceof`. The plugin below resolves those two package names (and
 * `three/...` subpaths) against `host/node_modules`, so exactly one instance of each is bundled.
 *
 *   node scripts/build.mjs            # one-shot build -> dist/main.js
 *   node scripts/build.mjs --watch    # rebuild on change
 *   node scripts/build.mjs --serve    # dev server on :8000 serving the lab dir
 *
 * `--serve` uses the small static server below instead of esbuild's own: the lab needs to ALSO
 * serve the game's track content, which lives in `host/content/` (git-ignored, built by tools/osm).
 * The server maps `/content/*` -> `host/content/*` so the host's `loadTrack` (`?track=<id>`) works
 * in the lab unchanged. Everything else is served from the lab folder.
 */
import { context } from "esbuild";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const labRoot = resolve(here, "..");
const contentRoot = resolve(labRoot, "..", "host", "content");
const hostModules = resolve(labRoot, "..", "host", "node_modules");
const threeDir = resolve(hostModules, "three");
const rapierDir = resolve(hostModules, "@dimforge/rapier3d-compat");

/** Force the shared runtime packages to resolve from the host, so there is a single instance. */
const dedupeHostDeps = {
  name: "dedupe-host-deps",
  setup(build) {
    build.onResolve({ filter: /^three$/ }, () => ({
      path: resolve(threeDir, "build/three.module.js"),
    }));
    build.onResolve({ filter: /^three\// }, (args) => ({
      path: resolve(threeDir, args.path.slice("three/".length)),
    }));
    build.onResolve({ filter: /^@dimforge\/rapier3d-compat$/ }, () => ({
      path: resolve(rapierDir, "dist/rapier.mjs"),
    }));
    build.onResolve({ filter: /^@dimforge\/rapier3d-compat\// }, (args) => ({
      path: resolve(rapierDir, args.path.slice("@dimforge/rapier3d-compat/".length)),
    }));
  },
};

const options = {
  entryPoints: [resolve(labRoot, "src/main.ts")],
  bundle: true,
  format: "iife",
  outfile: resolve(labRoot, "dist/main.js"),
  sourcemap: true,
  logLevel: "info",
  plugins: [dedupeHostDeps],
};

/** Minimal static server: `/content/*` -> host/content, everything else -> the lab folder. */
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};

/** Serve the lab (+ `/content` -> host/content) and resolve once listening. */
function serveLab(port) {
  const server = createServer(async (req, res) => {
    let urlPath;
    try {
      urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
    } catch {
      res.writeHead(400);
      res.end("bad request");
      return;
    }
    if (urlPath === "/" || urlPath === "") {
      urlPath = "/index.html";
    }
    // Never serve dotfiles/dot-directories (keys, .git, ...).
    if (urlPath.split("/").some((part) => part.startsWith(".") && part !== "." && part !== "..")) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    const fromContent = urlPath === "/content" || urlPath.startsWith("/content/");
    const root = fromContent ? contentRoot : labRoot;
    const relative = fromContent ? urlPath.slice("/content".length) || "/" : urlPath;
    const filePath = resolve(root, "." + relative);
    if (filePath !== root && !filePath.startsWith(root + sep)) {
      res.writeHead(403);
      res.end("forbidden");
      return;
    }
    try {
      if (!(await stat(filePath)).isFile()) {
        throw new Error("not a file");
      }
      const data = await readFile(filePath);
      res.writeHead(200, {
        "content-type": MIME[extname(filePath)] ?? "application/octet-stream",
      });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end("not found");
    }
  });
  return new Promise((ready) => server.listen(port, () => ready({ server, port })));
}

const mode = process.argv[2];
const ctx = await context(options);

if (mode === "--serve") {
  await ctx.watch();
  const port = Number(process.env.PORT ?? 8000);
  const served = await serveLab(port);
  console.log(
    `Driving Lab serving on http://localhost:${served.port}/  (tracks: /content/* -> host/content)`
  );
} else if (mode === "--watch") {
  await ctx.watch();
  console.log("Driving Lab watching for changes…");
} else {
  await ctx.rebuild();
  await ctx.dispose();
}
