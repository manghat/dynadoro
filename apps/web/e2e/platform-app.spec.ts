// The built app as it will be served: offline, taking over from the old one, updates, shared text, and the timer.
// E2E_BUILD=1 tools/solo bunx playwright test e2e/platform-app.spec.ts
import { readFileSync } from "node:fs";
import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";
import { startServer, type TestServer } from "../../../packages/sync/test/server";

const live = JSON.parse(readFileSync(new URL("../../../vercel.json", import.meta.url), "utf8")) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
const headers = Object.fromEntries(live.headers.find((h) => h.source === "/app/(.*)")!.headers.map((h) => [h.key.toLowerCase(), h.value]));
const test = base.extend<{ server: TestServer; ctx: BrowserContext }>({
  server: async ({ baseURL }, use) => { const s = await startServer({ front: new URL(baseURL!).origin, headers }); s.who.sub = Math.random().toString(36); await use(s); await s.close(); },
  ctx: async ({ browser }, use) => { const c = await browser.newContext(); await use(c); await c.close(); },
});
test.skip(!process.env.E2E_BUILD, "needs the build");
test.beforeEach(() => { test.skip(!["desktop", "webkit"].includes(test.info().project.name), "nothing here depends on the size of the screen"); });

const box = (p: Page) => p.getByRole("textbox", { name: "Page", exact: true });
const errors: string[] = [];
async function open(c: BrowserContext, s: TestServer, hash = "") {
  const p = await c.newPage(); p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && /Content Security|Refused/.test(m.text())) errors.push(m.text()); });
  await p.goto(`${s.url}/app/${hash}`); await expect(box(p)).toBeVisible(); return p;
}
test.afterEach(() => { expect(errors.splice(0)).toEqual([]); });
const ready = (p: Page) => p.evaluate(async () => { const r = await navigator.serviceWorker.ready; return r.active?.state; });

test("with no network at all it opens, takes writing and keeps it", async ({ server, ctx }) => {
  const p = await open(ctx, server); await ready(p); await box(p).fill("before - 5"); await p.waitForTimeout(400);
  await ctx.setOffline(true); await p.reload(); await expect(box(p)).toHaveValue("before - 5");
  await box(p).fill("offline - 5"); await p.waitForTimeout(400); await p.close();
  const again = await open(ctx, server); await expect(box(again)).toHaveValue("offline - 5");
});

test("someone who had the old app at this address gets this one, with everything in it", async ({ server, ctx }) => {
  server.site.old = true;
  const o = await ctx.newPage(); await o.goto(`${server.url}/app/`); await o.evaluate(() => navigator.serviceWorker.ready);
  await o.locator("#ledger").click(); await o.keyboard.press("ControlOrMeta+a"); await o.keyboard.insertText("Written in the old app - 20"); await o.waitForTimeout(400); await o.reload(); await o.close();
  server.site.old = false;
  const p = await open(ctx, server); await expect(box(p)).toHaveValue("Written in the old app - 20");
  await expect.poll(() => p.evaluate(async () => (await caches.keys()).includes("dynadoro-v1"))).toBe(false);
  await ctx.setOffline(true); await p.reload(); await expect(box(p)).toHaveValue("Written in the old app - 20");
  expect(await p.evaluate(() => !!localStorage.getItem("tempo.v2"))).toBe(true);
});

test("a new version never reloads under someone; it waits until they've gone", async ({ server, ctx }) => {
  const p = await open(ctx, server); await ready(p); await p.reload(); await expect(box(p)).toBeVisible();
  await p.evaluate(() => { (window as { same?: boolean }).same = true; });
  await box(p).pressSequentially("typing");
  server.site.release++; await p.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
  await expect.poll(() => p.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting)).toBe(true);
  await p.waitForTimeout(1500); expect(await p.evaluate(() => (window as { same?: boolean }).same)).toBe(true);
  const text = await box(p).inputValue();
  await p.evaluate(() => { Object.defineProperty(document, "hidden", { get: () => true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await expect.poll(() => p.evaluate(() => (window as { same?: boolean }).same).catch(() => true)).toBeUndefined();
  await expect(box(p)).toHaveValue(text);
});

test("shared text becomes a page and never reaches the server", async ({ server, ctx }) => {
  const p = await open(ctx, server); await ready(p); await p.reload(); await expect(box(p)).toBeVisible(); server.site.asked.length = 0;
  await p.evaluate(() => { const f = document.createElement("form"); f.method = "post"; f.action = "/app/share"; f.enctype = "multipart/form-data"; for (const [k, v] of [["title", "From Notes"], ["text", "Buy milk - 5\nCall Sam"], ["url", ""]]) { const i = document.createElement("textarea"); i.name = k!; i.value = v!; f.append(i); } document.body.append(f); f.submit(); });
  await expect(box(p)).toHaveValue("Buy milk - 5\nCall Sam"); expect(new URL(p.url()).search).toBe("");
  expect(server.site.asked.filter((a) => /POST \/app|milk|Notes/.test(a))).toEqual([]);
});

const run = (p: Page) => p.evaluate(() => document.title);
test("a running timer: reloads carry on, another device shows it, and only the one you used last rings", async ({ server, ctx, browser }) => {
  const sounds = `window.rang = []; const s = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (...a) { window.rang.push(Date.now()); return s.apply(this, a); };`;
  const other = await browser.newContext(); await ctx.addInitScript(sounds); await other.addInitScript(sounds);
  const settings = async (p: Page) => { await p.goto(`${server.url}/app/#/settings/sync`); };
  const a = await open(ctx, server); await box(a).fill("Write - 0.2\nbreak - 5"); await settings(a);
  await a.getByRole("button", { name: "Sign in with Google" }).click(); await expect(a.getByText("someone@example.com")).toBeVisible(); const key = await a.locator("code").innerText();
  const b = await open(other, server); await settings(b); await b.getByRole("button", { name: "Sign in with Google" }).click(); await b.getByRole("textbox", { name: "Recovery key" }).fill(key); await b.getByRole("button", { name: "Unlock" }).click(); await expect(b.getByRole("button", { name: "Show code" })).toBeVisible();
  await a.goto(`${server.url}/app/#/start`); await expect.poll(() => run(a)).toMatch(/^00:\d\d · Write$/);
  await expect.poll(() => run(b), { timeout: 12_000 }).toMatch(/· Write$/);
  await a.keyboard.press("Shift"); await b.keyboard.press("Shift"); // a page nobody has touched may not play
  const rang = (p: Page) => p.evaluate(() => (window as unknown as { rang: number[] }).rang.length), was = [await rang(a), await rang(b)];
  await expect.poll(() => run(a), { timeout: 15_000 }).toMatch(/Break$/); await expect.poll(() => run(b)).toMatch(/Break$/); await b.waitForTimeout(500);
  expect((await rang(b)) - was[1]!).toBe(0); expect((await rang(a)) - was[0]!).toBeGreaterThan(0);
  await a.reload(); await expect.poll(() => run(a)).toMatch(/^04:\d\d · Break$/); await other.close();
});
