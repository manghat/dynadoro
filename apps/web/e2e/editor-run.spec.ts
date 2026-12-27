// The line the timer is on, with the real timer: writing on it, checking it off, and what it asks.
import { expect, test, type Page } from "@playwright/test";
import { line, open, press, select, setup, shown, text, type Setup } from "./editor-kit";
let errors: string[] = []; test.beforeEach(async ({ page }) => { errors = await open(page); }); test.afterEach(() => expect(errors).toEqual([]));
const PLAN = "Write - 20\nBuild - 30\nEmail - 10\n? finish";
async function begin(page: Page, at = 0, o: Setup = {}, body = PLAN, kind: "plan" | "project" = "plan") { await setup(page, kind, body, o); await page.evaluate((line) => window.api.core.dispatch({ do: "start", docId: "d0", line }), at); await expect(page.locator(".band")).toHaveCount(1); }
const pass = (page: Page, s: number) => page.evaluate((s) => window.api.pass(s), s);
const run = (page: Page) => page.evaluate(() => { const r = window.api.core.run(); return r && { title: r.title, line: r.line, held: r.held, won: r.won, phase: r.phase, left: Math.round(r.remainingMs / 1000) }; });
const answers = (page: Page, n: number) => page.locator(`.ans[data-line="${n}"]`);
/** A button of a line: beside it on a desk, in the tray under it on a phone. */
const button = (page: Page, n: number, name: string | RegExp, phone: boolean) => (phone ? page.locator(".tray") : answers(page, n)).getByRole("button", { name });
const bandOn = async (page: Page, n: number) => expect.poll(async () => { const b = await page.locator(".band").first().boundingBox(), l = await line(page, n).boundingBox(); return b && l ? Math.abs(b.y - l.y) < 3 : false; }).toBe(true);

