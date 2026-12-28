// Random typing, joining, splitting, indenting and folding, checked after every key against a model that knows nothing but
// lines of text. It's told which lines are on screen; it says what the text must become, hidden lines and all.
import { expect, test } from "@playwright/test";
import { open, press, select, setup } from "./editor-kit";

interface At { text: string; caret: number }
const lead = (s: string) => /^ */.exec(s)![0].length;
function model(op: string, { text, caret }: At, hidden: boolean[]): At {
  const L = text.split("\n"); let n = 0, col = caret; while (col > L[n].length) col -= L[n++].length + 1;
  const at = (line: number, c: number, lines = L): At => ({ text: lines.join("\n"), caret: lines.slice(0, line).reduce((a, l) => a + l.length + 1, 0) + c });
  const raw = L[n], ind = lead(raw), body = raw.slice(ind), end = (i: number) => { let e = i; for (let j = i + 1; j < L.length; j++) { if (!L[j].trim()) continue; if (lead(L[j]) <= lead(L[i])) break; e = j; } return e; };
  let under = n + 1; while (under < L.length && hidden[under]) under++;
  const put = (from: number, drop: number, ...add: string[]) => [...L.slice(0, from), ...add, ...L.slice(from + drop)];
  if (op.startsWith("type:")) { const c = op.slice(5); return at(n, col + c.length, put(n, 1, raw.slice(0, col) + c + raw.slice(col))); }
  if (op === "Enter") {
    if (!body && ind) return at(n, ind - 2, put(n, 1, " ".repeat(ind - 2)));
    if (col <= ind && body) return at(n + 1, ind, put(n, 0, " ".repeat(ind)));
    const tail = raw.slice(col).replace(/^ +/, "");
    // What's hidden under a line that's split stays with its last part, which has the number.
    if (tail) return at(n + 1, ind, put(n, 1, raw.slice(0, col), " ".repeat(ind) + tail));
    const open = !!body && end(n) > n && under === n + 1, next = open ? lead(L[n + 1].trim() ? L[n + 1] : " ".repeat(lead(L[n + 1]))) : ind;
    return at(under, next, [...L.slice(0, under), " ".repeat(next), ...L.slice(under)]);
  }
  const join = (a: number, b: number) => at(a, L[a].length, [...L.slice(0, a), L[a] + L[b].slice(lead(L[b])), ...L.slice(a + 1, b), ...L.slice(b + 1)]);
  if (op === "Backspace") { if (col > ind) return at(n, col - 1, put(n, 1, raw.slice(0, col - 1) + raw.slice(col))); let up = n - 1; while (up >= 0 && hidden[up]) up--; return up < 0 ? { text, caret } : join(up, n); }
  if (op === "Delete") { if (col < raw.length) return at(n, col, put(n, 1, raw.slice(0, col) + raw.slice(col + 1))); return under >= L.length ? { text, caret } : join(n, under); }
  const by = op === "Alt-Tab" ? 2 : -Math.min(2, ind); if (!body || !by) return { text, caret };
  return at(n, col + by, L.map((l, i) => (i < n || i > end(n) || !l.trim() ? l : by > 0 ? "  " + l : l.slice(-by))));
}
const START = "Launch\n  Copy - 2\n    hero\n    about\n  Build\n    api - 3\nResearch - 1\n  notes\n  more notes\nReply - 1\n\nLast";
// Narrow, a line has room under it for what it can do, and the timer keeps that open under one of them.
for (const [seed, width] of [[1, 1200], [2, 1200], [3, 1200], [4, 390], [5, 390]] as const) test(`the page always says what a plain model says (${seed}${width < 700 ? ", narrow, with a line running" : ""})`, async ({ page, isMobile }) => {
  test.skip(!!isMobile && width > 700, "a phone is narrow"); test.setTimeout(120_000); await page.setViewportSize({ width, height: 3000 }); const errors = await open(page); let s = seed * 7919; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  await setup(page, "project", START + "|"); if (width < 700) { await page.evaluate(() => window.api.core.dispatch({ do: "start", docId: "d0", line: 1 })); await expect(page.locator(".tray")).toHaveCount(1); } const did: string[] = [];
  const now = () => page.evaluate(() => { const c = window.api.core, d = c.doc("d0")!; return { text: d.text, caret: (window.api.ledger.mark() as { head: number }).head, hidden: d.text.split("\n").map((_, i) => !window.api.ledger.sees(i)), core: c.view(d).hidden }; });
  const ops = ["type:x", "type:q", "type:w z", "Enter", "Enter", "Backspace", "Backspace", "Delete", "Alt-Tab", "Shift-Tab"];
  for (let i = 0; i < 160; i++) {
    let was = await now();
    if (r() < 0.45) {
      const L = was.text.split("\n"), shown = L.map((_, n) => n).filter((n) => !was.hidden[n]), n = shown[Math.floor(r() * shown.length)], len = L[n].length, where = r(), col = where < 0.35 ? len : where < 0.6 ? lead(L[n]) : lead(L[n]) + Math.floor(r() * (len - lead(L[n]) + 1));
      await select(page, L.slice(0, n).reduce((a, l) => a + l.length + 1, 0) + col);
    }
    if (r() < 0.12) { did.push("fold"); await page.evaluate((x) => { const c = window.api.core, d = c.doc("d0")!, k = c.lines(d).filter((l) => l.kids); if (k.length) c.dispatch({ do: "fold", docId: "d0", key: k[Math.floor(x * k.length)].key }); }, r()); }
    was = await now(); const op = ops[Math.floor(r() * ops.length)], want = model(op, was, was.hidden); did.push(op);
    await press(page, op); if (isMobile) await page.waitForTimeout(90); /* phones handle some keys a moment later */ const got = await now();
    expect({ text: got.text, caret: got.caret }, `after ${did.slice(-4).join(", ")} on ${JSON.stringify(was)}`).toEqual(want);
    // What's on screen is what the core says shows, except that the line you're on never goes from under you.
    const L = got.text.split("\n"); let on = 0, c = got.caret; while (c > L[on].length) c -= L[on++].length + 1; expect(got.hidden.map((h, n) => (n === on ? false : h)), did.slice(-4).join(", ")).toEqual(got.core.map((h, n) => (n === on ? false : h)));
  }
  // Undo goes all the way back to the page as it was, and redo all the way forward again.
  const end = (await now()).text; for (let i = 0; i < 220 && (await now()).text !== START; i++) await press(page, "Mod-z"); expect((await now()).text).toBe(START);
  for (let i = 0; i < 220 && (await now()).text !== end; i++) await press(page, "Mod-Shift-z"); expect((await now()).text).toBe(end); expect(errors).toEqual([]);
});
