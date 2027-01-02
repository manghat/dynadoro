// Local Cloudflare Worker (apps/edge) proxy for Playwright e2e tests, supporting both HTTP and WebSockets.
import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const EDGE = fileURLToPath(new URL("../../../apps/edge/", import.meta.url));
const require = createRequire(join(EDGE, "package.json"));

export interface EdgeTestServer {
  url: string;
  asked: string[];
  close(): Promise<void>;
}

export async function startEdgeServer(front: string): Promise<EdgeTestServer> {
  const { unstable_dev } = require("wrangler");
  const dir = await mkdtemp(join(tmpdir(), "dyna-e2e-edge-"));
  const site = join(dir, "site");
  await mkdir(join(site, "app"), { recursive: true });
  await writeFile(join(site, "app/index.html"), "<title>Dynadoro</title>");

  const settings = new Function(`return (${await readFile(join(EDGE, "wrangler.jsonc"), "utf8")})`)();
  const config = join(EDGE, `.wrangler-e2e-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
  const { routes: _r, env: _e, triggers: _t, vars: _v, ...kept } = settings;
  await writeFile(config, JSON.stringify({ ...kept, assets: { directory: site } }));

  const asked: string[] = [];
  let worker: { address: string; port: number; stop(): Promise<void> } | undefined;
  const http = createServer();
  const port = await new Promise<number>((ok) => http.listen(0, "127.0.0.1", () => ok((http.address() as AddressInfo).port)));
  const url = `http://127.0.0.1:${port}`;

  try {
    worker = await unstable_dev(join(EDGE, "src/index.ts"), {
      config,
      persistTo: dir,
      logLevel: "none",
      experimental: { disableExperimentalWarning: true },
      vars: { PUBLIC_URL: url, APP_URL: `${url}/app/` },
    });
    // Ensure D1 tables exist (rate_limits for POST /api/rooms and /api/views).
    await fetch(`http://${worker!.address}:${worker!.port}/api/auth/redeem`, { method: "POST", body: "{}" });
    const files = (await readdir(dir, { recursive: true })).filter((f) => f.endsWith(".sqlite") && !f.endsWith("metadata.sqlite"));
    const d1File = files.find((x) => x.includes("D1"));
    if (d1File) {
      const db = new DatabaseSync(join(dir, d1File));
      try {
        db.exec("PRAGMA busy_timeout = 3000");
        for (const f of (await readdir(join(EDGE, "migrations"))).sort()) {
          db.exec(await readFile(join(EDGE, "migrations", f), "utf8"));
        }
      } finally {
        db.close();
      }
    }
  } catch (e) {
    http.close();
    await rm(config, { force: true });
    await rm(dir, { recursive: true, force: true });
    throw e;
  }

  const wAddr = worker!.address;
  const wPort = worker!.port;

  http.on("request", (req, res) => {
    asked.push(`${req.method} ${req.url}`);
    const target = req.url!.startsWith("/api/") ? `http://${wAddr}:${wPort}` : front;
    const pass = request(
      new URL(req.url!, target),
      { method: req.method, headers: { ...req.headers, "accept-encoding": "identity", host: new URL(target).host } },
      (r) => {
        const { "content-length": _n, etag: _e, ...headers } = r.headers;
        res.writeHead(r.statusCode!, headers);
        r.pipe(res);
      },
    );
    pass.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(pass);
  });

  http.on("upgrade", (req, socket, head) => {
    asked.push(`WS ${req.url}`);
    const upstream = connect(wPort, wAddr, () => {
      let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const k = req.rawHeaders[i]!;
        const v = k.toLowerCase() === "host" ? `${wAddr}:${wPort}` : req.rawHeaders[i + 1]!;
        raw += `${k}: ${v}\r\n`;
      }
      raw += "\r\n";
      upstream.write(raw);
      if (head.length) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });

  return {
    url,
    asked,
    async close() {
      http.closeAllConnections();
      http.close();
      await worker?.stop();
      await rm(config, { force: true });
      await rm(dir, { recursive: true, force: true });
    },
  };
}
