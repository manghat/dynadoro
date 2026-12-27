import { createFileRoute } from "@tanstack/react-router";
import { useLayoutEffect } from "react";
import { SearchView } from "../shell/search";
import { useShell } from "../shell/shell";

function Search() { const s = useShell(), { q } = Route.useSearch(); useLayoutEffect(() => { s.settle(); }, [s]); return <SearchView q={q ?? ""} />; }
export const Route = createFileRoute("/search")({ validateSearch: (s: Record<string, unknown>): { q?: string } => ({ q: s.q == null ? undefined : String(s.q) }), component: Search });
