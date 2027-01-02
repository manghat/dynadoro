import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });
interface Hook { core: { state: { docs: { id: string; name: string; text: string; dir: string }[]; current: string; settings: Record<string, unknown> }; dispatch(c: object): { docId?: string } }; flush(): Promise<void> }
const title = (page: Page) => page.getByRole("textbox", { name: "Page name" }), map = (page: Page) => page.getByRole("region", { name: "Map" }), tree = (page: Page) => page.getByRole("tree", { name: "Every project" });
const row = (page: Page, name: string) => tree(page).getByRole("treeitem", { name: new RegExp(`^${name},`) }), list = (page: Page, name: string) => map(page).getByRole("region", { name });
const text = (page: Page, name: string) => page.evaluate((n) => (window as unknown as { DynadoroTest: Hook }).DynadoroTest.core.state.docs.find((d) => d.name === n)?.text ?? null, name);
const shown = (page: Page) => tree(page).getByRole("treeitem").evaluateAll((l) => l.map((e) => `${" ".repeat(+e.getAttribute("aria-level")! - 1)}${e.getAttribute("aria-label")!.split(",")[0]}`));
const mod = process.platform === "darwin" ? "Meta" : "Control", toggle = (page: Page) => page.keyboard.press(`${mod}+Shift+Backslash`);
async function drag(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!, b = (await to.boundingBox())!;
  await page.mouse.move(a.x + 60, a.y + a.height / 2); await page.mouse.down(); await page.mouse.move(a.x + 70, a.y + a.height / 2 + 8, { steps: 3 }); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 }); await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 1080);
  await page.goto("./?test"); await expect(title(page)).toHaveValue("Today");
  await page.evaluate(async () => {
    const t = (window as unknown as { DynadoroTest: Hook }).DynadoroTest, { core } = t, go = (c: object) => core.dispatch(c), today = core.state.current;
    go({ do: "text", docId: today, text: "Email - 20" }); go({ do: "set", settings: { planFor: [{ name: "Today", id: today }, { name: "Someday" }] } });
    go({ do: "newFolder", name: "Clients" }); go({ do: "newFolder", name: "Home" });
    for (const [name, dir, text] of [["Launch", "", "Research - 3\nBuild\n  Draft - 2\n  Ship - 1"], ["Mailer", "Clients", "Copy - 2"], ["Garden", "Home", ""]]) go({ do: "newDoc", kind: "project", name, dir, text });
    go({ do: "select", docId: core.state.docs.find((d) => d.name === "Launch")!.id }); await t.flush();
  });
  await page.reload(); await page.getByRole("treeitem", { name: /^Launch,/ }).click(); await expect(title(page)).toHaveValue("Launch");
});

