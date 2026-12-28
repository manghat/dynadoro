// Writing on a line with something under it: what a running line can do, or an answer too long to sit beside it. On an
// iPhone, and in any narrow window, the line after it must stay a line of its own.
import { expect, test } from "@playwright/test";
import { open, select, setup, shown, text } from "./editor-kit";
const B = "Write - 20\nBuild - 30\nEmail - 10";
test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 390, height: 844 }); await open(page); });
const begin = async (page: Parameters<typeof select>[0], line: number, body = B) => { await setup(page, "plan", body, {}); await page.evaluate((line) => window.api.core.dispatch({ do: "start", docId: "d0", line }), line); await expect(page.locator(".tray")).toHaveCount(1); };

for (const [line, end] of [[0, 10], [1, 21], [2, 32]] as const) test(`typing at the end of line ${line + 1} with its controls open`, async ({ page, isMobile }) => {
  await begin(page, line); await select(page, end); await page.keyboard.type(" ok"); await expect.poll(() => shown(page)).toBe(B.slice(0, end) + " ok|" + B.slice(end));
  // On an iPhone CodeMirror holds one key at a time, for up to a frame: presses 3 ms apart can be lost, 60 ms apart never were.
  for (let i = 0; i < 4; i++) { await page.keyboard.press("Backspace"); if (isMobile) await page.waitForTimeout(60); } await expect.poll(() => shown(page)).toBe(B.slice(0, end - 1) + "|" + B.slice(end));
  await page.keyboard.type("5"); await expect.poll(() => shown(page)).toBe(B.slice(0, end - 1) + "5|" + B.slice(end));
});
test("Enter, and typing over the end of the line", async ({ page, isMobile }) => {
  await begin(page, 0); await select(page, 8, 10); await page.keyboard.type("45"); await expect.poll(() => shown(page)).toBe("Write - 45|\nBuild - 30\nEmail - 10");
  await page.keyboard.press("Enter"); if (isMobile) await page.waitForTimeout(90); await page.keyboard.type("Plan"); await expect.poll(() => shown(page)).toBe("Write - 45\nPlan|\nBuild - 30\nEmail - 10");
});
test("a word put right at the end of the line", async ({ page }) => {
  // Autocorrect changes the page itself, with no key.
  await begin(page, 0, "Write - 20 teh\nBuild - 30"); await select(page, 14);
  await page.evaluate(() => { const w = document.createTreeWalker(document.querySelector(".cm-line")!, NodeFilter.SHOW_TEXT); let n: Node | null, t: Text | null = null; while ((n = w.nextNode())) if (n.nodeValue!.includes("teh")) t = n as Text; t!.nodeValue = t!.nodeValue!.replace("teh", "the"); });
  await expect.poll(() => text(page)).toBe("Write - 20 the\nBuild - 30");
});
test("Delete at the end of the line still joins the next one, and undo parts them", async ({ page, isMobile }) => {
  await begin(page, 0); await select(page, 10); await page.keyboard.press("Delete"); await expect.poll(() => text(page)).toBe("Write - 20Build - 30\nEmail - 10");
  if (!isMobile) { await page.keyboard.press("ControlOrMeta+z"); await expect.poll(() => text(page)).toBe(B); }
});
test("composing at the end of the line", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium can be told to compose"); await begin(page, 0); await select(page, 10);
  const c = await page.context().newCDPSession(page); for (const t of ["k", "ka", "kan"]) { await c.send("Input.imeSetComposition", { text: t, selectionStart: t.length, selectionEnd: t.length }); await page.waitForTimeout(60); } await c.send("Input.insertText", { text: "缶" });
  await expect.poll(() => shown(page)).toBe("Write - 20缶|\nBuild - 30\nEmail - 10");
});
