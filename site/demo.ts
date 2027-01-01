// The planner on the front page. Reading the text, "does it fit" and "lay it out" are the app's own code (packages/core),
// so the answers can't drift from it; only the squares are drawn here.
//   bun build site/demo.ts --minify --outfile site/demo.js
import { Days, createCore, type Core } from "../packages/core/src/index";
import { packPage } from "../apps/web/src/platform/links";

interface Step { id: string; key: string; name: string; line: number; step: boolean; rest: boolean }
/** The parts of the dates engine used here (web/dates/core.js). */
interface Planner { index(): void; X(id: string): Step; leaves(x: Step): Step[]; left(x: Step): number; whenOf(x: Step): number | null; fits(x: Step): { spare: number }; answer(q: string, doc: unknown, line: number): string | null; layOut(id: string, pace: string): { no: string[] } | null }

const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as T;
// The week that starts next Monday (today, on a Monday), so a plan taken into the app is never already late.
const here = new Date(), MON = Days.day(`${here.getFullYear()}-${here.getMonth() + 1}-${here.getDate()}`) + (8 - here.getDay()) % 7, NINE = MON * 864e5 + 9 * 36e5;
const SHOWN = [0, 1, 2, 3, 4, 7, 8, 9, 10, 11].map((n) => MON + n), FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
const OTHER = [2, 1, 2, 1, 2, 1, 3, 1, 2, 1].map((n, i) => `Other ${i} - ${n} !${Days.iso(SHOWN[i]!)}`).join("\n");
const area = $<HTMLTextAreaElement>("#text"), START = area.defaultValue, ink = $("#ink"), says = $("#says"), board = $("#board"), lost = new Set<number>();
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** `!by fri` as the app writes it once you've picked it: `!by 2027-01-08`. */
function dated(line: string) {
  const at = line.search(/\s!/); if (at < 0) return { text: line, by: null as number | null };
  let text = line.slice(0, at), by: number | null = null;
  for (const bit of line.slice(at).split("!").map((s) => s.trim()).filter(Boolean)) {
    const r = Days.readDate(bit, MON); if (!r || r.d == null) continue;
    if (r.kind === "by") by = r.d; text += r.kind === "by" ? ` !by ${Days.iso(r.d)}` : ` !${Days.iso(r.d)}`;
  }
  return { text, by };
}
function think() {
  const raw = area.value.split("\n"), lines = raw.map(dated), top = raw.findIndex((l) => l.trim()), due = lines[top]?.by ?? null;
  if (due != null) lines[top]!.text = raw[top]!.slice(0, raw[top]!.search(/\s!/)); // the first line's deadline is the whole page's
  const page = (id: string, kind: string, name: string, text: string, meta: string[] = []) => ({ id, kind, name, text, meta, progress: {}, took: {}, folded: {}, zoom: null, created: 0, dir: "", file: null });
  const c = createCore({ v: 4, current: "s", docs: [page("s", "project", "Site", lines.map((l) => l.text).join("\n"), due != null ? [`due: ${Days.iso(due)}`] : []), page("o", "project", "Other", OTHER)],
    settings: { roomOn: Object.fromEntries([...lost].map((d) => [Days.iso(d), 0])) }, run: null, wins: { day: "", n: 0 } }, { now: () => NINE, timeZone: "UTC" });
  const E = c.dates as unknown as Planner; E.index();
  const root = E.X("s"), f = due != null ? E.fits(root) : null, answer = E.answer("fits", c.doc("s"), top);
  const plan = E.layOut("s", "soon"), no = new Set<string>(plan?.no ?? []);
  const steps = E.leaves(E.X("s")).filter((x) => x.step && !x.rest && E.left(x) > 0).map((x) => ({ key: x.key, name: x.name, line: x.line, n: Math.ceil(E.left(x)), day: no.has(x.id) ? null : E.whenOf(x) }));
  return { raw, due, f, answer, steps };
}

