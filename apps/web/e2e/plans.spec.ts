import { expect, test, type Locator, type Page } from "@playwright/test";

// Plans at the top, the question before a new one, the menu on a bullet, and plans in Ahead (docs/PRODUCT.md "Plans at the top").
test.use({ serviceWorkers: "block" });
interface D { id: string; name: string; kind: string; text: string; updated: number; progress: Record<string, number>; folded: Record<string, boolean> }
interface Hook { core: { state: { docs: D[]; current: string; settings: { planFor: { name: string; id?: string }[] } }; lines(d: D): { key: string }[]; dispatch(c: object): { docId?: string }; replace(f: (s: { docs: D[] }) => void): void }; flush(): Promise<void> }
type W = { DynadoroTest: Hook };
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 700, wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1080;
const mac = process.platform === "darwin", mod = mac ? "Meta" : "Control";
const title = (page: Page) => page.getByRole("textbox", { name: "Page name" });
const doc = (page: Page, name: string) => page.evaluate((n) => { const d = (window as unknown as W).DynadoroTest.core.state.docs.find((d) => d.name === n); return d ? { id: d.id, text: d.text, progress: { ...d.progress }, folded: Object.keys(d.folded ?? {}) } : null; }, name);
const text = async (page: Page, name: string) => (await doc(page, name))?.text;
const lists = (page: Page) => page.evaluate(() => (window as unknown as W).DynadoroTest.core.state.settings.planFor.map((x) => x.name));
const goTo = async (page: Page, name: string) => { await page.evaluate((id) => { location.hash = `#/p/${id}`; }, (await doc(page, name))!.id); await expect(title(page)).toHaveValue(name); };
const LAUNCH = "Research - 3\n  Pricing - 1\n  Reviews - 2\nBuild - 5";
let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("./?test"); await expect(title(page)).toHaveValue("Today");
  await page.evaluate(async (text) => {
    const t = (window as unknown as W).DynadoroTest, { core } = t, home = core.state.current, add = (kind: string, name: string, text: string) => core.dispatch({ do: "newDoc", kind, name, text }).docId!;
    add("project", "Launch", text); const trip = add("plan", "Trip", "Pack - 20"), old = add("plan", "Party", "\u2713 Cake - 20"); add("plan", "Loose", "Call - 5");
    core.dispatch({ do: "keepPlan", docId: trip, on: true }); core.dispatch({ do: "listPlan", docId: old });
    core.replace((s) => { s.docs.find((d) => d.id === old)!.updated = Date.now() - 8 * 864e5; });
    core.dispatch({ do: "select", docId: home }); await t.flush();
  }, LAUNCH);
});
test.afterEach(() => { expect(errors).toEqual([]); });

/** The plans, wherever this size keeps them. */
async function plans(page: Page): Promise<Locator> {
  if (wide(page)) return page.getByRole("group", { name: "Plans" });
  await page.getByRole("button", { name: isPhone(page) ? "Pages" : "Show the sidebar", exact: true }).click(); return page.getByRole("dialog", { name: "Pages" }).getByRole("region", { name: "Plans" });
}
const names = (box: Locator) => box.getByRole("button").evaluateAll((l) => l.map((b) => b.getAttribute("aria-label") ?? b.textContent!).filter((x) => !x.startsWith("More for")).map((x) => x.split(",")[0]!.replace(/\d+$/, "")));
async function menuOf(page: Page, box: Locator, name: string) { if (wide(page)) await box.getByRole("button", { name: new RegExp(`^${name},`) }).click({ button: "right" }); else await box.getByRole("button", { name: `More for ${name}` }).click(); }

