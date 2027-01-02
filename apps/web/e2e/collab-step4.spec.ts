// Step 4: @mentions autocomplete (named only + collisions), subtle chips in editor & view-only,
// Email @ 20 & email ignore, sidebar badge + local notification, and clearing badge on open.
import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startEdgeServer } from "./edge-test-server";

test.use({ serviceWorkers: "block" });
type Hook = {
  core: {
    state: { docs: { id: string; name: string; text: string }[]; settings: Record<string, unknown> };
    dispatch(c: unknown): void;
    replace(f: (s: { docs: { id: string; text: string }[] }) => void, why?: "sync"): void;
  };
  flush(): Promise<void>;
};
type Tested = { DynadoroTest: Hook; copied: string; __notifications?: Array<{ title: string; body?: string; tag?: string }> };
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
const mockNotification = () => {
  const w = window as unknown as Tested;
  w.__notifications = [];
  class FakeNotification {
    static permission = "granted";
    static requestPermission = async () => "granted";
    onclick: (() => void) | null = null;
    constructor(title: string, opts?: NotificationOptions) {
      w.__notifications!.push({ title, body: opts?.body, tag: opts?.tag });
    }
    close() {}
  }
  Object.defineProperty(window, "Notification", { value: FakeNotification, configurable: true });
};
const copied = (page: Page) => page.evaluate(() => (window as unknown as Tested).copied);
const menu = (page: Page) =>
  page.getByRole("button", { name: isPhone(page) ? "This page" : /^(Share this page|Shared, view only)$/, exact: true }).click();
const pick = (page: Page, name: string) => page.getByRole(isPhone(page) ? "button" : "menuitem", { name }).click();

test.setTimeout(90_000);

