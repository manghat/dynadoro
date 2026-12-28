// Theme and type, from the settings to the page's custom properties. The words are the shipped app's (applyTheme, applyType).
import type { Core, Settings } from "@dynadoro/core";

export const FONTS = [
  { id: "mono", name: "Mono", sub: "JetBrains Mono", stack: '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace' },
  { id: "allo", name: "Allo", sub: "Warm, with adjustable roundness", stack: '"Allo", -apple-system, system-ui, sans-serif' },
  { id: "system", name: "System", sub: "Your device’s own", stack: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, system-ui, sans-serif' },
] as const;
export const SPACING = { compact: 0.86, regular: 1, airy: 1.18 } as const;
const dark = matchMedia("(prefers-color-scheme: dark)");
export function applyLook(s: Settings, root = document.documentElement) {
  const theme = s.theme === "system" ? (dark.matches ? "dark" : "light") : s.theme === "light" ? "light" : "dark";
  root.dataset.theme = theme;
  const st = root.style;
  st.setProperty("--ed-font", (FONTS.find((f) => f.id === s.font) ?? FONTS[0]).stack);
  st.setProperty("--ed-wght", String(+s.edWeight || 400));
  st.setProperty("--ed-rond", String(s.alloRound ?? 50));
  st.setProperty("--ed-lhk", String(SPACING[s.edSpacing as keyof typeof SPACING] ?? 1));
  st.setProperty("--ed-track", `${(+s.edTrack || 0) / 100}em`);
  if (root === document.documentElement) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#0e0d0c" : "#faf7f2");
}
const NAME = /^\p{L}[\p{L}\p{N}_-]*(?:\/[\p{L}\p{N}_-]+)*$/u, INKS = ["violet", "rose", "lime", "indigo", "sand", "stone", "teal"];
export const TAG_COLORS = INKS;
export const isTagName = (s: string) => NAME.test(s);
/** Anything carrying data-t="deep" (or "deep/writing") gets that tag's ink. Names are checked: they end up in a selector. */
export const tagRules = (s: Settings) => s.tags.filter((t) => isTagName(t.name) && INKS.includes(t.color)).map((t) => `[data-t="${t.name}"],[data-t^="${t.name}/"]{--tag:var(--tc-${t.color})}`).join("\n");
export function keepLook(core: Core) {
  const tints = document.head.appendChild(document.createElement("style")); let last: Settings | null = null, key = "";
  const apply = () => {
    const s = core.state.settings, k = JSON.stringify([s.theme, s.font, s.edWeight, s.alloRound, s.edSpacing, s.edTrack, s.tags]);
    if (s === last && k === key) return; last = s; if (k === key) return; key = k;
    applyLook(s); tints.textContent = tagRules(s);
  };
  apply(); core.subscribe(apply); dark.addEventListener("change", () => applyLook(core.state.settings));
}