test("plans are at the top; a finished one, and one on no list, are under Other plans", async ({ page }) => {
  let box = await plans(page); await expect.poll(() => names(box)).toEqual(["Today", "Trip", "Someday", "Other plans"]);
  const tree = wide(page) ? page.getByRole("tree") : page.getByRole("region", { name: "Folders and pages" }); await expect(tree).toContainText("Launch"); await expect(tree).not.toContainText("Trip");
  const other = box.getByRole("button", { name: /^Other plans/ }); await expect(other).toHaveAttribute("aria-expanded", "false"); await other.click(); expect(await names(box)).toEqual(["Today", "Trip", "Someday", "Other plans", "Party", "Loose"]);
  await menuOf(page, box, "Loose"); await page.getByRole("menuitem", { name: "Keep at the top" }).click(); await expect.poll(() => lists(page)).toContain("Loose"); await expect.poll(() => names(box)).toEqual(["Today", "Trip", "Loose", "Someday", "Other plans", "Party"]);
  await menuOf(page, box, "Trip"); await page.getByRole("menuitem", { name: /^Put away/ }).click(); await expect.poll(() => lists(page)).not.toContain("Trip"); expect(await text(page, "Trip")).toBe("Pack - 20");
  await page.getByRole("button", { name: "Undo", exact: true }).click(); await expect.poll(() => lists(page)).toContain("Trip");
  // Today stays: there is nothing to put away.
  if (!wide(page) && !(await box.isVisible())) box = await plans(page);
  await menuOf(page, box, "Today"); await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible(); await expect(page.getByRole("menuitem", { name: /^Put away/ })).toHaveCount(0);
});
test("Someday's row makes its page the first time", async ({ page }) => {
  const box = await plans(page); await box.getByRole("button", { name: "Someday" }).click(); await expect(title(page)).toHaveValue("Someday"); expect(await lists(page)).toEqual(["Today", "Someday", "Trip", "Party"]);
  expect(await page.evaluate(() => { const s = (window as unknown as W).DynadoroTest.core.state; return s.settings.planFor[1]!.id === s.current; })).toBe(true);
});
test("deleting a plan takes it off the lists, and Undo puts both back", async ({ page }) => {
  const box = await plans(page); await menuOf(page, box, "Trip"); await page.getByRole("menuitem", { name: "Delete", exact: true }).click(); await expect.poll(() => doc(page, "Trip")).toBeNull(); expect(await lists(page)).not.toContain("Trip");
  await page.getByRole("button", { name: "Undo", exact: true }).click(); await expect.poll(() => text(page, "Trip")).toBe("Pack - 20"); expect(await lists(page)).toContain("Trip");
});
test("the plans' numbers", async ({ page }) => {
  test.skip(!wide(page)); await page.keyboard.press(`${mac ? "Control" : "Alt"}+2`); await expect(title(page)).toHaveValue("Trip");
});

