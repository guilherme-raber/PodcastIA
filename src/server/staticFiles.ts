import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { contentSecurityPolicy } from "./security.ts";

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

/** Serve o build do Vite (dist/web) com proteção contra path traversal. */
export function createStaticHandler(webRoot: string) {
  const root = resolve(webRoot);

  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    if (req.method !== "GET" && req.method !== "HEAD") return false;
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? "/", "http://local").pathname);
    } catch {
      return false;
    }
    if (pathname.includes("\0")) return false;
    if (pathname.endsWith("/")) pathname += "index.html";

    const file = resolve(root, `.${pathname}`);
    if (file !== root && !file.startsWith(root + sep)) return false;

    try {
      const info = await stat(file);
      if (!info.isFile()) return false;
    } catch {
      return false;
    }

    const type = CONTENT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
    res.statusCode = 200;
    res.setHeader("Content-Type", type);
    if (type.startsWith("text/html")) {
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Content-Security-Policy", contentSecurityPolicy(req.headers.host ?? ""));
    } else if (pathname.startsWith("/assets/")) {
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    }
    if (req.method === "HEAD") {
      res.end();
      return true;
    }
    createReadStream(file).pipe(res);
    return true;
  };
}