test("the countdown and the band move without the page being drawn again", async ({ page }) => {
  await begin(page); const fill = () => page.locator("[data-fill]").evaluate((e) => +/scaleX\(([\d.]+)\)/.exec((e as HTMLElement).style.transform)![1]!); await expect(page.locator("[data-clock]")).toHaveText(/^(20:00|19:5\d)$/);
  await page.waitForTimeout(400); await page.evaluate(() => { const w = window as never as { drawn: number }; w.drawn = 0; new MutationObserver((m) => { w.drawn += m.filter((x) => x.type === "childList" && !(x.target as Element).closest?.("[data-clock]")).length; }).observe(document.querySelector(".lg-page")!, { childList: true, subtree: true }); });
  const a = await fill(), before = await page.locator("[data-clock]").textContent(); await page.waitForTimeout(2200); expect(await page.locator("[data-clock]").textContent()).not.toBe(before); expect(await fill()).toBeGreaterThan(a); expect(await page.evaluate(() => (window as never as { drawn: number }).drawn)).toBe(0);
  await pass(page, 600); await expect.poll(fill).toBeGreaterThan(0.49);
});
test("writing on the running line, and above it, keeps the timer on it", async ({ page }) => {
  await begin(page, 1); await pass(page, 300); await select(page, PLAN.indexOf("Build") + 5); await page.keyboard.type(" the page"); await expect.poll(() => shown(page)).toBe("Write - 20\nBuild the page| - 30\nEmail - 10\n? finish");
  await expect.poll(async () => (await run(page))!.title).toBe("Build the page"); const r = (await run(page))!; expect(r.line).toBe(1); expect(r.phase).toBe("running"); expect(Math.abs(r.left - 1500)).toBeLessThan(15); await bandOn(page, 1);
  await select(page, 0); await page.keyboard.press("Enter"); await expect.poll(async () => (await run(page))!.line).toBe(2); await bandOn(page, 2); expect((await run(page))!.phase).toBe("running");
});
test("a new length on the running line changes what's left", async ({ page }) => {
  await begin(page, 1); await select(page, PLAN.indexOf("30") + 2); await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace"); await page.keyboard.type("45"); await expect.poll(async () => { const l = (await run(page))!.left; return l > 2680 && l <= 2700; }).toBe(true); expect((await run(page))!.line).toBe(1); await bandOn(page, 1);
});
test("checking the running line off wins the time that's left, and it can be spent", async ({ page, isMobile }) => {
  await begin(page, 0, { settings: { earlyFinish: "won" } }); await pass(page, 600); await select(page, 3); await (isMobile ? page.locator(".kr").getByRole("button", { name: "Check off" }).tap() : press(page, "Mod-Shift-Enter"));
  await expect.poll(() => shown(page)).toBe("✓ Wri|te - 20\nBuild - 30\nEmail - 10\n? finish"); await expect.poll(async () => (await run(page))!.won).toBe(true); await bandOn(page, 1); await expect(page.locator(".band")).toHaveClass(/\bb\b/); await expect(answers(page, 0)).toContainText("10m early"); await expect(answers(page, 1)).toContainText("won");
  const go = isMobile ? page.locator(".tray .t-b.main") : answers(page, 1).locator(".a-go"); await go.click(); await expect.poll(async () => { const r = (await run(page))!; return [r.won, r.title, r.phase]; }).toEqual([false, "Build", "running"]); expect(await text(page)).toBe("✓ Write - 20\nBuild - 30\nEmail - 10\n? finish");
});
test("undoing the check takes the ✓ away and leaves the timer working", async ({ page, isMobile }) => {
  test.skip(!!isMobile, "keys belong to a desk"); await begin(page, 0); await pass(page, 600); await select(page, 3); await press(page, "Mod-Shift-Enter"); await expect.poll(() => text(page)).toContain("✓ Write"); await press(page, "Mod-z"); await expect.poll(() => shown(page)).toBe("Wri|te - 20\nBuild - 30\nEmail - 10\n? finish"); await page.waitForTimeout(1500); expect(await run(page)).not.toBeNull(); await expect(page.locator(".band")).toHaveCount(1);
});
for (const [how, name] of [["done", /done/], ["more", "+10 min"], ["later", "later"]] as const) test(`time's up: "${how}" answers it`, async ({ page, isMobile }) => {
  await begin(page, 0, { settings: { startNext: "ask" } }); await pass(page, 1201); await expect(page.locator(".band")).toHaveCount(2); await expect(answers(page, 0)).toContainText("time's up"); expect(await run(page)).toMatchObject({ held: true, title: "Build" });
  const b = button(page, 0, name, !!isMobile); await expect(b).toBeVisible(); if (isMobile) { const s = (await b.boundingBox())!; expect(Math.min(s.width, s.height)).toBeGreaterThanOrEqual(44); await b.tap(); } else await b.click();
  await expect(answers(page, 0)).not.toContainText("time's up"); expect(await page.evaluate(() => window.api.ledger.hasFocus())).toBe(false);
  if (how === "done") expect(await text(page)).toBe("✓ " + PLAN); if (how === "more") await expect.poll(async () => (await run(page))!.title).toBe("Write"); if (how === "later") { expect(await text(page)).toBe(PLAN); await expect(answers(page, 0)).toContainText("done?"); }
});
test("a held block waits, and Start starts it", async ({ page, isMobile }) => {
  await begin(page, 0, { settings: { startNext: "ask" } }); await pass(page, 1201); await expect(answers(page, 1)).toContainText("ready when you are"); await bandOn(page, 0); await pass(page, 120); await expect(answers(page, 1)).toContainText("waiting since");
  await button(page, 1, /^Start$/, !!isMobile).click(); await expect.poll(async () => { const r = (await run(page))!; return [r.held, r.title, r.phase]; }).toEqual([false, "Build", "running"]); await expect(page.locator(".band i")).toHaveCount(1);
});
test("a new number on a line that's asking keeps the question", async ({ page }) => {
  await begin(page, 0, { settings: { startNext: "ask" } }); await pass(page, 1201); await select(page, 10); await page.keyboard.press("Backspace"); await page.keyboard.type("5"); await expect.poll(() => text(page)).toMatch(/^Write - 25/); await page.waitForTimeout(1600); await expect(answers(page, 0)).toContainText("time's up");
});
// Core drops the question when the line is renamed: the run's log still has the old name. Reported to web-lead.
test.fixme("a new name on a line that's asking keeps the question", async ({ page }) => {
  await begin(page, 0, { settings: { startNext: "ask" } }); await pass(page, 1201); await select(page, 5); await page.keyboard.type("up"); await expect.poll(() => text(page)).toMatch(/^Writeup - 20/); await page.waitForTimeout(1600); await expect(answers(page, 0)).toContainText("time's up"); expect(await run(page)).toMatchObject({ held: true, title: "Build" });
});
test("pausing from the line stops the countdown", async ({ page, isMobile }) => {
  await begin(page); if (!isMobile) await line(page, 0).hover(); await button(page, 0, "Pause", !!isMobile).click(); await expect.poll(async () => (await run(page))!.phase).toBe("paused"); await expect(page.locator(".band")).toHaveClass(/paused/); const t = await page.locator("[data-clock]").textContent(); await page.waitForTimeout(1300); expect(await page.locator("[data-clock]").textContent()).toBe(t); await button(page, 0, "Resume", !!isMobile).click(); await expect.poll(async () => (await run(page))!.phase).toBe("running");
});
test("a project step counts its pomodoro and asks at its last", async ({ page, isMobile }) => {
  await begin(page, 0, {}, "Copy - 1\nBuild - 2", "project"); await pass(page, 1501); await expect(answers(page, 0)).toContainText("done?"); await button(page, 0, "✓ done", !!isMobile).click(); await expect.poll(() => text(page)).toBe("✓ Copy - 1\nBuild - 2");
});
test("an answer in words never runs into a long line's own", async ({ page, isMobile }) => {
  test.skip(!isMobile, "a desk has room"); const long = "Write the copy for the launch page and then read it"; await begin(page, 0, { settings: { startNext: "ask" } }, `${long} - 20\n${long} twice - 30`); await pass(page, 1201);
  for (const n of [0, 1]) { await expect(answers(page, n)).toBeVisible(); const words = await line(page, n).evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); const b = [...r.getClientRects()].filter((x) => x.width), top = Math.min(...b.map((x) => x.top)); return Math.max(...b.filter((x) => x.top < top + 8).map((x) => x.right)); }), left = await answers(page, n).evaluate((el) => Math.min(...[...el.querySelectorAll("span")].map((x) => x.getBoundingClientRect().left))); expect(words).toBeLessThanOrEqual(left); }
});
test("focus mode steps the other lines back", async ({ page }) => {
  await begin(page, 1); await page.evaluate(() => { window.api.core.dispatch({ do: "focusMode", on: true }); window.api.props({ focusMode: true }); }); await expect(page.locator(".cm-line.ln-quiet")).toHaveCount(3); await expect(line(page, 1)).not.toHaveClass(/ln-quiet/);
});
