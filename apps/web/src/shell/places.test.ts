import { expect, test } from "vitest";
import { placeOf, searchFor, searchOf } from "./places";

const at = (href: string) => { const q = href.indexOf("?"); return placeOf(q < 0 ? href : href.slice(0, q), searchOf(q < 0 ? "" : href.slice(q))); };
test("whatever a line, a tag or a search is called, its address comes back as it was", () => {
  for (const v of ["20", "true", "null", "1e3", "007", "-", '"quoted"', '"half', '""', "[x]", "{a: 1}", "a&b=c", "50% off", "c#d", "a+b c", "día ✓", "a/b", "?", "\\", "%41"]) {
    expect(at(`/p/x${searchFor({ at: v, tag: v })}`), v).toEqual({ k: "page", id: "x", at: v, tag: v });
    expect(at(`/search${searchFor({ q: v })}`), v).toEqual({ k: "search", q: v }); expect(at(`/tag/${encodeURIComponent(v)}`), v).toEqual({ k: "tag", tag: v });
  }
});
test("addresses from before open the same: quoted values, plain ones, a slash at the end", () => {
  expect(at("/p/x?at=%2220%22")).toMatchObject({ at: "20" }); expect(at("/p/x?at=20")).toMatchObject({ at: "20" }); expect(at("/p/x?at=core+flows")).toMatchObject({ at: "core flows" });
  expect(at("/p/x/")).toMatchObject({ k: "page", id: "x" }); expect(at("/settings/")).toMatchObject({ k: "settings", section: undefined }); expect(at("/settings/sync")).toMatchObject({ section: "sync" });
  expect(at("/p/")).toEqual({ k: "other" }); expect(at("/tag/50%")).toEqual({ k: "tag", tag: "50%" }); expect(searchFor({ at: undefined, tag: "" })).toBe("");
});
