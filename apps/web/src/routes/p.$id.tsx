import { createFileRoute } from "@tanstack/react-router";
import { PageView } from "../shell/page";

const text = (v: unknown) => (v == null || v === "" ? undefined : String(v));
function Page() { const { id } = Route.useParams(), { at, tag } = Route.useSearch(); return <PageView key={id} id={id} at={at} tag={tag} />; }
export const Route = createFileRoute("/p/$id")({ validateSearch: (s: Record<string, unknown>): { at?: string; tag?: string } => ({ at: text(s.at), tag: text(s.tag) }), component: Page });
