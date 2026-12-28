// The page under a thumb: the key row on the keyboard, swipes, holding, the dial, and scrolling that never edits.
import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { last, line, lines, open, see, select, setup, text } from "./editor-kit";
test.skip(({ isMobile, browserName }) => !isMobile || browserName !== "chromium", "a phone, with fingers only Chromium lets a test have");
let errors: string[] = [], cdp: CDPSession;
test.beforeEach(async ({ page }) => {
  // A keyboard Playwright doesn't have: the visible part of the window shrinks and can slide, as it does on an iPhone.
  await page.addInitScript(() => {
    let up = 0, top = 0; const vv = new EventTarget(), get = (k: string, f: () => number) => Object.defineProperty(vv, k, { get: f });
    get("width", () => innerWidth); get("height", () => innerHeight - up); get("offsetTop", () => top); get("offsetLeft", () => 0); get("scale", () => 1); Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
    (window as never as { keyboard: (h: number, t?: number) => void }).keyboard = (h, t = 0) => { up = h; top = t; vv.dispatchEvent(new Event("resize")); vv.dispatchEvent(new Event("scroll")); };
  });
  errors = await open(page); cdp = await page.context().newCDPSession(page);
});
test.afterEach(() => expect(errors).toEqual([]));
const keyboard = (page: Page, h: number, top = 0) => page.evaluate(([h, top]) => (window as never as { keyboard: (h: number, top: number) => void }).keyboard(h, top), [h, top]);
const touch = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
async function finger(from: [number, number], to: [number, number], o: { hold?: number; stay?: boolean } = {}) {
  await touch("touchStart", ...from); if (o.hold) await new Promise((r) => setTimeout(r, o.hold));
  for (let i = 1; i <= 12; i++) { await touch("touchMove", from[0] + ((to[0] - from[0]) * i) / 12, from[1] + ((to[1] - from[1]) * i) / 12); await new Promise((r) => setTimeout(r, 12)); }
  if (!o.stay) await touch("touchEnd");
}
const mid = async (page: Page, n: number): Promise<[number, number]> => { const b = (await line(page, n).boundingBox())!; return [b.x + 60, b.y + 18]; };
const key = (page: Page, name: string) => page.locator(".kr").getByRole("button", { name, exact: true });

