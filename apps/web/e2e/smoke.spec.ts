import { expect, test } from "@playwright/test";

test("it opens without errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("./");
  await expect(page).toHaveTitle(/Dynadoro/);
  expect(errors).toEqual([]);
});
