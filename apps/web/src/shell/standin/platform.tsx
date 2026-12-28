// Stands in for src/platform until it's merged: keeps pages in this tab only. Delete it then.
import { createCore, type AppState } from "@dynadoro/core";
import { useEffect, useState, type ComponentType } from "react";
import { Button } from "@dynadoro/ui/components/button";
import { Row, SwitchRow } from "@dynadoro/ui/components/settings";
import type { Platform, PlatformStatus, ShellHost } from "../ports";
import { FIRST_PAGE } from "../first-page";

/** The platform fetches its Settings rows, so they come after the page. */
const late = (C: ComponentType) => function Late() { const [here, come] = useState(false); useEffect(() => { const t = setTimeout(() => come(true), 150); return () => clearTimeout(t); }, []); return here ? <C /> : null; };

export async function createPlatform(): Promise<Platform> {
  let host: ShellHost | null = null;
  const subs = new Set<() => void>(), q = new URLSearchParams(location.search), KEY = "standin";
  const status: PlatformStatus = { storage: (q.get("storage") as "full") ?? "ok", online: navigator.onLine, sync: { state: (q.get("sync") as "off") ?? "off" }, offer: null };
  if (q.get("offer")) status.offer = { id: "notify", text: "Hear it when a block ends, even in another tab.", label: "Allow notifications", run: () => drop(), dismiss: () => drop() };
  let snap = { ...status }, pretend: Partial<PlatformStatus> = {}; // tests only
  const look = () => { snap = { ...status, ...pretend }; subs.forEach((f) => f()); };
  const drop = () => { status.offer = null; look(); };
  let saved: AppState | null = null;
  try { saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null"); } catch { /* nothing saved */ }
  const core = createCore(saved, { now: () => Date.now(), celebrate: (w) => host?.celebrate(w), cue: (c) => host?.cue(c) });
  if (!saved) core.replace((s) => { s.docs = [{ ...s.docs[0]!, ...FIRST_PAGE }]; s.current = s.docs[0]!.id; });
  core.subscribe(() => sessionStorage.setItem(KEY, JSON.stringify(core.state)));
  setInterval(() => core.tick(), 250);
  // The same hook as the platform's own `TestHook`.
  if (q.has("test")) Object.assign(window, { DynadoroTest: { core, flush: async () => {}, status(p: Partial<PlatformStatus>) { pretend = p; look(); } } });
  for (const t of ["online", "offline"]) addEventListener(t, () => { status.online = navigator.onLine; look(); });
  return {
    core, status: () => snap, subscribe: (f) => { subs.add(f); return () => subs.delete(f); },
    attach: (h) => { host = h; return () => { host = null; }; },
    preview() {}, exportPages: async () => {}, importFiles: async (files) => ({ docIds: await Promise.all(files.map(async (f) => core.dispatch({ do: "newDoc", kind: "project", name: f.name.replace(/\.md$/, ""), text: await f.text() }).docId!)) }),
    sendCopy: async () => host?.say("Link copied. The whole page is in it."),
    live: { available: true, shared: () => false, share: async () => host?.say("Live link copied. Anyone with it can edit this page."), stop: async () => {} },
    openLink: async () => ({}),
    SyncSettings: late(() => <Row name="Sync across your devices" sub="Optional. Your pages are encrypted before they leave this device."><Button look="primary">Sign in with Google</Button></Row>),
    DeviceSettings: late(() => <SwitchRow name="Notifications" sub="When a block ends and you're somewhere else." on={false} onChange={() => {}} />),
  };
}
