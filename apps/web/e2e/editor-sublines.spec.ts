// Sublines (docs/PRODUCT.md "Sublines"): the same cases tests/editor.js asks of the Mac app, then the phone's way in.
import { expect, test, type Page } from "@playwright/test";
import { line, lines, open, press, see, setup, shown, text, type Setup } from "./editor-kit";

let page: Page, errors: string[] = [];
test.beforeAll(async ({ browser }, info) => { page = await browser.newPage({ ...info.project.use, baseURL: info.project.use.baseURL }); errors = await open(page); });
test.afterEach(() => { expect(errors.splice(0)).toEqual([]); });
test.afterAll(() => page?.close());
type Kind = "plan" | "project";
const desk = (name: string, kind: Kind, before: string, keys: string[], after: string, o: Setup & { also?: () => Promise<void> } = {}) =>
  test(name, async ({ isMobile }) => { test.skip(!!isMobile, "keys belong to a desk"); const { also, ...rest } = o; await setup(page, kind, before, rest); await press(page, ...keys); await see(page, after); await also?.(); });
const fold = { doc: { folded: { launch: true } } }, zoomed = { doc: { zoom: "launch" } }, SE = "Shift-Enter", WORD = process.platform === "darwin" ? "Alt-Backspace" : "Control-Backspace";
const zoomIs = (want: string | null) => async () => { expect(await page.evaluate(() => window.api.core.doc("d0")!.zoom)).toBe(want); };
const headed = async () => { expect(await page.evaluate(() => window.api.log.some((x) => x[0] === "up"))).toBe(true); };

