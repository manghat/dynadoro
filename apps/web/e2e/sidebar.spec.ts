import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });
interface Hook { core: { state: { docs: { id: string; name: string; dir: string }[]; folders: string[] | null; current: string; settings: Record<string, unknown> }; dispatch(c: object): { folder?: string; docId?: string } }; flush(): Promise<void>; status(p: object): void }
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 700, wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1080;
const title = (page: Page) => page.getByRole("textbox", { name: "Page name" });
const row = (page: Page, name: RegExp | string) => page.getByRole("treeitem", { name: typeof name === "string" ? new RegExp(`^${name},`) : name });
const where = (page: Page) => page.evaluate(() => { const s = (window as unknown as { DynadoroTest: Hook }).DynadoroTest.core.state; return { folders: s.folders ?? [], pages: Object.fromEntries(s.docs.map((d) => [d.name, d.dir])), order: s.docs.map((d) => d.name) }; });
const shown = (page: Page) => page.getByRole("treeitem").evaluateAll((l) => l.map((e) => `${" ".repeat(+e.getAttribute("aria-level")! - 1)}${e.getAttribute("aria-label")!.split(",")[0]}`));
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const mod = process.platform === "darwin" ? "Meta" : "Control";

test.beforeEach(async ({ page }) => {
  await page.goto("./?test"); await expect(title(page)).toHaveValue("Today");
  await page.evaluate(async () => {
    const t = (window as unknown as { DynadoroTest: Hook }).DynadoroTest, { core } = t, home = core.state.current, go = (c: object) => core.dispatch(c);
    go({ do: "newFolder", name: "Clients" }); go({ do: "newFolder", name: "Northwind", dir: "Clients" }); go({ do: "newFolder", name: "Home" });
    for (const [name, dir, text] of [["Ideas", "", ""], ["Launch", "", "Research - 3\nBuild - 5"], ["Mailer", "Clients/Northwind", "Draft - 2"], ["Invoices", "Clients", "March - 1"], ["Garden", "Home", ""]]) go({ do: "newDoc", kind: "project", name, dir, text });
    go({ do: "select", docId: home }); await t.flush();
  });
});
/** With a mouse, in steps, as a hand does. `at`: how far down the row, and how far across. */
async function drag(page: Page, from: Locator, to: Locator, at: { y?: number; x?: number } = {}) {
  const a = (await from.boundingBox())!, b = (await to.boundingBox())!;
  await page.mouse.move(a.x + 60, a.y + a.height / 2); await page.mouse.down(); await page.mouse.move(a.x + 70, a.y + a.height / 2 + 8, { steps: 3 });
  await page.mouse.move(b.x + (at.x ?? 60), b.y + b.height * (at.y ?? 0.5), { steps: 6 }); await page.mouse.up();
}

