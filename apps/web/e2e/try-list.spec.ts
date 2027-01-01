// Things to try, for someone new: done for real, with a mouse at a desk and a finger on a phone.
import { expect, test, type Page } from "@playwright/test";

const list = (p: Page) => p.getByRole("region", { name: "Things to try" }), did = (p: Page) => list(p).locator("[data-try][data-did]").evaluateAll((a) => a.map((x) => (x as HTMLElement).dataset.try));
const num = async (p: Page, n: number) => { const l = p.locator(".lg .cm-line").nth(n).locator(".hl-num"); await l.scrollIntoViewIfNeeded(); const b = (await l.boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const; };
const flush = (p: Page) => p.evaluate(() => (window as unknown as { DynadoroTest: { flush(): Promise<void> } }).DynadoroTest.flush());

test("at a desk: everything ticks from doing it, and it's put away and brought back", async ({ page, isMobile }, info) => {
  test.skip(!!isMobile || info.project.name === "tablet"); await page.goto("./?test"); await expect(list(page)).toBeVisible(); await expect(list(page).getByRole("button")).toHaveCount(5);
  await list(page).getByRole("button", { name: /^Write something/ }).click(); await page.keyboard.type("Reply to Sam - 10"); expect(await did(page)).toEqual([]);
  await expect.poll(() => did(page)).toEqual(["write"]);
  const [x, y] = await num(page, 2); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 30, { steps: 5 }); await page.mouse.move(x, y - 60, { steps: 5 }); await page.keyboard.press("Escape"); await page.mouse.up();
  expect(await did(page)).toEqual(["write"]); // called off
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 60, { steps: 8 }); await page.waitForTimeout(100); await page.mouse.up(); await expect.poll(() => did(page)).toEqual(["write", "turn"]);
  await page.keyboard.press("ControlOrMeta+Enter"); await expect.poll(() => did(page)).toEqual(["write", "start", "turn"]);
  await list(page).hover(); await list(page).getByRole("button", { name: "Put away" }).click(); await expect(list(page)).toHaveCount(0); await expect(page.getByText("It’s under “How this works” if you want it back.")).toBeVisible();
  await flush(page); await page.reload(); await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible(); await expect(list(page)).toHaveCount(0);
  await page.getByRole("button", { name: "More for this page" }).click(); await page.getByRole("menuitem", { name: "How this works" }).click();
  await page.locator("#guide").getByRole("button", { name: "Things to try" }).click(); expect(await did(page)).toEqual(["write", "start", "turn"]);
  await page.keyboard.press("ControlOrMeta+d"); await expect.poll(() => did(page)).toEqual(["write", "start", "done", "turn"]);
  await flush(page); await page.reload(); await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible(); await expect(list(page)).toHaveCount(0);
});
test("on a phone: a card under the page, with swipes and a held number", async ({ page, isMobile, browserName }) => {
  test.skip(!isMobile || browserName !== "chromium", "fingers need Chromium's own input"); await page.goto("./?test"); await expect(list(page)).toBeVisible();
  await expect(list(page).getByRole("button", { name: "Tap Start" })).toBeVisible(); for (const b of await list(page).getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const cdp = await page.context().newCDPSession(page), send = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const finger = async (x: number, y: number, dx: number, dy: number, hold = 0) => { await send("touchStart", x, y); await page.waitForTimeout(hold); for (let i = 1; i <= 8; i++) { await send("touchMove", x + (dx * i) / 8, y + (dy * i) / 8); await page.waitForTimeout(16); } await page.waitForTimeout(90); await send("touchEnd"); await page.waitForTimeout(300); };
  let [x, y] = await num(page, 2); await finger(x, y, 0, -60, 520); await expect.poll(() => did(page)).toEqual(["turn"]);
  await page.getByRole("button", { name: /^Start/ }).first().click(); await expect.poll(() => did(page)).toEqual(["start", "turn"]);
  [x, y] = await num(page, 4); await finger(120, y, 110, 0); await expect.poll(() => did(page)).toEqual(["start", "done", "turn"]);
  [x, y] = await num(page, 5); await finger(260, y, -130, 0); await expect.poll(() => did(page)).toEqual(["start", "done", "turn", "left"]);
});
test("someone who was here before this version has no list", async ({ page }) => {
  await page.goto("./?test"); await expect(list(page)).toBeVisible(); await flush(page);
  await page.evaluate(() => localStorage.removeItem("dynadoro.try")); await page.reload(); await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible(); await expect(list(page)).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("dynadoro.try"))).toBeNull();
});
test("pages from the old app at this address move in without the list", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("tempo.v2", JSON.stringify({ v: 4, current: "a", docs: [{ id: "a", kind: "plan", name: "Mine", text: "Work - 20" }], settings: {} })));
  await page.goto("./?test"); await expect(page.getByRole("textbox", { name: "Page name" })).toHaveValue("Mine"); await expect(list(page)).toHaveCount(0);
});