desk("⇧↵ on an item makes a subline", "plan", "Co|py - 20\nNext - 5", [SE, "type:call Sam - 20"], "Copy - 20\n  //> call Sam - 20|\nNext - 5", { also: async () => { expect(await lines(page)).toEqual(["Copy - 20m", "call Sam - 20", "Next - 5m"].map((x) => x.replace(/m$/, ""))); } });
desk("⇧↵ goes to the subline there is", "plan", "Co|py - 20\n  //> one\n  //> two\nNext - 5", [SE], "Copy - 20\n  //> one\n  //> two|\nNext - 5");
desk("⇧↵ in a subline goes back to its item", "plan", "Copy - 20\n  //> o|ne\nNext - 5", [SE], "Copy - 20|\n  //> one\nNext - 5");
desk("⇧↵ on a nested item", "project", "A\n  B| - 1\n  C - 1", [SE, "type:x"], "A\n  B - 1\n    //> x|\n  C - 1");
desk("⇧↵ on a blank line is Enter", "plan", "A\n|", [SE], "A\n\n|");
desk("⇧↵ in a code block is Enter", "plan", "```\nab|\n```", [SE], "```\nab\n|\n```");
desk("⇧↵ on a folded item puts the subline above what is folded", "project", "Launch|\n  Copy - 2\nOther - 1", [SE, "type:x"], "Launch\n  //> x|\n  Copy - 2\nOther - 1", { ...fold, also: async () => { expect(await lines(page)).toEqual(["Launch", "x", "Other - 1"]); } });
desk("one undo takes back making a subline", "plan", "Copy| - 20", [SE, "Mod-z"], "Copy| - 20");
desk("Enter in a subline opens the next line", "plan", "Copy - 20\n  //> one|\nNext", ["Enter", "type:x"], "Copy - 20\n  //> one\nx|\nNext");
desk("Enter in the middle of a subline leaves its words alone", "plan", "Copy - 20\n  //> one| two\n  //> three\nNext", ["Enter", "type:x"], "Copy - 20\n  //> one two\n  //> three\nx|\nNext");
desk("Enter in a subline, one undo", "plan", "Copy - 20\n  //> on|e\nNext", ["Enter", "Mod-z"], "Copy - 20\n  //> on|e\nNext");
desk("Enter in a parent's subline makes its first child", "project", "Launch\n  //> a|\n  Copy - 2", ["Enter", "type:x"], "Launch\n  //> a\n  x|\n  Copy - 2");
desk("Enter in a folded item's subline opens a line after it", "project", "Launch\n  //> a|\n  Copy - 2\nOther", ["Enter", "type:x"], "Launch\n  //> a\n  Copy - 2\nx|\nOther", fold);
desk("Enter in the zoomed item's subline writes inside", "project", "Launch\n  //> a|\n  Copy - 2\nAfter", ["Enter", "type:x"], "Launch\n  //> a\n  x|\n  Copy - 2\nAfter", zoomed);
desk("Enter in the zoomed item's only subline writes inside", "project", "Launch\n  //> a|\nAfter", ["Enter", "type:x"], "Launch\n  //> a\n  x|\nAfter", zoomed);
desk("Enter on an empty last subline opens the next line", "plan", "Copy - 20\n  //> one\n  //> |\nNext", ["Enter"], "Copy - 20\n  //> one\n|\nNext");
desk("and one undo takes that back", "plan", "Copy - 20\n  //> one\n  //> |\nNext", ["Enter", "Mod-z"], "Copy - 20\n  //> one\n  //> |\nNext");
desk("on a parent, its first child", "project", "Launch\n  //> |\n  Copy - 2", ["Enter", "type:x"], "Launch\n  x|\n  Copy - 2");
desk("on a folded parent, a line after it", "project", "Launch\n  //> |\n  Copy - 2\nOther", ["Enter", "type:x"], "Launch\n  Copy - 2\nx|\nOther", fold);
desk("on a list item, the next one", "plan", "- Copy\n  //> |", ["Enter", "type:x"], "- Copy\n- x|");
desk("Enter at the end of an item goes after its sublines", "plan", "Copy - 20|\n  //> one\n  //> two\nNext", ["Enter", "type:x"], "Copy - 20\n  //> one\n  //> two\nx|\nNext");
desk("Enter at the end of a parent: first child, after the subline", "project", "Launch|\n  //> one\n  Copy - 2", ["Enter", "type:x"], "Launch\n  //> one\n  x|\n  Copy - 2");
desk("Enter on a folded parent with a subline", "project", "Launch|\n  //> one\n  Copy - 2\nOther", ["Enter", "type:x"], "Launch\n  //> one\n  Copy - 2\nx|\nOther", fold);
desk("Backspace in an empty subline removes it", "plan", "Copy - 20\n  //> |\nNext", ["Backspace"], "Copy - 20|\nNext");
desk("on a folded item too", "project", "Launch\n  //> |\n  Copy - 2", ["Backspace"], "Launch|\n  Copy - 2", fold);
desk("Backspace at the start of a subline never joins it to the item", "plan", "Copy - 20\n  //> |one", ["Backspace"], "Copy - 20|\n  //> one");
desk("Backspace joins two sublines", "plan", "Copy - 20\n  //> one\n  //> |two", ["Backspace"], "Copy - 20\n  //> one|two");
desk("Backspace at the start of the next item leaves the subline alone", "plan", "Copy - 20\n  //> one\n|Next", ["Backspace"], "Copy - 20\n  //> one|\nNext");
desk("deleting a word at the start of a subline", "plan", "Copy - 20\n  //> |one", [WORD], "Copy - 20|\n  //> one");
desk("Delete at the end of an item leaves its subline alone", "plan", "Copy - 20|\n  //> one", ["Delete"], "Copy - 20|\n  //> one");
desk("Delete at the end of an item removes an empty subline", "plan", "Copy - 20|\n  //> \nNext", ["Delete"], "Copy - 20|\nNext");
desk("Delete in an empty subline removes it", "plan", "Copy - 20\n  //> |\nNext", ["Delete"], "Copy - 20\n|Next");
desk("Tab in a subline indents its item", "plan", "A\nB - 5\n  //> o|ne", ["Tab"], "A\n  B - 5\n    //> o|ne");
desk("Shift Tab too", "plan", "A\n  B - 5\n    //> o|ne", ["Shift-Tab"], "A\nB - 5\n  //> o|ne");
desk("moving down from a subline moves the item", "plan", "A - 5\n  //> o|ne\nB - 5\n  //> b", ["Alt-Shift-ArrowDown"], "B - 5\n  //> b\nA - 5\n  //> o|ne");
desk("checking from a subline checks the item", "plan", "A - 5\n  //> o|ne", ["Mod-Shift-Enter"], "✓ A - 5\n  //> o|ne");
desk("Home goes to where the words start", "plan", "A - 5\n  //> one|", ["Home"], "A - 5\n  //> |one");
desk("left from there goes to the item", "plan", "A - 5\n  //> |one", ["ArrowLeft"], "A - 5|\n  //> one");
desk("right from the item goes past the mark", "plan", "A - 5|\n  //> one", ["ArrowRight"], "A - 5\n  //> |one");
desk("zooming from a subline opens its item, the subline under the heading", "project", "Launch\n  //> o|ne\n  Copy - 2", ["Mod-."], "Launch\n  //> one|\n  Copy - 2", { also: async () => { await zoomIs("launch")(); expect(await lines(page)).toEqual(["one", "Copy - 2"]); } });
desk("Tab in the zoomed item's subline does nothing", "project", "X\nLaunch\n  //> o|ne\n  Copy - 2", ["Tab"], "X\nLaunch\n  //> o|ne\n  Copy - 2", zoomed);
desk("Backspace in the zoomed item's empty subline removes it and goes to the heading", "project", "Launch\n  //> |\n  Copy - 2", ["Backspace"], "Launch\n  Copy - 2", { ...zoomed, also: headed });
desk("Enter on the zoomed item's empty subline writes the first line inside", "project", "Launch\n  //> |\nAfter", ["Enter", "type:Copy"], "Launch\n  Copy|\nAfter", zoomed);
desk("Enter after a zoomed item's sublines stays in the branch", "project", "Launch\n  Copy - 2\n    //> |\nAfter", ["Enter", "type:x"], "Launch\n  Copy - 2\n  x|\nAfter", zoomed);
desk("typing in a subline", "plan", "A - 5\n  //> |\nB", ["type:one - 20 #x"], "A - 5\n  //> one - 20 #x|\nB");