const tiles = new Map<string, HTMLElement>();
let unit = 52, size = 44, first = true;
const colX = (i: number) => i * unit + (i > 4 ? unit * .32 : 0);
function put(id: string, cls: string, x: number, y: number, line: number, delay: number, seen: Set<string>) {
  seen.add(id); let t = tiles.get(id);
  if (!t) { t = document.createElement("i"); tiles.set(id, t); board.append(t); t.style.transform = `translate(${x}px,${first ? y : y - 46}px)`; t.style.opacity = first ? "1" : "0"; void t.offsetWidth; }
  t.className = `sq ${cls}`; t.dataset.line = String(line); t.style.transitionDelay = `${delay}ms`; t.style.transform = `translate(${x}px,${y}px)`; t.style.opacity = "1";
}
function draw() {
  const w = think(), ground = size * 5 + 4 * 4, step = size + 4, seen = new Set<string>(), high = SHOWN.map(() => 0), dueI = w.due == null ? -1 : SHOWN.reduce((a, d, i) => (d <= w.due! ? i : a), -1);
  board.style.height = `${ground + 96 + size}px`;
  SHOWN.forEach((d, i) => {
    const b = $(`#d${i}`); b.style.transform = `translateX(${colX(i)}px)`; b.style.width = `${size}px`; b.style.height = `${ground + 46}px`;
    b.classList.toggle("lost", lost.has(d)); b.classList.toggle("after", dueI >= 0 && i > dueI); b.classList.toggle("due", i === dueI); b.setAttribute("aria-pressed", String(lost.has(d)));
    const n = +OTHER.split("\n")[i]!.match(/- (\d)/)![1]!; if (!lost.has(d)) for (let k = 0; k < n; k++) put(`o${i}.${k}`, `other${dueI >= 0 && i > dueI ? " after" : ""}`, colX(i), ground - step * ++high[i]! + 4, -1, 0, seen);
  });
  let out = 0, order = 0; const names = new Map<string, number>();
  for (const s of w.steps) { const k = names.get(s.key) ?? 0; names.set(s.key, k + 1);
    const i = s.day == null ? -1 : SHOWN.indexOf(s.day), late = w.due != null && s.day != null && s.day > w.due;
    for (let j = 0; j < s.n; j++) { const id = `${s.key}~${k}.${j}`, wait = first ? 0 : Math.min(order++ * 14, 220);
      if (i >= 0) put(id, `mine${late ? " no" : ""}${j === 0 ? " a" : ""}${j === s.n - 1 ? " z" : ""}`, colX(i), ground - step * ++high[i]! + 4, s.line, wait, seen);
      else if (s.day == null) put(id, "no", out++ * (size * .62 + 4), ground + 62, s.line, wait, seen); } }
  for (const [id, t] of tiles) if (!seen.has(id)) { tiles.delete(id); t.style.opacity = "0"; t.style.transitionDelay = "0ms"; setTimeout(() => t.remove(), 300); }
  const flag = $("#flag"); flag.hidden = dueI < 0; flag.style.transform = `translateX(${colX(dueI) + size + (unit - size) / 2 + (dueI === 4 ? unit * .1 : 0)}px)`; flag.style.height = `${ground + 30}px`;
  const on = new Map(w.steps.map((s) => [s.line, s])), nowhere = w.steps.filter((s) => s.day == null), day = (d: number) => FULL[(d - MON) % 7] ?? Days.dayName(d, MON), when = w.due == null ? "" : `${w.due > MON + 6 ? "next " : ""}${day(w.due)}`;
  ink.innerHTML = w.raw.map((l, i) => { const s = on.get(i), q = /^\s*\?/.test(l); let h = esc(l);
    if (q) h = `<span class="q">${h}</span>`; else h = h.replace(/(\s!.*)$/, '<span class="dt">$1</span>').replace(/(\s-\s)(\d+(?:\.\d+)?[pmh]?)/, '<span class="q">$1</span><b>$2</b>');
    const a = q && /fits/.test(l) ? w.answer ?? "" : s ? (s.day == null ? "nowhere" : Days.dayName(s.day, MON).replace("today", "Mon").replace("tomorrow", "Tue")) : "";
    return `<div data-line="${i}"><span>${h || " "}</span><em class="${/^no|nowhere/.test(a) ? "bad" : q ? "good" : ""}">${esc(a)}</em></div>`; }).join("");
  const short = w.f ? Math.round(-w.f.spare * 10) / 10 : 0;
  const words = !w.steps.length ? ["", "Give a line a number.", "Like this: Write the intro - 2"]
    : !w.f ? ["", "No deadline, no problem.", "Add !by fri to the first line to find out."]
    : short > 0 ? ["bad", `It won’t fit by ${when}.`, `${short} too many${nowhere.length ? `. ${nowhere[0]!.name} has nowhere to go` : ""}.`]
    : nowhere.length ? ["bad", `No day has room for ${nowhere[0]!.name}.`, `The total works, but it needs ${nowhere[0]!.n} on one day. Split it.`]
    : ["good", `It fits by ${when}.`, -short ? `With ${-short} to spare.` : "With nothing to spare."];
  says.className = words[0]!; says.innerHTML = `<b>${esc(words[1]!)}</b> <span>${esc(words[2]!)}</span>`;
  first = false;
}
function fit() { const w = board.clientWidth; unit = Math.min(58, w / 10.3); size = Math.round(unit - (unit < 40 ? 4 : 8)); document.documentElement.style.setProperty("--sq", `${size}px`); first = true; draw(); }

