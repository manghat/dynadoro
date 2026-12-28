// A finger on a wide screen: what the running line can do is under it, each part big enough to hit and none over the words.
import { expect, test, type Page } from "@playwright/test";
import { line, open, select, setup, shown, text } from "./editor-kit";
test.skip(({ hasTouch, isMobile }) => !hasTouch || !!isMobile, "a tablet");
const LONG = "Write the pitch for the people who will read it on a small screen today and then once more", BODY = `${LONG} - 45\nBuild - 30`;
const start = async (page: Page, kind: "plan" | "project" = "plan", settings = {}) => { const errors = await open(page); await setup(page, kind, kind === "plan" ? BODY : BODY.replace("45", "3").replace("30", "2"), { settings }); await page.evaluate(() => window.api.core.dispatch({ do: "start", docId: "d0", line: 0 })); await expect(page.locator(".tray button").first()).toBeVisible(); await page.waitForTimeout(300); return errors; };
/** What a finger really hits: how far each button answers from its middle, across and down. */
const hits = (page: Page, sel: string) => page.locator(sel).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, is = (a: number, b: number) => e.contains(document.elementFromPoint(a, b)); let w = 0, h = 0; for (let i = -60; i <= 60; i++) { if (is(x + i, y)) w++; if (is(x, y + i)) h++; } return { name: e.getAttribute("aria-label") ?? e.textContent, w, h }; }));
async function clear(page: Page) {
  const over = await page.evaluate(() => { const l = document.querySelector(".cm-line")!, a = document.querySelector('.ans[data-line="0"]')!.getBoundingClientRect(), r = document.createRange(); r.selectNodeContents(l); return [...r.getClientRects()].filter((b) => b.right > a.left && b.bottom > a.top + 4 && b.top < a.bottom - 4 && b.width).length; }); expect(over).toBe(0);
}
for (const kind of ["plan", "project"] as const) test(`${kind}: every control of a running line is at least 44 across and down, clear of the words`, async ({ page }) => {
  const errors = await start(page, kind); const all = await hits(page, ".tray button"); expect(all.length).toBeGreaterThanOrEqual(6); expect(all.filter((b) => b.w < 44 || b.h < 44)).toEqual([]);
  await expect(page.locator(".ans.now .rc-b")).toHaveCount(0); await clear(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tablet-${kind}.png`, clip: { x: 0, y: 80, width: 820, height: 320 } }); expect(errors).toEqual([]);
});
test("Pause, the question's answers and Start work from there", async ({ page }) => {
  await start(page, "plan", { startNext: "ask" }); await page.locator(".tray").getByRole("button", { name: "Pause" }).tap(); await expect.poll(() => page.evaluate(() => window.api.core.run()!.phase)).toBe("paused"); await page.locator(".tray").getByRole("button", { name: "Resume" }).tap();
  await page.evaluate(() => window.api.pass(45 * 60 + 1)); await expect(page.locator(".tray")).toHaveCount(2); const all = await hits(page, ".tray button"); expect(all.filter((b) => b.w < 44 || b.h < 44)).toEqual([]); await clear(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tablet-asking.png`, clip: { x: 0, y: 80, width: 820, height: 320 } });
  expect(await page.evaluate(() => window.api.ledger.focusAsk!())).toBe(true); await expect(page.locator(".tray :focus")).toContainText("done"); await page.locator(".tray").getByRole("button", { name: /done/ }).tap(); await expect.poll(() => text(page)).toBe("✓ " + BODY);
  await page.locator(".tray").getByRole("button", { name: /^Start/ }).tap(); await expect.poll(() => page.evaluate(() => window.api.core.run()!.title)).toBe("Build");
});
const ROWS = `${LONG} - 3\nBuild - 2\nMany - 8\nOver - 2\nReply - 15m\nDone - 2`, start0 = async (page: Page) => { const errors = await open(page); await setup(page, "project", ROWS.replace("Done", "✓ Done"), { doc: { progress: { build: 1, over: 3, done: 1 } } }); await page.waitForTimeout(300); return errors; };
test("play and the count are 44 across and a whole row down, and no two things share a spot", async ({ page }) => {
  await start0(page); expect((await hits(page, ".a-play, .a-more")).filter((b) => b.w < 44 || b.h < 36)).toEqual([]); expect(await page.locator(".a-more").count()).toBe(5); expect((await hits(page, ".dot")).filter((b) => b.w < 24 || b.h < 36)).toEqual([]);
  const bad = await page.evaluate(() => { const out: string[] = [], area = (e: Element) => { const r = e.getBoundingClientRect(), a = getComputedStyle(e, "::after"), n = (v: string) => (a.content === "none" ? 0 : parseFloat(v)); return { l: r.left + n(a.left), r: r.right - n(a.right), t: r.top + n(a.top), b: r.bottom - n(a.bottom) }; };
    const all = [...document.querySelectorAll(".ans :is(.dot, .a-play, .a-more)")].map((e) => ({ is: `${e.closest(".ans")!.getAttribute("data-line")} ${e.className}`, ...area(e) })), hit = (a: typeof all[0], b: { l: number; r: number; t: number; b: number }) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5;
    all.forEach((a, i) => all.slice(i + 1).forEach((b) => { if (hit(a, b)) out.push(`${a.is} / ${b.is}`); }));
    document.querySelectorAll(".cm-line").forEach((l) => { const r = document.createRange(); r.selectNodeContents(l); for (const q of r.getClientRects()) for (const a of all) if (hit(a, { l: q.left, r: q.right, t: q.top, b: q.bottom })) out.push(`${a.is} over words`); }); return out; });
  expect(bad).toEqual([]); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tablet-rows.png`, clip: { x: 0, y: 80, width: 820, height: 320 } });
});
test("a tap on the count opens what the line can do, dots and all, and a second closes it", async ({ page }) => {
  const errors = await start0(page), more = page.locator('.ans[data-line="1"] .a-more'), tray = page.locator(".tray"); await expect(more).toHaveAttribute("aria-expanded", "false"); await expect(more).toHaveAccessibleName(/1\/2.*What this line can do/);
  await more.tap(); await expect(tray).toHaveCount(1); await expect(more).toHaveAttribute("aria-expanded", "true"); await page.waitForTimeout(200); expect((await hits(page, ".tray button")).filter((b) => b.w < 44 || b.h < 44)).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tablet-open.png`, clip: { x: 0, y: 80, width: 820, height: 320 } });
  const done = () => page.evaluate(() => window.api.core.doc("d0")!.progress.build ?? 0); await tray.locator(".dot").nth(0).tap(); await expect.poll(done).toBe(0); await tray.locator(".dot").nth(0).tap(); await expect.poll(done).toBe(1);
  await more.tap(); await expect(tray).toHaveCount(0); await more.focus(); await page.keyboard.press("Enter"); await expect(tray).toHaveCount(1); await expect(more).toBeFocused(); await page.keyboard.press("Space"); await expect(tray).toHaveCount(0); expect(errors).toEqual([]);
});
test("a line that's due but not being asked about answers from the same place", async ({ page }) => {
  await start0(page); await page.locator('.ans[data-line="3"] .aq-q').tap(); await page.waitForTimeout(200); expect((await hits(page, ".tray button")).filter((b) => b.w < 44 || b.h < 44)).toEqual([]);
  await page.locator(".tray").getByRole("button", { name: "✓ done" }).tap(); await expect.poll(() => text(page)).toContain("✓ Over - 2");
});
test("writing at the end of the running line leaves the next one alone", async ({ page }) => {
  await start(page); const end = BODY.indexOf("\n"); await select(page, end); await page.keyboard.type("m"); await expect.poll(() => shown(page)).toBe(BODY.slice(0, end) + "m|" + BODY.slice(end)); await expect(line(page, 1)).toContainText("Build");
});
