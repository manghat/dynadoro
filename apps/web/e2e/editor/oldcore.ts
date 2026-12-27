// A stand-in core for the editor's tests: the shipped app (web/app.js) in a hidden frame, spoken to through the contract.
// Its answers are the real ones, so what the editor draws can be judged before packages/core lands.
import type { ActionPart, Command, CommandResult, Core, Doc, Line, Row, RowPart, Token } from "@dynadoro/core";
import html from "../../../../web/index.html?raw";
import merge from "../../../../web/sync/merge.js?raw";
import client from "../../../../web/sync/client.js?raw";
import fx from "../../../../web/fx.js?raw";
import app from "../../../../web/app.js?raw";

type Any = any;
export async function oldCore(docs: Partial<Doc>[]): Promise<Core> {
  const f = document.createElement("iframe"); f.style.display = "none"; f.src = "/app/e2e/editor/blank.html?test"; document.body.append(f);
  await new Promise((r) => { f.onload = r; });
  const w = f.contentWindow as Any, body = html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<link[^>]*>/g, "");
  w.localStorage.clear(); w.document.body.innerHTML = body.slice(body.indexOf(">", body.indexOf("<body")) + 1, body.lastIndexOf("</body>"));
  for (const s of [merge, client, fx, app]) { const el = w.document.createElement("script"); el.textContent = s; w.document.body.append(el); }
  const T = w.TempoTest, S = T.state(); let version = 0; const subs = new Set<(why: "local" | "sync" | "tick") => void>();
  S.docs.length = 0; docs.forEach((d, i) => S.docs.push({ id: `d${i}`, kind: "project", name: `Page ${i}`, text: "", progress: {}, took: {}, folded: {}, zoom: null, created: 0, updated: 0, file: null, meta: [], ...d })); S.current = S.docs[0].id; T.renderAll();
  const tell = (why: "local" | "sync" | "tick") => { version++; subs.forEach((s) => s(why)); };
  const doc = (id: string): Doc | null => S.docs.find((d: Doc) => d.id === id) ?? null, lines = (d: Doc): Line[] => T.parseLines(d.text, d.kind);
  const el = (h: string) => { const d = document.createElement("div"); d.innerHTML = h; return d; };
  const action = (b: HTMLElement, d: Doc): ActionPart => {
    const a = b.dataset, go: Record<string, Command> = { stop: { do: "end" }, restart: { do: "restartBlock" }, add5: { do: "add5" }, doneRun: { do: "done" }, skip: { do: "skip" }, toggle: { do: "toggle" }, break: { do: "break" }, skipbreak: { do: "skipBreak" }, wonNext: { do: "wonNext" } };
    const cmd: Command = a.aq ? { do: "answer", docId: d.id, key: a.key!, with: a.aq as "done" } : a.startline ? { do: "start", docId: d.id, line: +a.startline } : a.start ? { do: "startStep", docId: d.id, key: a.start } : a.split ? { do: "split", docId: d.id, line: +a.split, atEnd: !!a.end } : a.act === "go" ? { do: "startStep", docId: d.id, key: a.key! } : go[a.act ?? ""] ?? { do: "toggle" };
    b.querySelectorAll("kbd").forEach((k) => k.remove());
    const icon = ({ restart: "restart", doneRun: "check", skip: "skip" } as Any)[a.act ?? ""] ?? (/a-play|a-go/.test(b.className) ? "play" : undefined);
    return { k: "action", cmd, label: b.textContent!.trim(), icon, primary: /a-go/.test(b.className) || undefined, title: b.title || undefined };
  };
  const part = (e: HTMLElement, d: Doc): RowPart[] => {
    const c = e.className, t = e.textContent ?? "", title = e.title || undefined, rest = / b\b/.test(c) || undefined;
    if (/a-slot/.test(c)) return [];
    if (/a-dots/.test(c)) { const b = [...e.querySelectorAll<HTMLElement>(".dot")]; return [{ k: "dots", dots: b.map((x) => (["over", "on", "under", "cur"] as const).find((k) => x.classList.contains(k)) ?? "off"), key: b[0]?.dataset.key, add: !!e.querySelector(".dot-add"), title }]; }
    if (/a-bar/.test(c)) return [{ k: "bar", frac: parseFloat((e.firstChild as HTMLElement).style.width) / 100 }];
    if (/a-live/.test(c)) { const cl = e.querySelector("[data-live]")!; return [{ k: "clock", prefix: cl.previousSibling?.textContent || undefined, suffix: cl.nextSibling?.textContent || undefined, rest, title }]; }
    if (/^rc( |$)/.test(c)) return [{ k: "controls", paused: /paused/.test(c), lastMinute: / last/.test(c), actions: [...e.querySelectorAll<HTMLElement>("button")].map((b) => action(b, d)) }];
    if (/^aq/.test(c)) return [{ k: "ask", key: e.dataset.key!, open: / open/.test(c), actions: [...e.querySelectorAll<HTMLElement>(".aq-b")].map((b) => action(b, d)) }];
    if (e.tagName === "BUTTON") return /a-for|a-when/.test(c) ? [] : [action(e, d)];
    const tone = /a-early/.test(c) ? "early" : /a-due/.test(c) ? "due" : /a-ok/.test(c) ? "ok" : /a-over/.test(c) ? "over" : /a-t\b/.test(c) ? "time" : /a-q/.test(c) ? "question" : /a-wait/.test(c) ? "wait" : /a-step/.test(c) ? "hint" : "dur";
    return [{ k: "text", text: t.replace(/^\+(?=.* over)/, ""), tone, rest, title }];
  };
  const rows = (d: Doc): (Row | undefined)[] => { const real = doc(d.id), keep = real?.text; if (real && real.text !== d.text) real.text = d.text; const out = T.ledgerRows(real ?? d); if (real) real.text = keep!; return Array.from(out as Any[], (r) => r && { parts: [...el(r.html ?? "").children].flatMap((x) => part(x as HTMLElement, d)), cls: (r.cls ?? "").trim(), band: r.band || undefined }); };
  const tokens = (raw: string, kind: Doc["kind"], line?: Line): Token[] => {
    const lead = /^[ \t]*/.exec(raw)![0].length, out: Token[] = [], over = line?.type === "group" && line.budget != null ? "est" : undefined;
    let h: HTMLElement;
    if (line?.type === "code") { const l = line as Any, a = l.fence === "open" ? l.marks : 0, b = l.fence === "close" || l.one ? raw.trimEnd().length - lead - l.marks : raw.length - lead, t = raw.slice(lead), cl = (x: string) => (x ? `<span class="md-cl">${x.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</span>` : ""), mk = (x: string) => (x ? `<span class="md-fence${l.code ? " beside" : ""}">${x}</span>` : ""); h = el(l.fence === "body" ? cl(t) : !l.code ? mk(t) : mk(t.slice(0, a)) + cl(t.slice(a, b)) + mk(t.slice(b))); }
    else h = el(T.hlLine(raw.slice(lead), kind, over));
    let at = lead;
    const walk = (n: Node, wiki?: string) => { if (n.nodeType === 3) { at += n.nodeValue!.length; return; } const e = n as HTMLElement; if (e.classList.contains("hl-u")) return; const from = at, i = out.push({ from, to: from, cls: e.className }) - 1; n.childNodes.forEach((x) => walk(x, wiki)); const t = out[i], text = raw.slice(from, at); t.to = at; if (e.classList.contains("hl-wiki")) t.wiki = text.slice(2, -2); else if (e.classList.contains("hl-mdl")) t.href = /\]\((.*)\)$/.exec(text)?.[1]; else if (e.classList.contains("hl-link") && !e.closest(".hl-mdl")) t.href = text; else if (e.dataset.t) t.tag = e.dataset.t; };
    h.childNodes.forEach((n) => walk(n)); return out;
  };
  const view: Core["view"] = (d, o = {}) => {
    const L = lines(d), hidden = L.map(() => false); let from = 0, to = L.length - 1, root: number | null = null;
    if (d.zoom) { const r = L.findIndex((l) => l.type !== "blank" && l.key === d.zoom); if (r >= 0) { root = r; from = r + 1; to = L[r].end; } }
    L.forEach((l, i) => { if (i < from || i > to) hidden[i] = true; });
    const keep = new Set<number>(), found = o.search ? L.filter((l) => l.name?.includes(o.search!.toLowerCase())) : o.tag ? L.filter((l) => l.tags?.includes(o.tag!)) : null;
    if (found?.length) { found.forEach((l) => { keep.add(l.line); for (let a = l.parent; a >= 0; a = L[a].parent) keep.add(a); if (o.tag) for (let i = l.line; i <= l.end; i++) keep.add(i); }); L.forEach((l) => { if (!keep.has(l.line)) hidden[l.line] = true; }); }
    else {
      L.forEach((l) => { if (l.kids && d.folded[l.key]) for (let i = l.line + 1; i <= l.end; i++) hidden[i] = true; });
      if (S.settings.hideDone) { const h = [...hidden]; L.forEach((l) => { if (l.done && l.type !== "blank") for (let i = l.line; i <= l.end; i++) h[i] = true; }); if (h.some((x, i) => !x && L[i].type !== "blank")) h.forEach((x, i) => { hidden[i] = x; }); }
    }
    return { from, to, root, hidden };
  };
  const dispatch = (c: Command): CommandResult => {
    const d = "docId" in c ? doc(c.docId) : null; let r: CommandResult = { ok: true };
    const put = (text: string, pairs?: Any) => { if (pairs) T.carryKeys(d, d!.text, text, pairs); T.onDocText(d, text); };
    switch (c.do) {
      case "text": put(c.text); break;
      case "check": { const m = T.toggleChecks(d!.text, d!.kind, c.lines); if (m) put(m.text); else r = { ok: false }; break; }
      case "move": { const v = view(d!), m = T.moveBlock(d!.text, d!.kind, c.line, c.dir, v.from, v.to); if (!m) { r = { ok: false }; break; } put(m.text, m.order.map((o: number, n: number) => [o, n])); if (m.unfold) delete d!.folded[m.unfold]; r.line = m.at; break; }
      case "drop": { const m = T.dropBlock(d!.text, d!.kind, c.lines, c.at, c.depth); if (!m) { r = { ok: false }; break; } put(m.text, m.order.map((o: number, n: number) => [o, n])); if (m.parent) delete d!.folded[m.parent]; r.line = m.at; break; }
      case "split": { const L = lines(d!), l = L[c.line], raws = d!.text.split("\n"); let at = c.line + 1, ind = l.ind + 2; if (c.atEnd && l.end > c.line) { at = l.end + 1; ind = L[c.line + 1].ind; } raws.splice(at, 0, " ".repeat(ind)); put(raws.join("\n")); r.line = at; break; }
      case "fold": if (c.on ?? !d!.folded[c.key]) d!.folded[c.key] = true; else delete d!.folded[c.key]; break;
      case "zoom": d!.zoom = c.key; if (c.key) delete d!.folded[c.key]; break;
      case "hideDone": S.settings.hideDone = c.on ?? !S.settings.hideDone; break;
      case "focusMode": S.settings.focusMode = c.on ?? !S.settings.focusMode; break;
      case "logPomodoro": { const n = d!.progress[c.key] ?? 0; d!.progress[c.key] = c.index < n ? c.index : c.index + 1; break; }
      case "planOneMore": { const l = lines(d!).find((x) => x.key === c.key)!, raws = d!.text.split("\n"); raws[l.line] = raws[l.line].replace(/(\d+)(\D*)$/, (_, n: string, u: string) => +n + 1 + u); put(raws.join("\n")); break; }
      case "set": Object.assign(S.settings, c.settings); break;
      case "start": case "startStep": { const b = w.document.createElement("button"), k = c.do === "start" ? null : c.key; b.dataset.docid = c.docId; if (k) b.dataset.start = k; else b.dataset.startline = String(c.line ?? 0); w.document.body.append(b); b.click(); b.remove(); break; }
      default: T.timerCommand(({ add5: "add5", toggle: "toggle", skip: "skip", end: "stop", done: "doneRun" } as Any)[c.do] ?? c.do);
    }
    tell("local"); return r;
  };
  const core = {
    get state() { return S; }, get version() { return version; }, subscribe: (fn: Any) => { subs.add(fn); return () => subs.delete(fn); }, dispatch, tick() {}, replace(change: Any, why: Any) { change(S); tell(why ?? "sync"); },
    doc, lines, tokens, rows, view,
    zoomTitle: (d: Doc) => { const L = lines(d), r = L.findIndex((l) => l.key === d.zoom); if (!d.zoom || r < 0) return null; const crumbs: Any[] = []; for (let a = L[r].parent; a >= 0; a = L[a].parent) crumbs.unshift({ title: L[a].title, key: L[a].key }); return { title: L[r].title, summary: el(T.zoomSummary(d, L, r)).textContent ?? "", crumbs: [{ title: d.name, key: null }, ...crumbs] }; },
    run: () => { const r = S.run; if (!r) return null; const d = doc(r.docId)!, i = T.ledgerRows(d).findIndex((x: Any) => x && /\bnow\b/.test(x.cls ?? "")); return { docId: r.docId, phase: r.phase, line: i } as Any; },
    clock: () => { const r = S.run; if (!r || (r.phase !== "running" && r.phase !== "paused")) return null; const sg = T.segInfo(), total = sg.mins ? sg.mins * 60000 + (r.extra ?? 0) : 1, left = Math.max(0, total - ((r.pausedAt ?? Date.now()) - r.segStart)), s = Math.ceil(left / 1000); return { text: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`, remainingMs: left, frac: 1 - left / total }; },
    suggest: (raw: string, pos: number) => { const m = /(?:^|[\s(])#(\p{L}[\p{L}\p{N}_/-]*)$/u.exec(raw.slice(0, pos)); if (!m) return null; const items = T.tagSuggestions(m[1]).map((x: Any) => ({ insert: x.insert + " ", label: x.label, hint: x.sub })); return items.length ? { from: pos - m[1].length - 1, to: pos, items } : null; },
    resolve: (t: string, from: Doc) => { const r = T.resolveLink(t, from); return !r ? null : r.url ? { url: r.url } : { docId: r.doc.id, line: r.line ? r.line.line : null }; },
    find: (q: string, id?: string) => { const d = doc(id!)!; return d.text.split("\n").flatMap((l, line) => { const i = l.toLowerCase().indexOf(q.toLowerCase()); return i < 0 ? [] : [{ docId: id!, line, ranges: [[i, i + q.length]] as [number, number][] }]; }); },
    tags: () => [], tagged: () => [], backlinks: () => [],
  };
  return core as unknown as Core;
}