test.describe("on a wide window", () => {
  test.beforeEach(({ page }) => { test.skip(!wide(page)); });

  test("folders first, then pages; a folder adds up what's left and folds", async ({ page }) => {
    expect(await shown(page)).toEqual(["Clients", " Northwind", "  Mailer", " Invoices", "Home", " Garden", "Ideas", "Launch"]);
    await expect(row(page, "Clients")).toContainText("3"); await expect(row(page, "Launch")).toContainText("8");
    await row(page, "Clients").click(); expect(await shown(page)).toEqual(["Clients", "Home", " Garden", "Ideas", "Launch"]); await expect(row(page, "Clients")).toHaveAttribute("aria-expanded", "false");
    await page.evaluate(() => (window as unknown as { DynadoroTest: Hook }).DynadoroTest.flush()); await page.reload(); await expect(row(page, "Clients")).toHaveAttribute("aria-expanded", "false");
    await page.getByRole("button", { name: "Fold or unfold every folder" }).click(); expect(await shown(page)).toEqual(["Clients", "Home", "Ideas", "Launch"]);
    await page.getByRole("button", { name: "Fold or unfold every folder" }).click(); expect(await shown(page)).toHaveLength(8);
  });
  test("dragging: into a folder, between two rows, out to the top level, and back with Undo", async ({ page }) => {
    await drag(page, row(page, "Launch"), row(page, "Northwind")); expect((await where(page)).pages.Launch).toBe("Clients/Northwind");
    await expect(page.getByText("Moved Launch to Northwind")).toBeVisible(); await undo(page).click(); expect((await where(page)).pages.Launch).toBe(""); await expect(page.getByText("Moved Launch")).toHaveCount(0);
    await drag(page, row(page, "Launch"), row(page, "Ideas"), { y: 0.1, x: 8 }); expect(await shown(page)).toEqual(["Clients", " Northwind", "  Mailer", " Invoices", "Home", " Garden", "Launch", "Ideas"]);
    await drag(page, row(page, "Invoices"), row(page, "Ideas"), { y: 0.9, x: 8 }); expect((await where(page)).pages.Invoices).toBe("");
    await drag(page, row(page, "Home"), row(page, "Clients")); expect((await where(page)).folders).toContain("Clients/Home"); expect((await where(page)).pages.Garden).toBe("Clients/Home");
  });
  test("a folded folder opens when a page rests on it, and Esc calls a drag off", async ({ page }) => {
    await row(page, "Clients").click(); const a = (await row(page, "Launch").boundingBox())!, b = (await row(page, "Clients").boundingBox())!;
    await page.mouse.move(a.x + 60, a.y + 14); await page.mouse.down(); await page.mouse.move(b.x + 60, b.y + 14, { steps: 5 }); await expect(row(page, "Northwind")).toBeVisible();
    await page.keyboard.press("Escape"); await page.mouse.up(); expect((await where(page)).pages.Launch).toBe(""); await expect(page.locator(".side-ghost")).toHaveCount(0); await expect(title(page)).toHaveValue("Today");
  });
  test("pins: the place for them shows while you drag a project, and their numbers come after the plans", async ({ page }) => {
    const pins = page.getByRole("group", { name: "Pinned" }); await expect(pins).toBeHidden();
    const a = (await row(page, "Mailer").boundingBox())!; await page.mouse.move(a.x + 60, a.y + 14); await page.mouse.down(); await page.mouse.move(a.x + 70, a.y + 24, { steps: 3 }); await expect(pins).toContainText("Drop here to keep it at the top");
    const b = (await pins.boundingBox())!; await page.mouse.move(b.x + 60, b.y + b.height / 2, { steps: 5 }); await page.mouse.up();
    await expect(pins.getByRole("button")).toHaveCount(1); expect((await where(page)).pages.Mailer).toBe("Clients/Northwind");
    await page.keyboard.press(process.platform === "darwin" ? "Control+2" : "Alt+2"); await expect(title(page)).toHaveValue("Mailer"); await page.keyboard.press(process.platform === "darwin" ? "Control+1" : "Alt+1"); await expect(title(page)).toHaveValue("Today");
    await row(page, "Mailer").click({ button: "right" }); await page.getByRole("menuitem", { name: "Unpin" }).click(); await expect(pins).toBeHidden();
  });
  test("by keyboard: move about, fold, rename, move, delete and undo", async ({ page }) => {
    await row(page, "Launch").click(); await expect(title(page)).toHaveValue("Launch"); const key = (k: string) => page.keyboard.press(k);
    await key("F2"); await page.keyboard.type("Launch party"); await key("Enter"); await expect(title(page)).toHaveValue("Launch party");
    await key("Alt+Shift+ArrowUp"); expect((await shown(page)).slice(-2)).toEqual(["Launch party", "Ideas"]);
    await key("Alt+Shift+ArrowRight"); expect((await where(page)).pages["Launch party"]).toBe("Home"); await key("Alt+Shift+ArrowLeft"); expect((await where(page)).pages["Launch party"]).toBe("");
    await key("Home"); await key("ArrowLeft"); await expect(row(page, "Clients")).toHaveAttribute("aria-expanded", "false"); await key("F2"); await page.keyboard.type("Work"); await key("Enter");
    expect(await where(page)).toMatchObject({ folders: ["Work", "Work/Northwind", "Home"], pages: { Mailer: "Work/Northwind", Invoices: "Work" } });
    await key("Backspace"); await expect(page.getByText("Deleted Work and its 2 pages")).toBeVisible(); expect((await where(page)).order).not.toContain("Mailer");
    await key(`${mod}+z`); await key(`${mod}+z`); expect((await where(page)).pages.Mailer).toBe("Clients/Northwind");
    await key("Tab"); await expect(page.getByRole("tree")).not.toBeFocused(); // never a trap
  });
  test("deleting the page you're on goes to the next one, and Undo comes back to it", async ({ page }) => {
    await row(page, "Mailer").click(); await expect(title(page)).toHaveValue("Mailer"); await page.keyboard.press("Delete"); await expect(title(page)).toHaveValue("Invoices"); await expect(page.getByText("was deleted somewhere else")).toHaveCount(0);
    await undo(page).click(); await expect(title(page)).toHaveValue("Mailer"); expect((await where(page)).pages.Mailer).toBe("Clients/Northwind");
  });
  test("several at once: into a new folder, named on the spot", async ({ page }) => {
    await row(page, "Launch").click(); await row(page, "Invoices").click({ modifiers: [mod] }); await row(page, "Launch").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move into a new folder" }).click(); const name = page.getByRole("textbox", { name: "Name", exact: true }); await expect(name).toBeFocused(); await page.keyboard.type("Money"); await page.keyboard.press("Enter");
    const w = await where(page), at = w.pages.Launch!; expect(at).toMatch(/Money$/); expect(w.pages.Invoices).toBe(at);
  });
  test("a folder made and not named goes again", async ({ page }) => {
    await page.getByRole("button", { name: "New page or folder" }).click(); await page.getByRole("menuitem", { name: "New folder" }).click(); await expect(page.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
    await page.keyboard.press("Escape"); expect((await where(page)).folders).toEqual(["Clients", "Clients/Northwind", "Home"]);
  });
  test("new in a folder, show only it, set it aside", async ({ page }) => {
    await row(page, "Home").click({ button: "right" }); await page.getByRole("menuitem", { name: "New project" }).click(); await expect(title(page)).toBeFocused(); await page.keyboard.type("Shed"); await expect.poll(async () => (await where(page)).pages.Shed).toBe("Home");
    await row(page, "Clients").click({ button: "right" }); await page.getByRole("menuitem", { name: "Show only this" }).click(); expect(await shown(page)).toEqual(["Northwind", " Mailer", "Invoices"]);
    await page.getByRole("button", { name: "Pages", exact: true }).click(); await row(page, "Northwind").click({ button: "right" }); await page.getByRole("menuitem", { name: "Set aside" }).click(); await expect(row(page, "Clients")).toContainText("1");
  });
  test("jump: finds by any words, and makes what isn't there, folders and all", async ({ page }) => {
    await page.keyboard.press(`${mod}+Shift+k`); const box = page.getByRole("combobox", { name: "Jump to a page, or make one" }); await expect(box).toBeFocused();
    await page.keyboard.type("north mail"); await expect(page.getByRole("option")).toHaveCount(2); await page.keyboard.press("Enter"); await expect(title(page)).toHaveValue("Mailer"); await expect(box).toHaveValue("");
    await page.keyboard.press(`${mod}+Shift+k`); await expect(page.getByRole("listbox", { name: "Where you were" }).getByRole("option").first()).toContainText("Today");
    await page.keyboard.type("clients / Southwind / Poster"); await page.keyboard.press("Enter"); await expect(title(page)).toHaveValue("Poster"); expect((await where(page)).pages.Poster).toBe("Clients/Southwind");
    await page.keyboard.press(`${mod}+Shift+k`); await page.keyboard.type("zzz"); await page.keyboard.press("Escape"); await expect(row(page, "Poster")).toBeVisible();
  });
});

test("signed in, the first page into a folder asks about your Macs, once", async ({ page }) => {
  test.skip(!wide(page)); await page.evaluate(() => (window as unknown as { DynadoroTest: Hook }).DynadoroTest.status({ sync: { state: "ok" } }));
  const ask = page.getByRole("dialog", { name: "Do you use Dynadoro on a Mac?" });
  await drag(page, row(page, "Launch"), row(page, "Home")); await expect(ask).toBeVisible(); await page.getByRole("button", { name: "Not now" }).click(); await expect(ask).toHaveCount(0); expect((await where(page)).pages.Launch).toBe("");
  await drag(page, row(page, "Mailer"), row(page, "Ideas"), { y: 0.9, x: 8 }); expect((await where(page)).pages.Mailer).toBe(""); // out of one is fine
  await drag(page, row(page, "Launch"), row(page, "Home")); await page.getByRole("button", { name: "My Macs are updated" }).click(); await expect.poll(async () => (await where(page)).pages.Launch).toBe("Home"); await expect(ask).toHaveCount(0);
  await drag(page, row(page, "Ideas"), row(page, "Home")); expect((await where(page)).pages.Ideas).toBe("Home");
});

test.describe("on a smaller one", () => {
  test.beforeEach(async ({ page }) => { test.skip(wide(page)); await page.getByRole("button", { name: isPhone(page) ? "Pages" : "Show the sidebar", exact: true }).click(); });
  const sheet = (page: Page) => page.getByRole("dialog", { name: "Pages" }), one = (page: Page, name: RegExp) => sheet(page).getByRole("region", { name: "Folders and pages" }).getByRole("button", { name });
  const more = (page: Page, name: string) => page.getByRole("button", { name: `More for ${name}` }).click();

  test("folders fold, and a page moves, pins and goes from its menu", async ({ page }) => {
    await one(page, /^Clients,/).click(); await expect(one(page, /^Invoices,/)).toHaveCount(0); await one(page, /^Clients,/).click();
    await more(page, "Launch"); await page.getByRole("menuitem", { name: "Move to…" }).click(); await page.getByRole("menuitem", { name: /^Northwind/ }).click(); await expect.poll(async () => (await where(page)).pages.Launch).toBe("Clients/Northwind"); await expect(sheet(page)).toBeVisible();
    await more(page, "Launch"); await page.getByRole("menuitem", { name: "Pin to the top" }).click(); await expect(sheet(page).getByRole("region", { name: "Pinned" }).getByRole("button", { name: /^Launch,/ })).toBeVisible();
    await more(page, "Garden"); await page.getByRole("menuitem", { name: "Delete", exact: true }).click(); await expect(one(page, /^Garden,/)).toHaveCount(0);
    await one(page, /^Mailer,/).click(); await expect(title(page)).toHaveValue("Mailer"); await expect(sheet(page)).toHaveCount(0);
  });
  test("a new folder is named in place, and a page goes into it", async ({ page }) => {
    await sheet(page).getByRole("button", { name: "New page or folder" }).click(); await page.getByRole("menuitem", { name: "New folder" }).click(); const name = page.getByRole("textbox", { name: "Name", exact: true }); await expect(name).toBeFocused(); await name.fill("Taxes"); await name.press("Enter");
    await expect(one(page, /^Taxes,/)).toBeVisible(); await more(page, "Taxes"); await page.getByRole("menuitem", { name: "New project" }).click(); await expect(title(page)).toBeFocused(); await title(page).fill("Return"); await expect.poll(async () => (await where(page)).pages.Return).toBe("Taxes");
  });
});
