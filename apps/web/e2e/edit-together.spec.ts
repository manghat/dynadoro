// One line edited together, end to end: the app here and the one the Mac ships (/old/), against a local sync server.
import { expect, test, type Page } from "@playwright/test";
import { startServer } from "../../../packages/sync/test/server";
import { openOld, signInOld, typeOld } from "./platform-old";

test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 700;
type Hook = { core: { state: { docs: { id: string; name: string; text: string }[] }; lines(d: unknown): { key: string; type: string }[]; replace(f: (s: { docs: { id: string; text: string }[] }) => void, why?: "sync"): void }; flush(): Promise<void> };
type Tested = { DynadoroTest: Hook; TempoTest: any; copied: string };
const PAGE = "Competitive research - 3\n  pricing pages\nMVP scoping - 4\n  //> only what we can test\n  Core flows - 2\n  Cut list - 1\nEmail Priya about the logo - 15m\n```\ncode here\n```";
const REST = /Competitive|pricing|Priya|logo|Launch|code here/;
const slow = { timeout: 20_000 };
const clipboard = () => { const w = window as unknown as Tested; Object.defineProperty(navigator, "clipboard", { value: { write: async (all: ClipboardItem[]) => { for (const x of all) w.copied = await (await x.getType("text/plain")).text(); }, writeText: async (t: string) => { w.copied = t; } } }); };
const copied = (page: Page) => page.evaluate(() => (window as unknown as Tested).copied);
async function owner(page: Page, app: string, line?: string) {
  await page.addInitScript(clipboard); await page.goto(`${app}?test`); await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible();
  await page.evaluate(async (text) => { const t = (window as unknown as Tested).DynadoroTest; t.core.replace((s) => { s.docs.push({ ...s.docs[0]!, id: "launch", kind: "project", name: "Launch", text } as never); }); await t.flush(); }, PAGE);
  await page.evaluate((h) => { location.hash = h; }, `#/p/launch${line ? `?at=${encodeURIComponent(line)}` : ""}`);
}
const textOf = (page: Page, has: string) => page.evaluate((w) => (window as unknown as Partial<Tested>).DynadoroTest?.core.state.docs.find((d) => d.text.includes(w))?.text ?? "", has); // empty until the app has loaded
const oldText = (page: Page) => page.evaluate(() => (window as unknown as Tested).TempoTest.curDoc().text as string);
const everything = (page: Page) => page.evaluate(() => JSON.stringify((window as unknown as Tested).DynadoroTest.core.state.docs));
const menu = (page: Page) => page.getByRole("button", { name: isPhone(page) ? "This page" : /^Share(d| this)/, exact: true }).click();
const pick = (page: Page, name: string) => page.getByRole(isPhone(page) ? "button" : "menuitem", { name }).click();
const row = (page: Page, text: string) => page.locator(".lg .cm-line:not(.lg-gone)").filter({ hasText: text });
const caret = (p: Page) => p.evaluate(() => { const n = getSelection()!.anchorNode, e = n instanceof Element ? n : n?.parentElement; return (e?.closest(".cm-line")?.textContent ?? "(none)").trim(); });
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` }); } };

test("a line edited together: both write, each caret stays, and the rest of the page isn't there", async ({ page, baseURL, browser }) => {
  const server = await startServer({ front: new URL(baseURL!).origin }), c = await browser.newContext({ viewport: page.viewportSize() }), p = await c.newPage();
  try {
    await owner(page, `${server.url}/app/`, "mvp scoping"); await expect(page.getByRole("heading", { name: "MVP scoping" })).toBeVisible();
    await menu(page); await expect(page.getByText("Sharing MVP scoping and what’s under it, not the rest of the page")).toBeVisible(); await shot(page, "together-menu"); await pick(page, "Edit together");
    await expect(page.getByText("Live link copied. Anyone with it can edit this line and what’s under it.")).toBeVisible();
    const link = await copied(page); expect(link).toMatch(/#p=L/);
    await p.goto(link.replace("/app/#", "/app/?test#")); await expect(p.getByRole("textbox", { name: "Page name" })).toHaveValue("MVP scoping", slow); await expect(row(p, "Core flows")).toBeVisible(); await shot(p, "together-guest");
    if (!isPhone(page)) {
      // Both are mid-line while the other's words arrive.
      await row(p, "Cut list").click(); await p.keyboard.press("End"); await p.keyboard.press("Enter"); await p.keyboard.type("Their st");
      await row(page, "Core flows").click(); await page.keyboard.press("End"); await page.keyboard.press("Enter"); await page.keyboard.type("My st");
      await expect.poll(() => textOf(page, "MVP"), slow).toContain("Their st"); await expect.poll(() => textOf(p, "MVP"), slow).toContain("My st");
      expect(await caret(page)).toContain("My st"); expect(await caret(p)).toContain("Their st");
      await p.keyboard.type("ep"); await page.keyboard.type("ep");
    } else {
      await page.evaluate(() => (window as unknown as Tested).DynadoroTest.core.replace((s) => { const d = s.docs.find((x) => x.id === "launch")!; d.text = d.text.replace("  Core flows - 2", "  Core flows - 2\n  My step"); }));
      await p.evaluate(() => (window as unknown as Tested).DynadoroTest.core.replace((s) => { const d = s.docs.find((x) => x.text.includes("MVP"))!; d.text = d.text.replace("  Cut list - 1", "  Cut list - 1\n  Their step"); }));
    }
    const want = "MVP scoping - 4\n  //> only what we can test\n  Core flows - 2\n  My step\n  Cut list - 1\n  Their step";
    await expect.poll(() => textOf(p, "MVP"), slow).toBe(want); await expect.poll(() => textOf(page, "MVP"), slow).toBe(PAGE.replace(/MVP[^]*list - 1/, want));
    expect(await everything(p)).not.toMatch(REST);
    // The page lists it; ending it leaves both with what they have.
    await menu(page); await pick(page, isPhone(page) ? "Stop sharing The live link" : "Stop sharing"); await expect(page.getByText("No longer shared.")).toBeVisible(); await expect(p.getByText("That live link has ended. Your copy of the page stays.")).toBeVisible(slow);
    expect(await textOf(p, "MVP")).toBe(want); expect(await textOf(page, "MVP")).toContain("Their step");
  } finally { await c.close(); await page.goto("about:blank"); await server.close(); }
});

test("the page's menu says which line is edited together", async ({ page, baseURL }) => {
  const server = await startServer({ front: new URL(baseURL!).origin });
  try {
    await owner(page, `${server.url}/app/`, "mvp scoping"); await menu(page); await pick(page, "Edit together"); await expect(page.getByText("Live link copied.")).toBeVisible();
    await page.evaluate(() => { location.hash = "#/p/launch"; }); await expect(page.getByRole("textbox", { name: "Page name" })).toHaveValue("Launch"); await menu(page);
    await expect(page.getByText("Edited together. Open it to copy or end its link")).toBeVisible(); await shot(page, "together-page-menu"); await pick(page, "is shared too"); await expect(page.getByRole("heading", { name: "MVP scoping" })).toBeVisible();
  } finally { await page.goto("about:blank"); await server.close(); }
});

test("the shipped app shares a line and opens one", async ({ page, baseURL, browser }) => {
  test.skip(isPhone(page), "the Mac's window");
  const server = await startServer({ front: new URL(baseURL!).origin }), c = await browser.newContext({ viewport: page.viewportSize() }), p = await c.newPage(), errors: string[] = []; p.on("pageerror", (e) => errors.push(String(e.stack ?? e)));
  try {
    await owner(page, `${server.url}/app/`, "mvp scoping"); await menu(page); await pick(page, "Edit together"); await expect(page.getByText("Live link copied.")).toBeVisible();
    await p.addInitScript(clipboard); await p.goto(`${server.url}/old/?test#p=${(await copied(page)).split("#p=")[1]}`);
    await expect.poll(() => oldText(p), slow).toBe("MVP scoping - 4\n  //> only what we can test\n  Core flows - 2\n  Cut list - 1");
    await p.evaluate(() => { const T = (window as unknown as Tested).TempoTest, d = T.curDoc(); T.onDocText(d, d.text.replace("Cut list", "Cut hard")); }); await expect.poll(() => textOf(page, "MVP"), slow).toContain("Cut hard");
    // Now from the shipped app: a line of a line.
    await p.getByRole("button", { name: "Zoom into Core flows" }).first().click({ force: true }); await expect(p.locator(".zc-head")).toContainText("Core flows");
    const choice = (n: string) => p.locator("#shareMenu").getByRole("menuitem", { name: n });
    await p.locator("#shareBtn").click(); await shot(p, "together-old-menu"); await choice("Edit together").click(); await expect(p.getByText("Anyone with it can edit this line and what’s under it.")).toBeVisible();
    const link = await copied(p); const c2 = await browser.newContext({ serviceWorkers: "block" }), q = await c2.newPage();
    await q.goto(`${server.url}/app/?test#p=${link.split("#p=")[1]}`); await expect(q.getByRole("textbox", { name: "Page name" })).toHaveValue("Core flows", slow);
    await q.evaluate(() => (window as unknown as Tested).DynadoroTest.core.replace((s) => { const d = s.docs.find((x) => x.text.startsWith("Core"))!; d.text += "\n  Sign up"; }));
    // Through both links, and once each.
    await expect.poll(() => textOf(page, "MVP"), slow).toContain("  Core flows - 2\n    Sign up\n  Cut hard"); expect((await textOf(page, "MVP")).split("Sign up")).toHaveLength(2); expect(await everything(q)).not.toMatch(/MVP|Cut/);
    await p.locator("#shareBtn").click(); await choice("Stop sharing").click(); await expect(p.getByText("No longer shared.")).toBeVisible(); await expect(q.getByText("That live link has ended.")).toBeVisible(slow); await c2.close(); expect(errors).toEqual([]);
  } finally { await c.close(); await page.goto("about:blank"); await server.close(); }
});