test("every project with its next step and what's left, beside the lists; Esc brings the page back", async ({ page }) => {
  await page.getByRole("button", { name: "The map: every project at once" }).click();
  await expect(map(page).getByRole("heading", { level: 1 })).toHaveText("8 pomodoros left in 2 projects"); await expect(map(page)).toContainText("Nothing is planned for Today yet.");
  expect(await shown(page)).toEqual(["Clients", " Mailer", "Home", " Garden", "Launch"]);
  await expect(row(page, "Launch")).toContainText("Research+2"); await expect(row(page, "Garden")).toContainText("Nothing written yet"); await expect(row(page, "Launch")).toContainText("today");
  await expect(list(page, "Today")).toContainText(/20m, done by/); await expect(list(page, "Someday")).toContainText("Drop a project here"); await expect(title(page)).toHaveCount(0);
  await page.keyboard.press("Escape"); await expect(map(page)).toHaveCount(0); await expect(title(page)).toHaveValue("Launch");
});
test("the caret and what you were writing are there when you come back, and Back doesn't stop at the map", async ({ page }) => {
  const ed = page.locator(".cm-content"); await ed.click(); await page.keyboard.press(`${mod}+ArrowDown`); await page.keyboard.press("End"); await page.keyboard.type(" x");
  await toggle(page); await expect(map(page)).toBeVisible(); await page.keyboard.type("lost"); await toggle(page); await expect(ed).toBeFocused(); await page.waitForTimeout(80); await page.keyboard.type("yz");
  await expect.poll(() => text(page, "Launch")).toContain("Ship - 1 xyz"); expect(await text(page, "Launch")).not.toContain("lost");
  await toggle(page); await row(page, "Mailer").dblclick({ position: { x: 90, y: 14 } }); await expect(title(page)).toHaveValue("Mailer"); await expect(map(page)).toHaveCount(0);
  await page.goBack(); await expect(title(page)).toHaveValue("Launch"); await expect(map(page)).toHaveCount(0);
});
test("a click shows a project's steps, and one of them goes to its line", async ({ page }) => {
  await toggle(page); await row(page, "Launch").click(); await expect(row(page, "Launch")).toHaveAttribute("aria-expanded", "true"); await expect(tree(page).getByRole("button", { name: "Ship" })).toBeVisible();
  await page.keyboard.press("ArrowLeft"); await expect(tree(page).getByRole("button", { name: "Ship" })).toHaveCount(0); await map(page).getByRole("button", { name: "Show all steps" }).click(); await expect(tree(page).getByRole("button", { name: "Copy" })).toBeVisible();
  await tree(page).getByRole("button", { name: "Copy" }).click(); await expect(title(page)).toHaveValue("Mailer"); await expect(map(page)).toHaveCount(0);
});
test("planning: a key, a drop, a move between lists, off again, each with Undo", async ({ page }) => {
  await toggle(page); await row(page, "Mailer").click(); await page.keyboard.press("1"); await expect(page.getByText("Added Copy to Today")).toBeVisible(); expect(await text(page, "Today")).toMatch(/^Email - 20\n\[\[.*Copy\]\] - 2p$/);
  await expect(row(page, "Mailer")).toContainText("Today"); await expect(map(page)).toContainText("2 pomodoros planned for Today."); await page.keyboard.press(`${mod}+z`); await expect.poll(() => text(page, "Today")).toBe("Email - 20");
  await drag(page, row(page, "Launch"), list(page, "Today")); await expect(list(page, "Today")).toContainText("Research");
  await drag(page, list(page, "Today").getByRole("button", { name: "Research" }).first(), list(page, "Someday")); await expect(list(page, "Someday")).toContainText("Research"); expect(await text(page, "Today")).toBe("Email - 20");
  await list(page, "Someday").getByText("Research").hover(); await list(page, "Someday").getByRole("button", { name: "Take Research off Someday" }).click(); await expect(list(page, "Someday")).toContainText("Drop a project here");
  await page.getByRole("button", { name: "Undo", exact: true }).click(); await expect(list(page, "Someday")).toContainText("Research"); await expect(map(page)).toBeVisible();
  await row(page, "Mailer").click({ button: "right" }); await page.getByRole("menuitem", { name: /Next step to Today/ }).click(); await expect(list(page, "Today")).toContainText("Copy");
});
test("only what has nothing planned; the page under the map can be deleted and brought back without leaving it", async ({ page }) => {
  await toggle(page); await row(page, "Mailer").click(); await page.keyboard.press("1"); await map(page).getByRole("button", { name: "Nothing planned" }).click(); expect(await shown(page)).toEqual(["Launch"]);
  await map(page).getByRole("button", { name: "Gone quiet" }).click(); await expect(tree(page)).toContainText("Nothing has gone quiet."); await map(page).getByRole("button", { name: "Everything" }).click();
  await row(page, "Launch").click(); await page.keyboard.press("Backspace"); await expect(row(page, "Launch")).toHaveCount(0); await expect(map(page)).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click(); await expect(row(page, "Launch")).toBeVisible(); await expect(map(page)).toBeVisible();
  await page.keyboard.press("Escape"); await expect(title(page)).toBeVisible();
});
test("Find, Jump, Settings and a smaller window each put it away", async ({ page }) => {
  await toggle(page); await page.keyboard.press(`${mod}+f`); await expect(map(page)).toHaveCount(0); await expect(page.locator("[data-find] input")).toBeFocused(); await page.keyboard.press("Escape");
  await toggle(page); await page.keyboard.press(`${mod}+Shift+k`); await expect(page.getByRole("combobox", { name: /Jump to a page/ })).toBeFocused(); await expect(map(page)).toHaveCount(0); await page.keyboard.press("Escape");
  await toggle(page); await page.keyboard.press(`${mod}+Comma`); await expect(page.getByRole("heading", { name: "Settings" }).first()).toBeVisible(); await expect(map(page)).toHaveCount(0);
  await toggle(page); await expect(map(page)).toBeVisible(); await page.setViewportSize({ width: 760, height: 800 }); await expect(map(page)).toHaveCount(0);
});
