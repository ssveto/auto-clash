/** Tiny static file server used by the relay so one HTTPS origin can serve the controller
 * page (phones) and the three.js host build, plus the `wss` endpoint. Phones need a secure
 * context for motion sensors, and the web host needs the same origin to avoid mixed content.
 *
 * Mounts let us serve several roots from one origin, e.g. `/` -> controller and
 * `/game/` -> the host build.
 *
 * Hardened:
 * - request paths are containment-checked lexically *and* after `realpath` (so a symlink
 *   cannot escape a mount root);
 * - dotfiles/dot-directories are never served;
 * - only a strict allow-list of top-level entries (`index.html`, `favicon.ico`, `dist/`,
 *   `content/`) is reachable, so the project trees the mounts point at (TypeScript sources,
 *   `package.json`, `tsconfig.json`, `node_modules/`, sourcemaps) are not downloadable, and a
 *   stray `*.pem` private key dropped in a mount root cannot be fetched;
 * - control bytes (including NUL) are rejected before they reach `fs`, and every failure path
 *   is caught: a bad request must never throw out of the request handler, which Node turns into
 *   an uncaughtException that kills the whole relay;
 * - responses carry `X-Content-Type-Options: nosniff`.
 */
import { readFile, realpath } from "node:fs/promises";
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
  // x-x509-ca-cert type to offer a profile install. A *certificate* is public by design; the
  // matching private keys (`.pem`/`.key`) are refused below.
  ".crt": "application/x-x509-ca-cert",
  ".cer": "application/x-x509-ca-cert",
};

/** NUL and C0/DEL control bytes: never valid in a request path. `fs.realpath` throws
 *  *synchronously* on a NUL, and a synchronous throw inside a request handler is an
 *  uncaughtException (the whole relay dies). Reject them before anything touches `fs`. */
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** The only top-level entries inside a mount root that are web assets. Everything else — source
 *  trees, `node_modules/`, project metadata, keys — is not reachable over HTTP. */
const PUBLIC_TOP_LEVEL_FILES = new Set(["index.html", "favicon.ico"]);
const PUBLIC_TOP_LEVEL_DIRS = new Set(["dist", "content"]);

/** Never served, even inside `dist/` or `content/`: source, sourcemaps and key material.
 *  `.crt`/`.cer` stay allowed (device trust, docs/HTTPS.md). */
const PRIVATE_EXTENSIONS = new Set([".ts", ".tsx", ".map", ".pem", ".key"]);
const PRIVATE_BASENAMES = new Set(["package.json", "package-lock.json", "tsconfig.json"]);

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
  return matchNormalized(normalizeMounts(mounts), requestPath);
}

/** Same as `matchMount`, for mounts normalized once by `createStaticRouter` (the hot path). */
function matchNormalized(
  mounts: NormalizedMount[],
  requestPath: string
): { mount: NormalizedMount; relative: string } | null {
  for (const mount of mounts) {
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
  // Normalize once, not on every request.
  const normalized = normalizeMounts(mounts);
  return (req, res) => {
    void serve(normalized, req, res);
  };
}

/** Resolve, containment-check, read and send one request. Never throws: every failure is a
 *  response, because an exception escaping a request handler is fatal to the process. */
async function serve(
  mounts: NormalizedMount[],
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  try {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return fail(res, 405, "method not allowed", { allow: "GET, HEAD" });
    }

    const rawPath = (req.url ?? "/").split("?")[0];
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawPath);
    } catch {
      return fail(res, 400, "bad request");
    }
    if (CONTROL_CHARS.test(decoded)) {
      return fail(res, 400, "bad request");
    }

    const matched = matchNormalized(mounts, decoded);
    if (matched === null) {
      return fail(res, 404, "not found");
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
      // A traversal attempt stays a 403 (nothing to reveal about what exists).
      return fail(res, 403, "forbidden");
    }
    // Never serve dotfiles/dot-directories (`.env`, `.git`, keys, ...).
    if (hasDotSegment(relative)) {
      return fail(res, 404, "not found");
    }
    // Only the allow-listed web assets: the project trees behind the mounts stay private.
    if (!isPublicAsset(relative)) {
      return fail(res, 404, "not found");
    }

    // Resolve symlinks so a link inside a mount root cannot point outside it.
    const realRoot = await realpath(matched.mount.root);
    const realFile = await realpath(filePath);
    if (realFile !== realRoot && !realFile.startsWith(realRoot + sep)) {
      return fail(res, 403, "forbidden");
    }

    const data = await readFile(realFile);
    res.writeHead(200, {
      "content-type": CONTENT_TYPES[extname(realFile)] ?? "application/octet-stream",
      "x-content-type-options": "nosniff",
      ...matched.mount.headers,
    });
    res.end(data);
  } catch (error) {
    if (isMissing(error)) {
      return fail(res, 404, "not found");
    }
    console.error("static handler error:", error);
    return fail(res, 500, "internal error");
  }
}

/** Write a small response and never throw (a throw here would be an uncaughtException). */
function fail(
  res: ServerResponse,
  status: number,
  body: string,
  extra?: Record<string, string>
): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(status, { "x-content-type-options": "nosniff", ...extra });
  res.end(body);
}

/** `realpath`/`readFile` failures that mean "not there" rather than "the relay broke". */
function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR";
}

/** True when any request-path segment starts with "." (e.g. `.env`, `.git/config`). `.`/`..`
 *  are left to the containment check so a traversal attempt stays a 403, not a 404. */
function hasDotSegment(requestPath: string): boolean {
  return requestPath
    .split("/")
    .some((segment) => segment.startsWith(".") && segment !== "." && segment !== "..");
}

/** True only for the allow-listed web assets: `index.html`/`favicon.ico` at a mount root, and
 *  real files under `dist/` or `content/` (never sources, sourcemaps or key material). */
function isPublicAsset(relative: string): boolean {
  const segments = relative.split("/").filter((segment) => segment !== "");
  const first = segments[0];
  if (first === undefined) {
    return true; // the mount root itself maps to index.html
  }
  if (segments.length === 1) {
    return PUBLIC_TOP_LEVEL_FILES.has(first);
  }
  if (!PUBLIC_TOP_LEVEL_DIRS.has(first)) {
    return false;
  }
  // Under dist/ or content/: allow assets, refuse metadata, sources and keys.
  const name = segments[segments.length - 1] ?? "";
  if (PRIVATE_BASENAMES.has(name)) {
    return false;
  }
  return !PRIVATE_EXTENSIONS.has(extname(name).toLowerCase());
}
