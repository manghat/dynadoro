import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import jsqr from "jsqr";
import { expect, test } from "vitest";
import { createCore } from "@dynadoro/core";
import { Sync } from "@dynadoro/sync";
import { loadOracle } from "../../../../../packages/core/test/oracle";
import { cleanPage, importFiles, zip } from "../files";
import { packPage, unpackPage } from "../links";
import { codeToKey, keyToCode, qr } from "../qr";

test("every key makes a code a camera reads back", () => {
  for (let n = 0; n < 60; n++) {
    const key = Buffer.from(Array.from({ length: 32 }, (_, i) => (n * 37 + i * i * 11 + n * i) & 255)).toString("base64url"), rec = Sync.toRecovery(key);
    const m = qr(keyToCode(rec)), k = 4, w = (m.length + 8) * k, px = new Uint8ClampedArray(w * w * 4).fill(255);
    m.forEach((r, y) => r.forEach((on, x) => { if (on) for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) { const i = (((y + 4) * k + a) * w + (x + 4) * k + b) * 4; px[i] = px[i + 1] = px[i + 2] = 0; } }));
    const text = jsqr(px, w, w)?.data ?? "";
    expect(text).toBe(keyToCode(rec)); expect(Sync.fromRecovery(codeToKey(text)!)).toBe(key);
  }
  expect(codeToKey("https://example.com")).toBeNull();
});

test("page links open in the shipped app, and its links open here", async () => {
  const o = loadOracle(), core = createCore(null, { now: Date.now }), d = { ...core.state.docs[0]!, name: "Día ✓", text: "✓ Write - 20\n  [x] sub\n- [x] boxed\nplain" };
  const here = await packPage(core, d);
  expect(await unpackPage(here)).toEqual({ kind: "plan", name: "Día ✓", text: "Write - 20\n  sub\n- [ ] boxed\nplain" });
  expect(await unpackPage("0" + Buffer.from(JSON.stringify(["project", "x\u0007\ny", "a\r\nb\u0000"])).toString("base64url"))).toEqual({ kind: "project", name: "x y", text: "a\nb" });
  expect(o.T.shareText({ ...d, kind: "plan" })).toBe((await unpackPage(here)).text);
  o.close();
  await expect(unpackPage("1!!")).rejects.toThrow();
});

test("the .zip of every page opens", () => {
  const dir = mkdtempSync(join(tmpdir(), "zip-")), f = join(dir, "a.zip");
  writeFileSync(f, zip([{ name: "Today.md", text: "Write - 20\n" }, { name: "Día.md", text: "✓ x" }]));
  expect(execFileSync("unzip", ["-t", f], { encoding: "utf8" })).toContain("No errors");
  expect(execFileSync("unzip", ["-p", f, "Today.md"], { encoding: "utf8" })).toBe("Write - 20\n");
  rmSync(dir, { recursive: true });
});

test("a .md someone wrote by hand can't put a wrong type or an impossible number on a page", async () => {
  const core = createCore(null, { now: Date.now });
  const md = ["---", "tempo: 1", "id: taken", "kind: banana", 'name: "Bad\\nname"', "created: 1e300", "zoom: [1, 2]", "progress:", "  write: lots", "  email: -4", "  ship: 1e300", '  "__proto__": 3', "  call: 2",
    "took:", "  write: [1, x]", '  "__proto__": [1, 2]', "  call: [12, 10]", "folded: yes", "tags: [a, b]", "---", "- [ ] Call - 20", "- [ ] Write - 20", "- [ ] Email - 10", "- [ ] Ship - 5"].join("\n");
  const ids = await importFiles(core, [new File([md], "Bad name.md"), new File(["---\nprogress: 7\ntook: no\nfolded: 3\nzoom:\n---\nWrite - 20"], "b.md"), new File(["x"], "photo.png")]);
  expect(ids).toHaveLength(2);
  const d = core.doc(ids[0]!)!; expect(d).toMatchObject({ kind: "plan", progress: { call: 2 }, took: { call: { mins: 12, planned: 10 } }, folded: {}, meta: ["tags: [a, b]"] });
  expect(d.name).not.toMatch(/\n/); expect(d.id).not.toBe("taken"); expect(Object.keys(d.progress)).toEqual(["call"]); expect(Object.getPrototypeOf(d.took)).toBe(Object.prototype);
  expect(core.doc(ids[1]!)).toMatchObject({ progress: {}, took: {}, folded: {}, zoom: null, text: "Write - 20" });
  // Everything that reads a page still can: the screen, the export, and the shipped app.
  for (const id of ids) { const x = core.doc(id)!; expect(core.rows(x).length).toBeGreaterThan(0); expect(core.toMarkdown(x)).toContain("Write"); }
  const o = loadOracle(JSON.parse(JSON.stringify(core.state))); expect(o.T.state().docs.find((x: { id: string }) => x.id === ids[0]).progress).toEqual({ call: 2 }); expect(() => o.T.ledgerRows(o.T.state().docs.find((x: { id: string }) => x.id === ids[0]))).not.toThrow(); o.close();
});
test("whatever a reader hands over, only the right types come through", () => {
  const p = cleanPage({ kind: 3, name: ["x"], text: null, progress: "lots", took: [1], folded: { a: "yes", b: true }, zoom: 4, meta: "x", created: Number.NaN });
  expect(p).toEqual({ kind: "plan", name: "", text: "", progress: {}, took: {}, folded: { b: true }, zoom: null, meta: [] });
  expect(cleanPage({ progress: { a: "3", b: 3, c: Infinity }, took: { a: { mins: "1", planned: 1 }, b: null } })).toMatchObject({ progress: { b: 3 }, took: {} });
});
