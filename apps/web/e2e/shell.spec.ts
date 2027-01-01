import { expect, test, type Page } from "@playwright/test";
import { startServer } from "../../../packages/sync/test/server";

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 700;
// The build's service worker would answer for the chunks these tests hold back.
test.use({ serviceWorkers: "block" });
const hash = (page: Page) => decodeURIComponent(new URL(page.url()).hash);
const title = (page: Page) => page.getByRole("textbox", { name: "Page name" });
/** The platform's own hook (`TestHook`), there with ?test in the address. */
type Hook = { core: { state: { docs: { id: string; name: string; text: string }[]; current: string }; replace(f: (s: { docs: object[] }) => void, why?: "sync"): void }; flush(): Promise<void>; status(p: object): void };
type Tested = { DynadoroTest: Hook };
const LAUNCH = "Competitive research #deep - 3\n  pricing pages, app store reviews\nOne page pitch - 2\nMVP scoping #essential - 4\n  Core flows - 2\n  Cut list - 1\nBuild - 5\nEmail Priya about the logo #work/clients - 15m\n\n? left\n";
/** A first visit has one page. These tests want a project beside it. */
async function open(page: Page, at = "./?test") {
  await page.goto(at); await expect(title(page)).toHaveValue("Today");
  await page.evaluate(async (text) => { const t = (window as unknown as Tested).DynadoroTest; t.core.replace((s) => { s.docs.push({ ...s.docs[0], id: "launch", kind: "project", name: "Launch", text }); }); await t.flush(); }, LAUNCH);
}
/** Once everything is on disk. */
const reload = async (page: Page, how?: Parameters<Page["reload"]>[0]) => { await page.evaluate(() => (window as unknown as Tested).DynadoroTest.flush()); await page.reload(how); };
const text = (page: Page, name: string) => page.evaluate((n) => (window as unknown as Tested).DynadoroTest.core.state.docs.find((d) => d.name === n)!.text, name);
/** A page in the list of them: the sidebar on a wide window, a sheet on anything smaller. */
async function pick(page: Page, name: RegExp) {
  if ((page.viewportSize()?.width ?? 0) >= 1080) return page.getByRole("treeitem", { name }).or(page.getByRole("group", { name: "Plans" }).getByRole("button", { name })).click();
  await page.getByRole("button", { name: isPhone(page) ? "Pages" : "Show the sidebar", exact: true }).click(); await page.getByRole("dialog", { name: "Pages" }).getByRole("button", { name }).first().click();
}
/** To the project, the way each size gets there. */
async function toLaunch(page: Page) {
  await pick(page, /^Launch/);
  await expect(title(page)).toHaveValue("Launch");
}
/** The page's own Start (each line has one too), and the run in the thumb bar. */
const start = (page: Page) => page.locator("button[title='Starts from the line the caret is on'], nav[aria-label='Timer and pages'] button").filter({ hasText: /^Start/ });
const thumbRun = (page: Page) => page.locator("nav[aria-label='Timer and pages'] button[aria-haspopup=dialog]");
test.beforeEach(async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => { const at = e.stack ?? e.message; if (!at.includes("expectHitTarget")) errors.push(at); }); // that one is Playwright's own check of where a click lands, in WebKit
  test.info().annotations.push({ type: "errors", description: "" }); (page as Page & { errors: string[] }).errors = errors;
  if (test.info().tags.includes("@held")) return; // `without` opens it: a chunk that has been here once can come from WebKit's cache
  await open(page);
});
test.afterEach(async ({ page }) => { expect((page as Page & { errors: string[] }).errors).toEqual([]); });

