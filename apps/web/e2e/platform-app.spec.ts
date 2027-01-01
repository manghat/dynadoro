// The built app as it will be served: offline, taking over from the old one, updates, shared text, and the timer.
// E2E_BUILD=1 tools/solo bunx playwright test e2e/platform-app.spec.ts
import { readFileSync } from "node:fs";
import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";
import { startServer, type TestServer } from "../../../packages/sync/test/server";
import { openOld, signInOld, typeOld } from "./platform-old";

const live = JSON.parse(readFileSync(new URL("../../../vercel.json", import.meta.url), "utf8")) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
const headers = Object.fromEntries(live.headers.find((h) => h.source === "/app/(.*)")!.headers.map((h) => [h.key.toLowerCase(), h.value]));
const test = base.extend<{ server: TestServer; ctx: BrowserContext }>({
  server: async ({ baseURL }, use) => { const s = await startServer({ front: new URL(baseURL!).origin, headers }); s.who.sub = Math.random().toString(36); await use(s); await s.close(); },
  ctx: async ({ browser }, use) => { const c = await browser.newContext(); await use(c); await c.close(); },
});
test.skip(!process.env.E2E_BUILD, "needs the build");
test.beforeEach(() => { test.skip(!["desktop", "webkit"].includes(test.info().project.name), "nothing here depends on the size of the screen"); });

const box = (p: Page) => p.locator(".lg .cm-content");
/** The page's words as they're kept, whatever the editor shows of them. */
const words = (p: Page) => expect.poll(() => box(p).locator(".cm-line").evaluateAll((els) => els.map((e) => e.textContent).join("\n")).catch(() => ""), { timeout: 10_000 });
async function write(p: Page, text: string) { await box(p).click(); await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.insertText(text); await words(p).toBe(text); }
const errors: string[] = [];
async function open(c: BrowserContext, s: TestServer, hash = "") {
  const p = await c.newPage(); p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && /Content Security|Refused/.test(m.text())) errors.push(m.text()); });
  await p.goto(`${s.url}/app/${hash}`); await expect(box(p)).toBeVisible(); return p;
}
test.afterEach(() => { expect(errors.splice(0)).toEqual([]); });
const ready = (p: Page) => p.evaluate(async () => { const r = await navigator.serviceWorker.ready; return r.active?.state; });

test("with no network at all it opens, takes writing and keeps it", async ({ server, ctx }) => {
  const p = await open(ctx, server); await ready(p); await write(p, "before - 5"); await p.waitForTimeout(400);
  await ctx.setOffline(true); await p.reload(); await words(p).toBe("before - 5");
  await write(p, "offline - 5"); await p.waitForTimeout(400); await p.close();
  const again = await open(ctx, server); await words(again).toBe("offline - 5");
});

test("someone who had the old app at this address gets this one, with everything in it", async ({ server, ctx }) => {
  server.site.old = true;
  const o = await ctx.newPage(); await o.goto(`${server.url}/app/`); await o.evaluate(() => navigator.serviceWorker.ready);
  await o.locator("#ledger").click(); await o.keyboard.press("ControlOrMeta+a"); await o.keyboard.insertText("Written in the old app - 20"); await o.waitForTimeout(400); await o.reload(); await o.close();
  server.site.old = false;
  const p = await open(ctx, server); await words(p).toBe("Written in the old app - 20");
  await expect.poll(() => p.evaluate(async () => (await caches.keys()).includes("dynadoro-v1"))).toBe(false);
  await ctx.setOffline(true); await p.reload(); await words(p).toBe("Written in the old app - 20");
  expect(await p.evaluate(() => !!localStorage.getItem("tempo.v2"))).toBe(true);
});

