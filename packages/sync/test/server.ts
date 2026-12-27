// The real sync server on a spare port, with a stand-in for Google, as tests/sync.test.mjs does it.
import { createServer, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-ignore: plain script
import { createApp } from "../../../server/server.mjs";
// @ts-ignore: plain script
import { redisStore } from "../../../server/redis.mjs";

export interface TestServer { url: string; who: { sub: string; email: string }; close(): Promise<void> }
/** Just enough of Upstash's REST API, in memory (as tests/sync.test.mjs has it). */
function fakeRedis() {
  const data = new Map<string, { v: string; until: number }>();
  const live = (k: string) => { const x = data.get(k); if (x?.until && Date.now() > x.until) data.delete(k); return data.get(k); };
  const run: Record<string, (...a: string[]) => unknown> = {
    GET: (k) => live(k!)?.v ?? null,
    SET: (k, v, ...o) => { if (o.includes("NX") && live(k!)) return null; const px = o.indexOf("PX"); data.set(k!, { v: String(v), until: px < 0 ? 0 : Date.now() + +o[px + 1]! }); return "OK"; },
    DEL: (k) => (data.delete(k!) ? 1 : 0),
    INCR: (k) => { const x = live(k!) ?? { v: "0", until: 0 }; x.v = String(+x.v + 1); data.set(k!, x); return +x.v; },
    PEXPIRE: (k, ms) => { const x = live(k!); if (!x) return 0; x.until = Date.now() + +ms!; return 1; },
    GETRANGE: (k, from, to) => { const v = live(k!)?.v ?? "", at = (i: number) => (i < 0 ? Math.max(0, v.length + i) : i); return v.slice(at(+from!), at(+to!) + 1); },
    SCAN: (_c, _m, pattern) => ["0", [...data.keys()].filter((k) => k.startsWith(pattern!.slice(0, -1)))],
    EVAL: (_s, _n, k, mine) => (live(k!)?.v === mine && data.delete(k!) ? 1 : 0),
  };
  return createServer(async (req, res) => { let s = ""; for await (const c of req) s += c; const [name, ...args] = JSON.parse(s) as string[]; res.end(JSON.stringify({ result: run[name!]!(...args) })); });
}
/** `web`: a folder to serve at /app/. `port`: 0 picks one. `redis`: the store Vercel uses. The stand-in signs in as `who` without asking. */
export async function startServer(o: { web?: string; port?: number; redis?: boolean } = {}): Promise<TestServer> {
  const who = { sub: "person-1", email: "someone@example.com" };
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
    ...store,
    DATA_DIR: dir, PUBLIC_URL: url, GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret",
    GOOGLE_AUTH_URL: `http://localhost:${g}/auth`, GOOGLE_TOKEN_URL: `http://localhost:${g}/token`, ...(o.web ? { WEB_DIR: o.web } : {}),
  });
  http.on("request", app.handler);
  return { url, who, async close() { http.closeAllConnections(); google.closeAllConnections(); redis?.closeAllConnections(); http.close(); google.close(); redis?.close(); await rm(dir, { recursive: true, force: true }); } };
}