test("the key row sits exactly on the keyboard, wherever the page slides to", async ({ page }) => {
  await setup(page, "project", "Copy - 2\n" + "x\n".repeat(60) + "end|"); await keyboard(page, 320); const row = page.locator(".kr"); await expect(row).toBeVisible();
  const foot = async () => { const b = (await row.boundingBox())!; return Math.round(b.y + b.height); }, tall = page.viewportSize()!.height; await expect.poll(foot).toBe(tall - 320); await keyboard(page, 260, 90); await expect.poll(foot).toBe(tall - 260 + 90);
  // The line being written on is above the row, not behind it.
  await keyboard(page, 320); await expect.poll(async () => { const b = (await page.locator(".cm-line").last().boundingBox())!; return b.y + b.height <= (await row.boundingBox())!.y; }).toBe(true);
  await key(page, "Done writing").tap(); await expect(row).toHaveCount(0);
});
test("every key does its job and keeps the keyboard up", async ({ page }) => {
  await setup(page, "project", "Launch\nCopy| - 2"); const tap = async (n: string) => { await key(page, n).tap(); expect(await page.evaluate(() => window.api.ledger.hasFocus())).toBe(true); };
  await tap("Indent"); await see(page, "Launch\n  Copy| - 2"); await tap("Outdent"); await see(page, "Launch\nCopy| - 2"); await tap("More"); await expect.poll(() => text(page)).toBe("Launch\nCopy - 3"); await tap("Less"); await expect.poll(() => text(page)).toBe("Launch\nCopy - 2");
  await tap("Check off"); await see(page, "Launch\n✓ Copy| - 2"); await tap("Check off"); await tap("Move up"); await see(page, "Copy| - 2\nLaunch"); await tap("Move down"); await see(page, "Launch\nCopy| - 2");
  await select(page, 6); await tap("Dash, for a length"); await see(page, "Launch - |\nCopy - 2"); await tap("Tag"); await see(page, "Launch - #|\nCopy - 2");
});
test("a swipe right checks a line off; a short one doesn't", async ({ page }) => {
  await setup(page, "project", "Copy - 2\nBuild - 1"); const [x, y] = await mid(page, 0); await finger([x, y], [x + 40, y]); expect(await text(page)).toBe("Copy - 2\nBuild - 1"); await finger([x, y], [x + 120, y]); await expect.poll(() => text(page)).toBe("✓ Copy - 2\nBuild - 1");
  expect(await page.evaluate(() => window.api.ledger.hasFocus())).toBe(false);
});
test("a swipe left offers Start and Open", async ({ page }) => {
  await setup(page, "project", "Launch\n  Copy - 2"); const [x, y] = await mid(page, 1); await finger([x + 160, y], [x + 40, y]); const acts = page.locator(".lg-swipe"); await expect(acts.getByRole("button", { name: "Start" })).toBeVisible();
  for (const b of await acts.getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44); await acts.getByRole("button", { name: "Open" }).tap(); await expect.poll(() => last(page, "zoom")).toEqual(["launch › copy"]);
});
test("holding a line lifts it, with everything under it", async ({ page }) => {
  await setup(page, "project", "Alphabet - 1\n  a1 - 1\nB - 1\nCrocodile - 1"); const a = await mid(page, 0), c = await mid(page, 3); await finger(a, [a[0], c[1] + 60], { hold: 520, stay: true }); await expect(page.locator(".lg-ghost")).toHaveCount(1); await touch("touchEnd");
  await expect.poll(() => text(page)).toBe("B - 1\nCrocodile - 1\nAlphabet - 1\n  a1 - 1"); expect(await page.evaluate(() => window.api.ledger.hasFocus())).toBe(false);
});
test("holding a number turns it", async ({ page }) => {
  await setup(page, "plan", "Email - 20m"); const b = (await line(page, 0).locator(".hl-num").boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2; await finger([x, y], [x, y - 60], { hold: 520, stay: true }); await expect(page.locator(".lg-dial")).toHaveCount(1); await new Promise((r) => setTimeout(r, 120)); await touch("touchEnd"); await expect.poll(() => text(page)).toMatch(/^Email - (3|4)\dm$/);
});
test("scrolling never edits, moves or opens the page", async ({ page }) => {
  const body = Array.from({ length: 80 }, (_, i) => `Step ${i} - ${20}`).join("\n"); await setup(page, "plan", body);
  for (const [dx, dy, hold] of [[0, -300, 0], [30, -260, 0], [-40, 220, 0], [60, -120, 200], [10, -300, 300]] as const) { const y = dy < 0 ? 620 : 260; await finger([170, y], [170 + dx, y + dy], { hold }); await page.waitForTimeout(60); }
  expect(await text(page)).toBe(body); expect(await page.evaluate(() => [window.api.ledger.hasFocus(), scrollY > 0])).toEqual([false, true]); await expect(page.locator(".lg-ghost, .lg-dial, .lg-swipe")).toHaveCount(0);
});
test("autocorrect, a swiped word, dictation and composing all land in the text", async ({ page }) => {
  await setup(page, "project", "say |"); await page.waitForTimeout(40); await cdp.send("Input.insertText", { text: "teh" });
  // Autocorrect: the keyboard changes the word on the page itself, and leaves the caret after it.
  await page.evaluate(() => { const w = document.createTreeWalker(document.querySelector(".cm-content")!, NodeFilter.SHOW_TEXT); let n: Text | null; while ((n = w.nextNode() as Text | null)) { const i = n.data.indexOf("teh"); if (i >= 0) { n.replaceData(i, 3, "the"); getSelection()!.collapse(n, i + 3); return; } } }); await see(page, "say the|");
  await cdp.send("Input.insertText", { text: " swiped" }); await cdp.send("Input.insertText", { text: " and then a whole spoken sentence" }); await cdp.send("Input.imeSetComposition", { text: " caf", selectionStart: 4, selectionEnd: 4 }); await cdp.send("Input.insertText", { text: " café" });
  await see(page, "say the swiped and then a whole spoken sentence café|"); expect(await page.locator(".cm-content").evaluate((e) => [e.getAttribute("autocorrect"), e.getAttribute("autocapitalize"), e.getAttribute("spellcheck")])).toEqual(["on", "sentences", "true"]);
});
test("a tap on an answer opens what the line can do, at a size you can hit", async ({ page }) => {
  await setup(page, "project", "Copy - 3\n? left"); await page.locator(".s-tap").first().tap(); const tray = page.locator(".tray"); await expect(tray).toBeVisible();
  for (const b of await tray.getByRole("button").all()) { const s = (await b.boundingBox())!; expect(Math.min(s.width, s.height)).toBeGreaterThanOrEqual(44); }
  await tray.getByRole("button", { name: "Pomodoro 1" }).tap(); await expect.poll(() => page.evaluate(() => window.api.core.doc("d0")!.progress)).toEqual({ copy: 1 }); expect(await page.evaluate(() => window.api.ledger.hasFocus())).toBe(false);
});
for (const width of [390, 360]) test(`a running line's controls are out without a hover, on one row at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  await setup(page, "plan", "A\n  B\n    Copy - 45", { running: 2 }); const b = await page.locator(".tray").getByRole("button").all(); expect(b.length).toBe(6); for (const x of b) { const s = (await x.boundingBox())!; expect(Math.min(s.width, s.height)).toBeGreaterThanOrEqual(44); expect(s.x + s.width).toBeLessThanOrEqual(width); } const tops = new Set(await Promise.all(b.map(async (x) => Math.round((await x.boundingBox())!.y)))); expect(tops.size).toBe(1);
});
test("start times sit under the length, and a long answer gets its own line", async ({ page }) => {
  await setup(page, "plan", "Copy - 45\n? finish\n? focus"); await expect(page.locator(".ans").first().locator(".s-under")).toHaveText(/\d+:\d\d/); const q = (await page.locator(".lg-below").first().boundingBox())!, l = (await line(page, 1).boundingBox())!; expect(q.y).toBeGreaterThanOrEqual(l.y + l.height - 1);
});
test("a long line runs under its answer, and nothing is wider than the page", async ({ page }) => {
  await setup(page, "plan", "A long line that has to wrap because it says rather more than it needs to - 30"); const w = await line(page, 0).evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); const b = [...r.getClientRects()], top = Math.min(...b.map((x) => x.top)); return { first: Math.max(...b.filter((x) => x.top < top + 8).map((x) => x.right)), rest: Math.max(...b.filter((x) => x.top > top + 16).map((x) => x.right)), answer: document.querySelector(".ans")!.getBoundingClientRect().left, over: document.documentElement.scrollWidth - innerWidth }; });
  expect(w.first).toBeLessThanOrEqual(w.answer); expect(w.rest).toBeGreaterThan(w.answer); expect(w.over).toBeLessThanOrEqual(0); expect(await lines(page)).toHaveLength(1);
});