test("signed in, in the shipped app: what the other person writes arrives while you type, and your caret stays", async ({ page, baseURL, browser }) => {
  test.skip(isPhone(page), "keys belong to a desk");
  const server = await startServer({ front: new URL(baseURL!).origin }), c = await browser.newContext({ viewport: page.viewportSize() }); server.who.sub = Math.random().toString(36);
  try {
    const o = await openOld(c, server); await typeOld(o, "Dev\n  one\n  three\nLast"); await signInOld(o);
    await o.addInitScript(clipboard); await o.goto(`${server.url}/old/?test`); await o.getByRole("button", { name: "Zoom into Dev" }).first().click({ force: true }); await expect(o.locator(".zc-head")).toContainText("Dev");
    await o.locator("#shareBtn").click(); await o.locator("#shareMenu").getByRole("menuitem", { name: "Edit together" }).click(); await expect(o.getByText("Live link copied.")).toBeVisible(); const link = await copied(o);
    await page.goto(`${server.url}/app/?test#p=${link.split("#p=")[1]}`); await expect(row(page, "three")).toBeVisible(slow); const texts = () => textOf(page, "Dev");
    await row(page, "three").click(); await page.keyboard.press("End"); await page.keyboard.press("Enter"); await page.keyboard.type("gue");
    await o.locator("#ledger").getByText("one", { exact: true }).last().click(); await o.keyboard.press("End"); await o.keyboard.press("Enter"); await o.keyboard.type("own");
    await expect.poll(() => oldText(o), slow).toContain("gue"); await expect.poll(texts, slow).toContain("own");
    await o.keyboard.type("er"); await page.keyboard.type("st");
    await expect.poll(() => oldText(o), slow).toBe("Dev\n  one\n  owner\n  three\n  guest\nLast"); await expect.poll(texts, slow).toBe("Dev\n  one\n  owner\n  three\n  guest");
  } finally { await c.close(); await page.goto("about:blank"); await server.close(); }
});

