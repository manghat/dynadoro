import { createRootRoute, Outlet } from "@tanstack/react-router";
import { useEffect } from "react";
import { Frame } from "../shell/frame";
import { useShell } from "../shell/shell";

function Home() { const s = useShell(); useEffect(() => { s.openPage(s.core.state.current, { replace: true }); }, [s]); return null; }
export const Route = createRootRoute({ component: () => <Frame><Outlet /></Frame>, notFoundComponent: Home });
