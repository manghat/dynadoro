import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useShell } from "../shell/shell";

/** The installed app's "Start today" shortcut: today's plan, running (or carrying on with what already is). */
function Start() {
  const s = useShell(), did = useRef(false);
  useEffect(() => {
    if (did.current) return; did.current = true;
    if (s.core.run()) return s.goToRun();
    const d = s.core.state.docs.find((x) => x.kind === "plan" && x.name.toLowerCase() === "today") ?? s.core.state.docs.find((x) => x.kind === "plan") ?? s.page();
    if (d) { s.openPage(d.id, { replace: true }); s.run({ do: "start", docId: d.id }); }
  }, [s]);
  return null;
}
export const Route = createFileRoute("/start")({ component: Start });