test("mentions: autocomplete excludes unnamed guests, resolves collisions, renders chips in editor & view-only, badges sidebar and notifies", async ({ page, baseURL, browser }) => {
  const server = await startEdgeServer(new URL(baseURL!).origin);
  const peerCtx = await browser.newContext({ viewport: page.viewportSize() });
  const thirdCtx = await browser.newContext({ viewport: page.viewportSize() });
  const viewCtx = await browser.newContext({ viewport: page.viewportSize() });
  const peer = await peerCtx.newPage();
  const third = await thirdCtx.newPage();
  const viewer = await viewCtx.newPage();
  try {
    await page.addInitScript(clipboard);
    await peer.addInitScript(mockNotification);

    // Owner "Sam" creates a shared page containing Email @ 20 and an email address
    await page.goto(`${server.url}/app/?test`);
    await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible();
    await page.evaluate(async () => {
      const t = (window as unknown as Tested).DynadoroTest;
      t.core.dispatch({ do: "set", settings: { displayName: "Sam" } });
      t.core.replace((s) => {
        s.docs.push({
          ...s.docs[0]!,
          id: "ment1",
          kind: "plan",
          name: "Launch plan",
          text: "Email @ 20\nReply to bob@example.com - 15m\n",
        } as never);
      });
      await t.flush();
    });
    await page.evaluate(() => { location.hash = "#/p/ment1"; });
    await expect(page.getByRole("textbox", { name: "Page name" })).toHaveValue("Launch plan");

    // Create view-only and live links
    await menu(page);
    await pick(page, "View only");
    await expect(page.getByText("View-only link copied.")).toBeVisible();
    const viewLink = await copied(page);

    await menu(page);
    await pick(page, "Edit together");
    await expect(page.getByText("Live link copied.")).toBeVisible();
    const liveLink = await copied(page);
    const liveUrl = `${liveLink.split("#")[0]}?test#${liveLink.split("#")[1]}`;

    // Open view-only viewer
    await viewer.goto(viewLink);
    await expect(viewer.getByRole("article", { name: "Launch plan, view only" })).toContainText("Email @ 20");

    // Peer joins WITHOUT setting a name (unnamed guest)
    await peer.goto(liveUrl);
    await expect(peer.getByRole("textbox", { name: "Page name" })).toHaveValue("Launch plan", { timeout: 20_000 });
    await peer.locator(".cm-line").nth(0).click();
    await expect(page.locator("[data-presence-pill='Guest']")).toBeVisible({ timeout: 10_000 });

    // Owner types "@" on line 2 -> only "@sam" is suggested, unnamed guest is NOT suggested
    await page.locator(".cm-line").nth(2).click();
    await page.keyboard.type("Review @");
    const listbox = page.getByRole("listbox", { name: "Suggestions" });
    await expect(listbox).toBeVisible({ timeout: 5_000 });
    await expect(listbox.getByRole("option")).toHaveCount(1);
    await expect(listbox.getByRole("option").first()).toContainText("@sam");
    // Clear the line so we can test with Alex
    await page.keyboard.press("Escape");
    await page.keyboard.press("Backspace");

    // Peer sets name to "Alex" and syncs
    await peer.evaluate(() => {
      (window as unknown as Tested).DynadoroTest.core.dispatch({ do: "set", settings: { displayName: "Alex" } });
    });
    await expect(page.locator("[data-presence-pill='Alex']")).toBeVisible({ timeout: 10_000 });

    // Third collaborator joins with duplicate name "Sam" to test collision (@sam, @sam-2)
    await third.goto(liveUrl);
    await expect(third.getByRole("textbox", { name: "Page name" })).toHaveValue("Launch plan", { timeout: 20_000 });
    await third.evaluate(() => {
      (window as unknown as Tested).DynadoroTest.core.dispatch({ do: "set", settings: { displayName: "Sam" } });
    });
    // Wait until roster syncs to owner (3 named people: @alex, @sam, @sam-2)
    await expect(async () => {
      await page.locator(".cm-line").nth(2).click();
      await page.keyboard.press("End");
      await page.keyboard.type("@");
      await expect(listbox).toBeVisible({ timeout: 2_000 });
      const opts = await listbox.getByRole("option").allTextContents();
      await page.keyboard.press("Backspace");
      expect(opts.some((t) => t.includes("@alex"))).toBe(true);
      expect(opts.some((t) => t.includes("@sam-2"))).toBe(true);
    }).toPass({ timeout: 15_000 });

    // Now Peer ("Alex") switches away to another page ("Today") so mention badge & notification trigger!
    const [otherId, sharedId] = await peer.evaluate(() => {
      const docs = (window as unknown as Tested).DynadoroTest.core.state.docs;
      const shared = docs.find((d) => d.name === "Launch plan")!;
      const other = docs.find((d) => d.id !== shared.id)!;
      return [other.id, shared.id] as const;
    });
    await peer.evaluate((id) => { location.hash = `#/p/${id}`; }, otherId);
    await expect(peer.getByRole("textbox", { name: "Page name" })).not.toHaveValue("Launch plan");

    // Owner types "@al" -> autocomplete shows "@alex" -> screenshot autocomplete if SHOTS_DIR
    await page.locator(".cm-line").nth(2).click();
    await page.keyboard.press("End");
    await page.keyboard.type("@al");
    await expect(listbox).toBeVisible();
    await expect(listbox.getByRole("option", { name: /@alex/ })).toBeVisible();

    if (process.env.SHOTS_DIR && !isPhone(page)) {
      mkdirSync(process.env.SHOTS_DIR, { recursive: true });
      await page.evaluate(() => (window as unknown as Tested).DynadoroTest.core.dispatch({ do: "set", settings: { theme: "dark" } }));
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${process.env.SHOTS_DIR}/mentions-autocomplete-dark.png` });
    }

    // Pick @alex and finish typing the task
    await listbox.getByRole("option", { name: /@alex/ }).click();
    await page.keyboard.type("and @sam-2 - 25m");

    // Verify chips in editor: @alex and @sam-2 are chips, Email @ 20 and bob@example.com are NOT chips
    await expect(page.locator(".cm-line").nth(0).locator(".hl-mention")).toHaveCount(0);
    await expect(page.locator(".cm-line").nth(1).locator(".hl-mention")).toHaveCount(0);
    await expect(page.locator(".cm-line").nth(2).locator(".hl-mention[data-m='alex']")).toHaveCount(1);
    await expect(page.locator(".cm-line").nth(2).locator(".hl-mention[data-m='sam-2']")).toHaveCount(1);
    // Email @ 20 still parsed as a 20m task
    await expect(page.locator(".ans").nth(0)).toContainText("20m");

    // View-only viewer receives the update via WS and renders .hl-mention chips with ZERO presence
    await expect(viewer.locator("[data-shared] .hl-mention[data-m='alex']")).toBeVisible({ timeout: 10_000 });
    await expect(viewer.locator("[data-shared] .hl-mention[data-m='sam-2']")).toBeVisible();
    await expect(viewer.locator("[data-presence-pills]")).toHaveCount(0);

    // Peer ("Alex") receives the sync on another page -> gets sidebar badge + local notification!
    await expect(peer.locator("[data-mention-badge]").first()).toBeVisible({ timeout: 15_000 });
    if (!isPhone(peer)) {
      // "Launch plan" sits under "Other plans" when collapsed, which shows the badge too; expanding reveals the badge on the row itself.
      const otherPlans = peer.getByRole("button", { name: /Other plans/ });
      if (await otherPlans.isVisible()) await otherPlans.click();
      await expect(peer.locator(`[data-n="${sharedId}"] [data-mention-badge]`)).toBeVisible();
    }
    const notifs = await peer.evaluate(() => (window as unknown as Tested).__notifications ?? []);
    expect(notifs.some((n) => n.title === "Mentioned on Launch plan" && n.body?.includes("@alex"))).toBe(true);

    // Capture screenshots (editor chips dark & light, view-only light, peer sidebar badge dark)
    if (process.env.SHOTS_DIR && !isPhone(page)) {
      await page.evaluate(() => (window as unknown as Tested).DynadoroTest.core.dispatch({ do: "set", settings: { theme: "dark" } }));
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${process.env.SHOTS_DIR}/mentions-chips-desktop-dark.png` });

      await page.evaluate(() => (window as unknown as Tested).DynadoroTest.core.dispatch({ do: "set", settings: { theme: "light" } }));
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${process.env.SHOTS_DIR}/mentions-chips-desktop-light.png` });

      await viewer.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
      await viewer.waitForTimeout(200);
      await viewer.screenshot({ path: `${process.env.SHOTS_DIR}/mentions-viewonly-light.png` });

      await peer.evaluate(() => (window as unknown as Tested).DynadoroTest.core.dispatch({ do: "set", settings: { theme: "dark" } }));
      await peer.waitForTimeout(250);
      await peer.screenshot({ path: `${process.env.SHOTS_DIR}/mentions-badge-desktop-dark.png` });
    }

    // Opening the shared page on Peer clears the sidebar mention badge!
    await peer.evaluate((id) => { location.hash = `#/p/${id}`; }, sharedId);
    await expect(peer.getByRole("textbox", { name: "Page name" })).toHaveValue("Launch plan");
    await expect(peer.locator("[data-mention-badge]")).toHaveCount(0, { timeout: 5_000 });
  } finally {
    await peerCtx.close().catch(() => {});
    await thirdCtx.close().catch(() => {});
    await viewCtx.close().catch(() => {});
    await page.goto("about:blank");
    await server.close();
  }
});
