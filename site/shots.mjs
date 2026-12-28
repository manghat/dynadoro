// Takes the front page's pictures: the real app, opened on a plan, in both themes. Needs cwebp.
//   bun run --cwd apps/web build --outDir ../../site/app --emptyOutDir
//   tools/solo node site/shots.mjs
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "./serve.mjs";
const { chromium } = createRequire(new URL("../apps/web/package.json", import.meta.url))("@playwright/test");

const out = new URL("./shots/", import.meta.url).pathname, tmp = mkdtempSync(join(tmpdir(), "dyn-shots-")), site = await serve();
const PAGES = [
  { kind: "plan", name: "Today", text: `✓ Plan the day - 10
✓ Reply to Sam - 15
Write the proposal #deep - 45
  reuse last quarter’s outline
  one page, no more
break (walk) - 10
Design review - 30
Newsletter
  [[Newsletter › First issue › Write it]] - 1p
  Send a draft to Priya - 5
lunch - 40
Groceries #quick - 20

? finish
? focus
` },
  { kind: "project", name: "Newsletter", text: `First issue - 6
  ✓ Pick a subject - 1
  Write it - 3
    one idea, not three
  Edit - 1
Sign-up page - 3
  Words - 1
  Build it - 2
Talk to three readers #waiting - 3
Pick a sending day - 15m

? left
`, progress: { "first issue › pick a subject": 1, "first issue › write it": 1, "talk to three readers #waiting": 2 } },
  { kind: "plan", name: "Tomorrow", text: "Edit the newsletter #deep - 45\nCall the bank #quick - 10\n" },
  { kind: "project", name: "Garden", text: "Clear the beds - 4\nPlant garlic - 2\n", progress: { "clear the beds": 3 } },
];
const browser = await chromium.launch();
async function open(theme, size) {
  const ctx = await browser.newContext({ ...size, deviceScaleFactor: 2, locale: "en-US", serviceWorkers: "block" }), page = await ctx.newPage();
  page.on("pageerror", (e) => { console.error(e); process.exitCode = 1; });
  await page.clock.install({ time: new Date(2026, 9, 6, 9, 40) });
  await page.goto(`${site.url}/app/?test`); await page.waitForFunction(() => window.DynadoroTest); await page.clock.runFor(1500);
  await page.evaluate(([pages, theme]) => {
    const { core } = window.DynadoroTest;
    core.replace((s) => {
      s.docs = pages.map((p, i) => ({ ...s.docs[0], id: `d${i}`, progress: {}, took: {}, folded: {}, zoom: null, ...p })); s.current = "d0";
      Object.assign(s.settings, { theme, guide: false });
    });
    core.dispatch({ do: "select", docId: "d0" }); core.dispatch({ do: "start", docId: "d0", line: 2 });
  }, [PAGES, theme]);
  await page.clock.runFor(17 * 60_000 + 26_000); await page.waitForTimeout(500);
  const line = await page.evaluate(() => window.DynadoroTest.core.run());
  if (line?.title !== "Write the proposal" || line.phase !== "running") throw new Error(`The proposal should be running, not ${JSON.stringify(line)}`);
  return page;
}
async function snap(page, name, widths) {
  const png = join(tmp, `${name}.png`); await page.clock.runFor(300); await page.screenshot({ path: png });
  for (const [file, w] of widths) execFileSync("cwebp", ["-quiet", "-q", "84", "-m", "6", "-sharp_yuv", "-resize", String(w), "0", png, "-o", `${out}${file}.webp`]);
}
for (const theme of ["dark", "light"]) {
  const desk = await open(theme, { viewport: { width: 1280, height: 800 } });
  await snap(desk, `desk-${theme}`, [[`desk-${theme}`, 1280], [`desk-${theme}@2x`, 2560]]);
  if (theme === "dark") { await desk.setViewportSize({ width: 1200, height: 630 }); await desk.clock.runFor(300); await desk.screenshot({ path: `${out}card.png`, scale: "css" }); }
  await desk.context().close();

  const phone = await open(theme, { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  await snap(phone, `run-${theme}`, [[`run-${theme}`, 780]]);
  await phone.locator("nav[aria-label='Timer and pages'] button[aria-haspopup]").filter({ hasText: /\d\d:\d\d/ }).click(); await phone.clock.runFor(1000); await phone.waitForTimeout(500);
  await snap(phone, `sheet-${theme}`, [[`sheet-${theme}`, 780]]);
  await phone.context().close();

  const write = await open(theme, { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  await write.evaluate(() => { location.hash = "#/p/d1"; }); await write.clock.runFor(1000); await write.waitForTimeout(300);
  await write.locator(".ans[data-line='2'] .s-tap").click(); await write.clock.runFor(1000); await write.waitForTimeout(300);
  await snap(write, `write-${theme}`, [[`write-${theme}`, 780]]);
  await write.context().close();
}
await browser.close(); site.stop(); rmSync(tmp, { recursive: true });
