// Push, whole: the built app and its service worker, the real server, and a stand-in for the browser maker's push
// service in between. What the server sends is unlocked as a browser would and handed to the service worker.
// Playwright's small headless Chromium refuses every notification, so this needs a full one, named in E2E_CHROMIUM:
// E2E_BUILD=1 E2E_CHROMIUM="…/Google Chrome for Testing" tools/solo bunx playwright test e2e/push.spec.ts --project=desktop
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { expect, test as base, type BrowserContext, type CDPSession, type Page } from "@playwright/test";
import { startServer, type TestServer } from "../../../packages/sync/test/server";
// @ts-ignore: plain script
import { newKey } from "../../../server/push.mjs";

const ecdh = createECDH("prime256v1"); ecdh.generateKeys(); const auth = randomBytes(16), pub = ecdh.getPublicKey();
const hk = (salt: Buffer, key: Buffer, info: string | Buffer, n: number) => Buffer.from(hkdfSync("sha256", key, salt, info, n));
function unlock(b: Buffer) {
  const salt = b.subarray(0, 16), theirs = b.subarray(21, 86), rest = b.subarray(86), ikm = hk(auth, ecdh.computeSecret(theirs), Buffer.concat([Buffer.from("WebPush: info\0"), pub, theirs]), 32);
  const d = createDecipheriv("aes-128-gcm", hk(salt, ikm, "Content-Encoding: aes128gcm\0", 16), hk(salt, ikm, "Content-Encoding: nonce\0", 12)); d.setAuthTag(rest.subarray(-16));
  return Buffer.concat([d.update(rest.subarray(0, -16)), d.final()]).subarray(0, -1).toString();
}
const sent: { at: number; text: string }[] = [], real = globalThis.fetch;
const test = base.extend<{ server: TestServer; ctx: BrowserContext }>({
  server: async ({ baseURL }, use) => {
    process.env.PUSH_KEY = newKey(); sent.length = 0;
    globalThis.fetch = (async (u: string, o: RequestInit) => { if (!String(u).startsWith("https://fcm.googleapis.com/")) return real(u, o); sent.push({ at: Date.now(), text: unlock(o.body as Buffer) }); return new Response(null, { status: 201 }); }) as typeof fetch;
    const s = await startServer({ front: new URL(baseURL!).origin }); await use(s); await s.close(); globalThis.fetch = real;
  },
  ctx: async ({ browser, server }, use) => {
    const c = await browser.newContext(); await c.grantPermissions(["notifications"], { origin: server.url });
    // A headless browser has no push service to sign up with.
    await c.addInitScript(`{ let sub = localStorage.getItem("fake-sub"); const make = () => sub && { endpoint: sub, options: { applicationServerKey: null }, unsubscribe: async () => { sub = null; localStorage.removeItem("fake-sub"); return true; }, toJSON: () => ({ keys: { p256dh: "${pub.toString("base64url")}", auth: "${auth.toString("base64url")}" } }) };
      PushManager.prototype.getSubscription = async () => make(); PushManager.prototype.subscribe = async () => { sub = "https://fcm.googleapis.com/fcm/send/test"; localStorage.setItem("fake-sub", sub); return make(); }; }`);
    await use(c); await c.close();
  },
});
test.skip(!process.env.E2E_BUILD || !process.env.E2E_CHROMIUM, "needs the build, and a full Chromium");
test.use({ launchOptions: { executablePath: process.env.E2E_CHROMIUM, args: ["--headless=new"] } });
test.beforeEach(() => { test.skip(test.info().project.name !== "desktop", "pushes are handed over through Chromium's own tools"); test.setTimeout(90_000); });

const box = (p: Page) => p.locator(".lg .cm-content");
async function open(c: BrowserContext, s: TestServer) { const p = await c.newPage(); await p.goto(`${s.url}/app/`); await expect(box(p)).toBeVisible(); await p.evaluate(() => navigator.serviceWorker.ready); return p; }
async function write(p: Page, text: string) { await box(p).click(); await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.insertText(text); await p.waitForTimeout(400); }
/** From a page beside the app (same site, not the app), so the app itself can be closed. */
async function beside(c: BrowserContext, s: TestServer) {
  const p = await c.newPage(), cdp: CDPSession = await c.newCDPSession(p); let id = ""; cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => { for (const r of e.registrations) if (r.scopeURL.endsWith("/app/")) id = r.registrationId; });
  await cdp.send("ServiceWorker.enable"); await p.goto(`${s.url}/old/styles.css`); await expect.poll(() => id).not.toBe("");
  return {
    push: (text: string) => cdp.send("ServiceWorker.deliverPushMessage", { origin: s.url, registrationId: id, data: text }),
    shown: () => p.evaluate(async () => (await (await navigator.serviceWorker.getRegistration("/app/"))!.getNotifications()).map((n) => ({ title: n.title, body: n.body, silent: n.silent }))),
  };
}
const posts = (s: TestServer) => s.site.asked.filter((a) => a === "POST /api/push").length;

