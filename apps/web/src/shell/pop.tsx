// Compact 420px menu bar popover shell (?view=pop) for the native Mac app.
// Reuses RunCard + CodeMirror Ledger without loading Sidebar, Ahead, Map, or Settings chunks.
import { Button } from "@dynadoro/ui/components/button";
import { useEffect, useRef } from "react";
import { Ledger } from "@/editor";
import { postNative } from "@/platform/mac";
import { pageName } from "./places";
import type { LedgerHandle } from "./ports";
import { RunCard } from "./run-card";
import { useCore, useShell } from "./shell";

export function PopShell() {
  const s = useShell();
  const core = useCore();
  const doc = core.doc(core.state.current) ?? core.state.docs[0];
  const run = core.run();
  const rootRef = useRef<HTMLDivElement>(null);
  const ledgerRef = useRef<LedgerHandle>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const report = () => {
      const h = Math.ceil(el.scrollHeight);
      if (h > 0) postNative({ type: "size", h });
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (!doc) return null;

  return (
    <div ref={rootRef} className="flex min-h-40 w-full flex-col bg-transparent text-ink select-none">
      {run && (
        <div className="border-b border-line px-3 pt-2 pb-2">
          <RunCard r={run} mini />
        </div>
      )}
      <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-1">
        <span className="truncate text-[13px] font-semibold text-ink-2">{pageName(doc)}</span>
        <div className="flex items-center gap-1.5">
          {!run && (
            <Button size="sm" look="primary" onClick={() => s.run({ do: "start", docId: doc.id, line: ledgerRef.current?.caretLine() ?? null })}>
              Start
            </Button>
          )}
          <Button size="sm" look="quiet" onClick={() => postNative({ type: "openApp", focus: false })}>
            Open
          </Button>
        </div>
      </div>
      <div className="max-h-[420px] overflow-y-auto px-3 pb-2 select-text">
        <Ledger
          ref={ledgerRef}
          core={core}
          doc={doc}
          onOpenLink={() => postNative({ type: "openApp", focus: false })}
          onOpenTag={() => postNative({ type: "openApp", focus: false })}
          onZoom={(key) => core.dispatch({ do: "zoom", docId: doc.id, key })}
          onPlanFor={() => postNative({ type: "openApp", focus: false })}
          onResult={(r, cmd) => s.told(r, cmd)}
        />
      </div>
      <footer className="flex items-center justify-between border-t border-line px-3 py-2 text-[12px] text-muted">
        <button type="button" className="rounded px-2 py-1 hover:bg-tint/6 hover:text-ink" onClick={() => postNative({ type: "openSettings" })}>
          Settings…
        </button>
        <button type="button" className="rounded px-2 py-1 hover:bg-tint/6 hover:text-ink" onClick={() => postNative({ type: "quit" })}>
          Quit
        </button>
      </footer>
    </div>
  );
}
