// A plain textarea with the core's answers beside it, standing in until src/editor is merged. Delete it then.
import { useEffect, useImperativeHandle, useRef } from "react";
import type { LedgerProps } from "../ports";
import { Clock } from "../clock";

export function StandinLedger({ ref, core, doc, onView, search }: LedgerProps) {
  const ta = useRef<HTMLTextAreaElement>(null), box = useRef<HTMLDivElement>(null), placed = useRef(false);
  const rows = core.rows(doc), H = 32, hits = new Set(search ? core.find(search.q, doc.id).map((h) => h.line) : []);
  const top = (line: number) => (box.current?.getBoundingClientRect().top ?? 0) + line * H;
  useEffect(() => { onView?.(); });
  useImperativeHandle(ref, () => ({
    focus: (w) => { const el = ta.current!; el.focus({ preventScroll: true }); if (w === "end") el.setSelectionRange(el.value.length, el.value.length); },
    focusLine: (n, o) => { const el = ta.current!, at = el.value.split("\n").slice(0, n + 1).join("\n").length; el.focus({ preventScroll: true }); el.setSelectionRange(at, at); placed.current = false; const y = top(n); if (y < 80 || y > innerHeight - 120) scrollBy({ top: y - innerHeight / 2 }); void o; },
    reveal: (n) => { const y = top(n); if (y < 80 || y > innerHeight - 120) scrollBy({ top: y - innerHeight / 2, behavior: "smooth" }); },
    caretLine: () => (placed.current && document.activeElement === ta.current ? ta.current!.value.slice(0, ta.current!.selectionStart).split("\n").length - 1 : null),
    selectedText: () => { const el = ta.current!; const s = el.value.slice(el.selectionStart, el.selectionEnd); return s.includes("\n") ? "" : s; },
    mark: () => [ta.current!.selectionStart, ta.current!.selectionEnd],
    restore: (m) => { const [a, b] = m as [number, number]; ta.current!.focus({ preventScroll: true }); ta.current!.setSelectionRange(a, b); },
    sees: (n) => { const y = top(n); return y > 40 && y < innerHeight - 40; },
    hasFocus: () => document.activeElement === ta.current,
  }));
  const n = doc.text.split("\n").length;
  return (
    <div ref={box} className="page-text relative text-[15.5px]" style={{ lineHeight: `${H}px`, minHeight: Math.max(n, 8) * H }}>
      {rows.map((r, i) => (r?.band || hits.has(i)) && <div key={i} className="absolute -inset-x-3 overflow-hidden rounded-sm" style={{ top: i * H, height: H, background: hits.has(i) ? "var(--hit-soft)" : r?.band?.startsWith("held") ? "var(--panel-hi)" : r?.band?.includes("b") ? "var(--band-b)" : "var(--band-f)" }} />)}
      <textarea ref={ta} aria-label="Page" value={doc.text} spellCheck={false} onPointerDown={() => { placed.current = true; }} onKeyDown={() => { placed.current = true; }}
        onChange={(e) => core.dispatch({ do: "text", docId: doc.id, text: e.target.value })}
        className="absolute inset-0 size-full resize-none overflow-hidden bg-transparent pr-28 whitespace-pre outline-none" style={{ lineHeight: `${H}px`, fontSize: "inherit" }} />
      <div className="pointer-events-none absolute inset-y-0 right-0 text-right font-sans text-[13px] text-muted nums" aria-hidden="true">
        {rows.map((r, i) => <div key={i} className="flex justify-end gap-3" style={{ height: H }}>{r?.parts.map((p, j) => (p.k === "text" ? <span key={j} className={p.tone === "dur" ? "min-w-9 text-ink-2" : p.tone === "ok" ? "text-rest-ink" : ""}>{p.text}</span> : p.k === "clock" ? <Clock key={j} className="font-semibold text-focus-ink" /> : null))}</div>)}
      </div>
    </div>
  );
}
