import { createFileRoute } from "@tanstack/react-router";
import { useLayoutEffect } from "react";
import { useShell } from "../shell/shell";
import { TagView } from "../shell/tag";

function Tag() { const s = useShell(), tag = Route.useParams()._splat ?? ""; useLayoutEffect(() => { s.settle(); }, [s, tag]); return <TagView tag={tag} />; }
export const Route = createFileRoute("/tag/$")({ component: Tag });