const paste = (t: string) => page.evaluate((t) => { const d = new DataTransfer(); d.setData("text/plain", t); document.querySelector(".cm-content")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); }, t);
test("pasting lines into a subline keeps them in it", async () => { await setup(page, "plan", "A - 5\n  //> x|\nB"); await paste("one\n- two - 20\n\nthree"); await see(page, "A - 5\n  //> xone\n  //> - two - 20\n  //> three|\nB"); });
test("pasting an item with its subline", async () => { await setup(page, "plan", "A - 5\n|"); await paste("B - 5\n  //> note"); await see(page, "A - 5\nB - 5\n  //> note|"); });
test("copying an item takes its subline along", async () => {
  await setup(page, "plan", "^A - 5\n  //> one|\nB");
  expect(await page.evaluate(() => { const d = new DataTransfer(); document.querySelector(".cm-content")!.dispatchEvent(new ClipboardEvent("copy", { clipboardData: d, bubbles: true, cancelable: true })); return d.getData("text/plain"); })).toBe("A - 5\n  //> one");
});
test("the mark is never drawn, and a subline has no bullet and no answer", async () => {
  await setup(page, "project", "A\n  B - 1\n    //> **o|ne** - 20 #x\n  C - 1");
  await expect.poll(async () => (await lines(page))[2]).toBe("**one** - 20 #x"); // the caret is in the bold words, so their own marks show
  await expect(line(page, 2)).toHaveClass(/ln-sub/); await expect(line(page, 2).locator(".md-b")).toHaveCount(1); await expect(line(page, 2).locator(".hl-tag")).toHaveCount(1);
  await expect(page.locator('.lg-gut [aria-label^="Open one"]')).toHaveCount(0);
  const x = (n: number) => line(page, n).evaluate((e) => { const r = document.createRange(), w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let t: Node | null; while ((t = w.nextNode())) if (t.textContent!.trim()) { r.selectNodeContents(t); return r.getBoundingClientRect().left; } return -1; });
  expect(Math.abs((await x(1)) - (await x(2)))).toBeLessThan(2.5);
});
test("a //> that isn't a subline looks as it did", async () => {
  await setup(page, "plan", "```\n//> x\n  //> y\n```\n//> left\n\n  //> after a blank\nA|");
  expect((await lines(page)).filter((x) => x.includes("//>"))).toEqual(["//> x", "//> y", "//> left", "//> after a blank"]); await expect(page.locator(".ln-sub")).toHaveCount(0);
});
test("hiding done takes the subline with its item", async () => { await setup(page, "plan", "✓ A - 5\n  //> one\nB| - 5", { settings: { hideDone: true } }); expect(await lines(page)).toEqual(["B - 5"]); });
test("a search brings an item's subline, and finds words in one", async () => {
  await setup(page, "plan", "A - 5\n  //> one\nB - 5", { props: { search: { q: "one", current: 1 } } }); expect(await lines(page)).toEqual(["A - 5", "one"]); await expect(page.locator(".lg-hit")).toHaveText(["one"]);
  await setup(page, "plan", "Alpha - 5\n  //> one\nB - 5", { props: { search: { q: "alpha", current: 0 } } }); expect(await lines(page)).toEqual(["Alpha - 5", "one"]);
});
test("the key row's way in, and back", async ({ isMobile }) => {
  test.skip(!isMobile, "the key row is a phone's");
  await setup(page, "plan", "Co|py - 20\nNext - 5"); const key = page.getByRole("button", { name: "Subline" });
  await key.tap(); expect(await shown(page)).toBe("Copy - 20\n  //> |\nNext - 5"); await page.keyboard.type("call Sam"); await see(page, "Copy - 20\n  //> call Sam|\nNext - 5");
  await key.tap(); await see(page, "Copy - 20|\n  //> call Sam\nNext - 5"); expect(await text(page)).toBe("Copy - 20\n  //> call Sam\nNext - 5");
});
