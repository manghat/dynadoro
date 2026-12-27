import { test } from "@playwright/test";
import { mkdirSync } from "node:fs";
// Pictures to look at, not to compare: SHOTS=dir bunx playwright test editor-shots
const dir = process.env.SHOTS; test.skip(!dir, "set SHOTS to take pictures"); if (dir) mkdirSync(dir, { recursive: true });
const plan = "# Today\nStandup - 15m\nLaunch the website\n  Write the copy\n    Hero and pricing - 45\n    About page - 30, a long line that has to wrap because it says rather more than it needs to about the page - 30\n  Build - 2h\n    rough is **fine**, ship then polish\n    First pass - 1h\n  break (walk) - 15\n✓ Deploy - 20 #work\nRead [[Launch]] and [docs](https://example.com)\n- [ ] Email Sam - 10\n- milk\n```js\nconst a = 1;\nconst b = 2;\n```\n? finish\n? focus";
const project = "Launch - 6\n  Copy - 2\n  Build\n    api - 3\n    ui - 1\n  ideas for later\nResearch - 3 #deep\n✓ Outline - 2\nReply to Sam - 15m\n? left";
for (const theme of ["dark", "light"]) test(theme, async ({ page }, info) => {
  page.on("pageerror", (e) => console.log("ERROR", e.message)); page.on("console", (m) => m.type() === "error" && console.log("console", m.text()));
  const snap = (n: string) => page.screenshot({ path: `${dir}/${info.project.name}-${theme}-${n}.png` });
  await page.goto("e2e/editor/index.html"); await page.waitForFunction(() => window.api);
  await page.evaluate(([text, theme]) => window.api.load([{ kind: "plan", name: "Today", text }], { theme }), [plan, theme]); await snap("plan");
  await page.evaluate(([text, theme]) => window.api.load([{ kind: "plan", name: "Today", text }], { theme, running: 4 }), [plan, theme]); await page.evaluate(() => window.api.ledger.focusLine(4)); await page.waitForTimeout(400); await snap("running");
  await page.evaluate(([text, theme]) => window.api.load([{ kind: "project", name: "Launch", text, progress: { "launch › copy": 1, research: 3 } }], { theme }), [project, theme]); await page.evaluate(() => window.api.ledger.focusLine(1)); await page.waitForTimeout(300); await snap("project");
  await page.evaluate((theme) => window.api.load([{ kind: "plan", name: "", text: "" }], { theme }), theme); await snap("empty");
});
