import { createFileRoute } from "@tanstack/react-router";
import { AheadView } from "../shell/ahead";

export const Route = createFileRoute("/ahead")({ component: AheadView });
