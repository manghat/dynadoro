// Serves site/ as Vercel does (clean addresses, /app to /app/), for looking at it here and for shots.mjs.
//   node site/serve.mjs 4190
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".m4a": "audio/mp4", ".webmanifest": "application/manifest+json", ".sh": "text/plain; charset=utf-8" };
export async function serve(port = 0) {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path === "/app") return res.writeHead(308, { location: "/app/" }).end();
    const file = normalize(join(root, path.endsWith("/") ? `${path}index.html` : extname(path) ? path : `${path}.html`));
    if (!file.startsWith(root)) return res.writeHead(403).end();
    try { const body = await readFile(file); res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body); }
    catch { res.writeHead(404).end("Not found"); }
  });
  await new Promise((ok) => server.listen(port, "127.0.0.1", ok));
  return { url: `http://localhost:${server.address().port}`, stop: () => server.close() };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) console.log((await serve(+(process.argv[2] ?? 4190))).url);
