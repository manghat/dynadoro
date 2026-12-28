// Another device, the shell and the clock, all at work on a page someone is writing on.
import { expect, test, type Page } from "@playwright/test";
import { last, line, lines, open, press, see, select, setup, text } from "./editor-kit";
test.skip(({ isMobile }) => !!isMobile, "one size is enough: the phone has its own"); 
let errors: string[] = []; test.beforeEach(async ({ page }) => { errors = await open(page); }); test.afterEach(() => expect(errors).toEqual([]));
const arrive = (page: Page, from: string, to: string) => page.evaluate(([from, to]) => window.api.core.replace((s) => { const d = s.docs[0]; if (!d.text.includes(from)) throw new Error("not there: " + from); d.text = d.text.replace(from, to); }, "sync"), [from, to]);

test("an edit that arrives while you type leaves you on your line", async ({ page }) => {
  await setup(page, "project", "A - 1\nWri|te\nC - 1"); await press(page, "type:x"); await arrive(page, "A - 1", "New - 2\nA - 3"); await see(page, "New - 2\nA - 3\nWrix|te\nC - 1");
  await press(page, "type:y"); await arrive(page, "C - 1", "C - 4"); await see(page, "New - 2\nA - 3\nWrixy|te\nC - 4");
});
test("an edit that arrives leaves what you selected selected, so typing still replaces it", async ({ page }) => {
  await setup(page, "project", "^Write - 20\nEmail - 10\nWalk - 5|\nLast - 1"); await arrive(page, "Last - 1", "Last - 1\nFrom elsewhere - 5"); await see(page, "^Write - 20\nEmail - 10\nWalk - 5|\nLast - 1\nFrom elsewhere - 5");
  await arrive(page, "Write - 20", "Above - 1\nWrite - 20"); await see(page, "Above - 1\n^Write - 20\nEmail - 10\nWalk - 5|\nLast - 1\nFrom elsewhere - 5");
  await press(page, "type:Only this - 5"); await see(page, "Above - 1\nOnly this - 5|\nLast - 1\nFrom elsewhere - 5");
});
test("everything selected, and an edit arrives inside it: typing still replaces it", async ({ page }) => {
  await setup(page, "project", "^Write - 20\nEmail - 10\nWalk - 5|"); await arrive(page, "Email - 10", "Email - 15"); await see(page, "^Write - 20\nEmail - 15\nWalk - 5|");
  await press(page, "type:Only this - 5"); await see(page, "Only this - 5|");
});
test("undo takes back your own typing, not what arrived", async ({ page }) => {
  await setup(page, "project", "A - 1\nWri|te"); await press(page, "type:x"); await arrive(page, "A - 1", "A - 9"); await press(page, "Mod-z"); await see(page, "A - 9\nWri|te");
});
test("two hands at once: every key and every arrival survives", async ({ page }) => {
  await setup(page, "project", "top\nmine |\nend"); const words = "the quick brown fox jumps over the lazy dog";
  const other = page.evaluate(async () => { for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 25)); window.api.core.replace((s) => { s.docs[0].text = s.docs[0].text.replace("top", `line ${i}\ntop`); }, "sync"); } });
  await page.keyboard.type(words, { delay: 12 }); await other; await see(page, [...Array(20).keys()].map((i) => `line ${i}`).join("\n") + `\ntop\nmine ${words}|\nend`);
});
test("nothing changes under a word being composed; it arrives when the word is done", async ({ page, browserName }) => { test.skip(browserName !== "chromium", "needs tools only Chromium has");
  await setup(page, "project", "A - 1\nsay |"); const cdp = await page.context().newCDPSession(page); await page.waitForTimeout(50);
  await cdp.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 }); await arrive(page, "A - 1", "B - 2"); await page.waitForTimeout(120);
  expect(await lines(page)).toEqual(["A - 1 p", "say にほ"].map((x) => x.replace(" p", ""))); await cdp.send("Input.imeSetComposition", { text: "日本", selectionStart: 2, selectionEnd: 2 }); await cdp.send("Input.insertText", { text: "日本" });
  await see(page, "B - 2\nsay 日本|");
});
test("a search shows matches and what they sit under, and lights the current one", async ({ page }) => {
  await setup(page, "project", "Launch\n  Copy - 2\n  Build - 1\nOther - 1|", { props: { search: { q: "copy", current: 1 } } }); expect(await lines(page)).toEqual(["Launch", "Copy - 2"]);
  await expect(page.locator(".lg-hit.cur")).toHaveText("Copy"); await page.evaluate(() => window.api.props({ search: null })); await expect(page.locator(".lg .cm-line")).toHaveCount(4);
});
test("a tag steps the other lines back", async ({ page }) => { await setup(page, "project", "A #work\nB\nC #home|", { props: { tag: "work" } }); await expect(page.locator(".cm-line.ln-quiet")).toHaveCount(2); await expect(line(page, 0)).not.toHaveClass(/ln-quiet/); });
test("going to a line opens what hides it and scrolls it clear of the bars", async ({ page }) => {
  await setup(page, "project", "|Top\nFold\n  inside\n" + "x\n".repeat(80) + "end", { doc: { folded: { fold: true } } }); await page.evaluate(() => window.api.ledger.focusLine(2, { glow: true })); await expect(page.locator(".band.glow")).toHaveCount(1); await see(page, "Top\nFold\n  inside|\n" + "x\n".repeat(80) + "end");
  await page.evaluate(() => window.api.ledger.reveal(83)); await expect.poll(() => page.evaluate(() => [window.api.ledger.sees(83), window.api.ledger.sees(0)])).toEqual([true, false]);
});
test("only a caret you put there says where to start", async ({ page }) => {
  await setup(page, "plan", "A - 5\nB - 5"); const at = () => page.evaluate(() => window.api.ledger.caretLine()); await page.evaluate(() => window.api.ledger.focus("end")); expect(await at()).toBeNull();
  await line(page, 0).click(); expect(await at()).toBe(0); expect(await page.evaluate(() => window.api.ledger.hasFocus())).toBe(true);
});
test("what the shell owns is asked for", async ({ page }) => {
  await setup(page, "project", "See [[Nowhere]] and #work - 1\n|"); await line(page, 0).locator(".hl-wiki").click(); await expect.poll(() => last(page, "link")).toEqual(["Nowhere"]);
  await line(page, 0).locator(".hl-tag").click({ modifiers: ["ControlOrMeta"] }); await expect.poll(() => last(page, "tag")).toEqual(["work"]);
});
test("[[ and # offer what they could finish as", async ({ page }) => {
  await setup(page, "project", "Copy - 1\nSee |"); await press(page, "type:[[Co"); await expect(page.locator(".lg-ac")).toBeVisible(); await press(page, "Enter"); await see(page, "Copy - 1\nSee [[Copy]]|"); await press(page, "type: [[Co", "Escape"); await expect(page.locator(".lg-ac")).toHaveCount(0);
});
test("dragging a bullet moves the line and everything under it", async ({ page }) => {
  await setup(page, "project", "A - 1\n  a1 - 1\nB - 1\n  b1 - 1\nC - 1|"); const a = (await line(page, 0).boundingBox())!, c = (await line(page, 4).boundingBox())!; await page.mouse.move(a.x + 40, a.y + 10);
  const g = (await page.locator('.lg-bul[data-grip="0"]').boundingBox())!; await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await page.mouse.down(); await page.mouse.move(g.x + g.width / 2, c.y + c.height + 4, { steps: 12 }); await expect(page.locator(".lg-drop.on")).toHaveCount(1); await page.mouse.up();
  await expect.poll(() => text(page)).toBe("B - 1\n  b1 - 1\nC - 1\nA - 1\n  a1 - 1"); await press(page, "Mod-z"); await expect.poll(() => text(page)).toBe("A - 1\n  a1 - 1\nB - 1\n  b1 - 1\nC - 1");
});
test("a screen reader hears the line, then its answer", async ({ page }) => {
  await setup(page, "project", "Copy - 2\nBuild - 1|", { doc: { progress: { copy: 1 } } }); await expect(page.getByRole("textbox", { name: "Page" })).toBeVisible(); await expect(page.getByRole("group", { name: /^Copy: 1 of 2 pomodoros/ })).toHaveCount(1);
  await select(page, 2); await expect(page.locator(".lg [role=status]")).toContainText("1 of 2 pomodoros"); await expect(page.getByRole("button", { name: "Pomodoro 2", exact: true })).toHaveCount(1);
});
test("a key costs less than a frame on a page of 500 lines", async ({ page, browserName }) => { test.skip(browserName !== "chromium", "needs tools only Chromium has");
  const body = Array.from({ length: 500 }, (_, i) => (i % 5 === 0 ? `Part ${i}` : `  step ${i} with **some** words #tag${i % 7} - ${(i % 3) + 1}`)).join("\n"); const cdp = await page.context().newCDPSession(page); await cdp.send("Performance.enable");
  const busy = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration")!.value * 1000;
  for (const kind of ["plan", "project"] as const) {
    await setup(page, kind, body); await select(page, body.indexOf("step 251") + 8); await page.keyboard.type("warming up "); await page.waitForTimeout(300); const cost: number[] = [];
    for (let i = 0; i < 60; i++) { const a = await busy(); await page.keyboard.type("abcde "[i % 6]); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))); cost.push((await busy()) - a); }
    cost.sort((a, b) => a - b); console.log(`${kind}: median ${cost[30].toFixed(1)} ms, 95th ${cost[56].toFixed(1)} ms, worst ${cost[59].toFixed(1)} ms of main thread a key`); expect(cost[30]).toBeLessThan(16);
  }
});
