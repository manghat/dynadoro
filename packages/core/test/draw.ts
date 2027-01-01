// Turns the core's row parts back into the HTML the shipped app writes, so the two can be compared as strings.
import type { ActionPart, Row, RowPart } from "../src/types";

const t = (title?: string) => (title ? ` title="${title}"` : "");
const act: Record<string, string> = { end: "stop", restartBlock: "restart", add5: "add5", done: "doneRun", skip: "skip", toggle: "toggle", skipBreak: "skipbreak", wonNext: "wonNext", wonBreak: "breakNow", break: "break" };

function go(p: ActionPart) {
  const c = p.cmd, how = c.do === "startStep" ? `data-start="${c.key}" data-docid="${c.docId}"` : `data-act="${act[c.do]}"`;
  return `<button class="a-go${p.rest ? " b" : ""}" ${how}${t(p.title)}>*<span>${p.label}</span></button>`;
}
function small(p: ActionPart, last = false) {
  const c = p.cmd.do, cls = { end: " rc-t rc-end", restartBlock: "", add5: ` rc-t${last ? " hot" : ""}`, done: ` rc-ok${last ? " hot" : ""}`, skip: "", toggle: " rc-main" }[c as string] ?? "";
  return `<button class="rc-b${cls}" data-act="${act[c]}"${t(p.title)} aria-label="${p.title}">${p.icon ? "*" : p.label}</button>`;
}
function action(p: ActionPart): string {
  const c = p.cmd;
  if (p.primary) return go(p);
  if (c.do === "split") return c.atEnd ? `<button class="a-gap" data-split="${c.line}" data-end="1" data-docid="${c.docId}"${t(p.title)}>${p.label}</button>` : `<button class="a-split" data-split="${c.line}" data-docid="${c.docId}"${t(p.title)}>${p.label}</button>`;
  if (c.do === "start") return `<button class="a-play" data-startline="${c.line}" data-docid="${c.docId}"${t(p.title)} aria-label="${p.label}">*</button>`;
  if (c.do === "startStep") return `<button class="a-play" data-start="${c.key}" data-docid="${c.docId}"${t(p.title)} aria-label="${p.label}">*</button>`;
  return `<button class="rc-b rc-t" data-act="${act[c.do]}"${t(p.title)}>${p.label}</button>`;
}
function part(p: RowPart, plan: boolean, docId: string): string {
  switch (p.k) {
    case "text": {
      const cls = { time: "a-t", dur: "a-d", over: p.text.endsWith(" over") ? "a-over a-est" : "a-d a-over", early: "a-early", ok: p.text === "✓" ? "a-ok" : "a-d a-ok", due: "a-d a-due", wait: "a-wait", muted: "a-d", question: "a-q", hint: p.text === "first step?" ? "a-step" : "a-q" }[p.tone];
      return `<span class="${cls}${p.rest ? " b" : ""}"${t(p.title)}>${p.text}</span>`;
    }
    case "dots":
      if (plan) return `<span class="a-dots"${t(p.title)}>${p.dots.map((d) => `<span class="dot pl${d === "off" ? "" : ` ${d}`}"></span>`).join("")}</span>`;
      return `<span class="a-dots">${p.dots.map((d, k) => `<button class="dot ${d === "cur" || d === "off" ? "" : d} ${d === "cur" ? "cur" : ""}" data-docid="${docId}" data-key="${p.key}" data-i="${k}" aria-label="Pomodoro ${k + 1}"></button>`).join("")}${p.add ? `<button class="dot-add" data-docid="${docId}" data-key="${p.key}" title="Plan one more pomodoro" aria-label="Add a pomodoro to the estimate">*</button>` : ""}</span>`;
    case "bar": return `<span class="a-bar"><i style="width:${Math.round(p.frac * 100)}%"></i></span>`;
    case "clock": return `<button class="a-live${p.rest ? " b" : ""}" data-act="openFocus"${t(p.title)}>${p.prefix ?? ""}<span data-live="clock"></span>${p.suffix ?? ""}</button>`;
    case "controls": {
      const all = p.actions.map((a) => (a.primary && a.cmd.do !== "toggle" ? go(a) : small(a, p.lastMinute))), main = all.pop();
      return `<span class="rc${p.paused ? " paused" : ""}${p.lastMinute ? " last" : ""}"><span class="rc-acts"><span class="rc-in">${all.join("")}</span></span>${main}</span>`;
    }
    case "ask": {
      const at = `data-docid="${docId}" data-key="${p.key}"`, cls: Record<string, string> = { done: "aq-yes", more: "aq-more", later: "aq-later" };
      return `<span class="aq${p.open ? " open" : ""}" ${at}><button class="aq-q" data-aq="ask" ${at} tabindex="-1"${t(p.title)}>${p.label}</button><span class="aq-acts"><span class="aq-in">${p.actions.map((a) => { const w = a.cmd.do === "answer" ? a.cmd.with : "later"; return `<button class="aq-b ${cls[w]}" data-aq="${w}" ${at}${t(a.title)}>${a.label}</button>`; }).join("")}</span></span></span>`;
    }
    case "goto": return `<goto ${p.docId} ${p.line}>${p.text}</goto>`;
    case "laid": return `<span class="a-laid">${p.text}</span>`;
    case "verdict": return `<span class="a-due-say ${p.tone}">${p.text}</span>${p.lay ? `<button class="dd-pill" data-act="layOut" data-docid="${p.lay.docId}" data-line="${p.lay.line}" title="Put each step on a day with room, before the deadline">Lay it out</button>` : ""}`;
    case "action": return action(p);
  }
}
export function draw(row: Row | undefined, plan: boolean, docId: string) {
  return row && { html: row.parts.map((p) => part(p, plan, docId)).join(""), cls: row.cls, band: row.band || "" };
}

const unesc = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, c: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[c]!);
/** The shipped row, without what the UI adds for itself: icons, key hints, the "Plan for" button, empty spacers. */
export function shipped(row: { html?: string; cls?: string; band?: string } | undefined, docId: string) {
  if (!row) return undefined;
  const html = (row.html || "")
    .replace(/<button class="a-for".*?<\/button>/g, "").replace(/<kbd.*?<\/kbd>/g, "").replace(/<svg.*?<\/svg>/g, "*")
    .replace(/<span class="a-slot"><\/span>|<span class="a-est-p">\+<\/span>/g, "").replace(/<span class="a-gap-w">(.*?)<\/span>/g, "$1")
    .replace(/ (title|aria-label)="([^"]*?) {2}[^"]*"/g, ' $1="$2"').replace(/ title=""/g, "")
    .replace(/data-act="go" (data-key="[^"]*")/g, (_, k: string) => k.replace("data-key", "data-start") + ` data-docid="${docId}"`)
    .replace(/class="dot under cur"/g, 'class="dot  cur"').replace(/(<\w+[^<>]*?) +(title=|>|data-)/g, "$1 $2").replace(/" {2,}/g, "\" ").replace(/ >/g, ">");
  // (Twice: it escapes some titles twice.)
  return { html: unesc(unesc(html)), cls: row.cls || "", band: row.band || "" };
}
