/** Tiny static file server for the controller page, so the relay serves the phone app and
 * the wss endpoint from one HTTPS origin (motion sensors require a secure context). */
import { readFile } from "node:fs";
import { extname, resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

export function createStaticHandler(root: string): (req: IncomingMessage, res: ServerResponse) => void {
  const rootPath = resolve(root);
  return (req, res) => {
    const rawPath = (req.url ?? "/").split("?")[0];
    let relative: string;
    try {
      relative = decodeURIComponent(rawPath);
    } catch {
      res.writeHead(400);
      res.end("bad request");
      return;
    }
    if (relative === "/" || relative === "") {
      relative = "/index.html";
    }
    const filePath = resolve(rootPath, `.${relative}`);
    if (!filePath.startsWith(rootPath)) {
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
      res.writeHead(200, { "content-type": CONTENT_TYPES[extname(filePath)] ?? "application/octet-stream" });
      res.end(data);
    });
  };
}
