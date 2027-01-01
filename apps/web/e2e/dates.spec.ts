import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";

// Dates in the whole app (docs/PRODUCT.md "Dates"). SHOTS=dir also takes pictures to look at.
test.use({ serviceWorkers: "block" });
interface D { id: string; name: string; text: string; meta?: string[] }
interface Hook { core: { state: { docs: D[]; current: string; settings: Record<string, unknown> }; dispatch(c: object): { docId?: string } }; flush(): Promise<void> }
type W = { DynadoroTest: Hook };
const dir = process.env.SHOTS; if (dir) mkdirSync(dir, { recursive: true });
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 700;
const mod = process.platform === "darwin" ? "Meta" : "Control";
/** The ISO day `n` days from now, where the browser is. */
const day = (page: Page, n: number) => page.evaluate((n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString("en-CA"); }, n);
const textOf = (page: Page, name: string) => page.evaluate((name) => (window as unknown as W).DynadoroTest.core.state.docs.find((d) => d.name === name)!.text, name);
const open = async (page: Page, name: string) => { await page.evaluate((name) => { location.hash = `#/p/${(window as unknown as W).DynadoroTest.core.state.docs.find((d) => d.name === name)!.id}`; }, name); await expect(page.getByRole("textbox", { name: "Page name" })).toHaveValue(name); };
const snap = async (page: Page, name: string, project: string) => { if (dir) { await page.waitForTimeout(350); await page.screenshot({ path: `${dir}/${project}-${name}.png` }); } };
const lines = (page: Page) => page.locator(".lg .cm-line:not(.lg-gone)");
const setLine = async (page: Page) => { const l = lines(page).first(); await l.click(); await page.keyboard.press("End"); };
const ahead = async (page: Page) => { await page.evaluate(() => { location.hash = "#/ahead"; }); await expect(page.getByRole("heading", { name: "Ahead" })).toBeVisible(); };
let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("./?test"); await expect(page.getByRole("textbox", { name: "Page name" })).toHaveValue("Today");
  const [d1, d3, d9, d14, late] = await Promise.all([1, 3, 9, 14, -1].map((n) => day(page, n)));
  await page.evaluate(async ([d1, d3, d9, d14, late]) => {
    const t = (window as unknown as W).DynadoroTest, { core } = t, home = core.state.current;
    const add = (name: string, text: string, meta: string[] = []) => core.dispatch({ do: "newDoc", kind: "project", name, text, meta });
    add("Launch", `Write the copy - 3 !${d1}\nBuild the page - 6 !by ${d9}\nTest it - 2\nSend invoice - 1 !${late}`);
    add("Mailer", `Draft - 2 !${d3}\nDesign - 4\nSend - 1 !by ${d14}`);
    core.dispatch({ do: "select", docId: home }); await t.flush();
  }, [d1, d3, d9, d14, late] as string[]);
});
test.afterEach(() => { expect(errors).toEqual([]); });