test("a first visit is one Start away from running", async ({ page }) => {
  await start(page).click();
  await expect(page.getByText(/^0[12]:\d\d$/).first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("places: Back and Forward, a reload, a typed address and a page that isn't there", async ({ page }) => {
  await toLaunch(page); const launch = hash(page);
  await page.evaluate(() => { location.hash = "#/settings/sound"; });
  await expect(page.getByRole("heading", { name: "Sound" })).toBeInViewport();
  await page.goBack(); await expect(title(page)).toHaveValue("Launch");
  await page.goBack(); await expect(title(page)).toHaveValue("Today");
  await page.goForward(); await expect(title(page)).toHaveValue("Launch");
  await reload(page); await expect(title(page)).toHaveValue("Launch"); expect(hash(page)).toBe(launch);
  await page.evaluate(() => { location.hash = "#/p/nothere"; });
  await expect(title(page)).toHaveValue("Launch");
});

test("zooming into a line is a place", async ({ page }) => {
  await toLaunch(page);
  await page.evaluate(() => { location.hash += `?at=${encodeURIComponent("mvp scoping #essential")}`; });
  await expect(page.getByRole("heading", { name: "MVP scoping" })).toBeVisible();
  expect(hash(page)).toContain("at=mvp");
  await page.getByRole("button", { name: "Up one level" }).click();
  await expect(title(page)).toHaveValue("Launch");
});

test("the zoomed heading is the line: writing in it renames the line, and you stay on it", async ({ page }) => {
  await toLaunch(page);
  await page.evaluate(() => { location.hash += `?at=${encodeURIComponent("mvp scoping #essential")}`; });
  const name = page.getByRole("textbox", { name: "Line", exact: true }), words = () => text(page, "Launch");
  await expect(name).toHaveValue(/^MVP scoping #essential/); const was = await name.inputValue(), places = await page.evaluate(() => history.length);
  await name.press("Home"); await name.pressSequentially("The  first and by some way the longest ", { delay: 2 });
  await expect(name).toBeFocused(); await expect(name).toHaveValue(`The  first and by some way the longest ${was}`);
  await expect.poll(words).toContain(`The first and by some way the longest ${was}`); await expect.poll(() => hash(page)).toContain("at=the");
  expect(await page.evaluate(() => history.length)).toBe(places); // one place, however much you type
  if (isPhone(page)) expect(await page.getByRole("button", { name: /^Start The first/ }).evaluate((b) => b.scrollHeight <= b.clientHeight)).toBe(true); // a long name stays inside the button
  await name.fill(""); await expect.poll(words).toContain(`The first and by some way the longest ${was}`); // an empty name isn't written
  await name.press("Enter"); await expect(name).not.toBeFocused(); await expect(name).toHaveValue(`The first and by some way the longest ${was}`);
  await expect(page.getByRole("textbox", { name: "Page", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Up one level" }).click(); await expect(title(page)).toHaveValue("Launch");
});

test("whatever is in the address before the #, a line and a search are still found", async ({ page }) => {
  await page.goto("./?test&ref=a%20friend#/search?q=words"); await expect(page.getByText("1 match on 1 page")).toBeVisible();
  await page.evaluate(() => { location.hash = `#/p/${(window as unknown as Tested).DynadoroTest.core.state.docs[0]!.id}?at=${encodeURIComponent("the one thing that matters")}`; });
  await expect(page.getByRole("heading", { name: "The one thing that matters" })).toBeVisible(); expect(new URL(page.url()).search).toBe("?test&ref=a%20friend");
});
test("nothing you wrote is ever in a request", async ({ page }) => {
  const asked: string[] = []; page.on("request", (r) => asked.push(r.url()));
  await page.evaluate(() => { location.hash = "#/search?q=pitch"; });
  await expect(page.getByText("1 match on 1 page")).toBeVisible();
  await reload(page); await expect(page.getByText("1 match on 1 page")).toBeVisible();
  expect(asked.filter((u) => u.split("#")[0]!.includes("pitch"))).toEqual([]);
});

test("deleting a page can be undone", async ({ page }) => {
  await toLaunch(page);
  if (isPhone(page)) await page.getByRole("button", { name: "This page" }).click(); else await page.getByRole("button", { name: /More for this page/ }).click();
  await page.getByText("Delete page").click();
  await expect(title(page)).toHaveValue("Today");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(title(page)).toHaveValue("Launch");
});

test("a theme holds, and settings close back to the page", async ({ page }) => {
  await page.evaluate(() => { location.hash = "#/settings/look"; });
  await page.getByRole("radiogroup", { name: "Theme" }).getByText("Light").click();
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor), light = await bg();
  await reload(page); await expect.poll(bg).toBe(light);
  await page.getByRole("radiogroup", { name: "Theme" }).getByText("Dark").click(); await expect.poll(bg).not.toBe(light);
});

test("nothing scrolls sideways, and nothing is too small to touch", async ({ page }) => {
  test.skip(!isPhone(page));
  for (const at of ["", "#/settings", "#/tag/deep", "#/search?q=co"]) {
    if (at) await page.evaluate((h) => { location.hash = h; }, at); await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), at).toBeLessThanOrEqual(0);
    // Where a finger lands, not what's drawn: a small switch can have a bigger area around it.
    const small = await page.evaluate(() => {
      const mine = (e: Element, x: number, y: number) => { const at = document.elementFromPoint(x, y); return !!at && (e === at || e.contains(at)); };
      return [...document.querySelectorAll("button:enabled, a, [role=switch]")].filter((e) => !e.closest("[inert], .lg") /* the page's own are as tall as its lines, and tested with it */ && (e as HTMLElement).offsetParent).flatMap((e) => {
        e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        const reach = (d: 1 | -1) => { let n = 0; while (n < 22 && mine(e, x, y + d * (n + 1))) n++; return n; }, h = reach(1) + reach(-1);
        return h < 42 ? [{ name: e.getAttribute("aria-label") ?? e.textContent, h }] : [];
      });
    });
    expect(small, at).toEqual([]);
  }
});
test("the run sheet flicks away", async ({ page, browserName }) => {
  test.skip(!isPhone(page) || browserName !== "chromium", "real touches need Chromium's own protocol");
  await start(page).click();
  await thumbRun(page).click();
  const sheet = page.getByRole("dialog"); await expect(sheet).toBeVisible(); await page.waitForTimeout(400);
  const box = (await sheet.boundingBox())!, x = box.x + box.width / 2, cdp = await page.context().newCDPSession(page);
  const touch = (type: string, y?: number) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: y == null ? [] : [{ x, y }] });
  await touch("touchStart", box.y + 12); for (let i = 1; i <= 8; i++) { await touch("touchMove", box.y + 12 + i * 40); await page.waitForTimeout(12); } await touch("touchEnd");
  await expect(sheet).toBeHidden();
});

test("the keyboard gets everywhere", async ({ page }) => {
  test.skip(isPhone(page));
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  await page.waitForTimeout(1200); await page.keyboard.press(`${mod}+k`); await page.keyboard.type("launch", { delay: 40 }); await expect(page.getByRole("option").first()).toContainText("Launch");
  await page.keyboard.press("Enter"); await expect(title(page)).toHaveValue("Launch");
  await page.keyboard.press(`${mod}+f`); await page.keyboard.type("co"); await expect(page.getByText("1 of 3")).toBeVisible();
  await page.keyboard.press(`${mod}+g`); await expect(page.getByText("2 of 3")).toBeVisible();
  await page.keyboard.press("Escape"); await expect(page.getByLabel("Find on this page")).toHaveCount(0);
  await page.keyboard.press(`${mod}+,`); await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.keyboard.press("Escape"); await expect(title(page)).toHaveValue("Launch");
  await page.keyboard.press(`${mod}+/`); await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
});

test("a menu pressed before its code is here still opens", async ({ page }) => {
  test.skip(isPhone(page));
  await reload(page, { waitUntil: "commit" });
  await page.getByRole("button", { name: "View" }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: /Hide done lines/ })).toBeVisible();
});

test("ending asks once, then ends", async ({ page }) => {
  test.skip(isPhone(page));
  const mod = process.platform === "darwin" ? "Meta" : "Control", clock = page.locator("[data-clock]:visible").first();
  await start(page).click(); await expect(clock).toBeVisible();
  await page.keyboard.press(`${mod}+Alt+p`); await expect(page.getByText("Press again to end the timer")).toBeVisible(); await expect(clock).toBeVisible();
  await page.getByRole("button", { name: "Go ahead" }).click(); await expect(clock).toBeHidden();
});

