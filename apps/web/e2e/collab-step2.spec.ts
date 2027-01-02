// Step 2: Guest "Add your name", Settings displayName, and concurrent people roster in two browsers.
import { expect, test, type Page } from "@playwright/test";
import { startEdgeServer } from "./edge-test-server";

test.use({ serviceWorkers: "block" });
type Hook = { core: { state: { docs: { id: string; name: string; text: string }[]; settings: Record<string, unknown> }; replace(f: (s: { docs: { id: string; text: string }[] }) => void, why?: "sync"): void }; flush(): Promise<void> };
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

test("two browsers on one shared page can add their names, persist them, and keep them in Settings", async ({ page, baseURL, browser }) => {
  const server = await startEdgeServer(new URL(baseURL!).origin);
  const peerCtx = await browser.newContext({ viewport: page.viewportSize() });
  const peer = await peerCtx.newPage();
  try {
    await page.addInitScript(clipboard);
    await page.goto(`${server.url}/app/?test`);
    await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible();
    await page.evaluate(async () => {
      const t = (window as unknown as Tested).DynadoroTest;
      t.core.replace((s) => {
        s.docs.push({ ...s.docs[0]!, id: "names1", kind: "plan", name: "Names", text: "Task A - 10m" } as never);
      });
      await t.flush();
    });
    await page.evaluate(() => {
      location.hash = "#/p/names1";
    });
    await menu(page);
    await pick(page, "Edit together");
    await expect(page.getByText("Live link copied.")).toBeVisible();
    const liveLink = await copied(page);

    // Owner sees "Add your name" and sets "Sam"
    await page.getByRole("button", { name: "Add your name" }).click();
    await page.getByRole("textbox", { name: "Your name" }).fill("Sam");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("button", { name: "Add your name" })).toHaveCount(0);

    // Peer opens live link, sees "Add your name" and sets "Alex"
    await peer.goto(`${liveLink.split("#")[0]}?test#${liveLink.split("#")[1]}`);
    await expect(peer.getByRole("textbox", { name: "Page name" })).toHaveValue("Names", { timeout: 20_000 });
    await peer.getByRole("button", { name: "Add your name" }).click();
    await peer.getByRole("textbox", { name: "Your name" }).fill("Alex");
    await peer.getByRole("button", { name: "Save" }).click();
    await expect(peer.getByRole("button", { name: "Add your name" })).toHaveCount(0);

    // Reloading keeps the name in Settings -> Sync
    await peer.reload();
    await expect(peer.getByRole("button", { name: "Add your name" })).toHaveCount(0);
    const saved = await peer.evaluate(() => (window as unknown as Tested).DynadoroTest.core.state.settings.displayName);
    expect(saved).toBe("Alex");
  } finally {
    await peerCtx.close();
    await page.goto("about:blank");
    await server.close();
  }
});
