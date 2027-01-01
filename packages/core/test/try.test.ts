// "Things to try" in the shipped Mac app (docs/ARCHITECTURE.md): who sees it, above all who never does, and what ticks it.
import { expect, test } from "vitest";
import { loadOracle, type Oracle } from "./oracle";

const NOW = Date.UTC(2026, 11, 1, 9, 0, 0);
const disk = (files: { file: string; md?: string; pending?: boolean }[] = [], more = {}) => ({ ok: true, error: "", folder: "/x", display: "x", files, names: files.map((f) => f.file), dirs: [], shown: [], ...more });
const md = (id: string) => `---\ntempo: 1\nid: ${id}\nkind: plan\n---\nx - 5\n`;
const first = () => loadOracle(null, NOW, disk());
const mine = (o: Oracle) => o.T.state().tryDay as { did: string[]; away: boolean } | undefined;
const items = (o: Oracle) => [...o.doc.querySelectorAll<HTMLElement>("#sideTry .try-i")].map((x) => x.dataset.k + (x.classList.contains("did") ? "+" : ""));
const saved = (o: Oracle) => { o.posted(); o.T.onDocText(o.T.curDoc(), o.T.curDoc().text); const m = JSON.parse((o.doc.defaultView as any).Tempo.flush()); return JSON.parse(m.data); };
const old = (more = {}) => ({ v: 4, current: "a", docs: [{ id: "a", kind: "plan", name: "Today", text: "x - 5", file: "Today.md" }], settings: {}, onDisk: true, ...more });
const send = (o: Oracle, c: string) => (o.doc.defaultView as any).Tempo.command(c);

test("a first launch with no pages from before has the list", () => {
  const o = first(); expect(items(o)).toEqual(["write", "start", "done", "turn", "panel"]);
  expect(o.doc.querySelector("#sideTry")!.nextElementSibling!.className).toBe("side-foot"); o.close();
});
test("nobody with pages has it: an updated Mac, a new Mac on the same folder, a folder that can't be read, one still downloading", () => {
  for (const o of [loadOracle(old(), NOW, disk([{ file: "Today.md", md: md("a") }])), loadOracle(null, NOW, disk([{ file: "Today.md", md: md("a") }])), loadOracle(null, NOW, disk([], { ok: false })),
    loadOracle(null, NOW, disk([{ file: "Today.md", pending: true }])), loadOracle(old({ docs: [] }), NOW, disk())]) { expect(mine(o)).toBeUndefined(); expect(items(o)).toEqual([]); o.close(); }
});
test("pages made somewhere else turn up in the folder: it goes, and stays away", () => {
  const o = first(); o.disk({ changed: [{ file: "Work.md", md: md("z") }], names: ["Work.md"] });
  expect(items(o)).toEqual([]); const s = saved(o); expect(s.tryDay).toBeUndefined(); o.close();
  const again = loadOracle(s, NOW, disk([{ file: "Work.md", md: md("z") }])); expect(items(again)).toEqual([]); again.close();
});
test("joining an account that has pages takes it away, and the account never hears of it", () => {
  const o = first(); o.T.onDocText(o.T.curDoc(), "a - 5\nb - 5"); expect(JSON.stringify(o.T.syncHost.extras())).not.toContain("tryDay");
  o.T.syncHost.joined(); expect(mine(o)).toBeUndefined(); expect(items(o)).toEqual([]); o.close();
});
test("a line with a length ticks once the typing pauses; an edit that adds none doesn't", () => {
  const o = first(), d = o.T.curDoc(), t = d.text;
  o.T.onDocText(d, t.replace("20", "25")); o.setNow(NOW + 1300); o.runTimers(1200); expect(mine(o)!.did).toEqual([]);
  o.T.onDocText(d, d.text + "\nReply to Sam"); o.T.onDocText(d, d.text + " - 10"); expect(mine(o)!.did).toEqual([]);
  o.setNow(NOW + 2700); o.runTimers(1200); expect(mine(o)!.did).toEqual(["write"]); expect(items(o)[0]).toBe("write+"); o.close();
});
test("a sample written over ticks, and so does a page cleared for your own; taking a line away doesn't", () => {
  const after = (f: (t: string) => string) => { const o = first(), d = o.T.curDoc(); o.T.onDocText(d, f(d.text)); o.setNow(NOW + 1300); o.runTimers(1200); const did = mine(o)!.did; o.close(); return did; };
  expect(after((t) => t.replace("Work on proposal", "Email Priya"))).toEqual(["write"]); expect(after(() => "Email Priya - 15")).toEqual(["write"]);
  expect(after((t) => t.replace("Create a new pitch - 30\n", ""))).toEqual([]); expect(after((t) => `${t}\nEmail Priya`)).toEqual([]);
});
test("starting, finishing early and the menu bar panel tick", () => {
  const o = first(); o.T.timerCommand("start"); expect(mine(o)!.did).toEqual(["start"]);
  o.setNow(NOW + 60_000); o.T.timerCommand("done"); expect(mine(o)!.did).toEqual(["start", "done"]);
  send(o, "popShown"); expect(mine(o)!.did).toEqual(["start", "done", "panel"]); o.close();
});
test("put away, it stays away after a restart, and ? brings it back with its ticks", () => {
  const o = first(); o.T.timerCommand("start"); o.press("tryAway"); expect(items(o)).toEqual([]);
  const s = saved(o); o.close(); const p = loadOracle(s, NOW, disk([{ file: "Today.md", md: md(s.docs[0].id) }])); expect(items(p)).toEqual([]);
  p.press("guide"); expect(p.doc.querySelector("#guidePanel [data-act=tryBack]")).toBeTruthy();
  p.press("tryBack"); expect(items(p)).toEqual(["write", "start+", "done", "turn", "panel"]); expect(p.doc.querySelector("#guidePanel [data-act=tryBack]")).toBeNull(); p.close();
});
test("finished, the last tick shows and the next launch has no list", () => {
  const o = first(); mine(o)!.did.push("write", "start", "done", "turn"); send(o, "popShown"); expect(items(o)).toHaveLength(5);
  const s = saved(o); o.close(); const p = loadOracle(s, NOW, disk([{ file: "Today.md", md: md(s.docs[0].id) }])); expect(items(p)).toEqual([]);
  p.press("tryBack"); expect(items(p)).toEqual(["write", "start", "done", "turn", "panel"]); p.close();
});
test("not under an empty page, and someone who never had it has no way back to it", () => {
  const o = first(); o.T.onDocText(o.T.curDoc(), ""); expect(items(o)).toEqual([]); o.T.onDocText(o.T.curDoc(), "a - 5"); expect(items(o)).toHaveLength(5); o.close();
  const p = loadOracle(old(), NOW, disk([{ file: "Today.md", md: md("a") }])); p.press("guide"); expect(p.doc.querySelector("[data-act=tryBack]")).toBeNull(); p.close();
});
