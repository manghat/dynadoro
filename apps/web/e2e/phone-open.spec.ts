// Opening a nested line with a finger, and the way back, in the real app. SHOTS=dir also takes pictures.
import { expect, test, type Page } from "@playwright/test";
test.skip(({ isMobile }) => !isMobile, "a phone");
test.use({ serviceWorkers: "block" });

type Tested = { DynadoroTest: { core: { state: { docs: { id: string; text: string; folded: Record<string, boolean> }[] }; replace(f: (s: { docs: object[] }) => void): void }; flush(): Promise<void> } };
const DEEP = "Launch\n  Site\n    Copy\n      Hero - 2\n      About\n    Build - 3\n  Email Priya\nInbox\n  one\nBare";
let errors: string[] = [];
const title = (page: Page) => page.getByRole("textbox", { name: "Page name" }), heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true, level: 1 });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const lines = (page: Page) => page.locator(".lg .cm-line:not(.lg-gone)").evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText.trim()));
const text = (page: Page) => page.evaluate(() => (window as unknown as Tested).DynadoroTest.core.state.docs.find((d) => d.id === "deep")!.text);
const writing = (page: Page) => page.evaluate(() => !!document.activeElement?.closest(".cm-content"));
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` }); } };
async function load(page: Page, words = DEEP) {
  await page.goto("./?test"); await expect(title(page)).toHaveValue("Today");
  await page.evaluate(async (words) => {
    const t = (window as unknown as Tested).DynadoroTest;
    t.core.replace((s) => { s.docs.push({ ...s.docs[0], id: "deep", kind: "project", name: "Deep", text: words }, { ...s.docs[0], id: "from", kind: "project", name: "From", text: "see [[Deep › Copy]]\nand [[Deep › Hero]]" }); }); await t.flush();
    location.hash = "#/p/deep";
  }, words);
  await expect(title(page)).toHaveValue("Deep");
}
test.beforeEach(({ page }) => { errors = []; page.on("pageerror", (e) => { const at = e.stack ?? e.message; if (!at.includes("expectHitTarget")) errors.push(at); }); });
test.afterEach(() => expect(errors).toEqual([]));

for (const [name, under] of [["Launch", 6], ["Site", 4], ["Copy", 2], ["Hero", 0], ["About", 0]] as const) test(`a tap on the bullet opens ${name}, and Back comes back`, async ({ page }) => {
  await load(page); const all = await lines(page);
  await button(page, `Open ${name}`).tap(); await expect(heading(page, name)).toBeVisible();
  if (under) await expect.poll(() => lines(page)).toHaveLength(under);
  expect(await writing(page)).toBe(false);
  await page.goBack(); await expect(title(page)).toHaveValue("Deep"); await expect.poll(() => lines(page)).toEqual(all);
  await page.goForward(); await expect(heading(page, name)).toBeVisible();
  expect(await text(page)).toBe(DEEP);
});
test("a line inside an opened one opens too, first level included; up, crumbs and Back lead out", async ({ page }) => {
  await load(page); await shot(page, "page");
  await button(page, "Open Site").tap(); await expect(heading(page, "Site")).toBeVisible(); await shot(page, "in-site");
  await button(page, "Open Build").tap(); await expect(heading(page, "Build")).toBeVisible(); await button(page, "Up one level").tap(); await expect(heading(page, "Site")).toBeVisible();
  await button(page, "Open Copy").tap(); await expect(heading(page, "Copy")).toBeVisible(); await button(page, "Open About").tap(); await expect(heading(page, "About")).toBeVisible(); await shot(page, "in-about");
  const crumbs = page.getByRole("navigation", { name: "Where this line sits" });
  for (const b of await crumbs.getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await crumbs.getByRole("button", { name: "Launch" }).tap(); await expect(heading(page, "Launch")).toBeVisible();
  for (const name of ["About", "Copy", "Site", "Build", "Site"]) { await page.goBack(); await expect(heading(page, name)).toBeVisible(); }
  await page.goBack(); await expect(title(page)).toHaveValue("Deep");
});
test("from a link, and on from there", async ({ page }) => {
  await load(page); await page.evaluate(() => { location.hash = "#/p/from"; }); await expect(title(page)).toHaveValue("From");
  const places = await page.evaluate(() => history.length); await page.locator(".cm-line .hl-wiki").first().tap(); await expect(heading(page, "Copy")).toBeVisible();
  await page.waitForTimeout(300); expect(await page.evaluate(() => history.length)).toBe(places + 1); // one step, or Back would stop on the way
  await button(page, "Open Hero").tap(); await expect(heading(page, "Hero")).toBeVisible();
  await page.goBack(); await expect(heading(page, "Copy")).toBeVisible(); await page.goBack(); await expect(title(page)).toHaveValue("From");
});
test("Back puts a long page where it was", async ({ page }) => {
  await load(page, Array.from({ length: 30 }, (_, i) => `Part ${i}\n  Piece ${i}\n    bit ${i} - 1`).join("\n"));
  const b = button(page, "Open Piece 20"); // Again until it holds: the page may still be getting its length.
  await expect(async () => { await page.evaluate(() => scrollTo(0, 1900)); await expect(b).toBeVisible({ timeout: 500 }); }).toPass(); await b.scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
  const y = await page.evaluate(() => scrollY); expect(y).toBeGreaterThan(500);
  await b.tap(); await expect(heading(page, "Piece 20")).toBeVisible(); await page.goBack(); await expect(title(page)).toHaveValue("Deep");
  await expect.poll(async () => Math.abs((await page.evaluate(() => scrollY)) - y)).toBeLessThan(3);
});
test("the chevron still folds, and a folded line opens", async ({ page }) => {
  await load(page); await button(page, "Fold Site").tap(); await expect.poll(() => lines(page)).toEqual(["Launch", "Site", "Email Priya", "Inbox", "one", "Bare"]); await shot(page, "folded");
  expect(await writing(page)).toBe(false); await button(page, "Open Site").tap(); await expect(heading(page, "Site")).toBeVisible(); await expect.poll(() => lines(page)).toHaveLength(4);
  // Opening a folded line unfolds it, as on a desk.
  await page.goBack(); await expect.poll(() => lines(page)).toHaveLength(10); await button(page, "Fold Site").tap(); await button(page, "Unfold Site").tap(); await expect.poll(() => lines(page)).toHaveLength(10);
});
test("a tap on the words writes, and the bullet works while you're writing", async ({ page }) => {
  await load(page); const b = (await page.locator(".cm-line", { hasText: "Copy" }).locator(".hl-note").boundingBox())!; await page.touchscreen.tap(b.x + b.width - 6, b.y + b.height / 2); await expect.poll(() => writing(page)).toBe(true); await expect(title(page)).toHaveValue("Deep");
  await button(page, "Open Site").tap(); await expect(heading(page, "Site")).toBeVisible(); expect(await text(page)).toBe(DEEP);
});
for (const width of [390, 360]) test(`marks keep clear of the words and of each other at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1600 });
  const long = "words that go on for rather longer than one row of a phone";
  await load(page, `Launch ${long}\n  Site ${long}\n    Copy ${long}\n      Hero ${long} - 2\n        a note\n      About`); await shot(page, `long-${width}`);
  const measure = () => page.evaluate(() => {
    const words = [...document.querySelectorAll(".cm-line:not(.lg-gone)")].flatMap((e) => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), out: DOMRect[] = []; for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) if (n.data.trim()) { const r = document.createRange(); r.setStart(n, n.data.search(/\S/)); r.setEnd(n, n.data.trimEnd().length); out.push(...r.getClientRects()); } return out; });
    // What a finger gets, walking out from the middle of each mark.
    return [...document.querySelectorAll(".lg-gut button")].map((b) => {
      const r = b.getBoundingClientRect(), y = r.y + r.height / 2, x = r.x + r.width / 2, hits = (x: number) => document.elementFromPoint(x, y)?.closest("button") === b; let a = x, z = x; while (a > 0 && hits(a - 1)) a--; while (hits(z + 1)) z++;
      return { name: b.getAttribute("aria-label"), left: a, w: z - a, h: r.height, over: words.some((w) => w.left < r.right - 1 && w.right > r.left + 1 && w.top < r.bottom - 8 && w.bottom > r.top + 8) };
    });
  });
  // The marks are placed a moment after the words when a page opens, so wait for them to settle.
  await expect.poll(async () => { const m = await measure(); return { marks: m.length, over: m.filter((g) => g.over) }; }).toEqual({ marks: 10, over: [] }); const got = await measure(); expect(got.filter((g) => g.over)).toEqual([]);
  // The outermost bullet's room ends at the edge of the screen.
  expect(got.filter((g) => g.h < 38 || g.w < (g.left <= 1 ? 30 : 42))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
test("a finger that scrolls, swipes or holds from a bullet doesn't open it", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium lets a test have a finger");
  await load(page, `${DEEP}\n${"x\n".repeat(60)}`); const was = await text(page), cdp = await page.context().newCDPSession(page);
  const finger = async (dx: number, dy: number, hold = 0, stay = false) => {
    const b = (await button(page, "Open Copy").boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2, send = (type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] });
    await send("touchStart", { x, y }); await page.waitForTimeout(hold); for (let i = 1; i <= 10; i++) { await send("touchMove", { x: x + (dx * i) / 10, y: y + (dy * i) / 10 }); await page.waitForTimeout(12); } if (!stay) await send("touchEnd"); return () => send("touchEnd");
  };
  await finger(5, -90); await page.waitForTimeout(400); expect(await page.evaluate(() => scrollY)).toBeGreaterThan(20); await expect(title(page)).toHaveValue("Deep"); await page.evaluate(() => scrollTo(0, 0));
  const up = await finger(0, 4, 520, true); await expect(page.locator(".lg-ghost")).toHaveCount(1); await up(); await expect(page.locator(".lg-ghost")).toHaveCount(0); await expect(title(page)).toHaveValue("Deep"); expect(await text(page)).toBe(was);
  await finger(-60, 0); await expect(page.locator(".lg-swipe")).toHaveCount(0); await finger(-67, 0); // too short to mean it
  await finger(-140, 0); await expect(page.locator(".lg-swipe.open")).toHaveCount(1); await expect(button(page, "Fold Copy")).toHaveCSS("opacity", "0"); await shot(page, "swiped"); await expect(title(page)).toHaveValue("Deep");
  await page.locator(".lg-swipe").getByRole("button", { name: "Open", exact: true }).tap(); await expect(heading(page, "Copy")).toBeVisible(); expect(await text(page)).toBe(was);
});
