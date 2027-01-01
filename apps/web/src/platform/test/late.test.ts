// Sync that comes after the page: for whom, and that nothing that happened meanwhile is lost.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createCore } from "@dynadoro/core";
import { createKeeper } from "../../state/keeper";
import { memoryStore } from "../../state/store";
import type { Tabs } from "../../state/tabs";
import { firstVisit, isSample } from "../first";
import * as code from "../sync";
import { lateSync, used, type SyncCode } from "../sync-late";

const page = Object.assign(new EventTarget(), { hidden: false }), win = new EventTarget(); let end = () => {};
beforeEach(() => { vi.stubGlobal("document", page); vi.stubGlobal("window", win); vi.stubGlobal("addEventListener", win.addEventListener.bind(win)); vi.stubGlobal("removeEventListener", win.removeEventListener.bind(win)); vi.useFakeTimers(); });
afterEach(() => { end(); vi.useRealTimers(); vi.unstubAllGlobals(); });
function open(load: () => Promise<SyncCode>, here: SyncCode | null = null, state: string | null = null) {
  const core = createCore(firstVisit(), { now: Date.now }), store = memoryStore(), order: string[] = [];
  const keeper = createKeeper({ core, store, memory: true, stored: null, tab: "t", saved() {}, lostLead() {} }); keeper.sync.state = state;
  const tabs: Tabs = { id: "t", leading: () => true, lead: async () => {}, saved() {}, stepDown() {}, close() {} };
  const sync = lateSync({ core, keeper, tabs, store, isSample, say() {}, origin: "http://localhost:1", fetch: (async () => Response.json({ dynadoro: 1 })) as unknown as typeof fetch }, here, load);
  keeper.onRun(() => order.push(JSON.parse(keeper.sync.state ?? "{}").runAt ? "after sync" : "before sync"));
  end = () => { sync.stop(); keeper.close(); }; sync.start();
  return { core, keeper, sync, order, begin: () => core.dispatch({ do: "start", docId: core.state.current }), stop: () => { core.dispatch({ do: "end" }); if (core.state.run) core.dispatch({ do: "end" }); } };
}
const state = () => JSON.parse(JSON.stringify((() => { const o = open(async () => code, code); o.begin(); return JSON.parse(o.keeper.sync.state!); })())) as Record<string, unknown>;

test("who has used sync: an account, any link, a sign-in on its way, a server of their own, or something unknown", () => {
  const never = state(); end(); expect(never.device).toBeTruthy(); expect(never.runAt).toBeTruthy();
  for (const s of [null, undefined, "", JSON.stringify(never)]) expect(used(s)).toBe(false);
  for (const x of [{ account: { id: "a" } }, { links: { p: { r: "r" } } }, { views: { r: {} } }, { lines: { r: {} } }, { verifier: "v" }, { server: "https://mine.example" }, { later: 1 }]) expect(used(JSON.stringify({ ...never, ...x }))).toBe(true);
  expect(used("{broken")).toBe(true);
});
test("it comes by itself, and the server is asked only then", async () => {
  const load = vi.fn(async () => code), o = open(load); expect(o.sync.view.get().available).toBe(false); expect(o.sync.client.together("x")).toEqual([]); expect(load).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(600); expect(load).toHaveBeenCalledOnce(); expect(o.sync.view.get().available).toBe(true); expect(o.sync.client.recoveryKey).toBeTypeOf("function");
});
test("a timer started before it came is this device's, and after that it still hears first", async () => {
  const o = open(async () => code); o.begin(); await vi.advanceTimersByTimeAsync(600); const s = JSON.parse(o.keeper.sync.state!); expect(s.runAt).toBeGreaterThan(0); expect(s.ringer).toBe(s.device);
  o.order.length = 0; o.stop(); expect(o.order.length).toBeGreaterThan(0); expect(new Set(o.order)).toEqual(new Set(["after sync"]));
});
test("sharing before it came waits for it; if it can't come that's said, and it's tried again", async () => {
  let up = false; const o = open(async () => { if (!up) throw new TypeError("offline"); return code; });
  await expect(o.sync.act((c) => c.active())).rejects.toThrow("offline"); up = true; await vi.advanceTimersByTimeAsync(16_000); expect(o.sync.view.get().available).toBe(true); expect(await o.sync.act((c) => c.active())).toBe(false);
});
test("back online: tried at once", async () => {
  let up = false; const o = open(async () => { if (!up) throw new TypeError("offline"); return code; }); await vi.advanceTimersByTimeAsync(600); up = true; win.dispatchEvent(new Event("online")); await vi.advanceTimersByTimeAsync(0); expect(o.sync.view.get().available).toBe(true);
});
test("signed in from another tab before it came here: fetched at once, and it knows", async () => {
  const load = vi.fn(async () => code), o = open(load); o.sync.reload(); expect(load).not.toHaveBeenCalled();
  o.keeper.sync.state = JSON.stringify({ ...state(), account: { server: "http://localhost:1", id: "a", token: "t", email: "a@example.com", key: null } }); o.sync.reload(); await vi.advanceTimersByTimeAsync(0);
  expect(o.sync.view.get()).toMatchObject({ locked: true, account: { email: "a@example.com" } });
});
test("closed before it came: nothing starts", async () => { const o = open(async () => code); o.sync.stop(); await vi.advanceTimersByTimeAsync(60_000); expect(o.sync.view.get().available).toBe(false); });