test("a new version never reloads under someone; it waits until they've gone", async ({ server, ctx }) => {
  const p = await open(ctx, server); await ready(p); await p.reload(); await expect(box(p)).toBeVisible();
  await p.evaluate(() => { (window as { same?: boolean }).same = true; });
  await box(p).pressSequentially("typing");
  server.site.release++; await p.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
  await expect.poll(() => p.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting)).toBe(true);
  await p.waitForTimeout(1500); expect(await p.evaluate(() => (window as { same?: boolean }).same)).toBe(true);
  const text = await box(p).locator(".cm-line").evaluateAll((els) => els.map((e) => e.textContent).join("\n"));
  await p.evaluate(() => { Object.defineProperty(document, "hidden", { get: () => true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await expect.poll(() => p.evaluate(() => (window as { same?: boolean }).same).catch(() => true)).toBeUndefined();
  await words(p).toBe(text);
});

test("shared text becomes a page and never reaches the server", async ({ server, ctx }) => {
  const p = await open(ctx, server); await ready(p); await p.reload(); await expect(box(p)).toBeVisible(); server.site.asked.length = 0;
  await p.evaluate(() => { const f = document.createElement("form"); f.method = "post"; f.action = "/app/share"; f.enctype = "multipart/form-data"; for (const [k, v] of [["title", "From Notes"], ["text", "Buy milk - 5\nCall Sam"], ["url", ""]]) { const i = document.createElement("textarea"); i.name = k!; i.value = v!; f.append(i); } document.body.append(f); f.submit(); });
  await words(p).toBe("Buy milk - 5\nCall Sam"); expect(new URL(p.url()).search).toBe("");
  expect(server.site.asked.filter((a) => /POST \/app|milk|Notes/.test(a))).toEqual([]);
});

const run = (p: Page) => p.evaluate(() => document.title);
test("a running timer: reloads carry on, another device shows it, and only the one you used last rings", async ({ server, ctx, browser }) => {
  const sounds = `window.rang = []; const s = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (...a) { window.rang.push(Date.now()); return s.apply(this, a); };`;
  const other = await browser.newContext(); await ctx.addInitScript(sounds); await other.addInitScript(sounds);
  const settings = async (p: Page) => { await p.goto(`${server.url}/app/#/settings/sync`); };
  const a = await open(ctx, server); await write(a, "Write - 0.2\nbreak - 5"); await settings(a);
  await a.getByRole("button", { name: "Sign in with Google" }).click(); await expect(a.getByText("someone@example.com")).toBeVisible(); const key = await a.locator("code.select-text").innerText();
  const b = await open(other, server); await settings(b); await b.getByRole("button", { name: "Sign in with Google" }).click(); await b.getByRole("textbox", { name: "Recovery key" }).fill(key); await b.getByRole("button", { name: "Unlock" }).click(); await expect(b.getByRole("button", { name: "Show code" })).toBeVisible();
  await a.goto(`${server.url}/app/#/start`); await expect.poll(() => run(a)).toMatch(/^00:\d\d · Write$/);
  await expect.poll(() => run(b), { timeout: 12_000 }).toMatch(/· Write$/);
  await a.keyboard.press("Shift"); await b.keyboard.press("Shift"); // a page nobody has touched may not play
  const rang = (p: Page) => p.evaluate(() => (window as unknown as { rang: number[] }).rang.length), was = [await rang(a), await rang(b)];
  await expect.poll(() => run(a), { timeout: 15_000 }).toMatch(/Break$/); await expect.poll(() => run(b)).toMatch(/Break$/); await b.waitForTimeout(500);
  expect((await rang(b)) - was[1]!).toBe(0); expect((await rang(a)) - was[0]!).toBeGreaterThan(0);
  await a.reload(); await expect.poll(() => run(a)).toMatch(/^04:\d\d · Break$/); await other.close();
});

test("a full disk is said, nothing on the page is lost, and it saves once there's room", async ({ server, ctx }) => {
  test.setTimeout(60_000); // Chromium's own quota override does nothing to IndexedDB here, so the write itself fails.
  await ctx.addInitScript(`const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (...a) { if (window.full) throw new DOMException("no room", "QuotaExceededError"); return put.apply(this, a); };`);
  const p = await open(ctx, server), says = p.getByText("This browser is out of space"), full = (on: boolean) => p.evaluate((v) => { (window as { full?: boolean }).full = v; }, on);
  await write(p, "before - 5"); await p.waitForTimeout(400); await full(true);
  await write(p, "before - 5\nafter - 5"); await expect(says).toBeVisible(); await words(p).toBe("before - 5\nafter - 5");
  await write(p, "before - 5\nafter - 5\nmore - 5"); await full(false); await expect(says).toBeHidden({ timeout: 15_000 });
  await p.reload(); await words(p).toBe("before - 5\nafter - 5\nmore - 5");
});

test("behind another window a block's end is a notification; in focus mode the screen stays on while a block runs in view", async ({ server, ctx }) => {
  test.skip(test.info().project.name !== "desktop", "WebKit here has no wake lock"); test.setTimeout(60_000);
  await ctx.grantPermissions(["screen-wake-lock"], { origin: server.url });
  // With no window Chromium refuses every notification, so this hears what the app asks it to show.
  await ctx.addInitScript(`Object.defineProperty(Notification, "permission", { get: () => "granted" }); window.told = []; ServiceWorkerRegistration.prototype.showNotification = async (title, o) => { window.told.push([title, o.body, o.silent]); }; window.locks = []; const q = WakeLock.prototype.request; WakeLock.prototype.request = async function (t) { const l = await q.call(this, t); window.locks.push(l); return l; };`);
  const p = await open(ctx, server); await ready(p); await write(p, "Write - 0.3\nEmail - 5");
  const held = () => p.evaluate(() => (window as unknown as { locks: WakeLockSentinel[] }).locks.filter((l) => !l.released).length);
  expect(await held()).toBe(0); await p.goto(`${server.url}/app/#/start`); await expect.poll(() => run(p)).toMatch(/· Write$/);
  expect(await held()).toBe(0); // only in focus mode, as the setting says
  await p.getByRole("button", { name: "View", exact: true }).click(); await p.getByRole("menuitemcheckbox", { name: /Focus mode/ }).or(p.getByRole("switch", { name: /Focus mode/ })).first().click(); await expect.poll(held).toBe(1);
  await p.evaluate(() => { Object.defineProperty(document, "hidden", { get: () => true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await expect.poll(held).toBe(0);
  const told = () => p.evaluate(() => (window as unknown as { told: unknown[][] }).told);
  await expect.poll(told, { timeout: 30_000 }).toHaveLength(1); const [title, body, silent] = (await told())[0]!;
  expect(title).toMatch(/Email/); expect(body).toBeTruthy(); expect(silent).toBe(true);
});

test("a timer goes back and forth with the shipped app", async ({ server, ctx, browser }) => {
  test.setTimeout(120_000);
  const theirs = await browser.newContext(), o = await openOld(theirs, server); await typeOld(o, "Write - 20\nEmail - 10"); await signInOld(o); const key = await o.locator(".sync-key").innerText();
  const n = await open(ctx, server); await n.goto(`${server.url}/app/#/settings/sync`); await n.getByRole("button", { name: "Sign in with Google" }).click();
  await n.getByRole("textbox", { name: "Recovery key" }).fill(key); await n.getByRole("button", { name: "Unlock" }).click(); await expect(n.getByRole("button", { name: "Show code" })).toBeVisible();
  type T = { TempoTest: any }; const theirRun = () => o.evaluate(() => { const r = (window as unknown as T).TempoTest.state().run; return r ? [r.phase, r.segStart] : null; });
  await o.evaluate(() => { const t = (window as unknown as T).TempoTest; t.restartPlan(t.state().docs[0].id); });
  await expect.poll(() => run(n), { timeout: 40_000 }).toMatch(/^(20:00|19:\d\d) · Write$/);
  await n.keyboard.press("ControlOrMeta+p"); await expect.poll(() => run(n)).toMatch(/^❙❙ /);
  await expect.poll(async () => (await theirRun())?.[0], { timeout: 40_000 }).toBe("paused");
  await o.evaluate(() => (window as unknown as T).TempoTest.cmd("toggle"));
  await expect.poll(() => run(n), { timeout: 40_000 }).toMatch(/^19:\d\d · Write$/); await theirs.close();
});

test("a new number on the running line: the timer follows, here and on the other device", async ({ server, ctx, browser }) => {
  test.setTimeout(90_000);
  const a = await open(ctx, server); await write(a, "Write - 20\nEmail - 5"); await a.goto(`${server.url}/app/#/settings/sync`);
  await a.getByRole("button", { name: "Sign in with Google" }).click(); await expect(a.getByText("someone@example.com")).toBeVisible(); const key = await a.locator("code.select-text").innerText();
  const other = await browser.newContext(), b = await open(other, server); await b.goto(`${server.url}/app/#/settings/sync`); await b.getByRole("button", { name: "Sign in with Google" }).click(); await b.getByRole("textbox", { name: "Recovery key" }).fill(key); await b.getByRole("button", { name: "Unlock" }).click(); await expect(b.getByRole("button", { name: "Show code" })).toBeVisible();
  await a.goto(`${server.url}/app/#/start`); await expect.poll(() => run(a)).toMatch(/^(20:00|19:\d\d) · Write$/); await expect.poll(() => run(b), { timeout: 40_000 }).toMatch(/^19:\d\d · Write$/);
  await write(a, "Write - 45\nEmail - 5"); await expect.poll(() => run(a), { timeout: 2500 }).toMatch(/^4[34]:\d\d · Write$/);
  await expect.poll(() => run(b), { timeout: 40_000 }).toMatch(/^4[34]:\d\d · Write$/); await other.close();
});

test("the hook for tests is only there with ?test, and goes through the real saving", async ({ server, ctx }) => {
  type T = { DynadoroTest?: import("../src/platform").TestHook }; const p = await open(ctx, server); expect(await p.evaluate(() => "DynadoroTest" in window)).toBe(false);
  await p.goto(`${server.url}/app/?test`); await expect(box(p)).toBeVisible();
  await p.evaluate(async () => { const t = (window as T).DynadoroTest!; t.core.replace((s) => { s.docs[0]!.text = "From elsewhere - 5"; }, "sync"); await t.flush(); });
  await words(p).toBe("From elsewhere - 5"); await p.reload(); await words(p).toBe("From elsewhere - 5");
  const says = p.getByText("This browser is out of space"); await p.evaluate(() => (window as T).DynadoroTest!.status({ storage: "full" })); await expect(says).toBeVisible();
  await p.evaluate(() => (window as T).DynadoroTest!.status({})); await expect(says).toBeHidden();
});

test("one offer at a time, each at its moment, and none hides another", async ({ server, ctx }) => {
  await ctx.addInitScript(() => { Object.defineProperty(Notification, "permission", { get: () => "default" }); });
  const p = await open(ctx, server, "?test"), card = p.getByRole("group", { name: "Suggestion" });
  type T = { DynadoroTest: { core: any } };
  const run = (what: string) => p.evaluate((what) => { const { core } = (window as unknown as T).DynadoroTest; core.dispatch(what === "start" ? { do: "start", docId: core.state.current } : { do: what }); if (what === "end" && core.state.run) core.dispatch({ do: "end" }); }, what);
  const no = () => card.getByRole("button", { name: "Not now" }).click();
  await ready(p); await p.reload(); await expect(box(p)).toBeVisible(); // on a first visit no version waits: the worker has no page yet
  // Installable, a server that can sync, and a page from two days ago that was edited since.
  await p.evaluate(() => {
    dispatchEvent(Object.assign(new Event("beforeinstallprompt"), { prompt: async () => ({ outcome: "dismissed" }) }));
    const { core } = (window as unknown as T).DynadoroTest;
    core.replace((s: any) => { Object.assign(s.docs[0], { text: "Write - 20", created: Date.now() - 2 * 86_400_000, updated: Date.now() }); }, "sync");
  });
  await expect(card).toContainText("follow you to your other devices"); // though it could be installed
  server.site.release++; await p.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
  await expect(card).toContainText("A new version is ready");
  await run("start"); await expect(card).toContainText("Hear when a block ends"); // though an update is ready
  await run("toggle"); await expect(card).toHaveCount(0);
  await run("toggle"); await expect(card).toContainText("Hear when a block ends");
  await no(); await expect(card).toContainText("Keep Dynadoro as an app");
  await no(); await expect(card).toHaveCount(0);
  await run("end"); await expect(card).toContainText("A new version is ready");
  await no(); await expect(card).toContainText("follow you to your other devices");
  await no(); await expect(card).toHaveCount(0);
});

test("the push code can't be fetched: everything else works, and it's asked for again", async ({ server, browser }) => {
  const c = await browser.newContext({ serviceWorkers: "block" }), p = await c.newPage(); let tries = 0, came = 0;
  await p.route(/\/assets\/push-[^/]*\.js/, (r) => (tries++ ? r.continue() : r.abort())); p.on("response", (r) => { if (/\/assets\/push-/.test(r.url()) && r.ok()) came++; });
  await p.goto(`${server.url}/app/`); await expect(box(p)).toBeVisible(); await expect.poll(() => tries).toBe(1);
  await write(p, "Write - 5"); await p.goto(`${server.url}/app/#/start`); await expect.poll(() => run(p)).toMatch(/Write$/);
  await expect.poll(() => came).toBe(1);
  // Really running, not just fetched: Settings has it ask the server.
  await p.goto(`${server.url}/app/#/settings/device`); await expect(p.getByText("Your pages", { exact: true })).toBeVisible(); await expect.poll(() => server.site.asked.filter((a) => a === "GET /api/push").length).toBeGreaterThan(0);
  await c.close();
});
