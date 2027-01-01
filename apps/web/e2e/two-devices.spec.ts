// Writing on one device while another, the app the Mac ships (/old/), is used at the same time. The caret stays put.
import { expect, test, type Page } from "@playwright/test";
import { startServer } from "../../../packages/sync/test/server";
import { openOld, signInOld, typeOld } from "./platform-old";

test.skip(({ isMobile }) => !!isMobile, "keys belong to a desk");
const TEXT = "Dev\n  one - 1\n  three - 1\nPlan - 1\nNotes\n  a\n  b\nLast - 1";
type W = { TempoTest: any; DynadoroTest: any };
const caret = (p: Page) => p.evaluate(() => { const n = getSelection()!.anchorNode, e = n instanceof Element ? n : n?.parentElement; return e?.closest(".cm-line")?.textContent ?? "(none)"; });

test("another device opening, folding or ticking a line doesn't move the caret, here or there", async ({ baseURL, browser }) => {
  test.setTimeout(150_000);
  const server = await startServer({ front: new URL(baseURL!).origin }); server.who.sub = Math.random().toString(36);
  const theirs = await browser.newContext(), mine = await browser.newContext({ serviceWorkers: "block" });
  try {
    const o = await openOld(theirs, server); await typeOld(o, TEXT); await signInOld(o); const key = await o.locator(".sync-key").innerText(), id = await o.evaluate(() => (window as unknown as W).TempoTest.curDoc().id as string);
    const p = await mine.newPage(); await p.goto(`${server.url}/app/?test#/settings/sync`); await p.getByRole("button", { name: "Sign in with Google" }).click();
    await p.getByRole("textbox", { name: "Recovery key" }).fill(key); await p.getByRole("button", { name: "Unlock" }).click(); await expect(p.getByRole("button", { name: "Show code" })).toBeVisible();
    await p.goto(`${server.url}/app/?test#/p/${id}`); await p.reload(); await expect(p.locator(".lg .cm-line").filter({ hasText: "three" })).toBeVisible({ timeout: 20_000 });
    const text = () => p.evaluate((id) => (window as unknown as W).DynadoroTest.core.doc(id).text as string, id), old = () => o.evaluate((id) => { const d = (window as unknown as W).TempoTest.state().docs.find((x: any) => x.id === id); return { text: d.text as string, zoom: d.zoom as string | null, folded: d.folded as object }; }, id);
    const round = async () => { for (const q of [o, p, o, p]) { await q.evaluate(() => { window.dispatchEvent(new Event("focus")); }); await p.waitForTimeout(350); } };
    /** Changes their copy, with something in the words too, so there's no doubt it has arrived. */
    const there = async (what: "open" | "fold" | "tick", n: number) => { await o.evaluate(([id, what, n]) => { const T = (window as unknown as W).TempoTest, d = T.state().docs.find((x: any) => x.id === id); if (what === "open") d.zoom = "notes"; if (what === "fold") d.folded = { ...d.folded, dev: true }; T.onDocText(d, d.text.replace(/Last - \d+/, `Last - ${n}`).replace("  a", what === "tick" ? "  ✓ a" : "  a")); }, [id, what, n] as const); await round(); await expect.poll(text).toContain(`Last - ${n}`); };

    await p.locator(".lg .cm-line").filter({ hasText: "three" }).click(); await p.keyboard.press("End"); await p.keyboard.press("Enter");
    await there("open", 2); expect((await caret(p)).trim()).toBe(""); await p.keyboard.type("ne");
    await there("tick", 3); await p.keyboard.type("w");
    await there("fold", 4); expect((await caret(p)).trim()).toBe("new"); await p.keyboard.type("er");
    expect(await text()).toContain("  three - 1\n  newer\nPlan - 1"); expect(new URL(p.url()).hash).not.toContain("at=");

    // And the other way: a line opened here leaves the other device where it was, and a renamed one stays open here.
    await p.evaluate((id) => { location.hash = `#/p/${id}?at=plan`; }, id); await expect(p.getByRole("heading", { name: "Plan", exact: true })).toBeVisible(); await round();
    await expect.poll(async () => (await old()).text).toContain("newer"); expect((await old()).zoom).toBe("notes");
    await o.evaluate((id) => { const T = (window as unknown as W).TempoTest, d = T.state().docs.find((x: any) => x.id === id); T.onDocText(d, d.text.replace("Plan - 1", "Planning - 1")); }, id); await round();
    await expect(p.getByRole("heading", { name: "Planning", exact: true })).toBeVisible(); expect((await old()).zoom).toBe("notes");
  } finally { await theirs.close(); await mine.close(); await server.close(); }
});

test("a line written at the end of an opened bullet stays there through a sync", async ({ page }) => {
  await page.goto("./?test"); await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible();
  await page.evaluate((text) => { (window as unknown as W).DynadoroTest.core.replace((s: any) => { s.docs.push({ ...s.docs[0], id: "two", kind: "project", name: "Two", text, zoom: null, folded: {} }); }); location.hash = "#/p/two?at=dev"; }, TEXT);
  await expect(page.getByRole("heading", { name: "Dev", exact: true })).toBeVisible(); await page.locator(".lg .cm-line:not(.lg-gone)").filter({ hasText: "three" }).click(); await page.keyboard.press("End"); await page.keyboard.press("Enter");
  await page.evaluate(() => { (window as unknown as W).DynadoroTest.core.replace((s: any) => { s.docs.find((d: any) => d.id === "two").folded = { notes: true }; }, "sync"); });
  expect((await caret(page)).trim()).toBe(""); await page.keyboard.type("new"); expect(await page.evaluate(() => (window as unknown as W).DynadoroTest.core.doc("two").text)).toBe(TEXT.replace("three - 1", "three - 1\n  new"));
});
