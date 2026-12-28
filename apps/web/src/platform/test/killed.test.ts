// A tab killed the moment its write has left, with the real store, keeper, client and server: the next tab has only what's on disk.
import { IDBFactory } from "fake-indexeddb";
import { afterEach, expect, test, vi } from "vitest";
import { createCore } from "@dynadoro/core";
import { startServer, type TestServer } from "../../../../../packages/sync/test/server";
import { createKeeper } from "../../state/keeper";
import { unpack } from "../../state/pack";
import { openStore, type Store } from "../../state/store";
import type { Tabs } from "../../state/tabs";
import { firstVisit, isSample } from "../first";
import { createSyncControl } from "../sync";

vi.stubGlobal("document", { hidden: false });
let server: TestServer; const ends: (() => void)[] = [];
afterEach(async () => { for (const f of ends.splice(0)) f(); await server.close(); });
async function tab(store: Store, id: string) {
  await store.claim(id); const stored = await store.read(), t = { kill: null as (() => void) | null, end() { sync.stop(); keeper.close(); } };
  const core = createCore(stored ? unpack(stored.pack) : firstVisit(), { now: Date.now });
  const keeper = createKeeper({ core, store, memory: false, stored, tab: id, saved() {}, lostLead() {} });
  const tabs: Tabs = { id, leading: () => true, lead: async () => {}, saved() {}, stepDown() {}, close() {} };
  const net = (async (u: string, o: RequestInit) => { const r = await fetch(u, o); if (o.method === "PUT" && t.kill) { t.end(); t.kill(); return new Promise(() => {}); } return r; }) as typeof fetch;
  const sync = createSyncControl({ core, keeper, tabs, store, isSample, say() {}, origin: server.url, fetch: net }); ends.push(() => t.end());
  return Object.assign(t, { core, keeper, sync, text: () => core.doc(core.state.current)!.text, write: (text: string) => core.dispatch({ do: "text", docId: core.state.current, text }) });
}
const disk = () => openStore("t", new IDBFactory() as unknown as IDBFactory);
for (const via of ["account", "live link"]) test(`${via}: the tab is killed as its write leaves, and the next one changes the same line before its first round`, async () => {
  server = await startServer(); const store = await disk(), one = await tab(store, "one"); let code = "";
  one.write("Write - 20");
  if (via === "live link") code = (await one.sync.act((c) => c.share(one.core.state.current))).split("#p=")[1]!;
  else { let at = await one.sync.act((c) => c.signInUrl("web")); while (!at.includes("#auth=")) at = (await fetch(at, { redirect: "manual" })).headers.get("location")!; await one.sync.act((c) => c.redeem(at.split("#auth=")[1]!)); }
  await one.sync.round(); await one.keeper.flush(); const key = one.sync.client.recoveryKey();
  one.write("Write - 20\nEmail - 10"); await new Promise<void>((ok) => { one.kill = ok; void one.sync.round(); });

  const two = await tab(store, "two"); expect(two.text()).toBe("Write - 20\nEmail - 10");
  two.write("Write - 20\nEmail - 25"); await two.sync.round(); await two.sync.round(); expect(two.text()).toBe("Write - 20\nEmail - 25");

  const other = await tab(await disk(), "other");
  if (code) { const id = await other.sync.act((c) => c.join(code)); expect(other.core.doc(id)!.text).toBe("Write - 20\nEmail - 25"); return; }
  let at = await other.sync.act((c) => c.signInUrl("web")); while (!at.includes("#auth=")) at = (await fetch(at, { redirect: "manual" })).headers.get("location")!;
  await other.sync.act((c) => c.redeem(at.split("#auth=")[1]!)); await other.sync.act((c) => c.enterKey(key)); await other.sync.round();
  expect(other.core.state.docs.map((d) => d.text)).toEqual(["Write - 20\nEmail - 25"]);
});
