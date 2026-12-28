// The live pages on the front page: a small editor around the real thing. Everything they answer comes from
// packages/core, the same code the app runs, so this can't drift from it. site.js loads it when a page comes near.
//   bun build site/demo.ts --minify --outfile site/demo.js
import { createCore, type ActionPart, type Command, type Core, type Line, type RowPart, type Token } from "../packages/core/src/index";
import { packPage } from "../apps/web/src/platform/links";

/** While a block runs, a minute passes every second. The page says so. */
const FAST = 60;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const ICON = {
  play: '<path d="M7 5v14l12-7z" fill="currentColor"/>', pause: '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/>',
  skip: '<path d="M6 5l9 7-9 7zM18.5 5v14"/>', restart: '<path d="M4 12a8 8 0 1 0 2.6-5.9L4 8.5M4 4v4.5h4.5"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
};
const icon = (k: keyof typeof ICON) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

/** A line's text in the app's colours. Tokens nest, outer first. */
function ink(raw: string, tokens: Token[], unit: string): string {
  let out = "", at = 0; const open: number[] = [];
  const upTo = (n: number) => { out += esc(raw.slice(at, n)); at = n; }, closeBy = (n: number) => { while (open.length && open.at(-1)! <= n) { upTo(open.pop()!); out += "</span>"; } };
  for (const t of [...tokens].sort((a, b) => a.from - b.from || b.to - a.to)) {
    closeBy(t.from); upTo(t.from);
    const bare = /\bhl-num\b/.test(t.cls) && /^\d+(\.\d+)?\s*$/.test(raw.slice(t.from, t.to));
    out += `<span class="${esc(t.cls)}"${bare ? ` data-u="${unit}"` : ""}>`; open.push(t.to);
  }
  closeBy(raw.length); upTo(raw.length);
  return out || "\u200b";
}

