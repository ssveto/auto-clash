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
 */
import { context } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const labRoot = resolve(here, "..");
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

const mode = process.argv[2];
const ctx = await context(options);

if (mode === "--serve") {
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: labRoot, port: 8000 });
  console.log(`Driving Lab serving on http://localhost:${port}/`);
} else if (mode === "--watch") {
  await ctx.watch();
  console.log("Driving Lab watching for changes…");
} else {
  await ctx.rebuild();
  await ctx.dispose();
}
