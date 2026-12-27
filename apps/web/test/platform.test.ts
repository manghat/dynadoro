import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import jsqr from "jsqr";
import { expect, test } from "vitest";
import { Sync } from "@dynadoro/sync";
import { loadOracle } from "../../../packages/core/test/oracle";
import { zip } from "../src/platform/files";
import { packPage, unpackPage } from "../src/platform/links";
import { codeToKey, keyToCode, qr } from "../src/platform/qr";
import { createCore } from "./fake-core";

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
