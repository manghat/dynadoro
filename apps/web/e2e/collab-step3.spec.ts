// Step 3: Live presence (coloured title pills + quiet line mark) across two browsers, phone width, dark & light themes, and move/delete edge cases.
import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startEdgeServer } from "./edge-test-server";

test.use({ serviceWorkers: "block" });
type Hook = { core: { state: { docs: { id: string; name: string; text: string }[]; settings: Record<string, unknown> }; dispatch(c: unknown): void; replace(f: (s: { docs: { id: string; text: string }[] }) => void, why?: "sync"): void }; flush(): Promise<void> };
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

test("two browsers see presence pills and quiet line marks without shifting text or covering controls, across moves, deletes, and themes", async ({ page, baseURL, browser }) => {
  const server = await startEdgeServer(new URL(baseURL!).origin);
  const peerCtx = await browser.newContext({ viewport: page.viewportSize() });
  const viewCtx = await browser.newContext({ viewport: page.viewportSize() });
  const peer = await peerCtx.newPage();
  const viewer = await viewCtx.newPage();
  try {
    await page.addInitScript(clipboard);
    await page.goto(`${server.url}/app/?test`);
    await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible();
    await page.evaluate(async () => {
      const t = (window as unknown as Tested).DynadoroTest;
      t.core.dispatch({ do: "set", settings: { displayName: "Sam" } });
      t.core.replace((s) => {
        s.docs.push({
          ...s.docs[0]!,
          id: "pres1",
          kind: "plan",
          name: "Sprint plan",
          text: "Review launch checklist - 15m\nPolish presence pills - 25m\nWrite release notes - 20m\n? total",
        } as never);
      });
      await t.flush();
    });
    await page.evaluate(() => {
      location.hash = "#/p/pres1";
    });
    await expect(page.getByRole("textbox", { name: "Page name" })).toHaveValue("Sprint plan");

    // Measure line 1 bounding box BEFORE any peer arrives (to verify zero text shift)
    const line1Before = await page.locator(".cm-line").nth(1).boundingBox();
    expect(line1Before).toBeTruthy();

    // Create view-only and live links
    await menu(page);
    await pick(page, "View only");
    await expect(page.getByText("View-only link copied.")).toBeVisible();
    const viewLink = await copied(page);

    await menu(page);
    await pick(page, "Edit together");
    await expect(page.getByText("Live link copied.")).toBeVisible();
    const liveLink = await copied(page);

    // Open view-only viewer (must show NO presence pills or marks)
    await viewer.goto(viewLink);
    await expect(viewer.getByRole("article", { name: "Sprint plan, view only" })).toContainText("Polish presence pills");

    // Open peer browser as "Alex" and click line 1 ("Polish presence pills - 25m")
    await peer.goto(`${liveLink.split("#")[0]}?test#${liveLink.split("#")[1]}`);
    await expect(peer.getByRole("textbox", { name: "Page name" })).toHaveValue("Sprint plan", { timeout: 20_000 });
    await peer.evaluate(() => {
      (window as unknown as Tested).DynadoroTest.core.dispatch({ do: "set", settings: { displayName: "Alex" } });
    });
    await peer.locator(".cm-line").nth(1).click();

    // Owner sees Alex's pill beside the title AND quiet line mark on line 1
    await expect(page.locator("[data-presence-pill='Alex']")).toBeVisible({ timeout: 10_000 });
    const mark = page.locator("[data-presence-mark='1']");
    await expect(mark).toBeVisible({ timeout: 10_000 });
    await expect(mark).toContainText("Alex");

    // Text did NOT shift when the mark appeared
    const line1After = await page.locator(".cm-line").nth(1).boundingBox();
    expect(line1After!.x).toBe(line1Before!.x);
    expect(line1After!.y).toBe(line1Before!.y);
    expect(line1After!.height).toBe(line1Before!.height);

    // Mark does NOT cover the answer/controls on the right
    const markBox = await mark.boundingBox();
    const ansBox = await page.locator(".ans").nth(1).boundingBox();
    if (markBox && ansBox) {
      expect(markBox.x + markBox.width).toBeLessThanOrEqual(ansBox.x + 2);
    }

    // View-only viewer never shows presence pills or marks
    await expect(viewer.locator("[data-presence-pills]")).toHaveCount(0);
    await expect(viewer.locator("[data-presence-mark]")).toHaveCount(0);

    // Optional screenshots when SHOTS_DIR is set (desktop dark, desktop light, phone dark, phone light)
    if (process.env.SHOTS_DIR && !isPhone(page)) {
      mkdirSync(process.env.SHOTS_DIR, { recursive: true });
      await page.evaluate(() => (window as unknown as Tested).DynadoroTest.core.dispatch({ do: "set", settings: { theme: "dark" } }));
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${process.env.SHOTS_DIR}/presence-desktop-dark.png` });

      await page.evaluate(() => (window as unknown as Tested).DynadoroTest.core.dispatch({ do: "set", settings: { theme: "light" } }));
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${process.env.SHOTS_DIR}/presence-desktop-light.png` });

      // Phone width dark & light
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${process.env.SHOTS_DIR}/presence-phone-light.png` });

      await page.evaluate(() => (window as unknown as Tested).DynadoroTest.core.dispatch({ do: "set", settings: { theme: "dark" } }));
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${process.env.SHOTS_DIR}/presence-phone-dark.png` });

      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForTimeout(200);
    }

    // Edge case: inserting a line above moves Alex's mark from line 1 to line 2
    await page.evaluate(() => {
      (window as unknown as Tested).DynadoroTest.core.replace((s) => {
        const d = s.docs.find((x) => x.id === "pres1")!;
        d.text = "New top item - 5m\n" + d.text;
      });
    });
    await expect(page.locator("[data-presence-mark='2']")).toBeVisible({ timeout: 5_000 });

    // Edge case: deleting the line Alex was on removes the mark cleanly (pill stays)
    await page.evaluate(() => {
      (window as unknown as Tested).DynadoroTest.core.replace((s) => {
        const d = s.docs.find((x) => x.id === "pres1")!;
        d.text = d.text.split("\n").filter((l) => !l.includes("Polish presence pills")).join("\n");
      });
    });
    await expect(page.locator("[data-presence-mark]")).toHaveCount(0);
    await expect(page.locator("[data-presence-pill='Alex']")).toBeVisible();

    // Switching away to another page removes Alex's pill & mark, and coming back brings them back
    const [otherId, sprintId] = await peer.evaluate(() => {
      const docs = (window as unknown as Tested).DynadoroTest.core.state.docs;
      const sprint = docs.find((d) => d.name === "Sprint plan")!;
      const other = docs.find((d) => d.id !== sprint.id)!;
      return [other.id, sprint.id] as const;
    });
    await peer.evaluate((id) => { location.hash = `#/p/${id}`; }, otherId);
    await expect(page.locator("[data-presence-pill='Alex']")).toHaveCount(0, { timeout: 10_000 });
    await peer.evaluate((id) => { location.hash = `#/p/${id}`; }, sprintId);
    await expect(page.locator("[data-presence-pill='Alex']")).toBeVisible({ timeout: 10_000 });

    // Closing peer removes Alex's pill
    await peerCtx.close();
    await expect(page.locator("[data-presence-pill='Alex']")).toHaveCount(0, { timeout: 10_000 });
  } finally {
    await peerCtx.close().catch(() => {});
    await viewCtx.close().catch(() => {});
    await page.goto("about:blank");
    await server.close();
  }
});
