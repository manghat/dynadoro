// The address and what's on screen (src/shell/router.tsx). Back, Forward and scroll are in shell.spec.ts.
import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });
type Hook = { DynadoroTest: { core: { state: { docs: { id: string; text: string }[] }; replace(f: (s: { docs: object[] }) => void): void }; flush(): Promise<void> } };
async function open(page: Page) {
  await page.goto("?test"); await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible();
  await page.evaluate(async () => { const t = (window as unknown as Hook).DynadoroTest; t.core.replace((s) => { s.docs.push({ ...s.docs[0]!, id: "n", kind: "project", name: "Numbers", text: "20\n  under twenty\nother" }); }); await t.flush(); });
}
test("a bookmark from before, with a quoted line, opens that line; so does one without", async ({ page }) => {
  await open(page);
  for (const at of ["%2220%22", "20"]) { await page.evaluate(() => { location.hash = "#/settings"; }); await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible(); await page.evaluate((a) => { location.hash = `#/p/n?at=${a}`; }, at); await expect(page.getByRole("heading", { name: "20", exact: true })).toBeVisible(); }
});
test("an address that means nothing goes to your page, and leaves no step behind", async ({ page }) => {
  await open(page); const was = await page.evaluate(() => history.length); await page.evaluate(() => { location.hash = "#/nowhere/at/all"; });
  await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/^#\/p\//); await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible(); expect(await page.evaluate(() => history.length)).toBe(was + 1);
});
test("the shortcuts for a new page make one, once", async ({ page }) => {
  await open(page); const n = () => page.evaluate(() => (window as unknown as Hook).DynadoroTest.core.state.docs.length), was = await n();
  await page.evaluate(() => { location.hash = "#/new?kind=project&name=From+outside&text=One+-+20"; }); await expect(page.getByRole("textbox", { name: "Page name" })).toHaveValue("From outside"); await page.waitForTimeout(300); expect(await n()).toBe(was + 1);
});
test("a place whose code can't be fetched says so, and Back still works", async ({ page }) => {
  await open(page); await page.route(/\/(search\.tsx|search-[\w-]+\.js)/, (r) => r.abort());
  await page.evaluate(() => { location.hash = "#/search?q=twenty"; }); await expect(page.getByRole("heading", { name: "That didn’t open" })).toBeVisible(); await page.goBack(); await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible();
});
test("two places asked for at once: the last one wins", async ({ page }) => {
  await open(page); await page.route(/\/(search\.tsx|search-[\w-]+\.js)/, async (r) => { await new Promise((ok) => setTimeout(ok, 800)); await r.continue(); });
  await page.evaluate(() => { location.hash = "#/search?q=twenty"; }); await page.waitForTimeout(100); await page.evaluate(() => { location.hash = "#/settings"; });
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible(); await page.waitForTimeout(1200); await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
});
test("Share opened before sync is here: live links appear in it once they can be made", async ({ page, baseURL }) => {
  const { startServer } = await import("../../../packages/sync/test/server"), server = await startServer({ front: new URL(baseURL!).origin });
  try {
    let letGo = () => {}; const held = new Promise<void>((ok) => { letGo = ok; }); await page.route("**/api/config", async (r) => { await held; await r.continue(); });
    await page.goto(`${server.url}/app/?test`); await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible(); const phone = (page.viewportSize()?.width ?? 0) < 700;
    await page.getByRole("button", { name: phone ? "This page" : "Share this page", exact: true }).click(); await expect(page.getByText("Send a copy")).toBeVisible(); await expect(page.getByText("Edit together")).toHaveCount(0);
    letGo(); await expect(page.getByText("Edit together")).toBeVisible();
  } finally { await page.goto("about:blank"); await server.close(); }
});
