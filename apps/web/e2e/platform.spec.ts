// Keeping, syncing and moving in, in real browsers against the real server: this app with itself, and with the shipped one.
import { expect, test as base, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { startServer, type TestServer } from "../../../packages/sync/test/server";

const BACK = "/app/e2e/platform.html";
const test = base.extend<{ server: TestServer; profile: (init?: string) => Promise<BrowserContext> }>({
  server: async ({ baseURL }, use) => { const s = await startServer({ front: new URL(baseURL!).origin, back: BACK }); s.who.sub = Math.random().toString(36); await use(s); await s.close(); },
  profile: async ({ browser }, use) => { const all: BrowserContext[] = []; await use(async (init) => { const c = await (browser as Browser).newContext({ permissions: [] }); if (init) await c.addInitScript(init); all.push(c); return c; }); for (const c of all) await c.close(); },
});
test.skip(!!process.env.E2E_BUILD, "the bare page is only on the dev server");
test.beforeEach(({}, info) => { test.skip(info.project.name !== "desktop" && info.project.name !== "webkit", "nothing here depends on the size of the screen"); });

type W = typeof globalThis & { P: any; notes: string[]; TempoTest: any };
const open = async (c: BrowserContext, s: TestServer, hash = "") => { const p = await c.newPage(); await p.goto(s.url + BACK + hash); await p.waitForFunction(() => !!(window as unknown as W).P); return p; };
const box = (p: Page) => p.getByRole("textbox", { name: "Page" });
const texts = (p: Page) => p.evaluate(() => (window as unknown as W).P.core.state.docs.map((d: any) => d.text) as string[]);
const round = (p: Page) => p.evaluate(() => (window as unknown as W).P.inside.sync.round());
async function signIn(p: Page) {
  await p.getByRole("button", { name: "Sign in with Google" }).click();
  await p.waitForURL((u) => u.pathname === BACK && !u.hash); await expect(p.getByText("someone@example.com")).toBeVisible();
}
const keyOf = (p: Page) => p.evaluate(() => (window as unknown as W).P.inside.sync.client.recoveryKey() as string);
async function unlock(p: Page, key: string) { await p.getByRole("textbox", { name: "Recovery key" }).fill(key); await p.getByRole("button", { name: "Unlock" }).click(); await expect(p.getByRole("button", { name: "Show code" })).toBeVisible(); }

// ─── The shipped app, driven through its own hooks ───
async function openOld(c: BrowserContext, s: TestServer, hash = "") { const p = await c.newPage(); await p.goto(`${s.url}/old/?test${hash}`); await p.waitForFunction(() => !!(window as unknown as W).TempoTest); return p; }
const oldText = (p: Page, text?: string) => p.evaluate((t) => { const T = (window as unknown as W).TempoTest, d = T.curDoc(); if (t != null) { d.text = t; T.renderAll(); T.cmd("noop"); } return d.text as string; }, text ?? null);
const oldTexts = (p: Page) => p.evaluate(() => (window as unknown as W).TempoTest.state().docs.map((d: any) => d.text) as string[]);
async function typeOld(p: Page, text: string) { await p.locator("#ledger").click(); await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.insertText(text); await p.waitForTimeout(300); }
/** Sign the shipped app in. The server sends sign-ins back to the new app, so the trip to Google is made out here. */
async function signInOld(p: Page, s: TestServer) {
  await p.route("**/api/auth/google*", async (r) => {
    let at = r.request().url();
    while (!at.includes("#auth=")) at = (await fetch(at, { redirect: "manual" })).headers.get("location")!;
    await r.fulfill({ contentType: "text/html", body: `<script>location.href = "/old/?test#auth=${at.split("#auth=")[1]}"</script>` });
  });
  await p.evaluate(() => { document.querySelector<HTMLElement>('[data-act="settings"]')?.click(); });
  await p.locator('[data-sync="in"]').click(); await expect(p.locator("#syncRows")).toContainText("someone@example.com", { timeout: 10_000 });
}

test("what you type survives the tab being closed at once, every time", async ({ server, profile }) => {
  const c = await profile();
  for (let i = 0; i < 8; i++) {
    const p = await open(c, server); if (i) expect(await box(p).inputValue()).toBe(`line ${i - 1}`);
    await box(p).fill(`line ${i}`); await p.close();
  }
});

test("two tabs side by side keep both people's lines, and one of them leads", async ({ server, profile }) => {
  const c = await profile(), a = await open(c, server); await box(a).fill("one\ntwo");
  await a.waitForTimeout(300); const b = await open(c, server); await expect(box(b)).toHaveValue("one\ntwo");
  await a.evaluate(() => { const { core } = (window as unknown as W).P; core.dispatch({ do: "text", docId: core.state.current, text: "one\ntwo\nfrom a" }); });
  await b.evaluate(() => { const { core } = (window as unknown as W).P; core.dispatch({ do: "text", docId: core.state.current, text: "zero\none\ntwo" }); });
  await expect(box(a)).toHaveValue("zero\none\ntwo\nfrom a"); await expect(box(b)).toHaveValue("zero\none\ntwo\nfrom a");
});

test("no database: it says so and still works", async ({ server, profile }) => {
  const p = await open(await profile("IDBFactory.prototype.open = () => { throw new DOMException('no', 'SecurityError') }"), server);
  expect(await p.evaluate(() => (window as unknown as W).P.status().storage)).toBe("memory");
  await box(p).fill("still works"); await expect(box(p)).toHaveValue("still works");
});

test("two devices: sign in, unlock, edit apart with no network, both sides' lines survive", async ({ server, profile }) => {
  const ca = await profile(), cb = await profile(), a = await open(ca, server), b = await open(cb, server);
  await box(a).fill("Write - 20\nEmail - 10"); await signIn(a);
  await expect(a.getByText("Save this somewhere safe")).toBeVisible();
  await signIn(b); await unlock(b, await keyOf(a));
  await expect.poll(() => texts(b)).toContain("Write - 20\nEmail - 10");
  expect((await texts(b)).length).toBe(1 + (await texts(a)).length - 1);
  await b.getByRole("button", { name: "Today" }).click();
  await ca.setOffline(true); await cb.setOffline(true);
  await box(a).fill("Write - 20\nEmail - 10\nfrom a - 5"); await box(b).fill("✓ Write - 20\nEmail - 10\nfrom b - 5");
  await a.waitForTimeout(1200); await expect(a.getByText("Offline. Changes send when you’re back.")).toBeVisible();
  await ca.setOffline(false); await round(a); await cb.setOffline(false); await round(b); await round(a);
  const text = await box(a).inputValue(); expect(await box(b).inputValue()).toBe(text);
  expect(text.split("\n").sort()).toEqual(["Email - 10", "from a - 5", "from b - 5", "✓ Write - 20"].sort());
});

test("add a device by scanning the code", async ({ server, profile }) => {
  const a = await open(await profile(), server); await box(a).fill("Scanned - 20"); await signIn(a);
  await a.getByRole("button", { name: "Show code" }).click();
  const shot = (await a.getByRole("img", { name: "A code for your new device to scan" }).screenshot()).toString("base64");
  // The other device's camera sees a's screen: a bit small, off centre, on a grey table.
  const c = await profile(`MediaDevices.prototype.getUserMedia = async () => { const v = document.createElement("canvas"); v.width = 640; v.height = 480; const g = v.getContext("2d"), i = new Image(); i.src = "data:image/png;base64,${shot}"; await i.decode();
    const draw = () => { g.fillStyle = "#777"; g.fillRect(0, 0, 640, 480); g.save(); g.translate(330, 235); g.rotate(0.12); g.drawImage(i, -130, -130, 260, 260); g.restore(); }; draw(); setInterval(draw, 100); return v.captureStream(10); }`);
  const b = await open(c, server); await signIn(b);
  await b.getByRole("button", { name: "Scan code" }).click();
  await expect(b.getByRole("button", { name: "Show code" })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => texts(b)).toContain("Scanned - 20");
});

test("the shipped app and this one, both ways: text, a tick, settings", async ({ server, profile }) => {
  const o = await openOld(await profile(), server), n = await open(await profile(), server);
  await typeOld(o, "Write - 20\nEmail - 10"); await signInOld(o, server);
  const key = await o.locator(".sync-key").innerText();
  await signIn(n); await unlock(n, key);
  await expect.poll(() => texts(n)).toContain("Write - 20\nEmail - 10");
  await n.getByRole("button", { name: "Today" }).click(); await box(n).fill("✓ Write - 20\nEmail - 10\nfrom the new app - 5");
  await n.evaluate(() => (window as unknown as W).P.core.dispatch({ do: "set", settings: { pomo: 45, zoom: 1.3 } }));
  await expect.poll(() => oldTexts(o), { timeout: 15_000 }).toContain("✓ Write - 20\nEmail - 10\nfrom the new app - 5");
  await expect.poll(() => o.evaluate(() => { const s = (window as unknown as W).TempoTest.state().settings; return [s.pomo, s.zoom]; }), { timeout: 15_000 }).toEqual([45, 1]);
  await o.goto(`${server.url}/old/?test`); await typeOld(o, "✓ Write - 20\n✓ Email - 10\nfrom the new app - 5\nfrom the old app - 5");
  await expect.poll(async () => { await round(n); return box(n).inputValue(); }, { timeout: 15_000 }).toBe("✓ Write - 20\n✓ Email - 10\nfrom the new app - 5\nfrom the old app - 5");
});

test("a live link between the two apps; ending it leaves both copies", async ({ server, profile }) => {
  const n = await open(await profile(), server); await box(n).fill("Together - 20");
  const code = await n.evaluate(() => { const { core, inside } = (window as unknown as W).P; return inside.sync.act((c: any) => c.share(core.state.current)); }) as string;
  const o = await openOld(await profile(), server, `#p=${code.split("#p=")[1]}`);
  await expect.poll(() => oldText(o)).toBe("Together - 20");
  await typeOld(o, "Together - 20\nfrom the old app"); await expect(box(n)).toHaveValue("Together - 20\nfrom the old app", { timeout: 15_000 });
  await box(n).fill("Together - 25\nfrom the old app"); await expect.poll(() => oldText(o), { timeout: 15_000 }).toBe("Together - 25\nfrom the old app");
  const n2 = await open(await profile(), server, `#p=${code.split("#p=")[1]}`); await expect(box(n2)).toHaveValue("Together - 25\nfrom the old app");
  await n.evaluate(() => { const { core, live } = (window as unknown as W).P; return live.stop(core.state.current); });
  await round(n2); expect(await n2.evaluate(() => (window as unknown as W).notes)).toContain("That live link has ended. Your copy of the page stays.");
  await expect(box(n2)).toHaveValue("Together - 25\nfrom the old app");
});

test("an old visitor, signed in with a timer running: all of it is there, and syncing goes on without doubling", async ({ server, profile }) => {
  const c = await profile(), o = await openOld(c, server);
  await typeOld(o, "Write - 20\nEmail - 10"); await signInOld(o, server);
  await o.evaluate(() => { const T = (window as unknown as W).TempoTest; T.restartPlan(T.state().docs[0].id); }); await o.waitForTimeout(1500);
  const was = await o.evaluate(() => (window as unknown as W).TempoTest.state()), key = await o.locator(".sync-key").innerText(); await o.close();
  const n = await open(c, server);
  const now = await n.evaluate(() => { const { core } = (window as unknown as W).P; return structuredClone(core.state); });
  expect(now.docs).toEqual(was.docs); expect(now.run).toMatchObject({ phase: "running", segStart: was.run.segStart, docId: was.run.docId });
  await expect(n.getByText("someone@example.com")).toBeVisible(); expect(await keyOf(n)).toBe(key);
  await box(n).fill("Write - 20\nEmail the team - 10"); await n.waitForTimeout(400); await round(n);
  const m = await open(await profile(), server); await signIn(m); await unlock(m, key);
  await expect.poll(() => texts(m)).toContain("Write - 20\nEmail the team - 10");
  // And again: nothing changes.
  await n.reload(); await expect(box(n)).toHaveValue("Write - 20\nEmail the team - 10"); expect((await texts(n)).length).toBe(was.docs.length);
});

test("sign out keeps the pages; delete asks twice", async ({ server, profile }) => {
  const p = await open(await profile(), server); await box(p).fill("mine"); await signIn(p);
  await p.getByRole("button", { name: "Sign out" }).click(); await expect(p.getByRole("button", { name: "Sign in with Google" })).toBeVisible(); await expect(box(p)).toHaveValue("mine");
  await signIn(p); expect((await texts(p)).filter((t) => t === "mine")).toHaveLength(1);
  await p.getByRole("button", { name: "Delete…" }).click(); await p.getByRole("button", { name: "Delete for good?" }).click();
  await expect(p.getByRole("button", { name: "Sign in with Google" })).toBeVisible(); await expect(box(p)).toHaveValue("mine");
});
