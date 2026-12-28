// The real sync server on a spare port, with a stand-in for Google, as tests/sync.test.mjs does it.
import { createServer, request, type Server } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-ignore: plain script
import { createApp } from "../../../server/server.mjs";
// @ts-ignore: plain script
import { redisStore } from "../../../server/redis.mjs";

export interface TestServer {
  url: string; who: { sub: string; email: string }; close(): Promise<void>;
  /** With `front`: `old` puts the shipped app at /app/, `release` makes sw.js a new version, `asked` is what reached the server. */
  site: { old: boolean; release: number; asked: string[] };
}
/** Just enough of Upstash's REST API, in memory (as tests/sync.test.mjs has it). */
function fakeRedis() {
  const data = new Map<string, { v: string; until: number }>();
  const live = (k: string) => { const x = data.get(k); if (x?.until && Date.now() > x.until) data.delete(k); return data.get(k); };
  const run: Record<string, (...a: any[]) => unknown> = {
    GET: (k) => live(k!)?.v ?? null,
    SET: (k, v, ...o) => { if (o.includes("NX") && live(k!)) return null; const px = o.indexOf("PX"); data.set(k!, { v: String(v), until: px < 0 ? 0 : Date.now() + +o[px + 1]! }); return "OK"; },
    DEL: (k) => (data.delete(k!) ? 1 : 0),
    INCR: (k) => { const x = live(k!) ?? { v: "0", until: 0 }; x.v = String(+x.v + 1); data.set(k!, x); return +x.v; },
    PEXPIRE: (k, ms) => { const x = live(k!); if (!x) return 0; x.until = Date.now() + +ms!; return 1; },
    GETRANGE: (k, from, to) => { const v = live(k!)?.v ?? "", at = (i: number) => (i < 0 ? Math.max(0, v.length + i) : i); return v.slice(at(+from!), at(+to!) + 1); },
    SCAN: (_c, _m, pattern) => ["0", [...data.keys()].filter((k) => k.startsWith(pattern!.slice(0, -1)))],
    // The scripts in server/redis.mjs, in JavaScript: swap a record, note a link was used, or release a lock.
    EVAL: (script: string, _n, k: string, mine, version: number, used, ttl: number, create) => {
      if (!script.includes("GETRANGE")) return live(k)?.v === mine && data.delete(k) ? 1 : 0;
      if (script.includes("SETRANGE")) { const x = live(k); if (!x) return "gone"; x.v = JSON.stringify({ ...JSON.parse(x.v), used: +mine }); x.until = Date.now() + version; return "ok"; }
      const x = live(k), cur = x && (JSON.parse(x.v) as { version: number; owner?: string });
      if (!cur && (create !== 1 || version)) return ["gone"];
      if ((cur ? cur.version : 0) !== version) return ["stale", String(cur ? cur.version : 0)];
      data.set(k, { v: JSON.stringify({ data: mine, version: version + 1, ...(cur?.owner ? { owner: cur.owner } : {}), used }), until: ttl ? Date.now() + ttl : 0 });
      return ["ok", String(version + 1)];
    },
  };
  return createServer(async (req, res) => { let s = ""; for await (const c of req) s += c; const [name, ...args] = JSON.parse(s) as string[]; res.end(JSON.stringify({ result: run[name!]!(...args) })); });
}
/** `web`: a folder to serve at /app/. `port`: 0 picks one. `redis`: the store Vercel uses.
 * `front`: another server that has the app; this one passes everything but the API on to it, and has the shipped app at
 * /old/, so all three share an address as they do on the site. `back`: where signing in returns to. The stand-in signs in as `who` without asking. */
export async function startServer(o: { web?: string; port?: number; redis?: boolean; front?: string; back?: string; headers?: Record<string, string> } = {}): Promise<TestServer> {
  const site = { old: false, release: 0, asked: [] as string[] }, who = { sub: "person-1", email: "someone@example.com" };
  const listen = (s: Server, port = 0) => new Promise<number>((ok) => s.listen(port, () => ok((s.address() as AddressInfo).port)));
  const google = createServer(async (req, res) => {
    const u = new URL(req.url!, "http://x");
    if (u.pathname === "/auth") { res.writeHead(302, { location: `${u.searchParams.get("redirect_uri")}?code=c&state=${encodeURIComponent(u.searchParams.get("state")!)}` }); res.end(); return; }
    for await (const _ of req);
    const claims = { aud: "client", iss: "https://accounts.google.com", exp: Date.now() / 1000 + 600, ...who };
    res.end(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x` }));
  });
  const g = await listen(google), dir = await mkdtemp(join(tmpdir(), "dyna-")), http = createServer();
  const url = `http://localhost:${await listen(http, o.port)}`;
  const redis = o.redis ? fakeRedis() : null, store = redis ? { store: redisStore(`http://localhost:${await listen(redis)}`, "t") } : {};
  const app = await createApp({
    ...store, ...(o.back ? { APP_URL: url + o.back } : {}),
    DATA_DIR: dir, PUBLIC_URL: url, GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret",
    GOOGLE_AUTH_URL: `http://localhost:${g}/auth`, GOOGLE_TOKEN_URL: `http://localhost:${g}/token`, ...(o.web ? { WEB_DIR: o.web } : {}),
  });
  http.on("request", (req, res) => {
    site.asked.push(`${req.method} ${req.url}`);
    if (!o.front || req.url!.startsWith("/api/")) return void app.handler(req, res);
    const path = new URL(req.url!, url).pathname;
    if (path.startsWith("/old/") || (site.old && path.startsWith("/app/"))) return void old(path.slice(5) || "index.html").then((f) => { res.writeHead(200, { "content-type": f.type, "cache-control": "no-store" }); res.end(f.body); }, () => { res.writeHead(404); res.end(); });
    const pass = request(new URL(req.url!, o.front), { method: req.method, headers: { ...req.headers, "accept-encoding": "identity", host: new URL(o.front).host } }, (r) => {
      const { "content-length": _n, etag: _e, ...headers } = r.headers;
      res.writeHead(r.statusCode!, { ...headers, ...o.headers }); r.on("data", (d) => res.write(d)); r.on("end", () => res.end(path.endsWith("/sw.js") && site.release ? `\n// release ${site.release}` : ""));
    });
    pass.on("error", () => { res.writeHead(502); res.end(); }); req.pipe(pass);
  });
  return { url, who, site, async close() { http.closeAllConnections(); google.closeAllConnections(); redis?.closeAllConnections(); http.close(); google.close(); redis?.close(); await rm(dir, { recursive: true, force: true }); } };
}
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".m4a": "audio/mp4", ".woff2": "font/woff2" };
const old = async (path: string) => ({ body: await readFile(join(fileURLToPath(new URL("../../../web/", import.meta.url)), normalize(path))), type: TYPES[extname(path)] ?? "application/octet-stream" });