test("closed, it rings at the block's end with its words; pausing first means it doesn't", async ({ server, ctx }) => {
  const p = await open(ctx, server); await write(p, "Write the report - 0.2\nbreak - 5"); await p.goto(`${server.url}/app/#/start`); await expect.poll(() => posts(server)).toBe(1);
  const t = Date.now(), b = await beside(ctx, server); await p.close();
  await expect.poll(() => sent.length, { timeout: 20_000 }).toBe(1); expect(sent[0]!.at - t).toBeLessThan(13_000); expect(sent[0]!.text).not.toContain("report");
  await b.push(sent[0]!.text); await expect.poll(b.shown).toEqual([{ title: expect.stringMatching(/^Break until \d+:\d\d/), body: "Time's up on Write the report. 5m to recharge.", silent: false }]);
  await b.push(sent[0]!.text); await b.push(sent[0]!.text); expect(await b.shown()).toHaveLength(1);

  const again = await open(ctx, server); await again.keyboard.press("ControlOrMeta+p"); await expect.poll(() => again.title()).toMatch(/^❙❙/); await expect.poll(() => posts(server)).toBeGreaterThan(1); const n = sent.length; await again.waitForTimeout(1500); expect(sent).toHaveLength(n);
});

test("a timer started as the app opens, and the app closed at once: the server has it", async ({ server, ctx }) => {
  const p = await open(ctx, server); await write(p, "Write - 5\nbreak - 5"); await p.goto(`${server.url}/app/#/settings/device`); await expect(p.getByRole("switch", { name: "Ring when it’s closed" })).toBeVisible(); await p.close(); expect(posts(server)).toBe(0);
  // The browser closing a page here doesn't say it's hidden first, as a phone does. So it's said, then closed.
  const again = await ctx.newPage(); await again.goto(`${server.url}/app/#/start`); await again.waitForFunction(() => document.title.endsWith("Write"));
  await again.evaluate(() => { Object.defineProperty(document, "hidden", { get: () => true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }); await again.waitForTimeout(150); await again.close();
  await expect.poll(() => posts(server)).toBe(1);
});

test("open, it has rung already, so the push adds nothing", async ({ server, ctx }) => {
  const p = await open(ctx, server); await write(p, "Write - 0.2\nbreak - 5"); await p.goto(`${server.url}/app/#/start`); const b = await beside(ctx, server); await p.bringToFront();
  await expect.poll(() => sent.length, { timeout: 20_000 }).toBe(1); await expect.poll(() => p.title()).toMatch(/Break$/);
  await b.push(sent[0]!.text); await p.waitForTimeout(1800); expect(await b.shown()).toEqual([]);
});

test("a tap with the app closed opens the running line, and Settings has the switch", async ({ server, ctx }) => {
  const p = await open(ctx, server); await write(p, "Write - 20\nEmail - 5"); await p.goto(`${server.url}/app/#/start`); await expect.poll(() => posts(server)).toBe(1);
  type T = { DynadoroTest: import("../src/platform").TestHook }; await p.goto(`${server.url}/app/?test`); await expect(box(p)).toBeVisible();
  await p.evaluate(async () => { const t = (window as unknown as T).DynadoroTest; t.core.dispatch({ do: "newDoc", kind: "plan", name: "Another", text: "Something else - 5" }); await t.flush(); }); await p.goto(`${server.url}/app/`); await expect(box(p)).toContainText("Something else");
  await p.goto(`${server.url}/app/?run`); await expect(box(p)).toContainText("Email"); await expect.poll(() => new URL(p.url()).search).toBe("");
  await p.goto(`${server.url}/app/#/settings/device`); const s = p.getByRole("switch", { name: "Ring when it’s closed" }); await expect(s).toBeChecked(); await expect(p.getByText("On, also when Dynadoro is closed.")).toBeVisible();
  await s.scrollIntoViewIfNeeded(); await p.waitForTimeout(500); await p.screenshot({ path: "node_modules/.e2e-push-desktop.png" });
  await p.setViewportSize({ width: 390, height: 844 }); await s.scrollIntoViewIfNeeded(); await p.waitForTimeout(400); await p.screenshot({ path: "node_modules/.e2e-push-phone.png" });
  await s.click(); await expect(p.getByText("On, while Dynadoro is open in a tab or as an app.", { exact: false })).toBeVisible(); await expect.poll(() => posts(server)).toBe(2);
});
