// Joining an account that already has pages, from a first visit whose timer is running: the real client and server.
import { afterEach, expect, test, vi } from "vitest";
import { createCore } from "@dynadoro/core";
import { startServer, type TestServer } from "../../../../../packages/sync/test/server";
import { createKeeper } from "../../state/keeper";
import { memoryStore } from "../../state/store";
import type { Tabs } from "../../state/tabs";
import { FIRST_PAGE } from "../../shell/first-page";
import { firstVisit, isSample } from "../first";
import { createSyncControl } from "../sync";
import { tried } from "@/state/tried";

vi.stubGlobal("document", { hidden: false });
const kept = new Map<string, string>(); vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } });
let server: TestServer; const ends: (() => void)[] = [];
afterEach(async () => { for (const f of ends.splice(0)) f(); await server.close(); });
function device(net?: typeof fetch) {
  const core = createCore(firstVisit(), { now: Date.now }), store = memoryStore();
  const keeper = createKeeper({ core, store, memory: true, stored: null, tab: "t", saved() {}, lostLead() {} });
  const tabs: Tabs = { id: "t", leading: () => true, lead: async () => {}, saved() {}, stepDown() {}, close() {} };
  const sync = createSyncControl({ core, keeper, tabs, store, isSample, say() {}, origin: server.url, ...(net ? { fetch: net } : {}) }); ends.push(() => { sync.stop(); keeper.close(); });
  return {
    core, sync, store, start: () => core.dispatch({ do: "start", docId: core.state.current }),
    async signIn(key?: string) {
      let at = await sync.act((c) => c.signInUrl("web"));
      while (!at.includes("#auth=")) at = (await fetch(at, { redirect: "manual" })).headers.get("location")!;
      await sync.act((c) => c.redeem(at.split("#auth=")[1]!)); if (key) await sync.act((c) => c.enterKey(key)); await sync.round();
      return sync.client.recoveryKey();
    },
  };
}
const nap = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** An account made on another device, whose first page says `text`. */
async function account(text: string, start = false) {
  server = await startServer(); const a = device();
  a.core.dispatch({ do: "text", docId: a.core.state.current, text }); if (start) a.start();
  return { a, key: await a.signIn() };
}

test("press Start on a first visit, then join: the page and its timer are still there, and the other device gets them", async () => {
  const { a, key } = await account("Theirs - 20"), b = device(); b.start(); const run = b.core.state.run!, page = run.docId;
  await b.signIn(key);
  expect(b.core.state.docs.map((d) => d.text).sort()).toEqual([FIRST_PAGE.text, "Theirs - 20"].sort());
  expect(b.core.state.run).toMatchObject({ docId: page, phase: "running", segStart: run.segStart }); expect(b.sync.quiet()).toBe(false);
  await b.sync.round(); await a.sync.round();
  expect(a.core.state.run).toMatchObject({ docId: page, phase: "running", segStart: run.segStart }); expect(a.core.doc(page)?.text).toBe(FIRST_PAGE.text); expect(a.sync.quiet()).toBe(true);
});
test("the account has the same first page: one copy stays, and the timer runs on it", async () => {
  const { a, key } = await account(FIRST_PAGE.text), b = device(); b.start(); const run = b.core.state.run!;
  await b.signIn(key); expect(b.core.state.docs).toHaveLength(1);
  expect(b.core.state.run).toMatchObject({ docId: a.core.state.docs[0]!.id, phase: "running", segStart: run.segStart });
  await b.sync.round(); await a.sync.round(); expect(a.core.state.run).toMatchObject({ phase: "running", segStart: run.segStart });
});
test("a first page nobody started still makes way, and the account's timer comes over", async () => {
  const { a, key } = await account("Theirs - 20", true), b = device(); await b.signIn(key);
  expect(b.core.state.docs.map((d) => d.text)).toEqual(["Theirs - 20"]); expect(b.core.state.run).toMatchObject({ phase: "running", segStart: a.core.state.run!.segStart });
});
test("both are running: the timer someone touched last stays, whichever side it's on", async () => {
  const one = await account("Theirs - 20", true); await nap(20); const b = device(); b.start(); const mine = b.core.state.run!.segStart; await b.signIn(one.key);
  expect(b.core.state.run!.segStart).toBe(mine); await b.sync.round(); await one.a.sync.round(); expect(one.a.core.state.run!.segStart).toBe(mine);
  for (const f of ends.splice(0)) f(); await server.close();
  server = await startServer(); const c = device(); c.start(); await nap(20);
  const d = device(); d.core.dispatch({ do: "text", docId: d.core.state.current, text: "Theirs - 20" }); d.start(); const theirs = d.core.state.run!.segStart, key = await d.signIn();
  await c.signIn(key); expect(c.core.state.run!.segStart).toBe(theirs); expect(c.core.state.docs.map((x) => x.text)).toContain(FIRST_PAGE.text);
});
for (const what of ["end", "toggle"] as const) test(`${what === "end" ? "End" : "Pause"} on a second device whose clock is ten seconds behind holds here too`, async () => {
  const { a, key } = await account("Theirs - 20"), b = device(); await b.signIn(key); await b.sync.round();
  a.start(); await a.sync.round(); await b.sync.round(); expect(b.core.state.run).toMatchObject({ phase: "running" });
  const real = Date.now, slow = vi.spyOn(Date, "now").mockImplementation(() => real() - 10_000);
  try { b.core.dispatch({ do: what }); if (what === "end") b.core.dispatch({ do: "end" }); } finally { slow.mockRestore(); }
  await b.sync.round(); await a.sync.round(); await a.sync.round(); await b.sync.round();
  for (const d of [a, b]) if (what === "end") expect(d.core.state.run).toBeNull(); else expect(d.core.state.run?.phase).toBe("paused");
});
test("a server that hangs doesn't hold up saving what's written here", async () => {
  let hang = false; server = await startServer(); const a = device((async (u: string, o: RequestInit) => (hang ? new Promise(() => {}) : fetch(u, o))) as typeof fetch); await a.signIn();
  hang = true; void a.sync.round(); await nap(20); a.core.dispatch({ do: "text", docId: a.core.state.current, text: "Written while it hangs" }); await nap(400);
  expect(JSON.stringify((await a.store.read())!.pack)).toContain("Written while it hangs");
});

