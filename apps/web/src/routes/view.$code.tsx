import { createFileRoute } from "@tanstack/react-router";
import { useLayoutEffect } from "react";
import { SharedView } from "../shell/shared-view";
import { useShell } from "../shell/shell";

/** A view-only link. It stays in the address (after the `#`, which no server sees), so a reload shows it again. */
function View() { const s = useShell(), { code } = Route.useParams(); useLayoutEffect(() => { s.settle(); }, [s, code]); return <SharedView key={code} code={code} />; }
export const Route = createFileRoute("/view/$code")({ component: View });
