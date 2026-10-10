/** Tiny static file server used by the relay so one HTTPS origin can serve the controller
 * page (phones) and the three.js host build, plus the `wss` endpoint. Phones need a secure
 * context for motion sensors, and the web host needs the same origin to avoid mixed content.
 *
 * Mounts let us serve several roots from one origin, e.g. `/` -> controller and
 * `/game/` -> the host build.
 *
 * Hardened: request paths are containment-checked lexically *and* after `realpath` (so a symlink
 * cannot escape a mount root), dotfiles/dot-directories are never served, and responses carry
 * `X-Content-Type-Options: nosniff`. */
import { readFile, realpath } from "node:fs";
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
  // Certificates served for device trust (e.g. the mkcert root CA); iOS Safari needs the
  // x-x509-ca-cert type to offer a profile install.
  ".crt": "application/x-x509-ca-cert",
  ".cer": "application/x-x509-ca-cert",
  ".pem": "application/x-pem-file",
};

export interface StaticMount {
  /** URL prefix, e.g. "/game". "/" is the catch-all fallback. */
  prefix: string;
  /** Filesystem root to serve under that prefix. */
  root: string;
  /** Extra response headers for files served from this mount (e.g. CSP, Referrer-Policy). */
  headers?: Record<string, string>;
}

interface NormalizedMount {
  prefix: string;
  root: string;
  headers: Record<string, string>;
}

function normalizeMount(mount: StaticMount): NormalizedMount {
  const prefix =
    !mount.prefix || mount.prefix === "/"
      ? "/"
      : "/" + mount.prefix.replace(/^\/+|\/+$/g, "");
  return { prefix, root: resolve(mount.root), headers: mount.headers ?? {} };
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
    // Never serve dotfiles/dot-directories (`.env`, `.git`, keys, ...).
    if (hasDotSegment(relative)) {
      res.writeHead(404);
      res.end("not found");
      return;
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

    // Resolve symlinks so a link inside a mount root cannot point outside it.
    realpath(matched.mount.root, (rootError, realRoot) => {
      if (rootError) {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      realpath(filePath, (fileError, realFile) => {
        if (fileError) {
          res.writeHead(404);
          res.end("not found");
          return;
        }
        if (realFile !== realRoot && !realFile.startsWith(realRoot + sep)) {
          res.writeHead(403);
          res.end("forbidden");
          return;
        }
        readFile(realFile, (error, data) => {
          if (error) {
            res.writeHead(404);
            res.end("not found");
            return;
          }
          res.writeHead(200, {
            "content-type": CONTENT_TYPES[extname(realFile)] ?? "application/octet-stream",
            "x-content-type-options": "nosniff",
            ...matched.mount.headers,
          });
          res.end(data);
        });
      });
    });
  };
}

/** True when any request-path segment starts with "." (e.g. `.env`, `.git/config`). `.`/`..`
 *  are left to the containment check so a traversal attempt stays a 403, not a 404. */
function hasDotSegment(requestPath: string): boolean {
  return requestPath
    .split("/")
    .some((segment) => segment.startsWith(".") && segment !== "." && segment !== "..");
}
