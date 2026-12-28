type Class = string | false | 0 | null | undefined;
const SIZE = /^text-(\[[\d.]+(px|rem|em)\]|xs|sm|base|lg|\d?xl)$/, NOT_COLOR = /^text-(balance|pretty|left|center|right|start|end|wrap|nowrap)$/, DISPLAY = /^(block|inline-block|inline|flex|inline-flex|grid|hidden)$/;
/** What a class sets, then what else it takes over from classes before it. Only the kinds that get overridden here. */
function sets(c: string): string[] | null {
  if (SIZE.test(c)) return ["font-size", "leading"];
  if (NOT_COLOR.test(c)) return null;
  if (DISPLAY.test(c)) return ["display"];
  if (/^font-(light|normal|medium|semibold|bold)$/.test(c)) return ["weight"];
  if (/^flex-(1|auto|none|\[)/.test(c)) return ["flex", "shrink"];
  const [, k, rest = ""] = /^-?([a-z]+)-(.+)$/.exec(c) ?? [];
  switch (k) {
    case "text": return ["color"];
    case "ring": return rest === "inset" ? null : /^\d/.test(rest) ? ["ring-width"] : ["ring-color"];
    case "size": return ["size", "h", "w"];
    case "p": return ["p", "px", "py", "pt", "pr", "pb", "pl"];
    case "px": return ["px", "pl", "pr"];
    case "py": return ["py", "pt", "pb"];
    case "gap": return /^[xy]-/.test(rest) ? null : [k];
    case "shrink": case "items": case "justify": case "rounded": case "bg": case "h": case "w": case "leading": case "pt": case "pr": case "pb": case "pl": return [k];
  }
  return null;
}
/** Joins classes; a later one wins over an earlier one that sets the same thing in the same state (`hover:`, `touch:`).
 *  Tailwind orders its CSS its own way, so without this a caller's `h-12` could lose to a button's own `h-8`. */
export function cn(...parts: Class[]): string {
  const out: string[] = [], taken = new Set<string>(), all = parts.filter(Boolean).join(" ").split(/\s+/);
  for (let i = all.length - 1; i >= 0; i--) {
    const c = all[i]!, state = /^(?:(?:\[[^\]]*\]|\([^)]*\)|[^:[(])+:)+/.exec(c)?.[0] ?? "", s = sets(c.slice(state.length));
    if (s) { if (taken.has(state + s[0])) continue; for (const x of s) taken.add(state + x); }
    out.unshift(c);
  }
  return out.join(" ");
}
