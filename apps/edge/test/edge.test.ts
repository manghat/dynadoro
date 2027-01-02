import { spawnSync } from "node:child_process";
import { request as httpRequest } from "node:http";
import { createHash, createPublicKey, createDecipheriv, createECDH, hkdfSync, randomBytes, verify } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_dev, type Unstable_DevWorker } from "wrangler";
import { b64uDecode, b64uEncode } from "../src/crypto";
import { cleanSub, createVapidSigner, encryptWebPush } from "../src/push-crypto";

const require = createRequire(import.meta.url);
const C = require("../../../web/sync/client.js") as {
  createSync(o: unknown): any;
  readLink(code: string, kind?: string): { s: string; r: string; k: string } | null;
  open(key: string, data: string): Promise<any>;
  seal(key: string, val: unknown): Promise<string>;
};

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const EDGE_DIR = resolve(__dirname, "..");
const DAY = 864e5;

function listen(server: Server): Promise<string> {
  return new Promise((ok) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("unexpected address");
      ok(`http://127.0.0.1:${addr.port}`);
    });
  });
}

function makePushKey(): string {
  const e = createECDH("prime256v1");
  e.generateKeys();
  const k = e.getPrivateKey();
  return Buffer.concat([Buffer.alloc(32 - k.length), k]).toString("base64url");
}

function makeBrowserSub(endpointBase: string) {
  const e = createECDH("prime256v1");
  e.generateKeys();
  const auth = randomBytes(16);
  const pub = e.getPublicKey();
  const hk = (salt: Buffer, key: Buffer, info: Buffer | string, n: number) => Buffer.from(hkdfSync("sha256", key, salt, info, n));
  return {
    sub: {
      endpoint: `${endpointBase}/send/${randomBytes(8).toString("base64url")}`,
      keys: { p256dh: pub.toString("base64url"), auth: auth.toString("base64url") },
    },
    decrypt(buf: Buffer) {
      const salt = buf.subarray(0, 16);
      const keyLen = buf[20]!;
      const theirs = buf.subarray(21, 21 + keyLen);
      const rest = buf.subarray(21 + keyLen);
      const ikm = hk(auth, e.computeSecret(theirs), Buffer.concat([Buffer.from("WebPush: info\0"), pub, theirs]), 32);
      const d = createDecipheriv(
        "aes-128-gcm",
        hk(salt, ikm, "Content-Encoding: aes128gcm\0", 16),
        hk(salt, ikm, "Content-Encoding: nonce\0", 12),
      );
      d.setAuthTag(rest.subarray(-16));
      const out = Buffer.concat([d.update(rest.subarray(0, -16)), d.final()]);
      expect(out.at(-1)).toBe(2);
      return JSON.parse(out.subarray(0, -1).toString("utf8"));
    },
  };
}

describe("WebCrypto Push (RFC 8291 & RFC 8292)", () => {
  it("encrypts the RFC 8291 test vector byte-for-byte", async () => {
    const sub = {
      endpoint: "https://fcm.googleapis.com/x",
      p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
      auth: "BTBZMqHH6r4Tts7J_aSIgg",
    };
    const got = await encryptWebPush(sub, "When I grow up, I want to be a watermelon", {
      salt: b64uDecode("DGv6ra1nlYgDCS1FRnbzlw"),
      key: b64uDecode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
    });
    expect(b64uEncode(got)).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });

  it("produces valid VAPID ES256 signatures", async () => {
    const key = makePushKey();
    const s = await createVapidSigner(key, "https://dyna.test");
    const hdr = await s.header("https://web.push.apple.com");
    const m = /^vapid t=(.+), k=(.+)$/.exec(hdr);
    expect(m).toBeTruthy();
    const [h, p, sig] = m![1]!.split(".");
    const pub = Buffer.from(m![2]!, "base64url");
    const pubKey = createPublicKey({
      format: "jwk",
      key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") },
    });
    expect(verify("sha256", Buffer.from(`${h}.${p}`), { key: pubKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig!, "base64url"))).toBe(true);
    const claims = JSON.parse(Buffer.from(p!, "base64url").toString("utf8"));
    expect(claims.aud).toBe("https://web.push.apple.com");
    expect(claims.sub).toBe("https://dyna.test");
  });

  it("validates push service hostnames strictly", async () => {
    const { sub } = makeBrowserSub("https://fcm.googleapis.com");
    expect((await cleanSub(sub)).endpoint).toBe(sub.endpoint);
    await expect(cleanSub({ ...sub, endpoint: "https://evil.example/send/1" })).rejects.toThrow(/push/);
    await expect(cleanSub({ ...sub, endpoint: "http://fcm.googleapis.com/send/1" })).rejects.toThrow(/push/);
    await expect(cleanSub({ ...sub, endpoint: "https://fcm.googleapis.com:8443/send/1" })).rejects.toThrow(/push/);
  });
});

