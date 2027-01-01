// The Tomorrow list goes once, now that dates do its job (docs/PRODUCT.md "Dates"), and never one somebody made or wrote on.
import { expect, test } from "vitest";
import { migrate } from "../src/index";
import { loadOracle } from "./oracle";

const NOW = Date.UTC(2027, 0, 4, 9, 0, 0), clone = (x: any) => JSON.parse(JSON.stringify(x)), OLD = [{ name: "Today" }, { name: "Tomorrow" }, { name: "Someday" }];
const names = (s: any) => s.settings.planFor.map((x: any) => x.name);
const saved = (text: string | null): any => ({ v: 4, current: "a", onDisk: true, settings: { planFor: OLD }, docs: [{ id: "a", kind: "plan", name: "Today", text: "x - 5", file: "Today.md" }, ...(text == null ? [] : [{ id: "t", kind: "plan", name: "Tomorrow", text, file: "Tomorrow.md" }])] });
const md = (id: string, text: string) => `---\ntempo: 1\nid: ${id}\nkind: plan\n---\n${text}\n`;
const disk = (files: object[], ok = true) => ({ ok, folder: "/x", display: "x", names: files.map((f: any) => f.file), dirs: [], shown: [], files });
const onMac = (s: any, d: object) => { const o = loadOracle(s, NOW, d), now = clone(o.T.state()); o.close(); return now; };

test("blank or missing it goes, written on it stays, in both apps", () => {
  for (const [text, want] of [[null, 2], ["", 2], ["Call Sam - 5", 3]] as const) {
    const o = loadOracle(saved(text), NOW), was = clone(o.T.state()); o.close();
    expect(names(was)).toHaveLength(want); expect(names(migrate(saved(text)))).toEqual(names(was));
  }
});
test("someone new who makes a Tomorrow list on their first day keeps it", () => {
  const o = loadOracle(null, NOW), first = clone(o.T.state()); o.close();
  for (const s of [first, clone(migrate(null)), clone(migrate({ texts: { plan: "x - 5" } }))]) {
    s.settings.planFor = OLD; const again = loadOracle(s, NOW); expect(names(again.T.state())).toEqual(names({ settings: { planFor: OLD } })); again.close();
    expect(names(migrate(clone(s)))).toHaveLength(3);
  }
});
test("the Mac app goes by the files: one written while it was closed counts", () => {
  const today = { file: "Today.md", md: md("a", "x - 5") };
  for (const s of [saved(""), saved(null)]) expect(names(onMac(s, disk([today, { file: "Tomorrow.md", md: md("t", "Call Sam - 5") }])))).toHaveLength(3);
  const gone = onMac(saved(""), disk([today, { file: "Tomorrow.md", md: md("t", "") }])); expect(names(gone)).toHaveLength(2); expect(gone.docs.map((d: any) => d.id)).toContain("t");
});
test("a folder that can't be read, or a file still on its way, leaves it for another day", () => {
  for (const d of [disk([], false), disk([{ file: "Today.md", md: md("a", "x - 5") }, { file: "Tomorrow.md", md: "", pending: true }])]) {
    const s = onMac(saved(""), d); expect(names(s)).toHaveLength(3); expect(s.settings.planForDates).toBeFalsy();
  }
});
