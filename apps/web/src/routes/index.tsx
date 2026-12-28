import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { useShell } from "../shell/shell";

function Home() { const s = useShell(); useEffect(() => { s.openPage(s.core.state.current, { replace: true }); }, [s]); return null; }
export const Route = createFileRoute("/")({ component: Home });
