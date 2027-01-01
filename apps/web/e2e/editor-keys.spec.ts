// Every case in tests/editor.js, which checks docs/OUTLINE.md "Interactions" in the shipped app, asked of the new page.
import { expect, test, type Page } from "@playwright/test";
import { line, lines, open, press, see, setup, text, type Setup } from "./editor-kit";

test.skip(({ isMobile }) => !!isMobile, "keys belong to a desk");
let page: Page, errors: string[] = [];
test.beforeAll(async ({ browser }, info) => { page = await browser.newPage({ baseURL: info.project.use.baseURL, viewport: info.project.use.viewport }); errors = await open(page); });
test.afterEach(() => { expect(errors.splice(0)).toEqual([]); });
test.afterAll(() => page?.close());
const check = (name: string, kind: "plan" | "project", before: string, keys: string[], after: string, o: Setup & { also?: () => Promise<void> } = {}) =>
  test(name, async () => { const { also, ...rest } = o; await setup(page, kind, before, rest); await press(page, ...keys); await see(page, after); await also?.(); });
const shows = (n: number) => async () => { await expect(page.locator(".lg .cm-line:not(.lg-gone)")).toHaveCount(n); };
const LEFT = process.platform === "darwin" ? "Meta-ArrowLeft" : "Home", SLEFT = process.platform === "darwin" ? "Meta-Shift-ArrowLeft" : "Shift-Home";

