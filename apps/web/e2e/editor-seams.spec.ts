// Where the page meets the shell: going to a line elsewhere, up to a zoomed heading, and the timer's question from the
// keyboard (docs/PRODUCT.md, "Answering on the line"). Also the keys any text field has, and the example on an empty page.
import { expect, test, type Page } from "@playwright/test";
import { last, open, press, see, select, setup, shown, text } from "./editor-kit";
let errors: string[] = []; test.beforeEach(async ({ page }) => { errors = await open(page); }); test.afterEach(() => expect(errors).toEqual([]));
const PLAN = "Write - 20\nBuild - 30\nEmail - 10";
const focused = (page: Page) => page.evaluate(() => document.activeElement?.textContent ?? "");
const ask = (page: Page) => page.evaluate(() => window.api.ledger.focusAsk!());
async function asking(page: Page, body = PLAN) { await setup(page, "plan", body, { settings: { startNext: "ask" } }); await page.evaluate(() => window.api.core.dispatch({ do: "start", docId: "d0", line: 0 })); await page.evaluate(() => window.api.pass(1201)); }

test("focusAsk says no when nothing is asked", async ({ page }) => { await setup(page, "plan", PLAN + "|"); expect(await ask(page)).toBe(false); });
for (const [key, want] of [["y", "✓ " + PLAN.replace("Write - 20", "Write - 20|")], ["Escape", PLAN.replace("Write - 20", "Write - 20|")], ["+", PLAN.replace("Write - 20", "Write - 20|")]] as const) test(`the question from the keyboard: ${key}`, async ({ page }) => {
  await asking(page); await select(page, PLAN.length); expect(await ask(page)).toBe(true); await expect.poll(() => focused(page)).toContain("done");
  await page.keyboard.press(key); await expect.poll(() => shown(page)).toBe(want); expect(await page.evaluate(() => window.api.ledger.hasFocus())).toBe(true); expect(await page.evaluate(() => window.api.core.ask())).toBeNull();
  if (key === "+") await expect.poll(() => page.evaluate(() => window.api.core.run()!.title)).toBe("Write");
});
test("arrows go between the answers, and Enter gives the one you're on", async ({ page }) => {
  await asking(page); await ask(page); await expect.poll(() => focused(page)).toContain("done"); await page.keyboard.press("ArrowRight"); expect(await focused(page)).toContain("+10"); await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowLeft"); expect(await focused(page)).toContain("later");
  await page.keyboard.press("Enter"); await expect.poll(() => shown(page)).toBe(PLAN.replace("Write - 20", "Write - 20|")); expect(await page.evaluate(() => window.api.core.ask())).toBeNull();
});
test("a question out of view is brought into it, answers and all", async ({ page }) => {
  await asking(page, PLAN + "\nnote".repeat(300)); await page.evaluate(() => scrollTo(0, 1e6)); await expect.poll(() => page.evaluate(() => window.api.ledger.sees(0))).toBe(false);
  expect(await ask(page)).toBe(true); await expect.poll(() => focused(page)).toContain("done"); await expect(page.locator(":focus")).toBeInViewport({ ratio: 1 });
});
test("done from the keyboard with done lines hidden: the line stays a moment and isn't brought back", async ({ page }) => {
  await setup(page, "plan", PLAN, { settings: { startNext: "ask", hideDone: true } }); await page.evaluate(() => window.api.core.dispatch({ do: "start", docId: "d0", line: 0 })); await page.evaluate(() => window.api.pass(1201)); await ask(page); await expect.poll(() => focused(page)).toContain("done");
  await page.keyboard.press("y"); await expect.poll(() => text(page)).toBe("✓ " + PLAN); expect(await page.evaluate(() => window.api.core.state.settings.hideDone)).toBe(true);
});

test("a step's time in a plan opens that very line", async ({ page, isMobile }) => {
  await page.evaluate(() => window.api.load([{ kind: "project", name: "Launch", text: "Copy - 2\nBuild - 1" }, { kind: "plan", name: "Today", text: "9:00\n[[Launch › Build]] - 20\nCopy - 20\n[[Launch › Copy]] - 25\nCopy - 20" }]));
  const row = await page.evaluate(() => { const c = window.api.core, r = c.rows(c.doc("d0")!)[0]; return r?.parts.find((p) => p.k === "goto") as { docId: string; line: number } | undefined; });
  expect(row).toMatchObject({ docId: "d1", line: 3 }); await page.evaluate(() => { (window as never as { went: unknown[] }).went = []; window.api.props({ onGoTo: (...a: unknown[]) => { (window as never as { went: unknown[] }).went = a; } }); });
  if (isMobile) { await page.locator('.ans[data-line="0"] .s-tap').tap(); await page.locator(".tray .t-b").filter({ hasText: "Go to it" }).tap(); } else await page.locator(".a-goto").first().click();
  expect(await page.evaluate(() => (window as never as { went: unknown[] }).went)).toEqual([row!.docId, row!.line]); expect(await last(page, "link")).toBeNull();
});

test("up from the first row goes to the heading above, and nowhere else does", async ({ page, isMobile }) => {
  test.skip(!!isMobile, "keys belong to a desk"); await setup(page, "project", "Launch\n  " + "long words ".repeat(20).trim() + "\n  Build|", { doc: { zoom: "launch" } });
  await page.evaluate(() => { const w = window as never as { ups: number }; w.ups = 0; window.api.props({ onUp: () => { w.ups++; } }); }); const ups = () => page.evaluate(() => (window as never as { ups: number }).ups);
  await press(page, "ArrowUp"); expect(await ups()).toBe(0); await select(page, 9 + 200); await press(page, "ArrowUp"); expect(await ups()).toBe(0);
  await select(page, 12); await press(page, "Shift-ArrowUp"); expect(await ups()).toBe(0); await select(page, 12); await press(page, "ArrowUp"); expect(await ups()).toBe(1);
});

