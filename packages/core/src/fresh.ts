// A Today left over from another day, without what's checked off and the steps whose own day brings them back. Offered,
// never done for you; anything else you wrote stays. Ported from "freshLines" in web/app.js.
import type { Doc } from "./types";
import type { Base } from "./ctx";
import type { Links } from "./links";
import type { Parse } from "./parse";
import type { Plan } from "./plan";

export function makeFresh(c: Base & Parse & Plan & Links) {
  /** The page's words on a fresh day; null when there's nothing to clear. */
  function freshText(d: Doc): string | null {
    const L = c.parseLines(d.text, "plan"), gone = new Set<number>(), drop = (l: { line: number; end: number }) => { for (let i = l.line; i <= l.end; i++) gone.add(i); };
    for (const l of L) {
      if (gone.has(l.line) || !["task", "group", "note"].includes(l.type) || l.dates?.every) continue;
      if (l.own) { drop(l); continue; }
      const t = l.type === "task" ? c.linkedStep(d, l.name) : null;
      if (t?.line.dates?.when && !c.isLater(l)) drop(l);
    }
    // A heading with nothing left under it goes too.
    for (let i = L.length - 1; i >= 0; i--) {
      const l = L[i]!, kids = L.filter((k) => k.parent === i && !["blank", "sub", "comment", "q"].includes(k.type));
      if (!gone.has(i) && kids.length && l.type !== "blank" && kids.every((k) => gone.has(k.line))) drop(l);
    }
    return gone.size ? d.text.split("\n").filter((_, i) => !gone.has(i)).join("\n") : null;
  }
  return { freshText };
}
