import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useShell } from "../shell/shell";

/** A page made from outside: the installed app's shortcuts, or text shared into it. Once, then the address is the page's. */
function New() {
  const s = useShell(), q = Route.useSearch(), made = useRef(false);
  useEffect(() => { if (made.current) return; made.current = true;
    // A plan is asked about first, as anywhere else.
    if (q.kind === "plan" && !q.name && !q.text) { s.openPage(s.core.state.current, { replace: true }); s.ui.set({ newPlan: true }); } else s.newPage(q.kind, q.name?.slice(0, 60), q.text, true, { list: q.kind === "plan" });
  }, [s, q]);
  return null;
}
const text = (v: unknown) => (v == null || v === "" ? undefined : String(v));
export const Route = createFileRoute("/new")({ validateSearch: (s: Record<string, unknown>) => ({ kind: s.kind === "project" ? ("project" as const) : ("plan" as const), name: text(s.name), text: text(s.text) }), component: New });
