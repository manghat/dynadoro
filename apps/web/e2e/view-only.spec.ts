// View-only links, end to end: the app here and the one the Mac ships (/old/), against a local sync server.
import { expect, test, type Page } from "@playwright/test";
import { startServer } from "../../../packages/sync/test/server";

test.use({ serviceWorkers: "block" });
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 700;
type Hook = { core: { state: { docs: { id: string; name: string; text: string }[] }; replace(f: (s: { docs: { id: string; text: string }[] }) => void, why?: "sync"): void }; flush(): Promise<void> };
type Tested = { DynadoroTest: Hook; copied: string };
const PAGE = "Competitive research #deep - 3\n  pricing pages\nMVP scoping #essential - 4\n  //> only what we can test\n  Core flows - 2\n  Cut list - 1\nEmail Priya about the logo - 15m\nRead [the brief](https://example.com/brief)\n? left\n? total\n```\ncode here\n```";
const REST = /Competitive|pricing|Priya|logo|Launch|brief|code|\? /;
const LINE = "mvp scoping #essential";
const clipboard = () => { const w = window as unknown as Tested; Object.defineProperty(navigator, "clipboard", { value: { write: async (all: ClipboardItem[]) => { for (const x of all) w.copied = await (await x.getType("text/plain")).text(); }, writeText: async (t: string) => { w.copied = t; } } }); };
const copied = (page: Page) => page.evaluate(() => (window as unknown as Tested).copied);
/** Someone's app with one project in it. */
async function owner(page: Page, app: string, line?: string) {
  await page.addInitScript(clipboard); await page.goto(`${app}?test`); await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible();
  await page.evaluate(async (text) => { const t = (window as unknown as Tested).DynadoroTest; t.core.replace((s) => { s.docs.push({ ...s.docs[0]!, id: "launch", kind: "project", name: "Launch", text } as never); }); await t.flush(); }, PAGE);
  await page.evaluate((h) => { location.hash = h; }, `#/p/launch${line ? `?at=${encodeURIComponent(line)}` : ""}`);
  await expect(line ? page.getByRole("heading", { name: "MVP scoping" }) : page.getByRole("textbox", { name: "Page name" })).toBeVisible();
}
const edit = (page: Page, from: string, to: string) => page.evaluate(([a, b]) => { (window as unknown as Tested).DynadoroTest.core.replace((s) => { const d = s.docs.find((x) => x.id === "launch")!; d.text = d.text.replace(a!, b!); }); }, [from, to]);
const menu = (page: Page, line = false) => page.getByRole("button", { name: isPhone(page) ? "This page" : new RegExp(`^(Share this ${line ? "line" : "page"}|Shared, view only)$`), exact: true }).click();
const pick = (page: Page, name: string) => page.getByRole(isPhone(page) ? "button" : "menuitem", { name }).click();
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` }); } };
const slow = { timeout: 20_000 };
test.setTimeout(90_000);

test("a page to look at: changes arrive, nothing can be typed, and it ends", async ({ page, baseURL, browser }) => {
  const server = await startServer({ front: new URL(baseURL!).origin }), c = await browser.newContext({ viewport: page.viewportSize() }), p = await c.newPage();
  try {
    await owner(page, `${server.url}/app/`);
    await menu(page); await expect(page.getByText("Sharing the whole page")).toBeVisible(); await shot(page, "menu-page"); await pick(page, "View only");
    await expect(page.getByText("View-only link copied. Anyone with it can see this page.")).toBeVisible();
    const link = await copied(page); expect(link).toMatch(/#p=V/);
    await p.goto(link); const seen = p.getByRole("article", { name: "Launch, view only" });
    await expect(seen).toContainText("Email Priya"); await expect(p.getByText("View only", { exact: true })).toBeVisible(); await shot(p, "viewer");
    await expect(seen.locator("[contenteditable=true], textarea, input")).toHaveCount(0); await expect(p.getByRole("button", { name: /^Start/ }).filter({ visible: true }).and(seen.locator("button"))).toHaveCount(0);
    // Only what's true for someone else: no "left", as what's been logged isn't shared.
    await expect(seen).toContainText(/\? total.*focus/); await expect(seen).not.toContainText("with breaks"); await expect(seen.getByRole("link", { name: "the brief" })).toHaveAttribute("href", "https://example.com/brief");
    await edit(page, "Email Priya", "Ring Priya"); await expect(seen).toContainText("Ring Priya", slow);
    await p.reload(); await expect(seen).toContainText("Ring Priya");
    await menu(page); await pick(page, "End view-only link"); await expect(page.getByText("That view-only link has ended.")).toBeVisible();
    await expect(p.getByText("This link has ended.")).toBeVisible(slow); await expect(seen).toContainText("Ring Priya"); await shot(p, "ended");
    await p.getByRole("button", { name: "Keep a copy" }).click(); await expect(p.getByRole("textbox", { name: "Page name" })).toHaveValue("Launch"); await expect(p.getByText("It’s your own copy.")).toBeVisible();
    await p.goto("about:blank"); await p.goto(link); await expect(p.getByRole("heading", { name: "That view-only link has ended" })).toBeVisible(); await shot(p, "gone");
  } finally { await c.close(); await page.goto("about:blank"); await server.close(); }
});

test("with a line open, Share is that line and nothing else", async ({ page, baseURL, browser }) => {
  const server = await startServer({ front: new URL(baseURL!).origin }), c = await browser.newContext({ viewport: page.viewportSize() }), p = await c.newPage();
  try {
    await owner(page, `${server.url}/app/`, LINE);
    await menu(page, true); await expect(page.getByText("Sharing MVP scoping and what’s under it, not the rest of the page")).toBeVisible(); await expect(page.getByText("Edit together")).toHaveCount(0); await shot(page, "menu-line");
    await pick(page, "Send a copy"); await expect(page.getByText("This line and what’s under it are in it, nothing else.")).toBeVisible();
    const copy = await copied(page);
    await menu(page, true); await pick(page, "View only"); await expect(page.getByText("Anyone with it can see this line and what’s under it.")).toBeVisible();
    const link = await copied(page); expect(link).toMatch(/#p=V/);
    await p.goto(link); const seen = p.getByRole("article", { name: "MVP scoping, view only" });
    await expect(seen).toContainText("Core flows"); await expect(seen.getByText("only what we can test", { exact: true })).toBeVisible(); await expect(seen.getByText("//>")).toHaveCount(0); // its subline goes with it, the mark doesn't
    expect(await seen.innerText()).not.toMatch(REST); await shot(p, "viewer-line");
    await edit(page, "Cut list", "Cut hard"); await expect(seen).toContainText("Cut hard", slow);
    await edit(page, "Email Priya", "Ring Priya"); await p.waitForTimeout(6000); expect(await seen.innerText()).not.toMatch(REST);
    // On the page itself, the line that's shared is listed.
    await page.evaluate(() => { location.hash = "#/p/launch"; }); await expect(page.getByRole("textbox", { name: "Page name" })).toHaveValue("Launch");
    await menu(page); await shot(page, "menu-page-lines"); await pick(page, "is shared too"); await expect(page.getByRole("heading", { name: "MVP scoping" })).toBeVisible();
    await p.goto("about:blank"); await p.goto(copy); await expect(p.getByRole("textbox", { name: "Page name" })).toHaveValue("MVP scoping"); expect(await p.locator(".cm-content").first().innerText()).not.toMatch(REST);
  } finally { await c.close(); await page.goto("about:blank"); await server.close(); }
});

test("the shipped app opens and makes the same links", async ({ page, baseURL, browser }) => {
  test.skip(isPhone(page), "the Mac's window");
  const server = await startServer({ front: new URL(baseURL!).origin }), c = await browser.newContext({ viewport: page.viewportSize() }), p = await c.newPage(), errors: string[] = [];
  p.on("pageerror", (e) => errors.push(String(e.stack ?? e)));
  try {
    await owner(page, `${server.url}/app/`, LINE); await menu(page, true); await pick(page, "View only"); await expect(page.getByText("View-only link copied.")).toBeVisible();
    const code = (await copied(page)).split("#p=")[1]!;
    await p.addInitScript(clipboard); await p.goto(`${server.url}/old/#p=${code}`);
    const seen = p.locator("#sharedView"); await expect(seen).toContainText("Core flows"); await expect(seen.getByText("only what we can test")).toBeVisible(); expect(await seen.innerText()).not.toContain("//>"); expect(await seen.innerText()).not.toMatch(REST); await shot(p, "old-viewer");
    await expect(seen.locator("button")).toHaveText(["Keep a copy", "Close"]); await seen.getByText("#essential").click(); await p.keyboard.press("ControlOrMeta+f"); await expect(seen).toBeVisible();
    await edit(page, "Cut list", "Cut hard"); await expect(seen).toContainText("Cut hard", slow);
    await seen.getByRole("button", { name: "Keep a copy" }).click(); await expect(seen).toHaveCount(0); await expect(p.getByText("It’s your own copy.")).toBeVisible(); expect(new URL(p.url()).hash).toBe("");
    // And from the shipped app: the kept page, then one line of it.
    const button = p.locator("#shareBtn"), choice = (n: string) => p.locator("#shareMenu").getByRole("menuitem", { name: n });
    await button.click(); await expect(p.locator("#shareMenu")).toContainText("Sharing the whole page"); await shot(p, "old-menu-page"); await choice("View only").click(); await expect(p.getByText("Anyone with it can see this page.")).toBeVisible();
    const whole = await copied(p); expect(whole).toMatch(/#p=V/);
    await button.click(); await choice("End view-only link").click(); await expect(p.getByText("That view-only link has ended.")).toBeVisible();
    // Into a line of it, then Share is about that line: the one on screen.
    await p.getByRole("button", { name: "Zoom into Core flows" }).first().click({ force: true }); /* the grip that shows on hover takes it */ await expect(p.locator(".zc-head")).toContainText("Core flows");
    await button.click(); await expect(p.locator("#shareMenu")).toContainText("Sharing Core flows and what’s under it, not the rest of the page"); await shot(p, "old-menu-line");
    await expect(choice("Edit together")).toHaveCount(0); await choice("View only").click(); await expect(p.getByText("Anyone with it can see this line and what’s under it.")).toBeVisible();
    await page.goto("about:blank"); await page.goto((await copied(p)).replace(/^[^#]*/, `${server.url}/app/`)); const line = page.getByRole("article", { name: "Core flows, view only" });
    await expect(line).toContainText("Core flows"); expect(await line.innerText()).not.toMatch(/MVP|Cut/);
    await page.goto("about:blank"); await page.goto(whole.replace(/^[^#]*/, `${server.url}/app/`)); await expect(page.getByRole("heading", { name: "That view-only link has ended" })).toBeVisible();
    expect(errors).toEqual([]);
  } finally { await c.close(); await page.goto("about:blank"); await server.close(); }
});