// ─── New plan ───
const ask = (page: Page) => page.getByRole("dialog", { name: "What’s the plan for?" });
async function newPlan(page: Page) {
  if (isPhone(page)) { await page.getByRole("button", { name: "New page", exact: true }).click(); await page.getByRole("menuitem", { name: /^New plan/ }).click(); } else await page.keyboard.press(`${mod}+Alt+KeyN`);
  await expect(ask(page)).toBeVisible(); await expect(ask(page).getByRole("textbox", { name: "Name" })).toBeFocused();
}
test("a new plan is asked about first, and then it's at the top, ready to write on", async ({ page }) => {
  await newPlan(page); await expect(ask(page).getByRole("button", { name: "Make the plan" })).toBeDisabled(); await expect(ask(page)).toContainText("For a certain day you don’t need one");
  await page.keyboard.type("Lisbon trip"); await expect(ask(page)).toContainText("It stays at the top"); await page.keyboard.press("Enter"); await expect(ask(page)).toHaveCount(0);
  await expect(title(page)).toHaveValue("Lisbon trip"); expect(await lists(page)).toContain("Lisbon trip"); await expect(page.locator(".lg-ed [contenteditable=true]")).toBeFocused(); await page.keyboard.type("Pack - 20"); await expect.poll(() => text(page, "Lisbon trip")).toBe("Pack - 20");
});
test("the installed app's New plan asks too, and makes nothing by itself", async ({ page }) => {
  const n = () => page.evaluate(() => (window as unknown as W).DynadoroTest.core.state.docs.length), was = await n();
  await page.evaluate(() => { location.hash = "#/new"; }); await expect(page.getByRole("dialog")).toBeVisible(); expect(await n()).toBe(was);
});
test("a name that is a day offers Ahead, and the plan is still one button away", async ({ page }) => {
  await newPlan(page); await page.keyboard.type("next week"); await expect(ask(page)).toContainText("Next week is in Ahead already"); await page.keyboard.press("Enter"); await expect(page.getByRole("heading", { name: "Ahead" })).toBeVisible(); expect(await doc(page, "next week")).toBeNull();
  await goTo(page, "Today"); await newPlan(page); await page.keyboard.type("fri"); await expect(ask(page).getByRole("button", { name: "Open Ahead" })).toBeVisible(); await ask(page).getByRole("button", { name: "Make a plan anyway" }).click(); await expect(title(page)).toHaveValue("fri");
});
test("a name you have already opens that plan", async ({ page }) => {
  await newPlan(page); await page.keyboard.type("trip"); await expect(ask(page)).toContainText("You have a plan called Trip already."); await page.keyboard.press("Enter"); await expect(title(page)).toHaveValue("Trip");
  expect(await page.evaluate(() => (window as unknown as W).DynadoroTest.core.state.docs.filter((d) => d.name.toLowerCase() === "trip").length)).toBe(1);
});
test("Esc, Back and Not now close the question, and nothing is made", async ({ page }) => {
  await goTo(page, "Launch"); const n = () => page.evaluate(() => (window as unknown as W).DynadoroTest.core.state.docs.length), was = await n();
  await newPlan(page); await page.keyboard.press("Escape"); await expect(ask(page)).toHaveCount(0);
  await newPlan(page); await page.evaluate(() => history.back()); await expect(ask(page)).toHaveCount(0); await expect(title(page)).toHaveValue("Launch");
  await newPlan(page); await ask(page).getByRole("button", { name: "Not now" }).click(); await expect(ask(page)).toHaveCount(0); expect(await n()).toBe(was);
});