check("typing inserts at the caret", "project", "Launch - 2\n  Wri|te copy", ["type:xy"], "Launch - 2\n  Wrixy|te copy");
check("Enter mid-line splits and keeps the depth", "project", "Launch\n  Write| copy - 2", ["Enter"], "Launch\n  Write\n  |copy - 2");
check("Enter at the very start opens a line above", "project", "Launch\n  |Copy - 2", ["Enter"], "Launch\n  \n  |Copy - 2");
check("Enter at the end of an open parent makes its first child", "project", "Launch|\n  Copy - 2", ["Enter"], "Launch\n  |\n  Copy - 2");
check("Enter on an empty indented line steps it out", "project", "Launch\n  Copy - 2\n  |", ["Enter"], "Launch\n  Copy - 2\n|");
check("Backspace at the start of an indented line joins the line above", "project", "A\n  |B", ["Backspace"], "A|B");
check("Backspace at the left edge joins the line above", "project", "A\n|B", ["Backspace"], "A|B");
check("Backspace on an empty line removes it", "project", "One - 1\n  two\n  |\nThree - 1", ["Backspace"], "One - 1\n  two|\nThree - 1");
check("Backspace inside the text deletes one character", "project", "Wri|te", ["Backspace"], "Wr|te");
check("Delete at the end of a line joins the next", "project", "A|\n  b", ["Delete"], "A|b");
check("Backspace with a selection across lines deletes it", "project", "Al^pha\nBe|ta", ["Backspace"], "Al|ta");
check("to the start of the line stops where the text starts", "project", "A\n    deep no|te", [LEFT], "A\n    |deep note");
check("on a checked line it goes after the ✓", "project", "✓ Outli|ne - 2", [LEFT], "✓ |Outline - 2");
check("and then before it", "project", "✓ Outli|ne - 2", [LEFT, LEFT], "|✓ Outline - 2");
check("Home does the same", "project", "A\n  b|c", ["Home"], "A\n  |bc");
check("with Shift it selects", "project", "A\n  bc|d", [SLEFT], "A\n  |bc^d");
check("Tab after a name types a dash", "project", "Research|", ["Tab"], "Research - |");
check("Tab again straight away indents instead", "project", "A - 1\nResearch|", ["Tab", "Tab"], "A - 1\n  Research|");
check("Alt Tab always indents", "project", "A - 1\nRese|arch", ["Alt-Tab"], "A - 1\n  Rese|arch");
check("Shift Tab outdents the line and its children", "project", "A\n  B|\n    c - 1", ["Shift-Tab"], "A\nB|\n  c - 1");
check("Tab on a selection indents every line", "project", "A - 1\nB^ - 1\nC| - 1", ["Alt-Tab"], "A - 1\n  B^ - 1\n  C| - 1");
check("moving a line down takes its children and keeps the caret", "project", "A|a - 1\n  x\nB - 1", ["Alt-Shift-ArrowDown"], "B - 1\nA|a - 1\n  x");
check("and up", "project", "B - 1\nA|a - 1\n  x", ["Alt-Shift-ArrowUp"], "A|a - 1\n  x\nB - 1");
check("Mod Shift Enter checks a line off", "project", "Wri|te - 2", ["Mod-Shift-Enter"], "✓ Wri|te - 2");
check("and unchecks it", "project", "✓ Wri|te - 2", ["Mod-Shift-Enter"], "Wri|te - 2");
test("zooming in and up a level comes back to the line you were in", async () => {
  await setup(page, "project", "Launch|\n  Copy - 2"); await press(page, "Mod-."); expect(await page.evaluate(() => window.api.core.doc("d0")!.zoom)).toBe("launch");
  await press(page, "Mod-Shift-."); await see(page, "Launch|\n  Copy - 2"); expect(await page.evaluate(() => window.api.core.doc("d0")!.zoom)).toBeNull();
});
check("undo takes back a run of typing in one step", "project", "Wri|te", ["type:abc", "Mod-z"], "Wri|te");
check("undo after indent then outdent takes back only the outdent", "project", "A - 1\nB| - 1", ["Alt-Tab", "Shift-Tab", "Mod-z"], "A - 1\n  B| - 1");
check("redo", "project", "A - 1\nB| - 1", ["Alt-Tab", "Mod-z", "Mod-Shift-z"], "A - 1\n  B| - 1");
check("undo takes back Enter", "project", "Wri|te", ["Enter", "Mod-z"], "Wri|te");
check("undo takes back a check", "project", "A - 1\nWri|te - 2", ["Mod-Shift-Enter", "Mod-z"], "A - 1\nWri|te - 2");
check("typing on a folded parent keeps its hidden children", "project", "Launch|\n  Copy - 2\nOther - 1", ["type:!"], "Launch!|\n  Copy - 2\nOther - 1", { doc: { folded: { launch: true } } });
check("joining onto a folded parent keeps its children under it", "project", "Launch\n  Copy - 2\n|now", ["Backspace"], "Launch|now\n  Copy - 2", { doc: { folded: { launch: true } } });
check("editing a zoomed branch keeps the page around it", "project", "Before - 1\nLaunch\n  Co|py - 2\nAfter - 1", ["type:x"], "Before - 1\nLaunch\n  Cox|py - 2\nAfter - 1", { doc: { zoom: "launch" } });
const hide = { settings: { hideDone: true } };
// What's outside the branch isn't folded under its last line, so a new line doesn't go past it (it used to land at the end of the page).
check("Enter on a zoomed branch's last line stays in the branch", "project", "Before - 1\nLaunch\n  Copy - 2|\nAfter - 1\n\nLast - 1", ["Enter", "type:new"], "Before - 1\nLaunch\n  Copy - 2\n  new|\nAfter - 1\n\nLast - 1", { doc: { zoom: "launch" } });
check("Enter on a zoomed branch's folded last line goes after its fold and no further", "project", "Launch\n  Copy|\n    a - 1\nAfter - 1\nLast - 1", ["Enter", "type:new"], "Launch\n  Copy\n    a - 1\n  new|\nAfter - 1\nLast - 1", { doc: { zoom: "launch", folded: { "launch › copy": true } } });
check("Enter before a zoomed branch's hidden done lines stays in the branch", "project", "Launch\n  Copy - 1|\n  ✓ a - 1\nAfter - 1", ["Enter", "type:new"], "Launch\n  Copy - 1\n  ✓ a - 1\n  new|\nAfter - 1", { ...hide, doc: { zoom: "launch" } });
check("hide done leaves checked lines out", "project", "A - 1|\n✓ B - 1\n  note\nC - 1", [], "A - 1|\n✓ B - 1\n  note\nC - 1", { ...hide, also: shows(2) });
check("typing above a hidden done line keeps it", "project", "A - 1|\n✓ B - 1\nC - 1", ["type:x"], "A - 1x|\n✓ B - 1\nC - 1", { ...hide, also: shows(2) });
check("Enter above a hidden done line goes after it", "project", "A - 1|\n✓ B - 1\nC - 1", ["Enter", "type:n"], "A - 1\n✓ B - 1\nn|\nC - 1", { ...hide, also: shows(3) });
check("Enter on a parent whose steps are all hidden makes a step", "project", "Launch - 3|\n  ✓ Copy - 1\nOther - 1", ["Enter", "type:n"], "Launch - 3\n  ✓ Copy - 1\n  n|\nOther - 1", hide);
check("a done first line in a zoom stays put when you type", "project", "Launch\n  ✓ a - 1\n  b| - 1\nAfter - 1", ["type:x"], "Launch\n  ✓ a - 1\n  bx| - 1\nAfter - 1", { ...hide, doc: { zoom: "launch" }, also: shows(1) });
check("a page where everything is done shows everything", "project", "✓ A - 1|\n✓ B - 1", [], "✓ A - 1|\n✓ B - 1", { ...hide, also: shows(2) });
// On a clock of the test's own: the line stays 1.8 s, and a slow machine could take longer than that to look.
test("a line just checked off stays a moment, then goes", async () => {
  await page.clock.install(); await setup(page, "project", "A - 1\nB| - 1\nC - 1", hide); await shows(3)();
  await page.clock.pauseAt(Date.now() + 60_000);
  await press(page, "Mod-Shift-Enter"); await page.clock.runFor(1500); await see(page, "A - 1\n✓ B| - 1\nC - 1"); await shows(3)();
  await page.clock.runFor(3000); await shows(2)();
  await page.clock.resume();
});
const clip = (type: "copy" | "cut" | "paste", put?: string) => page.evaluate(([type, put]) => { const dt = new DataTransfer(); if (put != null) dt.setData("text/plain", put); document.activeElement!.dispatchEvent(new ClipboardEvent(type, { clipboardData: dt, bubbles: true, cancelable: true })); return dt.getData("text/plain"); }, [type, put] as const);
test("copy gives the page's own indentation", async () => { await setup(page, "project", "^A\n  b\n    c|"); expect(await clip("copy")).toBe("A\n  b\n    c"); });
test("copy leaves out what's hidden", async () => { await setup(page, "project", "^A\n  b\nC|", { doc: { folded: { a: true } } }); expect(await clip("copy")).toBe("A\nC"); });
test("paste keeps pasted indentation as structure", async () => { await setup(page, "project", "A\n|"); await clip("paste", "  b\n    c"); await see(page, "A\n  b\n    c|"); });
test("a bare number copied from a project is pomodoros in a plan", async () => { await setup(page, "project", "^Copy - 2|"); await clip("copy"); await setup(page, "plan", "|"); await clip("paste", "Copy - 2"); await see(page, "Copy - 2p|"); });
test("links show as their label until the caret is in them", async () => {
  await setup(page, "project", "Read [[Launch]] first|"); await expect.poll(() => lines(page)).toEqual(["Read Launch first"]);
  await setup(page, "project", "Read [[Lau|nch]] first"); await expect.poll(() => lines(page)).toEqual(["Read [[Launch]] first"]);
  await setup(page, "project", "See [docs](https://example.com) now|"); await expect.poll(() => lines(page)).toEqual(["See docs now"]);
});
/** Presses the number on a line, moves by `dy` in small steps and lets go once it's still. */
async function drag(n: number, dy: number, hold = false) {
  const b = (await line(page, n).locator(".hl-num").boundingBox())!, x = b.x + 3, y = b.y + b.height / 2; await page.mouse.move(x, y); await page.mouse.down();
  if (dy) await page.mouse.move(x, y + dy, { steps: Math.ceil(Math.abs(dy) / 6) }); await page.waitForTimeout(100);
  if (!hold) { await page.mouse.up(); await expect(page.locator(".lg-dial")).toHaveCount(0); }
}
const dial = (name: string, kind: "plan" | "project", before: string, act: () => Promise<void>, after: string) => test(name, async () => { await setup(page, kind, before); await act(); await expect.poll(() => text(page)).toBe(after); });
dial("dragging a number up turns it in fives", "plan", "Email - 20|\nBuild - 30", () => drag(0, -54), "Email - 35\nBuild - 30");
dial("dragging it down stops at one minute", "plan", "Email - 10|", () => drag(0, 400), "Email - 1");
dial("one undo puts the whole drag back", "plan", "Email - 20\nBuild - 30|", async () => { await drag(1, -72); expect(await text(page)).not.toContain("30"); await press(page, "Mod-z"); }, "Email - 20\nBuild - 30");
dial("Escape during a drag puts the number back", "plan", "Email - 20|", async () => { await drag(0, -72, true); await press(page, "Escape"); await expect(page.locator(".lg-dial")).toHaveCount(0); await page.mouse.up(); }, "Email - 20");
dial("a drag keeps the undo steps from before it", "plan", "Email - 20|", async () => { await press(page, "type:5", "Mod-z"); await drag(0, -36); await press(page, "Mod-z"); }, "Email - 20");
dial("a click on a number only places the caret", "plan", "Email - 20|", () => drag(0, 0), "Email - 20");
dial("a project number turns in whole pomodoros", "project", "Copy - 2|", () => drag(0, -36), "Copy - 4");
const fences = () => page.locator(".lg .md-fence").evaluateAll((els) => els.filter((x) => getComputedStyle(x).color !== "rgba(0, 0, 0, 0)").length);
test("code fences show only with the caret in their block", async () => {
  await setup(page, "project", "a|\n```\nx\n```\n```two words\ny\n```"); await expect.poll(fences).toBe(0);
  await setup(page, "project", "a\n```\nx|\n```\n```two words\ny\n```"); await expect.poll(fences).toBe(2);
});
test("a wrapped line hangs under its own text", async () => {
  await setup(page, "project", "Parent\n    " + "a long note that goes on and on ".repeat(8) + "|");
  const rows = await line(page, 1).evaluate((el) => { const r = document.createRange(); const t = [...el.querySelectorAll("*")].flatMap((x) => [...x.childNodes]).filter((n) => n.nodeType === 3 && n.textContent!.trim()); const left = new Map<number, number>(); for (const n of t) { r.selectNodeContents(n); for (const b of r.getClientRects()) { const y = Math.round(b.top); left.set(y, Math.min(left.get(y) ?? 1e9, Math.round(b.left))); } } return [...left.values()]; });
  expect(rows.length).toBeGreaterThan(1); expect(Math.max(...rows) - Math.min(...rows)).toBeLessThanOrEqual(1);
});
