// The shipped app (served at /old/), driven through its own hooks. For the platform specs.
import { expect, type BrowserContext, type Page } from "@playwright/test";
import type { TestServer } from "../../../packages/sync/test/server";

type W = typeof globalThis & { TempoTest: any };
export async function openOld(c: BrowserContext, s: TestServer, hash = "") { const p = await c.newPage(); await p.goto(`${s.url}/old/?test${hash}`); await p.waitForFunction(() => !!(window as unknown as W).TempoTest); return p; }
export const oldText = (p: Page, text?: string) => p.evaluate((t) => { const T = (window as unknown as W).TempoTest, d = T.curDoc(); if (t != null) { d.text = t; T.renderAll(); T.cmd("noop"); } return d.text as string; }, text ?? null);
export const oldTexts = (p: Page) => p.evaluate(() => (window as unknown as W).TempoTest.state().docs.map((d: any) => d.text) as string[]);
export async function typeOld(p: Page, text: string) {
  // Its page takes a moment to be selected; and an edit arriving clears the selection (web/app.js, reproject). Then the words join what's there, so it selects and types again.
  await expect(async () => {
    await p.locator("#ledger").click(); await p.keyboard.press("ControlOrMeta+a");
    await expect.poll(() => p.evaluate(() => { const bare = (t: string) => t.replace(/\s/g, ""); return bare(String(getSelection())) === bare((window as unknown as W).TempoTest.curDoc().text); }), { timeout: 1000 }).toBe(true);
    await p.keyboard.insertText(text); await expect.poll(() => oldText(p), { timeout: 1000 }).toBe(text);
  }).toPass({ timeout: 15_000 });
  await p.waitForTimeout(300);
}
/** Sign the shipped app in. The server sends sign-ins back to the new app, so the trip to Google is made out here. */
export async function signInOld(p: Page) {
  await p.route("**/api/auth/google*", async (r) => {
    let at = r.request().url();
    while (!at.includes("#auth=")) at = (await fetch(at, { redirect: "manual" })).headers.get("location")!;
    await r.fulfill({ contentType: "text/html", body: `<script>location.href = "/old/?test#auth=${at.split("#auth=")[1]}"</script>` });
  });
  await p.evaluate(() => { document.querySelector<HTMLElement>('[data-act="settings"]')?.click(); });
  await p.locator('[data-sync="in"]').click(); await expect(p.locator("#syncRows")).toContainText("someone@example.com", { timeout: 10_000 });
}