// ─── A bullet's menu, and the fold key ───
test.describe("with a mouse and a keyboard", () => {
  test.beforeEach(async ({ page }) => { test.skip(!wide(page), "a finger has the swipes and the key row"); await goTo(page, "Launch"); });
  const line = (page: Page, n: number) => page.locator(".lg .cm-line:not(.lg-gone)").nth(n);
  const bullet = async (page: Page, n: number) => { await line(page, n).hover(); await page.locator(`[data-grip="${n}"]`).click({ button: "right" }); await expect(page.getByRole("menu", { name: "This line" })).toBeVisible(); };
  const pick = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name }).click();

  test("Delete takes what's under the line, and Undo brings it back with its pomodoros", async ({ page }) => {
    await page.evaluate(() => { const { core } = (window as unknown as W).DynadoroTest, d = core.state.docs.find((d) => d.name === "Launch")!; core.dispatch({ do: "logPomodoro", docId: d.id, key: core.lines(d)[1]!.key, index: 0 }); });
    const was = (await doc(page, "Launch"))!; expect(Object.values(was.progress)).toEqual([1]);
    await bullet(page, 0); await pick(page, "Delete"); await expect.poll(() => text(page, "Launch")).toBe("Build - 5"); await expect(page.getByText("Deleted, with 2 lines under it")).toBeVisible();
    await page.getByRole("button", { name: "Undo", exact: true }).click(); await expect.poll(() => text(page, "Launch")).toBe(was.text); expect((await doc(page, "Launch"))!.progress).toEqual(was.progress);
  });
  test("the last line can go too; once the page has changed, the note's Undo leaves it alone", async ({ page }) => {
    await bullet(page, 3); await pick(page, "Delete"); await expect.poll(() => text(page, "Launch")).toBe("Research - 3\n  Pricing - 1\n  Reviews - 2"); await page.keyboard.type("x");
    const now = await text(page, "Launch"); await page.getByRole("button", { name: "Undo", exact: true }).click(); await expect(page.getByText("The page has changed since")).toBeVisible(); expect(await text(page, "Launch")).toBe(now);
    await bullet(page, 0); await pick(page, "Delete"); await expect.poll(() => text(page, "Launch")).toBe("");
  });
  test("an edit from elsewhere while the menu is open: it doesn't act on another line", async ({ page }) => {
    await bullet(page, 1); await page.evaluate(() => { const { core } = (window as unknown as W).DynadoroTest, d = core.state.docs.find((d) => d.name === "Launch")!; core.dispatch({ do: "text", docId: d.id, text: `First - 1\n${d.text}` }); });
    await expect(page.getByRole("menuitem", { name: "Delete" })).toHaveCount(0); await pick(page, /^The page changed/); expect(await text(page, "Launch")).toBe(`First - 1\n${LAUNCH}`);
  });
  test("the same while the lists are open", async ({ page }) => {
    await bullet(page, 3); await pick(page, /^Plan for/); const menu = page.getByRole("menu", { name: "Plan for" }); await expect(menu).toBeVisible(); const was = await text(page, "Trip");
    await page.evaluate(() => { const { core } = (window as unknown as W).DynadoroTest, d = core.state.docs.find((d) => d.name === "Launch")!; core.dispatch({ do: "text", docId: d.id, text: `First - 1\n${d.text}` }); });
    await menu.getByRole("menuitem", { name: /^Trip/ }).click(); await expect(page.getByText("The page changed. Choose the line again.")).toBeVisible(); expect(await text(page, "Trip")).toBe(was);
  });
  test("a running line isn't deleted, nor what it's in", async ({ page }) => {
    await bullet(page, 1); await pick(page, /^Start/); await expect.poll(() => page.evaluate(() => (window as unknown as { DynadoroTest: { core: { run(): { title: string } | null } } }).DynadoroTest.core.run()?.title)).toBe("Pricing");
    for (const n of [1, 0]) { await bullet(page, n); await pick(page, "Delete"); await expect(page.getByText("It’s running. Finish or end it first.")).toBeVisible(); expect(await text(page, "Launch")).toBe(LAUNCH); }
  });
  test("Duplicate copies what's under the line, folded or not", async ({ page }) => {
    const twice = "Research - 3\n  Pricing - 1\n  Reviews - 2\nResearch - 3\n  Pricing - 1\n  Reviews - 2\nBuild - 5";
    await bullet(page, 0); await pick(page, "Duplicate"); await expect.poll(() => text(page, "Launch")).toBe(twice); await page.keyboard.press(`${mod}+z`); await expect.poll(() => text(page, "Launch")).toBe(LAUNCH);
    await bullet(page, 0); await pick(page, /^Fold/); await expect.poll(async () => (await doc(page, "Launch"))!.folded).toHaveLength(1); await bullet(page, 0); await pick(page, "Duplicate"); await expect.poll(() => text(page, "Launch")).toBe(twice);
  });
  test("check off, a day from the picker, plan for, a subline, open", async ({ page }) => {
    await bullet(page, 3); await pick(page, /^Check off/); await expect.poll(() => text(page, "Launch")).toMatch(/\n✓ Build - 5$/); await bullet(page, 3); await pick(page, /^Uncheck/); await expect.poll(() => text(page, "Launch")).toBe(LAUNCH);
    await bullet(page, 3); await pick(page, /^Pick a date/); await expect(page.getByRole("dialog", { name: "Pick a date" })).toBeVisible(); await page.getByRole("textbox", { name: "When" }).fill("tom"); await page.keyboard.press("Enter"); await expect.poll(() => text(page, "Launch")).toMatch(/Build - 5 !\d{4}-\d\d-\d\d$/);
    await bullet(page, 3); await pick(page, /^Plan for/); await page.getByRole("menu", { name: "Plan for" }).getByRole("menuitem", { name: /^Trip/ }).click(); await expect.poll(() => text(page, "Trip")).toContain("Build]] - 5p");
    await bullet(page, 3); await pick(page, /^Subline/); await page.keyboard.type("why"); await expect.poll(() => text(page, "Launch")).toMatch(/\n {2}\/\/> why$/);
    await bullet(page, 0); await pick(page, /^Open as a page/); await expect(page.locator("[data-line-name]")).toHaveValue(/Research/);
  });
  test("the fold key folds the line, and from a line inside, the one it's in", async ({ page }) => {
    const folded = async () => (await doc(page, "Launch"))!.folded.length, key = `${mod}+Alt+Period`;
    await line(page, 0).click(); await page.keyboard.press(key); await expect.poll(folded).toBe(1); await page.keyboard.press(key); await expect.poll(folded).toBe(0);
    await line(page, 2).click(); await page.keyboard.press(key); await expect.poll(folded).toBe(1); await page.keyboard.type("x"); await expect.poll(() => text(page, "Launch")).toMatch(/^Research - 3x\n/); await page.keyboard.press("Backspace");
    // A Mac's ⌥. types ≥: the key still has to answer.
    if (mac) { await expect.poll(folded).toBe(1); await page.evaluate(() => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "≥", code: "Period", keyCode: 190, metaKey: true, altKey: true, bubbles: true, cancelable: true } as KeyboardEventInit))); await expect.poll(folded).toBe(0); }
  });
});

