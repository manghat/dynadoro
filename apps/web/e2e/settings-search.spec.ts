// Search in Settings, and where things are in it.
import { expect, test, type Page } from "@playwright/test";

const field = (p: Page) => p.getByRole("textbox", { name: "Search settings" }), nav = (p: Page) => p.getByRole("navigation", { name: "Settings sections" });
const heads = (p: Page) => p.locator("section[id^=set-] h2:visible").allTextContents(), rows = (p: Page) => p.locator("section[id^=set-] [data-row]:visible");
const mod = process.platform === "darwin" ? "Meta" : "Control";
test.use({ serviceWorkers: "block" });
test.beforeEach(async ({ page }) => { await page.goto("./?test"); await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible(); await page.evaluate(() => { location.hash = "#/settings"; }); await expect(field(page)).toBeVisible(); await expect(page.locator("#set-device")).toContainText("Notifications"); });

test("Plans is second, with your lists in it, and its old address works", async ({ page }) => {
  expect(await nav(page).locator("[id^=nav-]").allTextContents()).toEqual(["Timer", "Plans", "Sound", "Appearance", "Writing", "Pages", "Sync", "This device"]);
  expect(await heads(page)).toEqual(["Timer", "Plans", "Sound", "Appearance", "Writing", "Pages", "Sync", "This device"]);
  await expect(page.locator("#set-days")).toContainText("What a day holds, and the lists you plan on."); await expect(page.locator("#set-days").getByRole("heading", { name: "Your plans" })).toBeVisible(); await expect(page.locator("#set-days").getByLabel("List name").first()).toBeVisible();
  await expect(page.locator("#set-writing").getByLabel("List name")).toHaveCount(0);
  await page.evaluate(() => { location.hash = "#/settings/days"; }); await expect(page.locator("#nav-days")).toHaveAttribute("aria-current", "true"); await expect(page.getByRole("heading", { name: "Plans", exact: true })).toBeInViewport();
});

test("only what matches stays, under its section", async ({ page }) => {
  const all = await rows(page).count();
  await field(page).fill("volume"); expect(await heads(page)).toEqual(["Sound"]); await expect(rows(page)).toHaveCount(1); await expect(nav(page)).toBeHidden();
  await field(page).fill("moment breaks"); expect(await heads(page)).toEqual(["Timer"]); await expect(rows(page)).toHaveText(/Start breaks automatically/); // every word
  await field(page).fill("WEEKEND"); await expect(rows(page)).toHaveText(/Days you work/); // another word for it
  await field(page).fill("someday"); await expect(page.getByRole("heading", { name: "Your plans" })).toBeVisible(); await expect(page.getByLabel("List name").first()).toBeVisible(); // a caption and its rows
  await field(page).fill("appearance"); expect(await heads(page)).toEqual(["Appearance"]); await expect(page.getByRole("radiogroup", { name: "Theme" })).toBeVisible(); await expect(page.getByRole("slider", { name: "Weight" })).toBeVisible(); // a section's name
  await field(page).fill("recovery"); expect(await heads(page)).toEqual(["Sync"]); await expect(page.getByLabel("Server", { exact: true })).toBeVisible();
  await field(page).fill("home screen"); expect(await heads(page)).toEqual(["This device"]);
  await field(page).fill(" zzz "); expect(await heads(page)).toEqual([]); await expect(page.getByText("Nothing matches “zzz”. Try a shorter word.")).toBeVisible();
  await field(page).fill(""); await expect(nav(page)).toBeVisible(); await expect(page.getByText("Nothing matches")).toHaveCount(0); await expect(rows(page)).toHaveCount(all); await expect(page.locator("#nav-timer")).toHaveAttribute("aria-current", "true");
});

test("a row stays while you change it, though its words change", async ({ page }) => {
  await field(page).fill("plan runs itself"); await expect(page.getByText("Nothing matches")).toBeVisible();
  await field(page).fill("every focus block waits"); await page.getByText("Starts on its own", { exact: true }).click();
  await expect(rows(page)).toHaveText(/The plan runs itself/);
});

test("a link to a section ends the search", async ({ page }) => {
  await field(page).fill("volume"); await page.evaluate(() => { location.hash = "#/settings/sync"; });
  await expect(field(page)).toHaveValue(""); await expect(page.locator("#nav-sync")).toHaveAttribute("aria-current", "true"); await expect(page.getByRole("heading", { name: "Sync", exact: true })).toBeInViewport();
});

test("the field has the keys at a desk, and leaves the keyboard down on touch", async ({ page, isMobile, hasTouch }) => {
  if (isMobile || hasTouch) return void (await expect(field(page)).not.toBeFocused());
  await expect(field(page)).toBeFocused(); await page.keyboard.type("gentle"); await page.getByRole("switch", { name: "Gentle heads-up" }).click();
  await page.keyboard.press(`${mod}+f`); await expect(field(page)).toBeFocused(); expect(new URL(page.url()).hash).toBe("#/settings");
  await page.keyboard.type("theme"); await expect(field(page)).toHaveValue("theme"); // it was selected
  await page.keyboard.press("Escape"); await expect(field(page)).toHaveValue(""); await expect(nav(page)).toBeVisible();
  await page.keyboard.press("Escape"); await expect(page.getByRole("textbox", { name: "Page name" })).toBeVisible();
});