describe("Cloudflare Edge Worker + D1 + Durable Objects (miniflare)", () => {
  let worker: Unstable_DevWorker;
  let base: string;
  let wsBase: string;
  let persistDir: string;
  let googleServer: Server;
  let polarServer: Server;
  let pushServer: Server;
  let pushServerUrl: string;
  const pushKey = makePushKey();

  const mock = {
    googleWho: "alice",
    subs: {} as Record<string, Array<Record<string, unknown>>>,
    polarAsked: [] as Array<{ m: string; url: string }>,
    polarDown: false,
    pushes: [] as Array<{ url: string; headers: Record<string, unknown>; body: Buffer; at: number }>,
    pushStatus: 201,
  };

  beforeAll(async () => {
    persistDir = await mkdtemp(join(tmpdir(), "dyna-edge-test-"));

    googleServer = createServer(async (req, res) => {
      for await (const _ of req);
      const claims = {
        aud: "client-id",
        iss: "https://accounts.google.com",
        exp: Math.floor(Date.now() / 1000) + 600,
        sub: mock.googleWho,
        email: `${mock.googleWho}@example.com`,
      };
      res.end(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x` }));
    });
    const googleUrl = await listen(googleServer);

    polarServer = createServer(async (req, res) => {
      for await (const _ of req); // read to the end
      mock.polarAsked.push({ m: req.method || "", url: req.url || "" });
      const say = (code: number, out?: unknown) => {
        res.writeHead(code, { "content-type": "application/json" });
        res.end(out !== undefined ? JSON.stringify(out) : "");
      };
      if (mock.polarDown) return say(500, {});
      const id = (/\/external\/([^/]+)/.exec(req.url || "") || [])[1] || "";
      const none = { error: "ResourceNotFound", detail: "Not found" };
      const q = new URL(req.url || "/", "http://x").searchParams;
      if ((req.url || "").startsWith("/v1/subscriptions/?")) {
        return say(200, { items: (mock.subs[q.get("external_customer_id") || ""] || []).filter((s) => s.status === q.get("status")) });
      }
      if (req.method === "GET") {
        return mock.subs[id]
          ? say(200, { external_id: id, active_subscriptions: mock.subs[id]!.filter((s) => s.status === "active") })
          : say(404, none);
      }
      if (req.method === "DELETE") {
        const had = mock.subs[id];
        delete mock.subs[id];
        return had ? say(204) : say(404, none);
      }
      if (req.url === "/v1/checkouts/") return say(201, { url: "https://polar.example/pay" });
      return say(201, { customer_portal_url: "https://polar.example/portal" });
    });
    const polarUrl = await listen(polarServer);

    pushServer = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      mock.pushes.push({
        url: `${pushServerUrl}${req.url}`,
        headers: req.headers as Record<string, unknown>,
        body: Buffer.concat(chunks),
        at: Date.now(),
      });
      res.writeHead(mock.pushStatus);
      res.end();
    });
    pushServerUrl = await listen(pushServer);

    // Apply D1 migration using wrangler CLI into our temp persistDir first
    const migRes = spawnSync(
      "bunx",
      ["wrangler", "d1", "migrations", "apply", "dynadoro", "--local", "--persist-to", persistDir],
      { cwd: EDGE_DIR, stdio: "pipe", encoding: "utf8" },
    );
    if (migRes.status !== 0) {
      throw new Error(`D1 migration failed: ${migRes.stderr || migRes.stdout}`);
    }

    worker = await unstable_dev(join(EDGE_DIR, "src/index.ts"), {
      config: join(EDGE_DIR, "wrangler.jsonc"),
      persistTo: persistDir,
      experimental: { disableExperimentalWarning: true },
      vars: {
        GOOGLE_CLIENT_ID: "client-id",
        GOOGLE_CLIENT_SECRET: "client-secret",
        GOOGLE_TOKEN_URL: googleUrl,
        POLAR_TOKEN: "tok",
        POLAR_YEAR: "py",
        POLAR_MONTH: "pm",
        POLAR_URL: polarUrl,
        PUSH_KEY: pushKey,
        PUSH_ALLOW_HOSTS: "127.0.0.1",
        MIGRATION_SECRET: "mig-secret-123",
      },
    });
    base = `http://${worker.address}:${worker.port}`;
    wsBase = `ws://${worker.address}:${worker.port}`;
  }, 60_000);

  afterAll(async () => {
    await worker?.stop();
    for (const s of [googleServer, polarServer, pushServer]) {
      s?.closeAllConnections?.();
      s?.close();
    }
    if (persistDir) await rm(persistDir, { recursive: true, force: true });
  });

  function makeDevice(text?: string) {
    const d: any = { docs: text ? { p: { kind: "plan", name: "Today", text } } : {}, notes: [], saved: null };
    const host = {
      pages: () => structuredClone(d.docs),
      order: () => Object.keys(d.docs),
      extras: () => ({ settings: {}, wins: { day: "", n: 0 }, pomoStreak: 0, run: null }),
      apply: (v: any) => { d.docs = structuredClone(v.pages); },
      page: (id: string) => (d.docs[id] ? { ...d.docs[id] } : null),
      applyPage: (id: string, p: any) => Object.assign(d.docs[id], p),
      addPage: (p: any) => { d.docs.g = { ...p }; return "g"; },
      branch: () => true,
      title: (_: string, line: string) => line,
      untouched: () => false,
      busy: () => false,
      backup() {},
      changed() {},
      note: (x: string) => d.notes.push(x),
    };
    d.sync = C.createSync({
      host,
      server: base,
      storage: { get: () => d.saved, set: (s: string) => { d.saved = s; } },
      fetch: (u: string, o?: RequestInit) => fetch(u, o),
    });
    return d;
  }

  async function signIn(d: any, who = "alice") {
    mock.googleWho = who;
    const go = await fetch(await d.sync.signInUrl("web"), { redirect: "manual" });
    expect(go.status).toBe(302);
    const state = new URL(go.headers.get("location")!).searchParams.get("state")!;
    const back = await fetch(`${base}/api/auth/callback?code=c&state=${encodeURIComponent(state)}`, { redirect: "manual" });
    expect(back.status).toBe(302);
    const code = back.headers.get("location")!.split("#auth=")[1]!;
    await d.sync.redeem(code);
  }

  it("reports config with google, ws, and billing prices", async () => {
    const res = await fetch(`${base}/api/config`);
    expect(res.status).toBe(200);
    const cfg = (await res.json()) as any;
    expect(cfg.dynadoro).toBe(1);
    expect(cfg.google).toBe(true);
    expect(cfg.ws).toBe(true);
    expect(cfg.presence).toBe(true);
    expect(cfg.billing).toEqual({ year: "$30", month: "$3", trial: 14 });
  });

  it("supports full DynaSync account sign-in, vault sync, conflict CAS, and two-device sync", async () => {
    const d1 = makeDevice("Write spec - 25m");
    await signIn(d1, "alice");
    expect(d1.sync.account().email).toBe("alice@example.com");
    expect(d1.sync.account().plan.state).toBe("trial");

    const d2 = makeDevice();
    await signIn(d2, "alice");
    expect(await d2.sync.enterKey(d1.sync.recoveryKey())).toBe(true);
    expect(d2.docs.p.text).toBe("Write spec - 25m");

    d2.docs.p.text = "Write spec - 25m\nShip edge - 30m";
    await d2.sync.sync();
    await d1.sync.sync();
    expect(d1.docs.p.text).toBe("Write spec - 25m\nShip edge - 30m");
  });

  it("supports live links and view-only links with owner-hash enforcement", async () => {
    const d1 = makeDevice("Shared task - 15m");
    const liveUrl = await d1.sync.share("p");
    const liveLink = C.readLink(liveUrl.split("#p=")[1]!)!;

    const d2 = makeDevice();
    await d2.sync.join(liveUrl.split("#p=")[1]!);
    expect(d2.docs.g.text).toBe("Shared task - 15m");
    d2.docs.g.text = "Shared task - 15m\nAdded by guest - 10m";
    await d2.sync.sync();
    await d1.sync.sync();
    expect(d1.docs.p.text).toContain("Added by guest - 10m");

    // View-only link
    const viewCreate = await fetch(`${base}/api/views`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: await C.seal(liveLink.k, { kind: "plan", name: "View", text: "Hello" }) }),
    });
    expect(viewCreate.status).toBe(200);
    const created = (await viewCreate.json()) as { id: string; version: number; owner: string };

    // Calling /api/rooms/<viewId> must 404
    expect((await fetch(`${base}/api/rooms/${created.id}`)).status).toBe(404);
    // PUT without owner secret must 403
    expect(
      (
        await fetch(`${base}/api/views/${created.id}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ version: 1, data: "a".repeat(24) }),
        })
      ).status,
    ).toBe(403);
    // PUT with owner secret succeeds
    expect(
      (
        await fetch(`${base}/api/views/${created.id}`, {
          method: "PUT",
          headers: { "content-type": "application/json", authorization: `Bearer ${created.owner}` },
          body: JSON.stringify({ version: 1, data: "b".repeat(24) }),
        })
      ).status,
    ).toBe(200);
    // DELETE without owner secret fails 403, with secret succeeds 200
    expect((await fetch(`${base}/api/views/${created.id}`, { method: "DELETE" })).status).toBe(403);
    expect(
      (await fetch(`${base}/api/views/${created.id}`, { method: "DELETE", headers: { authorization: `Bearer ${created.owner}` } })).status,
    ).toBe(200);
    expect((await fetch(`${base}/api/views/${created.id}`)).status).toBe(404);
  });

  it("supports Polar checkout, webhook re-ask, and account deletion cancelling subscription", async () => {
    const d = makeDevice("Pay test - 20m");
    await signIn(d, "bob");
    const checkoutUrl = await d.sync.checkout("year");
    expect(checkoutUrl).toBe("https://polar.example/pay");

    mock.subs[d.sync.account().id] = [
      {
        product_id: "py",
        status: "active",
        current_period_end: new Date(Date.now() + 365 * DAY).toISOString(),
        cancel_at_period_end: false,
      },
    ];
    const hookRes = await fetch(`${base}/api/billing/hook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "customer.state_changed", data: { external_id: d.sync.account().id } }),
    });
    expect(hookRes.status).toBe(202);
    const plan = await d.sync.checkPlan();
    expect(plan.state).toBe("paid");

    // Delete cancels subscription first; fails safely if Polar is down
    mock.polarDown = true;
    await expect(d.sync.deleteAccount()).rejects.toThrow();
    mock.polarDown = false;
    await d.sync.deleteAccount();
    expect(mock.subs[d.sync.account()?.id || ""]).toBeUndefined();
  });

  it("enforces notify-only WebSocket instant sync: rejects query tokens, broadcasts versions, ignores writes, and revokes on logout", async () => {
    const d = makeDevice("WS test - 10m");
    await signIn(d, "carol");
    const token = d.sync.account().token;

    // 1. Security: WS must reject ?token=... in URL query string with 401
    // (fetch refuses to send an upgrade header, so this asks with a plain HTTP request.)
    const upgradeStatus = (path: string) =>
      new Promise<number>((ok, no) => {
        const req = httpRequest(`${base}${path}`, {
          headers: {
            connection: "Upgrade",
            upgrade: "websocket",
            "sec-websocket-version": "13",
            "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          },
        });
        req.on("response", (res) => { res.resume(); ok(res.statusCode ?? 0); });
        req.on("upgrade", (_res, socket) => { socket.destroy(); ok(101); });
        req.on("error", no);
        req.end();
      });
    expect(await upgradeStatus(`/ws?kind=vault&token=${encodeURIComponent(token)}`)).toBe(401);

    const connectWs = (wsUrl: string, protocols?: string[]) =>
      new Promise<{ ws: WebSocket; msgs: any[]; waitFor: (pred: (m: any) => boolean) => Promise<any> }>((resolveWs, rejectWs) => {
        const ws = protocols ? new WebSocket(wsUrl, protocols) : new WebSocket(wsUrl);
        const msgs: any[] = [];
        const waiters: Array<{ pred: (m: any) => boolean; resolve: (m: any) => void }> = [];
        ws.addEventListener("message", (ev) => {
          const parsed = typeof ev.data === "string" && ev.data.startsWith("{") ? JSON.parse(ev.data) : ev.data;
          msgs.push(parsed);
          for (let i = waiters.length - 1; i >= 0; i--) {
            if (waiters[i]!.pred(parsed)) {
              const w = waiters.splice(i, 1)[0]!;
              w.resolve(parsed);
            }
          }
        });
        ws.addEventListener("open", () => {
          resolveWs({
            ws,
            msgs,
            waitFor: (pred) => {
              const existing = msgs.find(pred);
              if (existing) return Promise.resolve(existing);
              return new Promise((ok, err) => {
                const t = setTimeout(() => err(new Error("ws timeout")), 5000);
                waiters.push({
                  pred,
                  resolve: (m) => {
                    clearTimeout(t);
                    ok(m);
                  },
                });
              });
            },
          });
        });
        ws.addEventListener("error", (e) => rejectWs(e));
      });

    // 2. Connect via Sec-WebSocket-Protocol: ["dynadoro", "bearer.<token>"] -> hello + ping/pong
    const c1 = await connectWs(`${wsBase}/ws?kind=vault`, ["dynadoro", `bearer.${token}`]);
    const hello1 = await c1.waitFor((m) => m.t === "hello");
    expect(typeof hello1.clientId).toBe("string");
    expect(hello1.clientId.length).toBeGreaterThan(0);
    expect(typeof hello1.version).toBe("number");
    expect("canWrite" in hello1).toBe(false);

    const c2 = await connectWs(`${wsBase}/ws?kind=vault`, ["dynadoro", `bearer.${token}`]);
    await c2.waitFor((m) => m.t === "hello");

    c1.ws.send("ping");
    expect(await c1.waitFor((m) => m === "pong")).toBe("pong");
    c1.ws.send(JSON.stringify({ t: "ping" }));
    expect(await c1.waitFor((m) => m.t === "pong")).toEqual({ t: "pong" });

    // 3. Removed / write-like frames never mutate snapshot version or write anything
    const vaultBefore = (await (
      await fetch(`${base}/api/vault`, { headers: { authorization: `Bearer ${token}` } })
    ).json()) as { version: number };

    const removedFrames = [
      { t: "y_update", pageId: "p", baseVer: 1, clientSeq: 1, payload: b64uEncode(new TextEncoder().encode("fake-delta-payload")) },
      { t: "snapshot", version: vaultBefore.version, data: "c".repeat(40) },
      { t: "cursor", pageId: "p", payload: "enc_cursor_123456" },
      { t: "awareness", pageId: "p", payload: "enc_awareness_123456" },
      { t: "join", pageId: "p" },
    ];
    for (const frame of removedFrames) {
      c1.msgs.length = 0;
      c1.ws.send(JSON.stringify(frame));
      const err = await c1.waitFor((m) => m.t === "err");
      expect(err).toEqual({ t: "err", code: 400, error: "unsupported" });
    }
    const vaultAfter = (await (
      await fetch(`${base}/api/vault`, { headers: { authorization: `Bearer ${token}` } })
    ).json()) as { version: number };
    expect(vaultAfter.version).toBe(vaultBefore.version);
    expect(c2.msgs.some((m) => m.t === "peers" || m.t === "awareness" || m.t === "cursor" || m.t === "y_update")).toBe(false);

    // 4. REST PUT /api/vault immediately broadcasts { t: "ver", version } to open vault sockets
    d.docs.p.text = "WS test - 20m";
    await d.sync.sync();
    const verFrame = await c2.waitFor((m) => m.t === "ver");
    expect(verFrame.version).toBe(vaultBefore.version + 1);

    // 5. REST PUT /api/rooms/:id and /api/views/:id immediately broadcast { t: "ver", version, data } to open room sockets
    const roomCreate = (await (
      await fetch(`${base}/api/rooms`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: "r".repeat(32) }),
      })
    ).json()) as { id: string; version: number; owner: string };
    const rc = await connectWs(`${wsBase}/ws?kind=rooms&id=${encodeURIComponent(roomCreate.id)}`);
    const roomHello = await rc.waitFor((m) => m.t === "hello");
    expect(roomHello.version).toBe(1);
    const roomPut = await fetch(`${base}/api/rooms/${roomCreate.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: 1, data: "s".repeat(32) }),
    });
    expect(roomPut.status).toBe(200);
    const roomVer = await rc.waitFor((m) => m.t === "ver");
    expect(roomVer).toEqual({ t: "ver", version: 2, data: "s".repeat(32) });
    rc.ws.close();

    const viewCreate = (await (
      await fetch(`${base}/api/views`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: "v".repeat(32) }),
      })
    ).json()) as { id: string; version: number; owner: string };
    const vc = await connectWs(`${wsBase}/ws?kind=views&id=${encodeURIComponent(viewCreate.id)}`);
    const viewHello = await vc.waitFor((m) => m.t === "hello");
    expect(viewHello.version).toBe(1);
    const viewPut = await fetch(`${base}/api/views/${viewCreate.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json", authorization: `Bearer ${viewCreate.owner}` },
      body: JSON.stringify({ version: 1, data: "w".repeat(32) }),
    });
    expect(viewPut.status).toBe(200);
    const viewVer = await vc.waitFor((m) => m.t === "ver");
    expect(viewVer).toEqual({ t: "ver", version: 2, data: "w".repeat(32) });
    // View-only sockets cannot send `here`
    vc.ws.send(JSON.stringify({ t: "here", data: "enc" }));
    const viewErr = await vc.waitFor((m) => m.t === "err");
    expect(viewErr).toEqual({ t: "err", code: 403, error: "view only" });
    vc.ws.close();

    // 5b. RoomDO presence (`peers` and `here`): relay only when peers > 1, 4 KB max, 1/sec limit, zero SQLite writes
    const rc1 = await connectWs(`${wsBase}/ws?kind=rooms&id=${encodeURIComponent(roomCreate.id)}`);
    const rHello1 = await rc1.waitFor((m) => m.t === "hello");
    await rc1.waitFor((m) => m.t === "peers" && m.count === 1);
    const rc2 = await connectWs(`${wsBase}/ws?kind=rooms&id=${encodeURIComponent(roomCreate.id)}`);
    await rc2.waitFor((m) => m.t === "hello");
    await rc1.waitFor((m) => m.t === "peers" && m.count === 2);
    await rc2.waitFor((m) => m.t === "peers" && m.count === 2);

    // Relay encrypted `here` frame
    rc1.ws.send(JSON.stringify({ t: "here", data: "encrypted-here-payload-1" }));
    const relayed = await rc2.waitFor((m) => m.t === "here");
    expect(relayed).toEqual({ t: "here", from: rHello1.clientId, data: "encrypted-here-payload-1" });

    // Rate limit: immediate second `here` within 1s returns 429
    rc1.ws.send(JSON.stringify({ t: "here", data: "encrypted-here-payload-2" }));
    const rateErr = await rc1.waitFor((m) => m.t === "err" && m.code === 429);
    expect(rateErr).toEqual({ t: "err", code: 429, error: "rate limited" });

    // Size limit: > 4 KB returns 413
    rc2.ws.send(JSON.stringify({ t: "here", data: "x".repeat(4200) }));
    const sizeErr = await rc2.waitFor((m) => m.t === "err" && m.code === 413);
    expect(sizeErr).toEqual({ t: "err", code: 413, error: "too big" });

    // Zero SQLite writes: room version is unchanged (still 2)
    const roomAfterHere = (await (await fetch(`${base}/api/rooms/${roomCreate.id}?v=0`)).json()) as { version: number };
    expect(roomAfterHere.version).toBe(2);

    // Closing rc1 broadcasts `peers` with `left`
    rc1.ws.close();
    const leftMsg = await rc2.waitFor((m) => m.t === "peers" && m.left === rHello1.clientId);
    expect(leftMsg).toEqual({ t: "peers", count: 1, left: rHello1.clientId });
    rc2.ws.close();

    // 6. Logging out revokes open VaultDO WebSockets immediately with close code 1008
    c2.ws.close();
    const closedPromise = new Promise<number>((ok) => c1.ws.addEventListener("close", (ev) => ok(ev.code)));
    const logoutRes = await fetch(`${base}/api/auth/logout`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(logoutRes.status).toBe(200);
    expect(await closedPromise).toBe(1008);
  });

  it("fires encrypted Web Push via PushDO Alarms and supports cancellation", async () => {
    mock.pushes.length = 0;
    mock.pushStatus = 201;
    const browser = makeBrowserSub(pushServerUrl);
    const timerId = randomBytes(24).toString("base64url");
    const secretPayload = Buffer.from("encrypted-block-end-words").toString("base64url");

    const keyRes = await (await fetch(`${base}/api/push`)).json() as { key: string };
    expect(keyRes.key).toBeTruthy();

    const dueAt = Date.now() + 400;
    const planRes = await fetch(`${base}/api/push`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        timer: timerId,
        sub: browser.sub,
        ends: [{ at: dueAt, data: secretPayload }],
        now: Date.now(),
      }),
    });
    expect(planRes.status).toBe(200);
    const { gen } = (await planRes.json()) as { gen: string };

    // Wait for DO Alarm to fire
    const deadline = Date.now() + 5000;
    while (mock.pushes.length < 1 && Date.now() < deadline) {
      await new Promise((ok) => setTimeout(ok, 50));
    }
    expect(mock.pushes.length).toBe(1);
    const received = browser.decrypt(mock.pushes[0]!.body);
    expect(received).toEqual({ id: `${gen}.0`, gen, data: secretPayload });
    expect(mock.pushes[0]!.headers["content-encoding"]).toBe("aes128gcm");

    // Cancel before alarm fires
    const cancelTimer = randomBytes(24).toString("base64url");
    const cPlan = (await (
      await fetch(`${base}/api/push`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          timer: cancelTimer,
          sub: browser.sub,
          ends: [{ at: Date.now() + 600, data: secretPayload }],
          now: Date.now(),
        }),
      })
    ).json()) as { gen: string };
    await fetch(`${base}/api/push`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ timer: cancelTimer, ends: [], only: cPlan.gen }),
    });
    await new Promise((ok) => setTimeout(ok, 900));
    expect(mock.pushes.length).toBe(1);
  }, 15_000);

  it("supports one-shot migration and verification endpoints guarded by MIGRATION_SECRET", async () => {
    const denied = await fetch(`${base}/api/internal/migrate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target: "rooms", id: "migratedroom123", data: "x".repeat(30), version: 5, usedAt: Date.now() }),
    });
    expect(denied.status).toBe(403);

    const verifyDenied = await fetch(`${base}/api/internal/migrate/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ vaultIds: [], roomIds: [], viewIds: [] }),
    });
    expect(verifyDenied.status).toBe(403);

    const authHeaders = { "content-type": "application/json", authorization: "Bearer mig-secret-123" };

    const okVault = await fetch(`${base}/api/internal/migrate`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        target: "vault",
        accountId: "migrated-acct-1",
        data: "v".repeat(30),
        version: 3,
        usedAt: Date.now(),
      }),
    });
    expect(okVault.status).toBe(200);

    const okRoom = await fetch(`${base}/api/internal/migrate`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        target: "rooms",
        id: "migratedroom123",
        data: "x".repeat(30),
        version: 5,
        ownerHash: "ownerhash",
        usedAt: Date.now(),
      }),
    });
    expect(okRoom.status).toBe(200);

    const okView = await fetch(`${base}/api/internal/migrate`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        target: "views",
        id: "migratedview123",
        data: "y".repeat(30),
        version: 2,
        ownerHash: "ownerhash",
        usedAt: Date.now(),
      }),
    });
    expect(okView.status).toBe(200);

    const fetched = (await (await fetch(`${base}/api/rooms/migratedroom123`)).json()) as { version: number; data: string };
    expect(fetched.version).toBe(5);
    expect(fetched.data).toBe("x".repeat(30));

    // A second run never puts an older copy over newer words.
    for (const stale of [
      { target: "rooms", id: "migratedroom123", data: "o".repeat(30), version: 4, ownerHash: "ownerhash", usedAt: Date.now() },
      { target: "vault", accountId: "migrated-acct-1", data: "o".repeat(30), version: 2, usedAt: Date.now() },
    ]) {
      const refused = await fetch(`${base}/api/internal/migrate`, { method: "POST", headers: authHeaders, body: JSON.stringify(stale) });
      expect(refused.status).toBe(409);
    }
    const kept = (await (await fetch(`${base}/api/rooms/migratedroom123`)).json()) as { version: number; data: string };
    expect(kept).toEqual({ version: 5, data: "x".repeat(30) });

    const verifyRes = await fetch(`${base}/api/internal/migrate/verify`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        vaultIds: ["migrated-acct-1", "missing-vault-999"],
        roomIds: ["migratedroom123", "missingroom999"],
        viewIds: ["migratedview123", "missingview999"],
      }),
    });
    expect(verifyRes.status).toBe(200);
    const verified = (await verifyRes.json()) as {
      d1: { accounts: number; sessions: number; plans: number; trials: number; server_meta: number };
      dos: {
        marks: Record<string, string>;
        vaultsFound: number;
        roomsFound: number;
        viewsFound: number;
        missingVaults: string[];
        missingRooms: string[];
        missingViews: string[];
      };
    };
    expect(verified.d1.accounts).toBeGreaterThanOrEqual(2);
    expect(verified.d1.sessions).toBeGreaterThanOrEqual(2);
    expect(verified.d1.plans).toBeGreaterThanOrEqual(1);
    expect(verified.d1.trials).toBeGreaterThanOrEqual(1);
    expect(verified.d1.server_meta).toBeGreaterThanOrEqual(1);
    const { marks, ...found } = verified.dos;
    expect(marks["rooms:migratedroom123"]).toBe(`${kept.version}:${createHash("sha256").update(kept.data).digest("base64url")}`);
    expect(found).toEqual({
      vaultsFound: 1,
      roomsFound: 1,
      viewsFound: 1,
      missingVaults: ["missing-vault-999"],
      missingRooms: ["missingroom999"],
      missingViews: ["missingview999"],
    });
  });

  it("clears out what has expired each day, and only that", async () => {
    const d1 = (sql: string) => {
      const args = ["wrangler", "d1", "execute", "dynadoro", "--local", "--env=", "--yes", "--json", "--persist-to", persistDir, "--command", sql];
      const r = spawnSync("bunx", args, { cwd: EDGE_DIR, encoding: "utf8" });
      if (r.status !== 0) throw new Error(r.stderr || r.stdout);
      return JSON.parse(r.stdout.slice(r.stdout.indexOf("["))) as { results: Record<string, unknown>[] }[];
    };
    const now = Date.now(), soon = now + DAY;
    d1(`INSERT INTO rate_limits VALUES ('old-x', 1, ${now - 1}), ('new-x', 1, ${soon});
        INSERT INTO trials VALUES ('old-x', 1, ${now - 1}), ('new-x', 1, ${soon});
        INSERT INTO auth_codes VALUES ('old-x', 'a', 'c', ${now - 1}), ('new-x', 'a', 'c', ${soon});
        INSERT INTO sessions VALUES ('old-x', 'a', ${now - 91 * DAY}), ('new-x', 'a', ${now - 89 * DAY});`);
    expect((await fetch(`${base}/cdn-cgi/handler/scheduled`)).status).toBe(200);
    const left = d1(`SELECT key AS k FROM rate_limits WHERE key LIKE '%-x' UNION ALL SELECT identity FROM trials WHERE identity LIKE '%-x'
      UNION ALL SELECT code_hash FROM auth_codes WHERE code_hash LIKE '%-x' UNION ALL SELECT token_hash FROM sessions WHERE token_hash LIKE '%-x'`);
    expect(left[0]!.results.map((r) => r.k)).toEqual(["new-x", "new-x", "new-x", "new-x"]);
  }, 30_000);
});