test("with a line inside a code block open, Share is about the whole page and says so", async ({ page, baseURL }) => {
  const server = await startServer({ front: new URL(baseURL!).origin });
  try {
    await owner(page, `${server.url}/app/`); await expect(page.getByRole("textbox", { name: "Page name" })).toHaveValue("Launch");
    await page.evaluate(() => (window as unknown as Tested).DynadoroTest.core.replace((s) => { const d = s.docs.find((x) => x.id === "launch")! as any; const l = (window as unknown as Tested).DynadoroTest.core.lines(d); d.zoom = l[8]!.key ?? null; }));
    await menu(page); await expect(page.getByText("Sharing the whole page")).toBeVisible(); await expect(page.getByText("not the rest of the page")).toHaveCount(0);
  } finally { await page.goto("about:blank"); await server.close(); }
});

test("someone looking loses the connection: what was there stays, and it catches up", async ({ page, baseURL, browser }) => {
  const server = await startServer({ front: new URL(baseURL!).origin }), c = await browser.newContext({ viewport: page.viewportSize() }), p = await c.newPage();
  try {
    await owner(page, `${server.url}/app/`, "mvp scoping"); await menu(page); await pick(page, "View only"); await expect(page.getByText("View-only link copied.")).toBeVisible();
    await p.goto(await copied(page)); const seen = p.getByRole("article", { name: "MVP scoping, view only" }); await expect(seen).toContainText("Cut list");
    await c.setOffline(true); await page.evaluate(() => (window as unknown as Tested).DynadoroTest.core.replace((s) => { const d = s.docs.find((x) => x.id === "launch")!; d.text = d.text.replace("Cut list", "Cut hard"); }));
    await expect(p.getByText(/Can’t reach it just now/)).toBeVisible(slow); await expect(seen).toContainText("Cut list"); await shot(p, "viewer-offline");
    await c.setOffline(false); await expect(seen).toContainText("Cut hard", slow); await expect(p.getByText(/Can’t reach it just now/)).toHaveCount(0);
  } finally { await c.close(); await page.goto("about:blank"); await server.close(); }
});

