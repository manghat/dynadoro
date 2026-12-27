// The real sync server on a spare port, with a stand-in for Google, as tests/sync.test.mjs does it.
import { createServer, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-ignore: plain script
import { createApp } from "../../../server/server.mjs";

export interface TestServer { url: string; who: { sub: string; email: string }; close(): Promise<void> }
/** `web`: a folder to serve at /app/. `port`: 0 picks one. The stand-in signs in as `who` without asking. */
export async function startServer(o: { web?: string; port?: number } = {}): Promise<TestServer> {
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
  const app = await createApp({
    DATA_DIR: dir, PUBLIC_URL: url, GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret",
    GOOGLE_AUTH_URL: `http://localhost:${g}/auth`, GOOGLE_TOKEN_URL: `http://localhost:${g}/token`, ...(o.web ? { WEB_DIR: o.web } : {}),
  });
  http.on("request", app.handler);
  return { url, who, async close() { http.closeAllConnections(); google.closeAllConnections(); http.close(); google.close(); await rm(dir, { recursive: true, force: true }); } };
}