test("scroll and caret come back", async ({ page }) => {
  const box = page.getByRole("textbox", { name: "Page", exact: true });
  await box.fill(Array.from({ length: 80 }, (_, i) => `Step ${i} - 10`).join("\n"));
  await page.waitForTimeout(300); /* the editor follows the caret to the end first */ await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight * .4)); await page.getByText("Step 40 - 10").click(); await page.keyboard.press("End");
  const caret = () => page.evaluate(() => { const g = getSelection()!, l = g.anchorNode?.parentElement?.closest(".cm-line"), r = document.createRange(); if (!l || !document.activeElement?.contains(l)) return ""; r.selectNodeContents(l); r.setEnd(g.anchorNode!, g.anchorOffset); return `${l.textContent} at ${r.toString().length}`; });
  await expect.poll(caret).toBe("Step 40 - 10 at 12");
  await page.waitForTimeout(150); const y = await page.evaluate(() => scrollY); expect(y).toBeGreaterThan(300);
  await page.evaluate(() => { location.hash = "#/settings"; });
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBeLessThan(5);
  await page.goBack(); await expect(title(page)).toHaveValue("Today");
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(y);
  await expect.poll(caret).toBe("Step 40 - 10 at 12");
  await page.waitForTimeout(400); expect(await page.evaluate(() => scrollY)).toBe(y); // and it stays there
  // A page you were only reading, too; and a new place starts at its top.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur()); await page.evaluate(() => scrollTo(0, 900)); await page.waitForTimeout(300);
  await toLaunch(page); expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.goBack(); await expect(title(page)).toHaveValue("Today"); await page.waitForTimeout(500); expect(Math.abs(await page.evaluate(() => scrollY) - 900)).toBeLessThanOrEqual(1);
});

test("a dropped text file becomes a page, and a picture is turned down", async ({ page }) => {
  const drop = (name: string, text: string) => page.evaluate(([n, t]) => { const d = new DataTransfer(); d.items.add(new File([t!], n!)); dispatchEvent(new DragEvent("drop", { dataTransfer: d, cancelable: true })); }, [name, text]);
  await drop("cat.png", "x"); await expect(page.getByText("Only Markdown and text files can become pages")).toBeVisible();
  await drop("Trip.md", "Pack - 2"); await expect(title(page)).toHaveValue("Trip");
  // The same from Settings, where the browser's own window lets you pick anything.
  await page.evaluate(() => { location.hash = "#/settings/pages"; }); const pick = page.locator("input[type=file]"), file = (name: string) => ({ name, mimeType: "", buffer: Buffer.from("Boots - 5") });
  await expect(page.getByText("Only Markdown and text files can become pages")).toHaveCount(0); await pick.setInputFiles(file("cat.png")); await expect(page.getByText("Only Markdown and text files can become pages")).toBeVisible();
  await pick.setInputFiles(file("List.md")); await expect(title(page)).toHaveValue("List");
});
test("an address into Settings lands on its section, though some rows come late", async ({ page }) => {
  for (const id of ["sync", "device", "sync", "device", "device"]) {
    await page.goto("about:blank"); await page.goto(`./?test#/settings/${id}`); await expect(page.locator(`#set-${id}`)).toContainText(id === "sync" ? /Sync (across|isn)/ : "Notifications"); await page.waitForTimeout(400);
    // At the top, or as near as the page's end lets it.
    expect(await page.locator(`#set-${id}`).evaluate((e) => e.getBoundingClientRect().top < 200 || innerHeight + scrollY >= document.documentElement.scrollHeight - 4)).toBe(true); await expect(page.locator(`#nav-${id}`)).toHaveAttribute("aria-current", "true");
  }
  await page.mouse.move(300, 400); await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(300); expect(await page.evaluate(() => scrollY)).toBe(0); // it doesn't hold on
});

test("with Reduce Motion, nothing moves for long", async ({ page }) => {
  test.skip(!isPhone(page));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Pages", exact: true }).click(); await expect(page.getByRole("dialog")).toBeVisible();
  const slow = await page.evaluate(() => [...document.querySelectorAll("*")].flatMap((e) => { const c = getComputedStyle(e), s = (v: string) => Math.max(...v.split(",").map((x) => parseFloat(x) * (x.includes("ms") ? 1 : 1000))); const moves = /transform|translate|scale|rotate|all/.test(c.transitionProperty) && s(c.transitionDuration) > 20, runs = c.animationName !== "none" && s(c.animationDuration) > 20; return moves || runs ? [`${e.tagName} ${e.className}`.slice(0, 90)] : []; }));
  expect(slow).toEqual([]);
});

test("the timer's question follows you to another page, and can be answered there", async ({ page }) => {
  await page.clock.install(); await reload(page); await expect(title(page)).toHaveValue("Today");
  await start(page).click(); await page.clock.runFor(1000); await page.clock.fastForward(121_000); await page.clock.runFor(1000);
  await toLaunch(page); await page.clock.runFor(500);
  if (isPhone(page)) await thumbRun(page).click();
  const ask = isPhone(page) ? page.getByRole("region", { name: "Is it done?" }) : page.getByRole("group", { name: /^Read this page/ });
  await expect(ask).toContainText("Read this page"); await page.clock.runFor(500);
  await ask.getByRole("button", { name: "\u2713 done" }).click(); await expect(ask).toHaveCount(0);
  expect(await text(page, "Today")).toMatch(/^✓ Read this page/);
});

// ─── Changes from another device, and Back ───
const synced = (page: Page, change: string) => page.evaluate((c) => { (window as unknown as Tested).DynadoroTest.core.replace(new Function("s", c) as (s: unknown) => void, "sync"); }, change);