// Someone with the link to the whole page writes inside the line: nothing more goes out until its owner has looked.
test("paused: it says why, nothing goes out, and resuming goes on", async ({ page, baseURL, browser }) => {
  const server = await startServer({ front: new URL(baseURL!).origin }), c = await browser.newContext({ viewport: page.viewportSize() }), p = await c.newPage();
  const write = (on: Page, has: string, from: string, to: string) => on.evaluate(([h, a, b]) => (window as unknown as Tested).DynadoroTest.core.replace((s) => { const d = s.docs.find((x) => x.text.includes(h!))!; d.text = d.text.replace(a!, b!); }), [has, from, to]);
  try {
    await owner(page, `${server.url}/app/`, "mvp scoping"); await menu(page); await pick(page, "Edit together"); await expect(page.getByText("Live link copied.")).toBeVisible();
    await p.goto((await copied(page)).replace("/app/#", "/app/?test#")); await expect(row(p, "Core flows")).toBeVisible(slow);
    await page.evaluate(() => { location.hash = "#/p/launch"; }); await expect(page.getByRole("textbox", { name: "Page name" })).toHaveValue("Launch"); await menu(page); await pick(page, "Edit together"); await expect(page.getByText("Anyone with it can edit this page.")).toBeVisible();
    const c2 = await browser.newContext({ viewport: page.viewportSize() }), v = await c2.newPage();
    await v.goto((await copied(page)).replace("/app/#", "/app/?test#")); await expect.poll(() => textOf(v, "Priya"), slow).toContain("Cut list");
    await write(v, "Priya", "  Cut list - 1", "  Cut list - 1\n  Not for them");
    await expect.poll(() => textOf(page, "Priya"), slow).toContain("Not for them"); await expect(page.getByText("Editing “MVP scoping” together is paused.")).toBeVisible(slow); await shot(page, "paused-note");
    await write(p, "MVP", "Core flows - 2", "Core flows - 3"); await page.waitForTimeout(5000); expect(await textOf(p, "MVP")).not.toContain("Not for them"); expect(await textOf(page, "Priya")).toContain("Core flows - 2");
    await menu(page); await expect(page.getByText("Paused. Open it to look, then resume")).toBeVisible(); await pick(page, "is shared too"); await expect(page.getByRole("heading", { name: "MVP scoping" })).toBeVisible();
    await menu(page); await expect(page.getByText(/^Paused\. Someone with the link to the whole page changed this line\./)).toBeVisible(); await shot(page, "paused-menu");
    await write(page, "Priya", "\n  Not for them", ""); await pick(page, "Resume"); await expect(page.getByText("Edited together again.")).toBeVisible(slow);
    await expect.poll(() => textOf(page, "Priya"), slow).toContain("Core flows - 3"); await write(page, "Priya", "Cut list", "Cut hard"); await expect.poll(() => textOf(p, "MVP"), slow).toContain("Cut hard"); expect(await everything(p)).not.toMatch(/Not for them/); await c2.close();
  } finally { await c.close(); await page.goto("about:blank"); await server.close(); }
});

test("paused, in the shipped app", async ({ page, baseURL, browser }) => {
  test.skip(isPhone(page), "the Mac's window");
  const server = await startServer({ front: new URL(baseURL!).origin }), c = await browser.newContext({ viewport: page.viewportSize() }); server.who.sub = Math.random().toString(36);
  try {
    const o = await openOld(c, server); await typeOld(o, "Dev\n  one\n  three\nLast"); await o.addInitScript(clipboard); await o.goto(`${server.url}/old/?test`);
    const choice = (n: string) => o.locator("#shareMenu").getByRole("menuitem", { name: n }), share = () => o.locator("#shareBtn").click();
    await share(); await choice("Edit together").click(); await expect(o.getByText("Live link copied.")).toBeVisible(); const whole = await copied(o);
    await o.getByRole("button", { name: "Zoom into Dev" }).first().click({ force: true }); await expect(o.locator(".zc-head")).toContainText("Dev");
    await share(); await choice("Edit together").click(); await expect(o.getByText("Anyone with it can edit this line and what’s under it.")).toBeVisible();
    await page.goto(`${server.url}/app/?test#p=${whole.split("#p=")[1]}`); await expect.poll(() => textOf(page, "Last"), slow).toContain("three");
    await page.waitForTimeout(5000); await page.evaluate(() => (window as unknown as Tested).DynadoroTest.core.replace((s) => { const d = s.docs.find((x) => x.text.includes("Last"))!; d.text = d.text.replace("  three", "  three\n  four"); }));
    await expect(o.getByText("Editing “Dev” together is paused.")).toBeVisible(slow); await share(); await expect(o.locator("#shareMenu")).toContainText("Someone with the link to the whole page changed this line."); await shot(o, "paused-old");
    await choice("Resume").click(); await expect(o.getByText("Edited together again.")).toBeVisible(slow); await share(); await expect(choice("Copy live link")).toBeVisible();
  } finally { await c.close(); await page.goto("about:blank"); await server.close(); }
});