function mount(root: HTMLElement) {
  const $ = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const area = $<HTMLTextAreaElement>("textarea"), under = $(".lg-ink"), over = $(".lg-ans"), sum = $(".pg-sum"), go = $<HTMLButtonElement>(".pg-go"), keep = $<HTMLAnchorElement>(".pg-keep");
  const kind = root.dataset.kind === "project" ? "project" : "plan", progress = JSON.parse(root.dataset.progress ?? "{}") as Record<string, number>;
  let time = Date.now(), seen = performance.now();
  const now = () => time;
  const core: Core = createCore({ v: 4, current: "p", docs: [{ id: "p", kind, name: root.dataset.name, text: area.value, progress }] }, { now });
  const doc = () => core.doc("p")!;

  // ─── Drawing: a line is only touched when what it says has changed, so nothing is replaced under a finger ───
  let inks: string[] = [], rows: string[] = [], acts: Command[][] = [];
  const cmd = (i: number, c: Command) => acts[i]!.push(c) - 1;
  const button = (i: number, a: ActionPart, cls: string, bare = false) => {
    const name = a.title?.trim() || a.label;
    return `<button type="button" class="${cls}${a.rest ? " b" : ""}" data-c="${cmd(i, a.cmd)}"${bare ? ` aria-label="${esc(name)}"` : ""} title="${esc(name)}">${a.icon ? icon(a.icon) : ""}${bare ? "" : `<span>${esc(a.label)}</span>`}</button>`;
  };
  function part(p: RowPart, i: number): string {
    switch (p.k) {
      case "text": return `<span class="a-${p.tone}${p.rest ? " b" : ""}">${esc(p.text)}</span>`;
      case "bar": return `<span class="a-bar"><i style="transform:scaleX(${p.frac.toFixed(3)})"></i></span>`;
      case "clock": return `<span class="a-live${p.rest ? " b" : ""}">${esc(p.prefix ?? "")}<span data-clock></span><span class="a-sfx">${esc(p.suffix ?? "")}</span></span>`;
      case "dots": return `<span class="a-dots">${p.dots.map((d, n) => (p.key == null ? `<i class="dot ${d}"></i>`
        : `<button type="button" class="dot ${d}" data-c="${cmd(i, { do: "logPomodoro", docId: "p", key: p.key, index: n })}" aria-pressed="${d === "on" || d === "over"}" aria-label="Pomodoro ${n + 1}"><i></i></button>`)).join("")}</span>`;
      case "controls": return `<span class="a-ctl">${p.actions.filter((a) => a.cmd.do === "toggle" || a.cmd.do === "done" || a.cmd.do === "skip" || a.primary).map((a) => button(i, a, a.cmd.do === "toggle" ? "a-btn main" : a.icon && !a.primary ? "a-btn" : "a-go", !(a.primary && a.cmd.do !== "toggle"))).join("")}</span>`;
      case "ask": return `<span class="a-ask"><span>${esc(p.label)}</span>${p.actions.map((a) => button(i, a, a.primary ? "a-word main" : "a-word")).join("")}</span>`;
      case "action": return p.cmd.do === "split" ? button(i, p, "a-gap") : p.primary ? button(i, p, "a-go") : p.icon ? button(i, p, "a-btn play", true) : button(i, p, "a-word");
      case "goto": return `<span class="a-time">${esc(p.text)}</span>`;
    }
  }
  function draw() {
    const d = doc(), raws = d.text.split("\n"), lines = core.lines(d) as Line[], marks = core.marks(d), answers = core.rows(d);
    if (area.value !== d.text) { const s = area.selectionStart; area.value = d.text; area.setSelectionRange(s, s); }
    while (under.children.length > raws.length) { under.lastElementChild!.remove(); over.lastElementChild!.remove(); }
    while (under.children.length < raws.length) { under.append(document.createElement("div")); over.append(document.createElement("div")); }
    inks.length = rows.length = acts.length = raws.length;
    raws.forEach((raw, i) => {
      const l = lines[i], row = answers[i], el = under.children[i] as HTMLElement, ans = over.children[i] as HTMLElement;
      const text = ink(raw, core.tokens(raw, kind, l), l?.isBreak || kind === "plan" ? "m" : "p") + (row?.band ? `<b class="band ${row.band}"><i></i></b>` : "");
      if (text !== inks[i]) el.innerHTML = inks[i] = text;
      const cls = `ln ${marks[i] ?? ""}`; if (el.className !== cls) el.className = cls;
      acts[i] = [];
      const html = row ? row.parts.map((p) => part(p, i)).join("") : "";
      if (html !== rows[i]) ans.innerHTML = rows[i] = html;
      const ac = `ans ${row?.cls ?? ""}`; if (ans.className !== ac) ans.className = ac;
    });
    const s = core.summary(d), r = core.run(), live = !!r && core.state.run!.phase !== "done";
    const say = r?.summary ?? [s.headline, s.doneBy && `done by ${s.doneBy}${live ? "" : " if you start now"}`].filter(Boolean).join(", "); if (sum.textContent !== say) sum.textContent = say;
    const label = live ? "End" : r ? "Run it again" : s.startLabel || "Start"; if (go.textContent !== label) go.textContent = label;
    go.hidden = !live && !s.canStart && !r; go.classList.toggle("quiet", live);
    place(); paint();
  }
  /** Answers sit on the first row of their line, wherever wrapping puts it. */
  function place() { [...under.children].forEach((el, i) => { (over.children[i] as HTMLElement).style.transform = `translateY(${(el as HTMLElement).offsetTop}px)`; }); }
  function paint() {
    const c = core.clock(); if (!c) return;
    root.querySelectorAll("[data-clock]").forEach((el) => { if (el.textContent !== c.text) el.textContent = c.text; });
    root.querySelectorAll<HTMLElement>(".band.now > i").forEach((el) => { el.style.transform = `scaleX(${c.frac.toFixed(4)})`; });
  }

  // ─── Doing ───
  const run = (c: Command) => {
    let r = core.dispatch(c); if (r.confirm) r = core.dispatch(c);
    draw(); return r;
  };
  const lineAt = () => area.value.slice(0, area.selectionStart).split("\n").length - 1;
  let theirs = false; // the caret is where they put it, so ⌘↵ starts there, as in the app
  area.addEventListener("input", () => { theirs = true; run({ do: "text", docId: "p", text: area.value }); });
  area.addEventListener("pointerdown", () => { theirs = true; });
  area.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) run({ do: "check", docId: "p", lines: [lineAt()] }); else run({ do: "start", docId: "p", line: theirs ? lineAt() : null });
    } else if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.isComposing) {
      // The next line starts as deep as this one.
      const at = area.selectionStart, lead = /^[ \t]*/.exec(area.value.slice(area.value.lastIndexOf("\n", at - 1) + 1, at))![0];
      if (lead) { e.preventDefault(); area.setRangeText(`\n${lead}`, at, area.selectionEnd, "end"); area.dispatchEvent(new Event("input")); }
    }
  });
  over.addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-c]"); if (!b) return;
    const i = [...over.children].indexOf(b.closest(".ans")!), c = acts[i]?.[+b.dataset.c!]; if (!c) return;
    const r = run(c);
    if (c.do === "split" && r.line != null) { const at = doc().text.split("\n").slice(0, r.line + 1).join("\n").length; area.focus(); area.setSelectionRange(at, at); }
  });
  go.addEventListener("click", () => {
    if (core.state.run && core.state.run.phase !== "done") { run({ do: "end" }); if (core.state.run) run({ do: "end" }); }
    else run({ do: "start", docId: "p", line: null });
  });
  keep.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    void packPage(core, doc()).then((code) => { location.href = `/app/#p=${code}`; }, () => { location.href = "/app/"; });
  });

  // ─── Time ───
  let near = true;
  new IntersectionObserver(([x]) => { near = x!.isIntersecting; }).observe(root);
  let version = -1, minute = 0;
  setInterval(() => {
    const t = performance.now(), run = core.state.run, going = run?.phase === "running", past = Math.min(t - seen, 1000); seen = t;
    if (!run) time = Date.now(); // the fast clock is over: back to the real one
    else if (near && !document.hidden) time += past * (going ? FAST : 1);
    else return; // it waits for you to look
    core.tick();
    const m = Math.floor(time / 60_000);
    if (core.version !== version || m !== minute) { version = core.version; minute = m; draw(); } else paint();
  }, 200);
  new ResizeObserver(place).observe(under);
  draw(); root.classList.add("on");
}
document.querySelectorAll<HTMLElement>("[data-page]").forEach(mount);
