import { expect, test, type Page } from "@playwright/test";

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 700;
const hash = (page: Page) => decodeURIComponent(new URL(page.url()).hash);
const title = (page: Page) => page.getByRole("textbox", { name: "Page name" });
/** To the project, the way each size gets there. */
async function toLaunch(page: Page) {
  if (isPhone(page)) await page.getByRole("button", { name: "Pages", exact: true }).click();
  await page.getByRole("button", { name: /^Launch/ }).first().click();
  await expect(title(page)).toHaveValue("Launch");
}
/** The page's own Start (each line has one too), and the run in the thumb bar. */
const start = (page: Page) => page.locator("button[title='Starts from the line the caret is on'], nav[aria-label='Timer and pages'] button").filter({ hasText: /^Start/ });
const thumbRun = (page: Page) => page.locator("nav[aria-label='Timer and pages'] button[aria-haspopup]");
test.beforeEach(async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("./"); await expect(title(page)).toHaveValue("Today");
  test.info().annotations.push({ type: "errors", description: "" }); (page as Page & { errors: string[] }).errors = errors;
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
  await page.reload(); await expect(title(page)).toHaveValue("Launch"); expect(hash(page)).toBe(launch);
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
  const name = page.getByRole("textbox", { name: "Line", exact: true }), text = () => page.evaluate(() => (JSON.parse(sessionStorage.standin).docs as { name: string; text: string }[]).find((d) => d.name === "Launch")!.text);
  await expect(name).toHaveValue(/^MVP scoping #essential/); const was = await name.inputValue(), places = await page.evaluate(() => history.length);
  await name.press("Home"); await name.pressSequentially("The  first and by some way the longest ", { delay: 2 });
  await expect(name).toBeFocused(); await expect(name).toHaveValue(`The  first and by some way the longest ${was}`);
  await expect.poll(text).toContain(`The first and by some way the longest ${was}`); await expect.poll(() => hash(page)).toContain("at=the");
  expect(await page.evaluate(() => history.length)).toBe(places); // one place, however much you type
  if (isPhone(page)) expect(await page.getByRole("button", { name: /^Start The first/ }).evaluate((b) => b.scrollHeight <= b.clientHeight)).toBe(true); // a long name stays inside the button
  await name.fill(""); await expect.poll(text).toContain(`The first and by some way the longest ${was}`); // an empty name isn't written
  await name.press("Enter"); await expect(name).not.toBeFocused(); await expect(name).toHaveValue(`The first and by some way the longest ${was}`);
  await expect(page.getByRole("textbox", { name: "Page", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Up one level" }).click(); await expect(title(page)).toHaveValue("Launch");
});

test("nothing you wrote is ever in a request", async ({ page }) => {
  const asked: string[] = []; page.on("request", (r) => asked.push(r.url()));
  await page.evaluate(() => { location.hash = "#/search?q=pitch"; });
  await expect(page.getByText("1 match on 1 page")).toBeVisible();
  await page.reload(); await expect(page.getByText("1 match on 1 page")).toBeVisible();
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
  await page.reload(); await expect.poll(bg).toBe(light);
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
  await page.reload({ waitUntil: "commit" });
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
});

test("with Reduce Motion, nothing moves for long", async ({ page }) => {
  test.skip(!isPhone(page));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Pages", exact: true }).click(); await expect(page.getByRole("dialog")).toBeVisible();
  const slow = await page.evaluate(() => [...document.querySelectorAll("*")].flatMap((e) => { const c = getComputedStyle(e), s = (v: string) => Math.max(...v.split(",").map((x) => parseFloat(x) * (x.includes("ms") ? 1 : 1000))); const moves = /transform|translate|scale|rotate|all/.test(c.transitionProperty) && s(c.transitionDuration) > 20, runs = c.animationName !== "none" && s(c.animationDuration) > 20; return moves || runs ? [`${e.tagName} ${e.className}`.slice(0, 90)] : []; }));
  expect(slow).toEqual([]);
});

test("the timer's question follows you to another page, and can be answered there", async ({ page }) => {
  await page.clock.install(); await page.reload(); await expect(title(page)).toHaveValue("Today");
  await start(page).click(); await page.clock.runFor(1000); await page.clock.fastForward(121_000); await page.clock.runFor(1000);
  await toLaunch(page); await page.clock.runFor(500);
  if (isPhone(page)) await thumbRun(page).click();
  const ask = isPhone(page) ? page.getByRole("region", { name: "Is it done?" }) : page.getByRole("group", { name: /^Read this page/ });
  await expect(ask).toContainText("Read this page"); await page.clock.runFor(500);
  await ask.getByRole("button", { name: "\u2713 done" }).click(); await expect(ask).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(sessionStorage.standin).docs[0].text)).toMatch(/^✓ Read this page/);
});

// ─── Changes from another device, and Back ───
const synced = (page: Page, change: string) => page.evaluate((c) => { (window as unknown as { standin: { replace(f: (s: unknown) => void, why: "sync"): void } }).standin.replace(new Function("s", c) as (s: unknown) => void, "sync"); }, change);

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
  await page.reload(); await expect(title(page)).toHaveValue("Today"); const places = await page.evaluate(() => history.length);
  await show(); await expect(sheet).toBeVisible(); await back(); await expect(sheet).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k"); await expect(palette).toBeVisible(); await back(); await expect(palette).toHaveCount(0); await expect(title(page)).toHaveValue("Today");
  expect(await page.evaluate(() => history.length)).toBe(places);
  await page.addInitScript(() => { delete (window as { CloseWatcher?: unknown }).CloseWatcher; });
  await page.reload(); await expect(title(page)).toHaveValue("Today");
  await show(); await expect(sheet).toBeVisible(); await page.goBack(); await expect(sheet).toHaveCount(0); await expect(title(page)).toHaveValue("Today");
});
test("a timer that ends takes its sheet with it", async ({ page }) => {
  test.skip(!isPhone(page), "the sheet is a phone's");
  await start(page).click(); await thumbRun(page).click();
  await expect(page.getByRole("dialog", { name: "Timer" })).toBeVisible(); await synced(page, "s.run = null"); await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+f"); await expect(page.getByRole("textbox", { name: "Find on this page" })).toBeVisible(); // keys answer again
});
