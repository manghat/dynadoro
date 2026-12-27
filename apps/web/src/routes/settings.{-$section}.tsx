import { createFileRoute } from "@tanstack/react-router";
import { useLayoutEffect } from "react";
import type { SettingsSection } from "../shell/ports";
import { SettingsView } from "../shell/settings";
import { useShell } from "../shell/shell";

function Page() { const s = useShell(), { section } = Route.useParams(); useLayoutEffect(() => { s.settle(); }, [s]); return <SettingsView section={section as SettingsSection | undefined} />; }
export const Route = createFileRoute("/settings/{-$section}")({ component: Page });
