/** Tiny static file server used by the relay so one HTTPS origin can serve the controller
 * page (phones), the Godot web build (host) and the `wss` endpoint. Phones need a secure
 * context for motion sensors, and the web host needs the same origin to avoid mixed content.
 *
 * Mounts let us serve several roots from one origin, e.g. `/` -> controller and
 * `/game/` -> the Godot web export. */
import { readFile } from "node:fs";
import { extname, resolve, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".glb": "model/gltf-binary",
  ".pck": "application/octet-stream",
  ".data": "application/octet-stream",
  ".woff2": "font/woff2",
};

export interface StaticMount {
  /** URL prefix, e.g. "/game". "/" is the catch-all fallback. */
  prefix: string;
  /** Filesystem root to serve under that prefix. */
  root: string;
}

interface NormalizedMount {
  prefix: string;
  root: string;
}

function normalizeMount(mount: StaticMount): NormalizedMount {
  const prefix =
    !mount.prefix || mount.prefix === "/"
      ? "/"
      : "/" + mount.prefix.replace(/^\/+|\/+$/g, "");
  return { prefix, root: resolve(mount.root) };
}

function normalizeMounts(mounts: StaticMount[]): NormalizedMount[] {
  return mounts
    .map(normalizeMount)
    .sort((a, b) => b.prefix.length - a.prefix.length);
}

/** Find the mount for a decoded request path. Longer prefixes win; "/" is the fallback.
 * Returns the mount and the path relative to it, or null when nothing matches. */
export function matchMount(
  mounts: StaticMount[],
  requestPath: string
): { mount: NormalizedMount; relative: string } | null {
  for (const mount of normalizeMounts(mounts)) {
    if (mount.prefix === "/") {
      return { mount, relative: requestPath };
    }
    if (requestPath === mount.prefix || requestPath.startsWith(mount.prefix + "/")) {
      const relative = requestPath.slice(mount.prefix.length);
      return { mount, relative: relative === "" ? "/" : relative };
    }
  }
  return null;
}

export function createStaticRouter(
  mounts: StaticMount[]
): (req: IncomingMessage, res: ServerResponse) => void {
  if (mounts.length === 0) {
    throw new Error("createStaticRouter needs at least one mount");
  }
  return (req, res) => {
    const rawPath = (req.url ?? "/").split("?")[0];
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawPath);
    } catch {
      res.writeHead(400);
      res.end("bad request");
      return;
    }

    const matched = matchMount(mounts, decoded);
    if (matched === null) {
      res.writeHead(404);
      res.end("not found");
      return;
    }

    let relative = matched.relative;
    if (relative === "/" || relative === "") {
      relative = "/index.html";
    }

    const filePath = resolve(matched.mount.root, `.${relative}`);
    const inside =
      filePath === matched.mount.root ||
      filePath.startsWith(matched.mount.root + sep);
    if (!inside) {
      res.writeHead(403);
      res.end("forbidden");
      return;
    }

    readFile(filePath, (error, data) => {
      if (error) {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      res.writeHead(200, {
        "content-type": CONTENT_TYPES[extname(filePath)] ?? "application/octet-stream",
      });
      res.end(data);
    });
  };
}
