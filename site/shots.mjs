// Takes the site's pictures: the real app, opened on made-up projects, in both themes. Needs blood-browser and cwebp.
//   bun run --cwd apps/web build --outDir ../../site/app --emptyOutDir
//   bun build site/demo.ts --minify --outfile site/demo.js
//   tools/solo node site/shots.mjs
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { serve } from "./serve.mjs";

const run = promisify(execFile), out = new URL("./shots/", import.meta.url).pathname, tmp = mkdtempSync(join(tmpdir(), "dyn-shots-")), site = await serve();
const PAGES = [
  { kind: "plan", name: "Today", text: `✓ Plan the day - 10
✓ Reply to Sam - 15
Interview notes #deep - 45
  what surprised us, in three lines
break (walk) - 10
Draft the newsletter - 30
lunch - 40
Call the printer #quick - 20

? finish
? focus` },
  { kind: "project", name: "Launch the site", meta: ["due: 2027-01-15"], text: `Words
  Gather the old copy - 1 !2027-01-04
  Home page copy - 3 !2027-01-05
  Pricing page - 2 !2027-01-06
Design
  Hero illustration - 3 !2027-01-07
  Phone layout - 2 !2027-01-08
Build it - 6
Try it on three people - 2

? fits` },
  { kind: "project", name: "Proposal", meta: ["due: 2027-01-06"], text: "Scope - 2 !2027-01-04\nNumbers - 2 !2027-01-05\nWrite it up - 6" },
  { kind: "project", name: "Kickoff deck", meta: ["due: 2027-01-13"], text: "Outline - 1 !2027-01-04\nFirst draft - 3\nRehearse - 1" },
  { kind: "project", name: "Record the lessons", meta: ["due: 2027-01-29"], text: "Script - 6\nRecord - 8\nEdit - 6" },
];
// A page beside the app that opens it in a frame, puts the pages in, and says when it's ready.
const stage = new URL("./app/_shots.html", import.meta.url).pathname;
writeFileSync(stage, `<!doctype html><meta name="viewport" content="width=device-width"><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style><iframe src="/app/?test"></iframe><script>
const q = new URLSearchParams(location.search), f = document.querySelector("iframe"), wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  while (!f.contentWindow.DynadoroTest) await wait(50);
  const { core, status } = f.contentWindow.DynadoroTest, first = core.state.current;
  // Not a first visit: no list of things to try, and no offer to ring. The first page keeps its id, or the app says it was deleted.
  localStorage.removeItem("dynadoro.try"); f.contentWindow.dispatchEvent(new f.contentWindow.StorageEvent("storage", { key: "dynadoro.try" })); status({ offer: null });
  core.replace((s) => {
    s.docs = ${JSON.stringify(PAGES)}.map((p, i) => ({ ...s.docs[0], id: i ? "d" + i : first, progress: {}, took: {}, folded: {}, zoom: null, meta: [], ...p })); s.current = first;
    Object.assign(s.settings, { theme: q.get("theme"), guide: false, tagStarters: false, aheadView: "runway", sideHidden: q.has("rail") });
  });
  core.dispatch({ do: "select", docId: first });
  if (q.has("run")) { core.dispatch({ do: "start", docId: first, line: 2 }); core.state.run.segStart -= 17 * 60e3 + 26e3; core.tick(); if (core.run()?.title !== "Interview notes") throw new Error("not running"); }
  f.contentWindow.location.hash = q.get("go") ?? "#/p/" + first; await wait(900); document.title = "ready";
})().catch((e) => { document.title = "failed: " + e.message; });
</script>`);

const MONDAY = String(Date.UTC(2027, 0, 4, 11, 10)); // blood-browser's clock is in UTC
async function take(name, path, size, widths) {
  const png = widths ? join(tmp, `${name}.png`) : `${out}${name}.png`;
  await run("blood-browser", ["screenshot", "--clock-ms", MONDAY, "--scale", widths ? "2" : "1", "--viewport", size, "--wait-function", path.startsWith("/app/") ? "/^(ready|failed)/.test(document.title)" : "!!document.querySelector('.sq')", ...(path === "/" ? ["--dark"] : []), "-o", png, site.url + path]);
  for (const [file, w] of widths ?? []) await run("cwebp", ["-quiet", "-q", "84", "-m", "6", "-sharp_yuv", "-resize", String(w), "0", png, "-o", `${out}${file}.webp`]);
}
try {
  for (const theme of ["dark", "light"]) {
    const at = (q) => `/app/_shots.html?theme=${theme}&${q}`;
    await take(`runway-${theme}`, at("rail&go=%23/ahead"), "1280x600", [[`runway-${theme}`, 2560]]);
    await take(`desk-${theme}`, at("run"), "1280x800", [[`desk-${theme}`, 2560]]);
    await take(`run-${theme}`, at("run"), "390x780", [[`run-${theme}`, 780]]);
  }
  await take("card", "/", "1200x630");
} finally { site.stop(); rmSync(tmp, { recursive: true }); rmSync(stage, { force: true }); }