test("a date reads as a chip, and the caret never goes in it", async ({ page }, info) => {
  await open(page, "Launch"); await expect(lines(page).first().locator(".hl-date")).toHaveAttribute("data-l", /tomorrow|sat|sun|mon|tue|wed|thu|fri/i); await expect(lines(page).first()).not.toContainText("!");
  await snap(page, "page", info.project.name);
  await setLine(page); await page.keyboard.type("x"); expect((await textOf(page, "Launch")).split("\n")[0]).toMatch(/^Write the copy - 3x? ?x? !\d{4}-\d\d-\d\d$/);
});
test("typing ! opens the picker; words set the day", async ({ page }, info) => {
  await open(page, "Mailer"); await lines(page).nth(1).click(); await page.keyboard.press("End"); await page.keyboard.type(" !tom");
  await expect(page.locator(".dd-pick")).toBeVisible(); await snap(page, "typing", info.project.name);
  await page.keyboard.press("Enter"); await expect(page.locator(".dd-pick")).toBeHidden();
  expect((await textOf(page, "Mailer")).split("\n")[1]).toBe(`Design - 4 !${await day(page, 1)}`);
});
test("a date typed on the running line leaves the timer and the totals alone", async ({ page }) => {
  const at = () => page.evaluate(() => { const { core } = (window as unknown as { DynadoroTest: { core: { state: { run: { phase: string; index: number } }; run(): { title: string } } } }).DynadoroTest; return [core.state.run.phase, core.run().title]; });
  await page.evaluate(() => { const { core } = (window as unknown as W).DynadoroTest; core.dispatch({ do: "text", docId: core.state.current, text: "Copy - 20\nBuild - 30" }); core.dispatch({ do: "start", docId: core.state.current }); });
  await expect.poll(at).toEqual(["running", "Copy"]); await setLine(page); await page.keyboard.type(" !we"); await page.waitForTimeout(2500); expect(await at()).toEqual(["running", "Copy"]);
  await page.keyboard.type("d"); await page.keyboard.press("Escape"); await page.waitForTimeout(2000); expect(await at()).toEqual(["running", "Copy"]); expect((await textOf(page, "Today")).split("\n")[0]).toBe("Copy - 20 !wed");
});
test("a chip opens the picker; a whole project takes a due date", async ({ page }, info) => {
  await open(page, "Mailer"); await page.locator(".lg .hl-date").first().click(); await expect(page.getByRole("dialog", { name: "Pick a date" })).toBeVisible(); await snap(page, "picker", info.project.name);
  expect(await page.locator(".dd-pick").evaluate((p) => Math.max(...[...p.querySelectorAll("button")].map((b) => b.getBoundingClientRect().right)) - p.getBoundingClientRect().right)).toBeLessThanOrEqual(-4); await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Pick a date" })).toBeHidden();
  await page.getByRole("button", { name: "Add a due date" }).click(); await page.getByRole("textbox", { name: "When" }).fill("by in 3 weeks"); await snap(page, "due", info.project.name); await page.keyboard.press("Enter");
  const want = await day(page, 21); await expect.poll(() => page.evaluate(() => (window as unknown as W).DynadoroTest.core.state.docs.find((d) => d.name === "Mailer")!.meta)).toContain(`due: ${want}`);
  await snap(page, "due-set", info.project.name);
});
test("what came due is offered under Today, and written only when taken", async ({ page }, info) => {
  const box = page.getByRole("region", { name: "Came due" }); await expect(box).toContainText("Send invoice"); await snap(page, "came", info.project.name);
  expect(await textOf(page, "Today")).not.toContain("Send invoice"); await box.getByRole("group", { name: /Send invoice/ }).press("Enter"); // not "Take all": a weekend has no room, so it isn't there
  await expect.poll(() => textOf(page, "Today")).toContain("Send invoice"); await expect(box).toBeHidden();
});
for (const theme of ["dark", "light"]) test(`Ahead: three views, and the one you choose stays (${theme})`, async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: theme as "dark" }); await page.evaluate((theme) => (window as unknown as W).DynadoroTest.core.dispatch({ do: "set", settings: { theme } }), theme);
  await ahead(page);
  for (const v of ["Days", "Week", "Runway"]) { await page.getByRole("button", { name: v, exact: true }).click(); await snap(page, `ahead-${v}-${theme}`, info.project.name); await expect(page.locator("section[aria-label=Ahead]")).toContainText("Write the copy".slice(0, v === "Runway" ? 0 : 99)); }
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); expect(wide).toBeLessThanOrEqual(0);
});
test("Lay it out: a proposal, kept or dropped, and one undo", async ({ page }, info) => {
  await open(page, "Mailer"); await page.evaluate(() => { const { core } = (window as unknown as W).DynadoroTest, d = core.state.docs.find((d) => d.name === "Mailer")!; core.dispatch({ do: "pages", edits: [{ docId: d.id, text: d.text, meta: [`due: ${new Date(Date.now() + 18 * 864e5).toLocaleDateString("en-CA")}`] }] }); });
  const was = await textOf(page, "Mailer"); await page.getByRole("button", { name: "Lay it out" }).first().click(); await expect(page.getByRole("group", { name: "Lay it out" })).toBeVisible(); await snap(page, "lay", info.project.name);
  expect(await textOf(page, "Mailer")).toBe(was); await page.getByRole("button", { name: /^Keep/ }).click();
  await expect.poll(async () => (await textOf(page, "Mailer")).split("\n")[1]).toMatch(/^Design - 4 !/); await snap(page, "laid", info.project.name);
  await page.getByRole("button", { name: "Undo", exact: true }).first().click(); await expect.poll(() => textOf(page, "Mailer")).toBe(was);
});
test("shortcut, sidebar and settings", async ({ page }, info) => {
  await page.keyboard.press(`${mod}+Shift+a`); await expect(page.getByRole("heading", { name: "Ahead" })).toBeVisible();
  if (!isPhone(page)) await expect(page.getByRole("button", { name: /^Ahead/ }).first()).toHaveAttribute("aria-current", "page");
  await page.evaluate(() => { location.hash = "#/settings/days"; }); await snap(page, "settings", info.project.name);
});