const DESK = "keys belong to a desk";
for (const [name, from, keys, to] of [
  ["Backspace takes a whole emoji", "ok 👩‍👩‍👧|", ["Backspace"], "ok |"], ["Backspace takes a heart and its colour", "ok ❤️|", ["Backspace"], "ok |"], ["Backspace takes a flag, not half of one", "🇮🇳🇫🇷|", ["Backspace"], "🇮🇳|"],
  ["Delete takes a whole emoji", "|👍🏽 ok", ["Delete"], "| ok"], ["Delete with a selection takes only that", "a^bc|d", ["Delete"], "a|d"], ["Shift Backspace", "abc|", ["Shift-Backspace"], "ab|"], ["Delete at the very end does nothing", "abc|", ["Delete"], "abc|"], ["Backspace at the very start does nothing", "|abc", ["Backspace"], "|abc"],
  ["a word back and forward", "one two three|", ["Alt-ArrowLeft", "Alt-ArrowLeft", "type:x", "Alt-ArrowRight", "type:y"], "one xtwoy| three"], ["selecting by word", "one two|", ["Shift-Alt-ArrowLeft", "Backspace"], "one |"], ["deleting a word", "one two|", ["Alt-Backspace"], "one |"], ["deleting the word ahead", "|one two", ["Alt-Delete"], "| two"],
  ["the page's start and end", "one\ntwo|\nthree", ["Meta-ArrowUp", "type:a", "Meta-ArrowDown", "type:b"], "aone\ntwo\nthreeb|"], ["everything", "one\ntwo|", ["Meta-a", "Backspace"], "|"], ["to the line's end", "on|e two\nthree", ["Meta-Delete"], "on|\nthree"],
  ["a Mac's Control keys", "abc|", ["Control-a", "Control-f", "Control-d", "Control-e", "Control-h"], "a|"], ["Control K and T", "ab|cd", ["Control-t", "Control-k"], "acb|"], ["Control N and P", "one|\ntwo", ["Control-n", "type:x", "Control-p", "type:y"], "oney|\ntwox"],
] as const) test(`text keys: ${name}`, async ({ page, isMobile }) => {
  test.skip(!!isMobile, DESK); test.skip(process.platform !== "darwin" && keys.some((k) => /Meta|Control|Alt/.test(k)), "a Mac's keys"); await setup(page, "project", from); for (const k of keys) await (k.startsWith("type:") ? page.keyboard.type(k.slice(5)) : page.keyboard.press(k.replaceAll("-", "+"))); await see(page, to);
});

for (const theme of ["light", "dark"]) test(`the example on an empty page reads as one, ${theme}`, async ({ page }) => {
  await page.evaluate((theme) => window.api.load([{ kind: "plan", name: "", text: "" }], { theme }), theme); await expect(page.locator(".lg-eg")).toHaveText(/like:$/); await expect(page.locator(".lg-ph > span").nth(1)).toHaveCSS("font-style", "italic");
  const ratio = await page.locator(".lg-ph").evaluate((e) => { const n = (s: string) => s.match(/[\d.]+/g)!.slice(0, 3).map(Number), lum = (c: number[]) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; }, a = lum(n(getComputedStyle(e).color)), b = lum(n(getComputedStyle(document.body).backgroundColor)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); });
  expect(ratio).toBeGreaterThan(4.5); await page.evaluate(() => window.api.ledger.focus()); await page.keyboard.type("Standup - 15"); await expect(page.locator(".lg-ph")).toHaveCount(0); expect(await text(page)).toBe("Standup - 15");
});

test.describe("in the real shell", () => {
  test.skip(({ isMobile }) => !!isMobile, DESK);
  test("up from a zoomed line's first row is its heading, and down comes back", async ({ page }) => {
    await page.goto("./"); const first = page.locator(".lg .cm-line:not(.lg-gone)").first(); await expect(first).toContainText("Read this page"); await first.click(); await page.keyboard.press("ControlOrMeta+."); const h = page.locator("[data-line-name]"); await expect(h).toHaveValue(/Read this page/);
    await page.locator(".lg .cm-line:not(.lg-gone)").first().click(); await page.keyboard.press("Home"); await page.keyboard.press("ArrowUp"); await expect(h).toBeFocused(); await page.keyboard.press("ArrowDown"); await expect(page.locator(".lg .cm-content")).toBeFocused();
  });
  test("the key for the question focuses it, Y answers, and the caret is back on the line", async ({ page }) => {
    await page.clock.install(); await page.goto("./"); await expect(page.locator(".lg .cm-line").first()).toContainText("Read this page"); await page.locator("button[title='Starts from the line the caret is on']").first().click(); await expect(page.locator("[data-clock]").first()).toBeVisible();
    await page.clock.runFor(125_000); await expect(page.locator(".aq.open, .tray[data-ask]")).toHaveCount(1); await page.keyboard.press("ControlOrMeta+t"); await expect.poll(async () => { await page.clock.runFor(100); return focused(page); }).toContain("done");
    await page.keyboard.press("y"); await page.clock.runFor(300); await expect(page.locator(".lg .cm-line").first()).toContainText("✓"); await expect(page.locator(".lg .cm-content")).toBeFocused();
  });
});
