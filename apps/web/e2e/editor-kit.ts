// A page is written with "|" where the caret is and "^" for the other end of a selection, as tests/editor.js does. Lines
// and columns are the page's own, so hidden lines count.
import { expect, type Page } from "@playwright/test";
import type { Doc } from "@dynadoro/core";
import type { LedgerProps } from "../src/shell/ports";

export interface Setup { doc?: Partial<Doc>; settings?: object; props?: Partial<LedgerProps>; docs?: Partial<Doc>[]; theme?: string; running?: number }
export const mac = process.platform === "darwin";
/** "Mod-Shift-Enter": the platform's own ⌘ or Ctrl. */
export const key = (k: string) => k.replace(/Mod/g, "ControlOrMeta").replace(/-(?=.)/g, "+");
const parse = (s: string) => { const at = s.indexOf("|"), other = s.indexOf("^"), text = s.replace(/[|^]/g, ""); return { text, head: at < 0 ? -1 : at - (other >= 0 && other < at ? 1 : 0), anchor: other < 0 ? -1 : other - (at >= 0 && at < other ? 1 : 0) }; };
export async function open(page: Page) {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto("e2e/editor/index.html"); await page.waitForFunction(() => !!window.api); return errors;
}
export async function setup(page: Page, kind: "plan" | "project", s: string, o: Setup = {}) {
  const p = parse(s), { doc, docs = [], ...rest } = o;
  await page.evaluate(([docs, rest]) => window.api.load([...docs], rest), [[{ kind, name: "Keys", text: p.text, ...doc }, ...docs], rest] as const);
  if (p.head >= 0) await select(page, p.anchor < 0 ? p.head : p.anchor, p.head);
}
/** Puts the caret at offsets in the page's text, through the handle's own `restore`. */
export const select = (page: Page, anchor: number, head = anchor) => page.evaluate(([anchor, head]) => window.api.ledger.restore({ docId: window.api.core.state.current, anchor, head }), [anchor, head]);
export const text = (page: Page) => page.evaluate(() => window.api.text());
export async function shown(page: Page, mark = true): Promise<string> {
  return page.evaluate((mark) => { const t = window.api.text(), m = window.api.ledger.mark() as { head: number; anchor: number }; if (!mark) return t; return m.anchor === m.head ? t.slice(0, m.head) + "|" + t.slice(m.head) : m.anchor < m.head ? t.slice(0, m.anchor) + "^" + t.slice(m.anchor, m.head) + "|" + t.slice(m.head) : t.slice(0, m.head) + "|" + t.slice(m.head, m.anchor) + "^" + t.slice(m.anchor); }, mark);
}
export const press = async (page: Page, ...keys: string[]) => { for (const k of keys) if (k.startsWith("type:")) await page.keyboard.type(k.slice(5)); else await page.keyboard.press(key(k)); };
export const see = (page: Page, want: string) => expect.poll(() => shown(page, /[|]/.test(want))).toBe(want);
/** What the lines on screen read as, hidden characters left out. */
export const lines = (page: Page) => page.locator(".lg .cm-line:not(.lg-gone)").evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText.replace(/\n$/, "").trim()));
export const line = (page: Page, n: number) => page.locator(".lg .cm-line:not(.lg-gone)").nth(n);
export const last = (page: Page, what: string) => page.evaluate((w) => window.api.log.filter((x) => x[0] === w).at(-1)?.slice(1) ?? null, what);
