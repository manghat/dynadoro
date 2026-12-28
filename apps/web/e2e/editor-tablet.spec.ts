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
test("a line that's due but not being asked about has answers a finger can hit", async ({ page }) => {
  await open(page); await setup(page, "project", "Copy - 1\nBuild - 2", { doc: { progress: { copy: 1 } } }); await expect(page.locator(".aq-b").first()).toBeVisible(); await page.waitForTimeout(300);
  const all = await hits(page, ".aq-b"); expect(all.length).toBeGreaterThan(0); expect(all.filter((b) => b.w < 44 || b.h < 44)).toEqual([]);
});
test("writing at the end of the running line leaves the next one alone", async ({ page }) => {
  await start(page); const end = BODY.indexOf("\n"); await select(page, end); await page.keyboard.type("m"); await expect.poll(() => shown(page)).toBe(BODY.slice(0, end) + "m|" + BODY.slice(end)); await expect(line(page, 1)).toContainText("Build");
});
