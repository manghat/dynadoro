// Stands in for src/platform until it's merged: keeps pages in this tab only. Delete it then.
import { createCore, type AppState } from "@dynadoro/core";
import { Button } from "@dynadoro/ui/components/button";
import { Row, SwitchRow } from "@dynadoro/ui/components/settings";
import type { Platform, PlatformStatus, ShellHost } from "../ports";
import { FIRST_PAGE } from "../first-page";

const LAUNCH = "Competitive research #deep - 3\n  pricing pages, app store reviews\nOne page pitch - 2\nMVP scoping #essential - 4\n  Core flows - 2\n  Cut list - 1\nBuild - 5\nEmail Priya about the logo #work/clients - 15m\n\n? left\n";

export async function createPlatform(): Promise<Platform> {
  let host: ShellHost | null = null;
  const subs = new Set<() => void>(), q = new URLSearchParams(location.search), KEY = "standin";
  const status: PlatformStatus = { storage: (q.get("storage") as "full") ?? "ok", online: navigator.onLine, sync: { state: (q.get("sync") as "off") ?? "off" }, offer: null };
  if (q.get("offer")) status.offer = { id: "notify", text: "Hear it when a block ends, even in another tab.", label: "Allow notifications", run: () => drop(), dismiss: () => drop() };
  const say = () => subs.forEach((f) => f());
  const drop = () => { status.offer = null; snap = { ...status }; say(); };
  let snap = { ...status };
  let saved: AppState | null = null;
  try { saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null"); } catch { /* nothing saved */ }
  const core = createCore(saved, { now: () => Date.now(), celebrate: (w) => host?.celebrate(w), cue: (c) => host?.cue(c) });
  if (!saved) core.replace((s) => { Object.assign(s.docs[0]!, FIRST_PAGE); s.docs[1]!.text = LAUNCH; });
  core.subscribe(() => sessionStorage.setItem(KEY, JSON.stringify(core.state)));
  setInterval(() => core.tick(), 250);
  Object.assign(window, { standin: core }); // tests make changes "from another device" with it
  for (const t of ["online", "offline"]) addEventListener(t, () => { status.online = navigator.onLine; snap = { ...status }; say(); });
  return {
    core, status: () => snap, subscribe: (f) => { subs.add(f); return () => subs.delete(f); },
    attach: (h) => { host = h; return () => { host = null; }; },
    preview() {}, exportPages: async () => {}, importFiles: async (files) => ({ docIds: await Promise.all(files.map(async (f) => core.dispatch({ do: "newDoc", kind: "project", name: f.name.replace(/\.md$/, ""), text: await f.text() }).docId!)) }),
    sendCopy: async () => host?.say("Link copied. The whole page is in it."),
    live: { available: true, shared: () => false, share: async () => host?.say("Live link copied. Anyone with it can edit this page."), stop: async () => {} },
    openLink: async () => ({}),
    SyncSettings: () => <Row name="Sync across your devices" sub="Optional. Your pages are encrypted before they leave this device."><Button look="primary">Sign in with Google</Button></Row>,
    DeviceSettings: () => <SwitchRow name="Notifications" sub="When a block ends and you're somewhere else." on={false} onChange={() => {}} />,
  };
}