test("trouble says what it is and what to do, and goes when it's over", async ({ page }) => {
  const show = (p: object) => page.evaluate((x) => (window as unknown as Tested).DynadoroTest.status(x), p);
  for (const [state, says, act] of [
    [{ storage: "full" }, "This browser is out of space", "Export your pages"], [{ storage: "memory" }, "This window doesn’t keep anything", "Export your pages"],
    [{ sync: { state: "error", error: "server said 500" } }, "Sync isn’t getting through. Your pages are safe here.", "Look"], [{ sync: { state: "locked" } }, "This device needs your recovery key", "Enter it"],
  ] as const) {
    await show(state); await expect(page.getByText(says)).toBeVisible(); await expect(page.getByRole("button", { name: act, exact: true })).toBeVisible();
    await expect(page.getByText("server said")).toHaveCount(0); // the server's own words are for Settings
    await show({}); await expect(page.getByText(says)).toHaveCount(0);
  }
  await show({ sync: { state: "locked" } }); await page.getByRole("button", { name: "Enter it" }).click(); await expect.poll(() => hash(page)).toContain("/settings/sync");
});
/** A clipboard that takes anything: headless browsers differ on who may write to the real one. */
const clipboard = () => { const w = window as unknown as { copied: string }; Object.defineProperty(navigator, "clipboard", { value: { write: async (all: ClipboardItem[]) => { for (const x of all) w.copied = await (await x.getType("text/plain")).text(); }, writeText: async () => {} } }); };
const share = async (page: Page, name: string) => { await page.getByRole("button", { name: isPhone(page) ? "This page" : "Share this page", exact: true }).click(); await page.getByRole(isPhone(page) ? "button" : "menuitem", { name }).click(); };
test("a note about a page goes when you leave the page", async ({ page, baseURL }) => {
  const server = await startServer({ front: new URL(baseURL!).origin });
  try {
    await page.addInitScript(clipboard);
    await open(page, `${server.url}/app/?test`); await toLaunch(page);
    const note = page.getByText("Live link copied. Anyone with it can edit this page.");
    await share(page, "Edit together"); await expect(note).toBeVisible();
    // Going into a line is still the same page.
    await page.evaluate(() => { location.hash += `?at=${encodeURIComponent("mvp scoping #essential")}`; }); await expect(page.getByRole("heading", { name: "MVP scoping" })).toBeVisible(); await expect(note).toBeVisible();
    await page.evaluate(() => { location.hash = "#/settings"; }); await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible(); await expect(note).toHaveCount(0);
    await page.goBack(); await expect(page.getByRole("heading", { name: "MVP scoping" })).toBeVisible(); await expect(note).toHaveCount(0);
  } finally { await page.goto("about:blank"); await server.close(); }
});
test("leave before a live link is ready, and the note names the page it's for", async ({ page, baseURL }) => {
  const server = await startServer({ front: new URL(baseURL!).origin });
  try {
    await page.addInitScript(clipboard); await open(page, `${server.url}/app/?test`); await toLaunch(page);
    for (const [name, says] of [["Launch", "Live link to “Launch” copied. Anyone with it can edit that page."], ["", "Live link to your untitled page copied. Anyone with it can edit that page."]] as const) {
      await synced(page, `s.docs.find((d) => d.id === "launch").name = ${JSON.stringify(name)}`); await expect(title(page)).toHaveValue(name);
      let letGo = () => {}; const held = new Promise<void>((r) => { letGo = r; });
      await page.route("**/api/**", async (r) => { if (r.request().method() !== "GET") await held; await r.continue(); });
      await share(page, "Edit together"); await page.evaluate(() => { location.hash = "#/settings"; }); await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
      await page.waitForTimeout(300); await expect(page.getByText(/^Live link .*copied/)).toHaveCount(0); letGo();
      await expect(page.getByText(says)).toBeVisible(); await page.getByRole("button", { name: "Stop sharing" }).click(); await expect(page.getByText("No longer shared.")).toBeVisible();
      await page.unrouteAll({ behavior: "wait" }); await page.goBack(); await expect(title(page)).toHaveValue(name); // and it did stop: the next round shares it afresh
    }
  } finally { await page.goto("about:blank"); await server.close(); }
});
test("opening a live link says the page is shared, while you're on it", async ({ page, baseURL, browser }) => {
  const server = await startServer({ front: new URL(baseURL!).origin }), app = `${server.url}/app/?test`;
  try {
    await page.addInitScript(clipboard); await open(page, app); await toLaunch(page); await share(page, "Edit together"); await expect(page.getByText("Live link copied")).toBeVisible();
    const code = await page.evaluate(() => (window as unknown as { copied: string }).copied.split("#p=")[1]!); expect(code).toMatch(/^L/);
    for (const cold of [true, false]) await test.step(cold ? "with the app closed" : "with the app open", async () => {
      const c = await browser.newContext(), p = await c.newPage(), note = p.getByText("This page is shared. Changes go both ways.");
      if (cold) await p.goto(`${app}#p=${code}`); else { await p.goto(app); await expect(title(p)).toHaveValue("Today"); await p.evaluate((x) => { location.hash = `#p=${x}`; }, code); }
      await expect(title(p)).toHaveValue("Launch"); await expect(note).toBeVisible(); await p.waitForTimeout(500); await expect(note).toBeVisible();
      await expect(p.getByRole("button", { name: "Open in the Mac app" })).toHaveCount(await p.evaluate(() => (/Mac/.test(navigator.platform) && !navigator.maxTouchPoints ? 1 : 0)));
      await p.evaluate(() => { location.hash = "#/settings"; }); await expect(p.getByRole("heading", { name: "Settings", exact: true })).toBeVisible(); await expect(note).toHaveCount(0);
      await p.goBack(); await expect(title(p)).toHaveValue("Launch"); await expect(note).toHaveCount(0);
      if (!cold) { await p.goBack(); await expect(title(p)).toHaveValue("Today"); } // one step, like any link
      await c.close();
    });
  } finally { await page.goto("about:blank"); await server.close(); }
});
/** A link followed in this tab, with the app already running. */
const follow = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
test("a copied page opened while the app is running is one step", async ({ page, baseURL }) => {
  const server = await startServer({ front: new URL(baseURL!).origin });
  try {
    await page.addInitScript(clipboard); await open(page, `${server.url}/app/?test`); await toLaunch(page); await share(page, "Send a copy"); await expect(page.getByText("Link copied.")).toBeVisible();
    const code = await page.evaluate(() => (window as unknown as { copied: string }).copied.split("#p=")[1]!); expect(code).not.toMatch(/^L/);
    await synced(page, 's.docs = s.docs.filter((d) => d.name !== "Launch")'); await expect(title(page)).toHaveValue("Today");
    await follow(page, `#p=${code}`); await expect(title(page)).toHaveValue("Launch"); await expect(page.getByText("“Launch” is in your pages now. It’s your own copy.")).toBeVisible(); expect(await text(page, "Launch")).toBe(LAUNCH);
    await page.goBack(); await expect(title(page)).toHaveValue("Today"); await page.goForward(); await expect(title(page)).toHaveValue("Launch");
  } finally { await page.goto("about:blank"); await server.close(); }
});
test("coming back from sign-in while the app is running signs you in, and Back leaves Settings", async ({ page, baseURL }) => {
  const server = await startServer({ front: new URL(baseURL!).origin });
  try {
    await open(page, `${server.url}/app/?test`); await toLaunch(page); await follow(page, "#/settings/sync");
    // Leaving for Google is answered with "nothing here", so this tab stays; the trip is made from outside it.
    let at = ""; await page.route("**/api/auth/google?*", (r) => { at = r.request().url(); return r.fulfill({ status: 204 }); });
    await page.getByRole("button", { name: "Sign in with Google" }).click(); await expect.poll(() => at).not.toBe("");
    for (let i = 0; i < 5 && !at.includes("#auth="); i++) at = (await fetch(at, { redirect: "manual" })).headers.get("location")!;
    await page.goBack(); await expect(title(page)).toHaveValue("Launch");
    await follow(page, new URL(at).hash); await expect(page.getByText(server.who.email)).toBeVisible(); await expect.poll(() => hash(page)).toBe("#/settings/sync");
    await page.goBack(); await expect(title(page)).toHaveValue("Launch"); await page.goForward(); await expect(page.getByText(server.who.email)).toBeVisible();
  } finally { await page.goto("about:blank"); await server.close(); }
});
test("a link that doesn't open leaves you where you were, and Back still gets to the page before", async ({ page, baseURL }) => {
  const server = await startServer({ front: new URL(baseURL!).origin }), today = async () => { await page.evaluate(() => { const { docs } = (window as unknown as Tested).DynadoroTest.core.state; location.hash = `#/p/${docs.find((d) => d.name === "Today")!.id}`; }); await expect(title(page)).toHaveValue("Today"); };
  try {
    await page.addInitScript(clipboard); await open(page, `${server.url}/app/?test`); await toLaunch(page);
    await share(page, "Edit together"); await page.getByRole("button", { name: "Stop sharing", exact: true }).click(); await expect(page.getByText("No longer shared.")).toBeVisible();
    const ended = await page.evaluate(() => (window as unknown as { copied: string }).copied.split("#p=")[1]!);
    await today(); await follow(page, "#/p/launch"); await expect(title(page)).toHaveValue("Launch"); await page.goBack(); await expect(title(page)).toHaveValue("Today"); // Today, Launch, [Today], Launch
    for (const [code, says] of [["zzz", "That link doesn’t open. It may have been cut short."], [ended, "That live link has ended."]] as const) {
      await follow(page, `#p=${code}`); await expect(page.getByText(says)).toBeVisible(); await expect(title(page)).toHaveValue("Today"); expect(hash(page)).toMatch(/^#\/p\//);
    }
    // Each of those links leaves a step that shows the page you're on, so getting to the one before can take a press more.
    for (let i = 0; i < 3 && (await title(page).inputValue()) !== "Launch"; i++) { await page.evaluate(() => new Promise<void>((done) => { addEventListener("popstate", () => setTimeout(done, 100), { once: true }); history.back(); })); }
    await expect(title(page)).toHaveValue("Launch"); await page.goBack(); await expect(title(page)).toHaveValue("Today"); await page.goForward(); await expect(title(page)).toHaveValue("Launch");
  } finally { await page.goto("about:blank"); await server.close(); }
});
test("an offer waits until no note is showing", async ({ page }) => {
  await page.evaluate(() => (window as unknown as Tested).DynadoroTest.status({ offer: { id: "notify", text: "Hear when a block ends", label: "Turn on", run() {}, dismiss() {} } }));
  const offer = page.getByRole("group", { name: "Suggestion" }), note = page.getByText("Only Markdown and text files can become pages"); await expect(offer).toBeVisible();
  await page.evaluate(() => { const d = new DataTransfer(); d.items.add(new File(["x"], "cat.png")); dispatchEvent(new DragEvent("drop", { dataTransfer: d, cancelable: true })); });
  await expect(note).toBeVisible(); await expect(offer).toHaveCount(0);
  await expect(note).toHaveCount(0); await expect(offer).toBeVisible();
});
test("the thumb bar steps aside whenever the key row is up", async ({ page }) => {
  test.skip(!isPhone(page));
  const bar = page.getByRole("navigation", { name: "Timer and pages" }), row = page.getByRole("toolbar", { name: "Writing" }), inWindow = () => bar.evaluate((e) => e.getBoundingClientRect().top < innerHeight - 1);
  await expect(bar).toBeInViewport(); await page.getByText("Read this page").first().click(); await expect(row).toBeVisible(); await expect.poll(inWindow).toBe(false);
  // A note stands on the key row, not under it.
  await page.evaluate(() => { const d = new DataTransfer(); d.items.add(new File(["x"], "cat.png")); dispatchEvent(new DragEvent("drop", { dataTransfer: d, cancelable: true })); });
  const note = page.getByText("Only Markdown and text files can become pages"); await expect(note).toBeVisible(); await page.waitForTimeout(300);
  const a = (await note.boundingBox())!, b = (await row.boundingBox())!; expect(a.y + a.height).toBeLessThanOrEqual(b.y);
  await row.getByRole("button", { name: "Done writing" }).click(); await expect(row).toHaveCount(0); await expect.poll(inWindow).toBe(true);
});
test("a page deleted somewhere else makes way for another, and says so", async ({ page }) => {
  await toLaunch(page); const places = await page.evaluate(() => history.length);
  await synced(page, 's.docs = s.docs.filter((d) => d.name !== "Launch")');
  await expect(title(page)).toHaveValue("Today"); await expect(page.getByText("Launch was deleted somewhere else")).toHaveCount(1);
  expect(await page.evaluate(() => history.length)).toBe(places);
});
test("deleting a page yourself isn't reported as somebody else's doing", async ({ page }) => {
  await toLaunch(page);
  await page.getByRole("button", { name: isPhone(page) ? "This page" : "More for this page" }).click();
  await page.getByRole(isPhone(page) ? "button" : "menuitem", { name: /^Delete/ }).click();
  await expect(title(page)).toHaveValue("Today"); await expect(page.getByText("Launch deleted")).toBeVisible(); await expect(page.getByText("somewhere else")).toHaveCount(0);
});

test("a zoom from another device adds no step, and leaves the caret alone", async ({ page }) => {
  await toLaunch(page); const text = page.getByRole("textbox", { name: "Page", exact: true });
  await text.click(); await page.keyboard.type("Hello"); const caret = () => page.evaluate(() => { const a = document.activeElement as HTMLTextAreaElement; return a.tagName === "TEXTAREA" ? `${a.selectionStart}-${a.selectionEnd}` : `${getSelection()!.anchorNode?.textContent}:${getSelection()!.anchorOffset}`; });
  const was = await caret(), places = await page.evaluate(() => history.length);
  await synced(page, 's.docs.find((d) => d.name === "Launch").zoom = "mvp scoping #essential"');
  await expect(page.getByRole("heading", { name: "MVP scoping" })).toBeVisible(); await expect.poll(() => hash(page)).toContain("at=mvp");
  await expect(text).toBeFocused(); expect(await caret()).toBe(was); expect(await page.evaluate(() => history.length)).toBe(places);
  await page.goBack(); await expect(title(page)).toHaveValue("Today");
});

test("Back closes what's open over the page, and stays there", async ({ page }) => {
  await toLaunch(page); const at = hash(page), phone = isPhone(page), open: [string, () => Promise<unknown>][] = [
    ["Go to", () => page.keyboard.press("ControlOrMeta+k")],
    ["Keyboard shortcuts", async () => { await page.keyboard.press("ControlOrMeta+k"); await page.getByRole("combobox").fill("keyboard"); await page.keyboard.press("Enter"); }],
    ...(phone ? [["Pages", () => page.getByRole("button", { name: "Pages", exact: true }).click()], ["Launch", () => page.getByRole("button", { name: "This page" }).click()]] as [string, () => Promise<unknown>][] : []),
  ];
  if (phone) { await start(page).click(); open.push(["Timer", () => thumbRun(page).click()]); }
  for (const [name, show] of open) {
    await show(); const over = page.getByRole("dialog", { name }); await expect(over).toBeVisible();
    await page.goBack(); await expect(over).toHaveCount(0); await expect(title(page)).toHaveValue("Launch"); expect(hash(page)).toBe(at);
  }
  await page.goBack(); await expect(title(page)).toHaveValue("Today"); // and then Back is Back again
});
test("Back at the first place closes a sheet on Android, with CloseWatcher and without", async ({ page, browserName }) => {
  test.skip(!isPhone(page) || browserName !== "chromium", "Android only");
  const back = () => page.evaluate(() => (window as unknown as { systemBack(): void }).systemBack()), palette = page.getByRole("dialog", { name: "Go to" }), sheet = page.getByRole("dialog", { name: "Pages" }), show = () => page.getByRole("button", { name: "Pages", exact: true }).click();
  // The system's Back can't be pressed from a test: Chrome's own watcher is replaced by one we can close.
  await page.addInitScript(() => {
    const w = window as unknown as { CloseWatcher: unknown; systemBack(): void }, all: EventTarget[] = [], drop = (x: EventTarget) => { const i = all.indexOf(x); if (i >= 0) all.splice(i, 1); };
    w.CloseWatcher = class extends EventTarget { constructor() { super(); all.push(this); } destroy() { drop(this); } };
    w.systemBack = () => { const x = all.at(-1); if (!x) throw new Error("nothing is watching: Back would leave"); if (x.dispatchEvent(new Event("cancel", { cancelable: true }))) { drop(x); x.dispatchEvent(new Event("close")); } };
  });
  await reload(page); await expect(title(page)).toHaveValue("Today"); const places = await page.evaluate(() => history.length);
  await show(); await expect(sheet).toBeVisible(); await back(); await expect(sheet).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k"); await expect(palette).toBeVisible(); await back(); await expect(palette).toHaveCount(0); await expect(title(page)).toHaveValue("Today");
  expect(await page.evaluate(() => history.length)).toBe(places);
  await page.addInitScript(() => { delete (window as { CloseWatcher?: unknown }).CloseWatcher; });
  await reload(page); await expect(title(page)).toHaveValue("Today");
  await show(); await expect(sheet).toBeVisible(); await page.goBack(); await expect(sheet).toHaveCount(0); await expect(title(page)).toHaveValue("Today");
});
test("a timer that ends takes its sheet with it", async ({ page }) => {
  test.skip(!isPhone(page), "the sheet is a phone's");
  await start(page).click(); await thumbRun(page).click();
  await expect(page.getByRole("dialog", { name: "Timer" })).toBeVisible(); await synced(page, "s.run = null"); await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+f"); await expect(page.getByRole("textbox", { name: "Find on this page" })).toBeVisible(); // keys answer again
});

// ─── Before its code is here ───
const mod = process.platform === "darwin" ? "Meta" : "Control";
const pageText = (page: Page) => page.evaluate(() => (window as unknown as Tested).DynadoroTest.core.state.docs.map((d) => d.text).join("\n--\n"));
/** The page as it is before a chunk arrives: `let go` lets it through, or it never comes. */
async function without(page: Page, chunk: string, fail = false) {
  let letGo = () => {}; const held = new Promise<void>((r) => { letGo = r; });
  await page.route(new RegExp(`/shell/${chunk}\\.tsx|/assets/${chunk}-[^/]+\\.js`), async (r) => { if (fail) return r.abort(); await held; await r.continue(); });
  await open(page);
  await page.getByText("Read this page").first().click(); await page.keyboard.press("End"); await expect(page.getByRole("textbox", { name: "Page", exact: true })).toBeFocused();
  return letGo;
}
const lineAt = (page: Page) => page.evaluate(() => { const g = getSelection()!, l = g.anchorNode?.parentElement?.closest(".cm-line"), r = document.createRange(); if (!l || !document.activeElement?.contains(l)) return "not in the page"; r.selectNodeContents(l); r.setEnd(g.anchorNode!, g.anchorOffset); return `${l.textContent} at ${r.toString().length}`; });

test("what's typed after ⌘K is the palette's, however late it comes", { tag: "@held" }, async ({ page }) => {
  const letGo = await without(page, "palette"), was = await pageText(page), caret = await lineAt(page), field = page.getByLabel("Go to a page, a line or a command");
  await page.keyboard.press(`${mod}+k`); await page.keyboard.type("lxx"); await page.keyboard.press("Enter"); await page.keyboard.press("Tab"); await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace"); await page.keyboard.type("aun");
  await expect(field).toHaveValue("laun"); expect(await pageText(page)).toBe(was);
  // Called off: the caret is back where it was, and writing goes on.
  await page.keyboard.press("Escape"); await expect(field).toHaveCount(0); await expect.poll(() => lineAt(page)).toBe(caret);
  await page.keyboard.press(`${mod}+k`); await expect(field).toHaveValue(""); await page.keyboard.press(`${mod}+k`); await expect(field).toHaveCount(0); await expect.poll(() => lineAt(page)).toBe(caret);
  // Typing straight through its arrival loses nothing.
  await page.keyboard.press(`${mod}+k`); const words = "launch and then some more words"; setTimeout(letGo, 250); await page.keyboard.type(words, { delay: 25 });
  await expect(page.getByRole("combobox")).toHaveValue(words); await expect(page.getByRole("combobox")).toBeFocused(); await expect(field).toHaveCount(1);
  await page.keyboard.press("Escape"); await expect(page.getByRole("dialog")).toHaveCount(0); await expect.poll(() => lineAt(page)).toBe(caret); expect(await pageText(page)).toBe(was);
  await page.keyboard.press(`${mod}+k`); await expect(page.getByRole("combobox")).toHaveValue(""); await page.keyboard.type("launch"); await page.keyboard.press("Enter"); await expect(title(page)).toHaveValue("Launch");
});
test("a palette that can't be fetched says so, and gives the page back", { tag: "@held" }, async ({ page }) => {
  await without(page, "palette", true); const was = await pageText(page), caret = await lineAt(page);
  await page.keyboard.press(`${mod}+k`); await expect(page.getByText("That didn’t open")).toHaveCount(1); await expect.poll(() => lineAt(page)).toBe(caret);
  expect(await pageText(page)).toBe(was); await page.keyboard.press(`${mod}+f`); await expect(page.getByRole("textbox", { name: "Find on this page" })).toBeVisible(); // keys answer
  await page.keyboard.press("Escape"); await page.unrouteAll();
});
for (const [name, chunk, keys, open] of [["the shortcuts", "keys-dialog", "/", "Keyboard shortcuts"], ["Plan for", "plan-for", "Shift+t", "Plan for"], ["the pages sheet", "sheets", "", "Pages"]] as const)
  for (const fail of [false, true]) test(`${name}: typing ${fail ? "when it can't be fetched" : "before it's here"} never reaches the page`, { tag: "@held" }, async ({ page }) => {
    test.skip(chunk === "sheets" ? !isPhone(page) : isPhone(page));
    const letGo = await without(page, chunk, fail);
    if (chunk === "plan-for") { await page.evaluate(() => { location.hash = "#/p/" + (window as unknown as Tested).DynadoroTest.core.state.docs.find((d) => d.name === "Launch")!.id; }); await expect(title(page)).toHaveValue("Launch"); await page.getByText("One page pitch").click(); }
    if (!keys) await page.evaluate(() => (document.activeElement as HTMLElement).blur()); // the key row is over the thumb bar while you write
    const was = await pageText(page), caret = await lineAt(page), press = () => (keys ? page.keyboard.press(`${mod}+${keys}`) : page.getByRole("button", { name: "Pages", exact: true }).click());
    const it = page.getByRole(chunk === "plan-for" ? "menu" : "dialog", { name: open });
    await press();
    if (fail) { await expect(page.getByText("That didn’t open")).toHaveCount(1); if (keys) await expect.poll(() => lineAt(page)).toBe(caret); expect(await pageText(page)).toBe(was); return; }
    await page.keyboard.type("abc"); await page.keyboard.press("Enter"); await page.keyboard.press("Backspace"); expect(await pageText(page)).toBe(was);
    await page.keyboard.press("Escape"); await expect(page.getByRole("status", { name: "Opening" })).toHaveCount(0); if (keys) await expect.poll(() => lineAt(page)).toBe(caret);
    await press(); letGo(); await expect(it).toBeVisible(); await page.keyboard.type("x"); expect(await pageText(page)).toBe(was);
    await page.keyboard.press("Escape"); await expect(it).toHaveCount(0); if (keys) await expect.poll(() => lineAt(page)).toBe(caret);
  });

for (const [name, keys, role] of [["⌘K", "k", "dialog"], ["the shortcuts", "/", "dialog"], ["Plan for", "Shift+t", "menu"]] as const) test(`${name} gives the caret back every time, however it's closed`, async ({ page }) => {
  test.skip(isPhone(page) && keys !== "k");
  if (keys === "Shift+t") { await toLaunch(page); await page.getByText("One page pitch").click(); } else await page.getByText("Read this page").first().click();
  await page.keyboard.press("End"); const caret = await lineAt(page), it = page.getByRole(role), { height } = page.viewportSize()!; expect(caret).not.toBe("not in the page");
  const ways = { Esc: () => page.keyboard.press("Escape"), outside: () => page.mouse.click(4, height - 4), ...(keys === "k" && { "the same keys": () => page.keyboard.press(`${mod}+k`) }) };
  for (const [how, close] of Object.entries(ways)) for (const wait of [0, 60, 300]) await test.step(`${how}, after ${wait} ms`, async () => {
    await page.keyboard.press(`${mod}+${keys}`); await expect(it).toBeVisible(); await page.waitForTimeout(wait); await close(); await expect(it).toHaveCount(0); await expect.poll(() => lineAt(page)).toBe(caret);
  });
  // Straight back in while it's still closing: the letters are its own, and the caret still comes back.
  const was = await pageText(page);
  for (let i = 0; i < 4; i++) { await page.keyboard.press(`${mod}+${keys}`); await expect(it).toBeVisible(); await page.keyboard.press("Escape"); await page.keyboard.press(`${mod}+${keys}`); await page.keyboard.type("x"); await page.waitForTimeout(250); expect(await pageText(page)).toBe(was); await expect(it).toBeVisible(); await page.keyboard.press("Escape"); await expect(it).toHaveCount(0); await expect.poll(() => lineAt(page)).toBe(caret); }
  await page.keyboard.type("ok"); await expect.poll(() => pageText(page)).not.toBe(was);
});
test("the shortcuts, opened from ⌘K, give the caret back to the page", async ({ page }) => {
  test.skip(isPhone(page)); await page.getByText("Read this page").first().click(); await page.keyboard.press("End"); const caret = await lineAt(page);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press(`${mod}+k`); await expect(page.getByRole("combobox")).toBeFocused(); await page.keyboard.type("keyboard short"); await page.keyboard.press("Enter");
    const it = page.getByRole("dialog", { name: "Keyboard shortcuts" }); await expect(it).toBeVisible(); await page.waitForTimeout(250); await page.keyboard.press("Escape"); await expect(it).toHaveCount(0); await expect.poll(() => lineAt(page)).toBe(caret);
  }
});
test("letters typed in the same moment as the keys that open something never reach the page", async ({ page }) => {
  test.skip(isPhone(page)); await page.getByText("Read this page").first().click(); await page.keyboard.press("End"); const was = await pageText(page), caret = await lineAt(page);
  for (const [key, role] of [["/", "dialog"], ["k", "dialog"]] as const) for (let i = 0; i < 3; i++) {
    await page.evaluate(([key, mac]) => { // in one go, with no frame in between
      const press = (k: string, mod = false) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: k, code: k === "/" ? "Slash" : `Key${k.toUpperCase()}`, metaKey: mod && mac, ctrlKey: mod && !mac, bubbles: true, cancelable: true }));
      const typed: boolean[] = []; (window as unknown as { typed: boolean[] }).typed = typed; press(key, true);
      return new Promise<void>((r) => queueMicrotask(() => { if (document.activeElement!.closest(".cm-editor")) typed.push(press("x")); r(); }));
    }, [key, process.platform === "darwin"] as const);
    expect(await page.evaluate(() => (window as unknown as { typed: boolean[] }).typed)).not.toContain(true); // true: nobody stopped it, so it would be typed
    await expect(page.getByRole(role)).toBeVisible(); expect(await pageText(page)).toBe(was); await page.keyboard.press("Escape"); await expect(page.getByRole(role)).toHaveCount(0); await expect.poll(() => lineAt(page)).toBe(caret);
  }
});
test("with the focus out of the page, letters don't go into it", async ({ page }) => {
  await page.getByText("Read this page").first().click(); await page.keyboard.press("End"); const was = await pageText(page), caret = await lineAt(page);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur()); await page.keyboard.type("zq"); expect(await pageText(page)).toBe(was);
  if (!isPhone(page)) { await page.keyboard.press(`${mod}+/`); await expect(page.getByRole("dialog")).toBeVisible(); await page.keyboard.type("zq"); await page.keyboard.press("Escape"); await expect(page.getByRole("dialog")).toHaveCount(0); expect(await pageText(page)).toBe(was); }
  await page.evaluate(() => (document.querySelector("[aria-label=Page].cm-content") as HTMLElement).focus()); await expect.poll(() => lineAt(page)).toBe(caret); await page.keyboard.type("ok"); await expect.poll(() => pageText(page)).not.toBe(was);
});

