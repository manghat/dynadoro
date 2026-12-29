// A line's length ("- 45 m") stays together when the line wraps, whatever it's made of, and still behaves as plain text.
import { expect, test } from "@playwright/test";
import { line, open, select, setup, shown, text } from "./editor-kit";
let errors: string[] = []; test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 390, height: 844 }); errors = await open(page); }); test.afterEach(() => expect(errors).toEqual([]));

for (const kind of ["plan", "project"] as const) for (const len of ["- 45", "- 15m", "- 1.5h", "- 3p", ": 20", "-  5", "- 2h\n  step - 1h"]) for (const mark of ["", "✓ "]) test(`${kind}: "${mark}… ${len.replace("\n", " / ")}" wraps as one`, async ({ page }) => {
  // A parent's first row is shorter by the chevron that folds it, so its names start shorter.
  // Tall, so every line is drawn. Names one letter longer each time, so the row runs out at every place it can.
  await page.setViewportSize({ width: 390, height: 4200 }); const all = Array.from({ length: 22 }, (_, i) => `${mark}Write ${len.includes("\n") ? "" : "the "}#deep ${"abcdefghijklmnopqrstuvw".slice(0, i + 1)} ${len}`).join("\n"); await setup(page, kind, all);
  const got = await page.locator(".cm-line").evaluateAll((els) => els.filter((e) => /#deep/.test(e.textContent!)).map((e) => {
    const lens = [...e.querySelectorAll(".lg-len")], box = e.getBoundingClientRect(), r = lens[0]?.getClientRects(), row = parseFloat(getComputedStyle(e).lineHeight);
    return { n: lens.length, rows: new Set([...(r ?? [])].map((x) => Math.round(x.top))).size, tall: !!r?.[0] && r[0].height > row * 1.3, out: !!r?.[0] && r[0].right > box.right + 1, says: lens[0]?.textContent, wrapped: box.height > row * 1.9 };
  }));
  expect(got).toHaveLength(22); expect(got.filter((g) => g.n !== 1 || g.rows !== 1 || g.tall || g.out || g.says !== len.split("\n")[0])).toEqual([]);
  expect(got.some((g) => g.wrapped)).toBe(true); expect(got.some((g) => !g.wrapped)).toBe(true); expect(await text(page)).toBe(all);
});

const HEAD = "Write the pitch #deep now", AT = HEAD.length + 1;
test("the caret goes through a wrapped length a character at a time, on the row it's drawn on", async ({ page }) => {
  await setup(page, "plan", `${HEAD} - 45\nNext - 5`); const l = `${HEAD} - 45`, len = (await line(page, 0).locator(".lg-len").boundingBox())!;
  for (let p = l.length; p >= AT; p--) {
    await select(page, p); if (p < l.length) { await page.keyboard.press("ArrowRight"); expect(await shown(page)).toContain(l.slice(0, p + 1) + "|" + l.slice(p + 1)); await page.keyboard.press("ArrowLeft"); } expect(await shown(page)).toContain(l.slice(0, p) + "|" + l.slice(p));
    if (p > AT) { const y = await page.evaluate(() => { const s = getSelection()!, r = document.createRange(), n = s.focusNode!, o = s.focusOffset; if (n.nodeType === 3 && o > 0) r.setStart(n, o - 1); else r.setStart(n, o); r.setEnd(n, n.nodeType === 3 ? Math.max(o, 1) : o); const b = r.getBoundingClientRect(); return b.height ? b.top + b.height / 2 : null; }); if (y != null) { expect(y).toBeGreaterThan(len.y - 2); expect(y).toBeLessThan(len.y + len.height + 2); } }
  }
});
for (const [name, at, keys, want] of [
  ["at its end", 4, ["5", "Backspace", "Backspace", "0"], " - 40"], ["at its start", 2, ["1", "2"], " - 1245"], ["inside it", 3, ["0"], " - 405"], ["a typed unit", 4, ["m"], " - 45m"], ["before the dash", 0, ["x", " "], " x - 45"], ["more words after it", 4, [" ", "o", "k"], " - 45 ok"],
] as const) test(`writing ${name} of a wrapped length`, async ({ page }) => {
  await setup(page, "plan", `${HEAD} - 45\nNext - 5`); await select(page, AT + at); for (const k of keys) { await page.keyboard.press(k === " " ? "Space" : k); await page.waitForTimeout(60); }
  await expect.poll(() => text(page)).toBe(`${HEAD}${want}\nNext - 5`);
});
test("a click on either side of a wrapped length puts the caret there", async ({ page, isMobile }) => {
  test.skip(!!isMobile, "a tap on a phone picks its own place"); await setup(page, "plan", `${HEAD} - 45\nNext - 5`); const n = (await line(page, 0).locator(".hl-num").boundingBox())!;
  await page.mouse.click(n.x + 1, n.y + n.height / 2); await expect.poll(() => shown(page)).toContain(" - |45"); await page.keyboard.press("End"); await expect.poll(() => shown(page)).toContain(" - 45|");
});
test("the number of a wrapped length still turns by dragging", async ({ page, isMobile }) => {
  test.skip(!!isMobile, "a finger's dial is in editor-phone"); await setup(page, "plan", `${HEAD} - 45\nNext - 5`); const n = (await line(page, 0).locator(".hl-num").boundingBox())!, x = n.x + 8, y = n.y + n.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 30, { steps: 6 }); await page.mouse.up(); await expect.poll(() => text(page)).toMatch(/now - (?!45)\d+\nNext/);
});
