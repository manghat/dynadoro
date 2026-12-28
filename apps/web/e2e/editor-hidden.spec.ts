// A line that's hidden stays hidden while you edit across it, not even for a frame.
import { expect, test, type Page } from "@playwright/test";
import { open, press, setup, text, type Setup } from "./editor-kit";
test.skip(({ isMobile }) => !!isMobile, "keys belong to a desk");
const DONE: Setup = { settings: { hideDone: true } }, FIND: Setup = { props: { search: { q: "step", current: 0 } } };
const watch = (page: Page) => page.evaluate(() => { const w = window as never as { seen: string[] }; w.seen = []; const look = () => document.querySelectorAll(".cm-line:not(.lg-gone)").forEach((l) => { if (l.textContent!.includes("secret")) w.seen.push(l.textContent!); }); new MutationObserver(look).observe(document.querySelector(".cm-content")!, { childList: true, subtree: true, characterData: true }); });
const seen = (page: Page) => page.evaluate(() => (window as never as { seen: string[] }).seen);
const paste = (page: Page, t: string) => page.evaluate((t) => { const dt = new DataTransfer(); dt.setData("text/plain", t); document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); }, t);
const how: Record<string, (page: Page) => Promise<void>> = { typing: (p) => press(p, "type:z"), pasting: (p) => paste(p, "a\nstep b"), Backspace: (p) => press(p, "Backspace"), Enter: (p) => press(p, "Enter") };
for (const [where, o, hidden] of [["done and hidden", DONE, "✓ secret - 1"], ["left out by a search", FIND, "secret - 1"]] as const) for (const name of Object.keys(how)) test(`${name} over a selection across a line ${where}`, async ({ page }) => {
  const errors = await open(page); await setup(page, "project", `step o^ne - 1\n${hidden}\nstep t|wo - 1\nstep three - 1`, o); await watch(page); await how[name]!(page); await page.waitForTimeout(500);
  expect(await seen(page)).toEqual([]); expect(await text(page)).toContain(`\n${hidden}\n`); expect(errors).toEqual([]);
});
test("composing over a selection across a hidden line", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "needs tools only Chromium has"); const errors = await open(page); await setup(page, "project", "step o^ne - 1\n✓ secret - 1\nstep t|wo - 1\nstep three - 1", DONE); await watch(page); const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 }); await page.waitForTimeout(150); await cdp.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 }); await page.waitForTimeout(150); await cdp.send("Input.insertText", { text: "日本" }); await page.waitForTimeout(500);
  expect(await seen(page)).toEqual([]); const t = await text(page); expect(t).toContain("✓ secret - 1"); expect(t).toContain("日本"); expect(errors).toEqual([]);
});
for (const [what, from, to] of [["a heading", "Launch", "Launch it"], ["a hidden line", "✓ secret - 1", "✓ secret plan - 1"]] as const) test(`${what} renamed on another device brings nothing hidden back`, async ({ page }) => {
  const errors = await open(page); await setup(page, "project", "Launch\n\t✓ secret - 1\n\tstep o|ne - 1\nOther\n\tstep two - 1", DONE); await watch(page);
  await page.evaluate(([from, to]) => window.api.core.replace((s) => { const d = s.docs[0]; window.api.core.dispatch({ do: "text", docId: d.id, text: d.text.replace(from, to) }); }, "sync"), [from, to] as const);
  await page.waitForTimeout(300); expect(await text(page)).toContain(to); expect(await seen(page)).toEqual([]); expect(errors).toEqual([]);
});
