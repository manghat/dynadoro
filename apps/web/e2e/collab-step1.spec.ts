// Step 1: Two browsers on one page via real Worker WebSockets (ver carries data, zero view-only polling, no extra room GETs).
import { expect, test, type Page } from "@playwright/test";
import { startEdgeServer } from "./edge-test-server";

test.use({ serviceWorkers: "block" });
type Hook = { core: { state: { docs: { id: string; name: string; text: string }[] }; replace(f: (s: { docs: { id: string; text: string }[] }) => void, why?: "sync"): void }; flush(): Promise<void> };
type Tested = { DynadoroTest: Hook; copied: string };
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 700;
const clipboard = () => {
  const w = window as unknown as Tested;
  Object.defineProperty(navigator, "clipboard", {
    value: {
      write: async (all: ClipboardItem[]) => {
        for (const x of all) w.copied = await (await x.getType("text/plain")).text();
      },
      writeText: async (t: string) => {
        w.copied = t;
      },
    },
  });
};
const copied = (page: Page) => page.evaluate(() => (window as unknown as Tested).copied);
const menu = (page: Page) =>
  page.getByRole("button", { name: isPhone(page) ? "This page" : /^(Share this page|Shared, view only)$/, exact: true }).click();
const pick = (page: Page, name: string) => page.getByRole(isPhone(page) ? "button" : "menuitem", { name }).click();

test.setTimeout(90_000);

test("view-only and live-link peers update via ver with data and zero polling", async ({ page, baseURL, browser }) => {
  const server = await startEdgeServer(new URL(baseURL!).origin);
  const viewCtx = await browser.newContext({ viewport: page.viewportSize() });
  const peerCtx = await browser.newContext({ viewport: page.viewportSize() });
  const viewer = await viewCtx.newPage();
  const peer = await peerCtx.newPage();
  try {
    await page.addInitScript(clipboard);
    await page.goto(`${server.url}/app/?test`);
    await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible();
    await page.evaluate(async () => {
      const t = (window as unknown as Tested).DynadoroTest;
      t.core.replace((s) => {
        s.docs.push({ ...s.docs[0]!, id: "collab1", kind: "plan", name: "Collab", text: "First task - 10m\nSecond task - 20m" } as never);
      });
      await t.flush();
    });
    await page.evaluate(() => {
      location.hash = "#/p/collab1";
    });
    await expect(page.getByRole("textbox", { name: "Page name" })).toHaveValue("Collab");

    // Share view-only link
    await menu(page);
    await pick(page, "View only");
    await expect(page.getByText("View-only link copied.")).toBeVisible();
    const viewLink = await copied(page);

    // Share live link
    await menu(page);
    await pick(page, "Edit together");
    await expect(page.getByText("Live link copied.")).toBeVisible();
    const liveLink = await copied(page);

    // Open viewer and live peer
    await viewer.goto(viewLink);
    const seen = viewer.getByRole("article", { name: "Collab, view only" });
    await expect(seen).toContainText("First task");

    await peer.goto(liveLink);
    await expect(peer.getByRole("textbox", { name: "Page name" })).toHaveValue("Collab", { timeout: 20_000 });

    // Wait briefly for WS connections to settle, then clear request log
    await page.waitForTimeout(800);
    server.asked.length = 0;

    // Owner edits the page in the editor
    await page.locator(".cm-content").first().click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Updated task - 5m");

    // Both viewer and peer receive the update via WS ver (no view polling, no room GET after PUT)
    await expect(seen).toContainText("Updated task", { timeout: 10_000 });
    await expect(peer.locator(".cm-content").first()).toContainText("Updated task", { timeout: 10_000 });

    const viewGets = server.asked.filter((r) => r.startsWith("GET /api/views/"));
    const putIdx = server.asked.findIndex((r) => r.startsWith("PUT /api/rooms/"));
    expect(putIdx).toBeGreaterThanOrEqual(0);
    const roomGetsAfterPut = server.asked.slice(putIdx + 1).filter((r) => r.startsWith("GET /api/rooms/"));
    expect(viewGets).toHaveLength(0);
    expect(roomGetsAfterPut).toHaveLength(0);
  } finally {
    await viewCtx.close();
    await peerCtx.close();
    await page.goto("about:blank");
    await server.close();
  }
});