// What you wrote here opens in the app, through its own page links.
$<HTMLAnchorElement>("#keep").addEventListener("click", (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault(); const text = area.value.split("\n").map((l) => dated(l).text).join("\n"), name = text.split("\n").find((l) => l.trim())?.replace(/\s!.*/, "").trim() || "Project";
  const c = createCore({ v: 4, current: "s", docs: [{ id: "s", kind: "project", name, text, meta: [], progress: {}, took: {}, folded: {}, zoom: null, created: 0, dir: "", file: null }], settings: {}, run: null, wins: { day: "", n: 0 } }, { now: () => Date.now(), timeZone: "UTC" });
  void packPage(c as Core, c.doc("s")!).then((code) => { location.href = `/app/#p=${code}`; }, () => { location.href = "/app/"; });
});

const edit = (fn: (s: string) => string) => { area.value = fn(area.value); draw(); };
const DO: Record<string, () => void> = {
  tuesday: () => { lost.has(MON + 1) ? lost.delete(MON + 1) : lost.add(MON + 1); draw(); },
  creep: () => edit((s) => (s.includes("One more thing") ? s : s.replace(/\n\n\?|\n*$/, (m) => `\n  One more thing - 4${m}`))),
  days: () => edit((s) => s.replace(/!by [^\n]*/, "!by next tue")),
  reset: () => { lost.clear(); area.value = START; draw(); },
};
board.insertAdjacentHTML("afterbegin", SHOWN.map((d, i) => `<button type="button" class="day" id="d${i}" title="Take ${FULL[i % 5]} off, or put it back" aria-label="${FULL[i % 5]} ${new Date(d * 864e5).getUTCDate()} off"><span>${FULL[i % 5]!.slice(0, unit < 40 ? 1 : 3)}<small>${new Date(d * 864e5).getUTCDate()}</small></span></button>`).join("") + '<div id="flag"><span>due</span></div>');
board.addEventListener("click", (e) => { const b = (e.target as Element).closest(".day"); if (!b) return; const d = SHOWN[+b.id.slice(1)]!; lost.has(d) ? lost.delete(d) : lost.add(d); draw(); });
document.addEventListener("click", (e) => { const b = (e.target as Element).closest<HTMLElement>("[data-do]"); if (b) DO[b.dataset.do!]!(); });
// A line and its squares are the same thing: point at one and the other lights up.
const light = (n: string | undefined) => { const on = n != null && n !== "-1" && !!board.querySelector(`.sq[data-line="${n}"]`); $("#demo").classList.toggle("lit", on); document.querySelectorAll<HTMLElement>("#demo [data-line]").forEach((x) => x.classList.toggle("on", on && x.dataset.line === n)); };
area.addEventListener("pointermove", (e) => light(String(Math.floor((e.clientY - area.getBoundingClientRect().top) / 34))));
board.addEventListener("pointerover", (e) => light((e.target as HTMLElement).dataset?.line)); $("#demo").addEventListener("pointerleave", () => light(undefined));
area.addEventListener("input", draw); addEventListener("resize", fit);
// The words slide with the field when a line is longer than it, and a new line starts as deep as the last.
area.addEventListener("scroll", () => ink.querySelectorAll("span").forEach((s) => { s.scrollLeft = area.scrollLeft; }));
area.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || e.isComposing) return;
  const at = area.selectionStart, lead = /^[ \t]*/.exec(area.value.slice(area.value.lastIndexOf("\n", at - 1) + 1, at))![0];
  if (lead) { e.preventDefault(); area.setRangeText(`\n${lead}`, at, area.selectionEnd, "end"); draw(); }
});
fit(); $("#demo").classList.add("on");