test("paused here, none on the account", async () => {
  const { a, key } = await account("Theirs - 20"), b = device(); b.start(); b.core.dispatch({ do: "toggle" }); const run = b.core.state.run!;
  await b.signIn(key); await b.sync.round(); await a.sync.round();
  for (const d of [a, b]) expect(d.core.state.run).toMatchObject({ docId: run.docId, phase: "paused", segStart: run.segStart });
  expect(b.sync.quiet()).toBe(false); expect(a.sync.quiet()).toBe(true);
  a.core.dispatch({ do: "end" }); if (a.core.state.run) a.core.dispatch({ do: "end" }); await a.sync.round(); await b.sync.round(); expect(b.core.state.run).toBeNull();
});
test("running here, one on the account ended since", async () => {
  server = await startServer(); const b = device(); b.start(); const run = b.core.state.run!; await nap(20);
  const a = device(); a.core.dispatch({ do: "text", docId: a.core.state.current, text: "Theirs - 20" }); a.start(); await nap(5); a.core.dispatch({ do: "end" }); if (a.core.state.run) a.core.dispatch({ do: "end" });
  const key = await a.signIn(); await b.signIn(key); await b.sync.round(); await a.sync.round();
  for (const d of [a, b]) expect(d.core.state.run).toMatchObject({ docId: run.docId, phase: "running", segStart: run.segStart });
});
test("things to try: making an account keeps the list, joining one that has pages ends it, and the account never carries it", async () => {
  tried.begin(); tried.tick("start"); const { a, key } = await account("Theirs - 20"); await a.sync.round(); expect(tried.get()).toEqual({ did: ["start"], away: false });
  const b = device(); await b.signIn(key); expect(tried.get()).toBeNull(); expect(kept.size).toBe(0);
  await b.sync.round(); await a.sync.round(); for (const d of [a, b]) expect(Object.keys(d.core.state.settings).filter((k) => /try/i.test(k))).toEqual([]);
});

test("an edit from another device leaves you where you're zoomed: on the line, under its new name, or out if it's gone", async () => {
  const { a, key } = await account("Write - 20\nLaunch\n  Copy - 30\n  Build - 60"), b = device(); await b.signIn(key); await b.sync.round();
  const id = a.core.state.docs[0]!.id, at = () => b.core.doc(id)!.zoom, edit = async (text: string) => { a.core.dispatch({ do: "text", docId: id, text }); await a.sync.round(); await b.sync.round(); expect(b.core.doc(id)!.text).toBe(text); };
  b.core.dispatch({ do: "zoom", docId: id, key: b.core.lines(b.core.doc(id)!)[1]!.key }); expect(at()).toBe("launch");
  await edit("Email - 5\nWrite - 20\nLaunch\n  Copy - 45\n  Build - 60"); expect(at()).toBe("launch");
  await edit("Email - 5\nWrite - 20\nLaunch week\n  Copy - 45\n  Build - 60"); expect(at()).toBe("launch week");
  await edit("Email - 5\nWrite - 20"); expect(at()).toBeNull(); expect(a.core.doc(id)!.zoom).toBeNull();
});