test("Back and Forward past a page you deleted, and Undo after that", async ({ page }) => {
  const today = async () => { await pick(page, /^Today/); await expect(title(page)).toHaveValue("Today"); };
  const settled = async () => { await expect(title(page)).toHaveValue("Today"); await page.waitForTimeout(200); await expect(title(page)).toHaveValue("Today"); };
  await toLaunch(page); await today(); await toLaunch(page); await today(); await page.goBack(); await expect(title(page)).toHaveValue("Launch"); // Today, Launch, Today, [Launch], Today
  await page.goBack(); await settled(); await page.goBack(); await expect(title(page)).toHaveValue("Launch");
  await page.goForward(); await settled(); await page.goForward(); await expect(title(page)).toHaveValue("Launch"); // on the second one, with the first behind
  await page.getByRole("button", { name: isPhone(page) ? "This page" : "More for this page" }).click(); await page.getByRole(isPhone(page) ? "button" : "menuitem", { name: /^Delete/ }).click(); await settled();
  await page.goBack(); await settled(); await page.goBack(); await settled(); await page.goBack(); await settled(); await page.goForward(); await settled();
  await expect(page.getByText("somewhere else")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click(); await expect(title(page)).toHaveValue("Launch");
  // And Forward on to one.
  await today(); await toLaunch(page); await page.goBack(); await settled(); await page.goBack(); await expect(title(page)).toHaveValue("Launch");
  await page.getByRole("button", { name: isPhone(page) ? "This page" : "More for this page" }).click(); await page.getByRole(isPhone(page) ? "button" : "menuitem", { name: /^Delete/ }).click(); await settled();
  await page.goForward(); await settled(); await page.goForward(); await settled(); await expect(page.getByText("somewhere else")).toHaveCount(0);
});
test("Back closes a menu", async ({ page }) => {
  test.skip(isPhone(page)); await toLaunch(page); const at = hash(page);
  for (const name of ["Share this page", "More for this page", "View"]) { await page.getByRole("button", { name, exact: true }).click(); await expect(page.getByRole("menu")).toBeVisible(); await page.goBack(); await expect(page.getByRole("menu")).toHaveCount(0); expect(hash(page)).toBe(at); }
  await page.goBack(); await expect(title(page)).toHaveValue("Today");
});

test("going to the question puts its answers under the keys", async ({ page }) => {
  test.skip(isPhone(page), "keys belong to a desk");
  await page.clock.install(); await reload(page); await expect(title(page)).toHaveValue("Today");
  await start(page).click(); await page.clock.runFor(1000); await page.clock.fastForward(121_000); await page.clock.runFor(1000);
  await toLaunch(page); await page.clock.runFor(500); await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.getByRole("group", { name: /^Read this page/ }).getByTitle("Go to the line").click(); await page.clock.runFor(800);
  await expect(title(page)).toHaveValue("Today"); await expect(page.locator("[data-ask] .ask-b").first()).toBeFocused(); // beside the line, or under it on a tablet
});
test("up from the first row goes into a zoomed heading", async ({ page }) => {
  test.skip(isPhone(page), "keys belong to a desk");
  await toLaunch(page); await page.evaluate(() => { location.hash += `?at=${encodeURIComponent("mvp scoping #essential")}`; }); await expect(page.getByRole("heading", { name: "MVP scoping" })).toBeVisible();
  await page.locator(".cm-line", { hasText: "Core flows" }).click({ position: { x: 60, y: 18 } }); /* on the words: the hidden indent before them is under the drag handle */ await page.keyboard.press("ArrowUp"); await expect(page.getByRole("textbox", { name: "Line", exact: true })).toBeFocused();
});