// ─── Ahead ───
test("Ahead: a step dropped on a plan goes there and gives up its day", async ({ page }) => {
  await page.evaluate(() => { const { core } = (window as unknown as W).DynadoroTest, d = core.state.docs.find((d) => d.name === "Launch")!, t = new Date(); t.setDate(t.getDate() + 1); core.dispatch({ do: "text", docId: core.state.current, text: "" }); // short enough that a phone shows both
    core.dispatch({ do: "text", docId: d.id, text: `Write - 2 !${t.toLocaleDateString("en-CA")}` }); });
  const was = await text(page, "Launch"); await page.evaluate(() => { location.hash = "#/ahead"; }); await expect(page.getByRole("heading", { name: "Ahead" })).toBeVisible(); await page.getByRole("button", { name: "Days", exact: true }).click(); await expect(page.getByRole("button", { name: "Days", exact: true })).toHaveAttribute("aria-pressed", "true");
  const row = page.locator("section[aria-label=Ahead]").getByRole("group", { name: "Plans" }); await expect(row.getByRole("button")).toHaveText([/^Someday/, /^Trip/]); // Party is finished with
  const bk = page.locator(".bk[data-id]").filter({ hasText: "Write" }).first(), trip = row.getByRole("button", { name: /^Trip/ });
  let seen = ""; await expect.poll(async () => { const now = JSON.stringify([await bk.boundingBox(), await trip.boundingBox()]), still = now === seen; seen = now; return still; }, { intervals: [150] }).toBe(true); // blocks glide into place. Not a trial click: that scrolls the plans out of reach
  const a = (await bk.boundingBox())!, b = (await trip.boundingBox())!, from = { x: a.x + Math.min(40, a.width / 2), y: a.y + a.height / 2 }, to = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  if (isPhone(page)) {
    const cdp = await page.context().newCDPSession(page), send = (type: "touchStart" | "touchMove" | "touchEnd", p?: { x: number; y: number }) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [p] : [] });
    await send("touchStart", from); await expect(page.locator(".fly")).toBeVisible(); for (let i = 1; i <= 6; i++) await send("touchMove", { x: from.x + ((to.x - from.x) * i) / 6, y: from.y + ((to.y - from.y) * i) / 6 }); await expect(trip).toHaveClass(/drop/); await send("touchEnd");
  } else { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 8 }); await expect(trip).toHaveClass(/drop/); await page.mouse.up(); }
  await expect.poll(() => text(page, "Trip")).toBe("Pack - 20\n[[Launch › Write]] - 2p"); expect(await text(page, "Launch")).toBe("Write - 2");
  await page.keyboard.press(`${mod}+z`); await expect.poll(() => text(page, "Trip")).toBe("Pack - 20"); expect(await text(page, "Launch")).toBe(was);
  await row.getByRole("button", { name: /^Someday/ }).click(); await expect(page.getByText("Nothing on it yet. Drop a step here to start it.")).toBeVisible(); await trip.click(); await expect(title(page)).toHaveValue("Trip");
});
