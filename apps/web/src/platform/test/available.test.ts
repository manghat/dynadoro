// Whether the server can sync is asked again after no answer, without hammering it.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createCore } from "@dynadoro/core";
import { createKeeper } from "../../state/keeper";
import { memoryStore } from "../../state/store";
import type { Tabs } from "../../state/tabs";
import { firstVisit, isSample } from "../first";
import { createSyncControl } from "../sync";

const page = Object.assign(new EventTarget(), { hidden: false }), win = new EventTarget(); let end = () => {};
beforeEach(() => { vi.stubGlobal("document", page); vi.stubGlobal("window", win); page.hidden = false; vi.useFakeTimers(); });
afterEach(() => { end(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const YES = () => Response.json({ dynadoro: 1 }), DOWN = () => { throw new TypeError("no connection"); };
async function open(first: () => Response | Promise<Response>) {
  const t = { answer: first, asked: 0 }, core = createCore(firstVisit(), { now: Date.now }), store = memoryStore();
  const keeper = createKeeper({ core, store, memory: true, stored: null, tab: "t", saved() {}, lostLead() {} });
  const tabs: Tabs = { id: "t", leading: () => true, lead: async () => {}, saved() {}, stepDown() {}, close() {} };
  const sync = createSyncControl({ core, keeper, tabs, store, isSample, say() {}, origin: "http://localhost:1", fetch: (async () => { t.asked++; return t.answer(); }) as unknown as typeof fetch });
  end = () => { sync.stop(); keeper.close(); }; sync.start(); await vi.advanceTimersByTimeAsync(0);
  return Object.assign(t, { sync, can: () => sync.view.get().available, wait: (ms: number) => vi.advanceTimersByTimeAsync(ms), async event(name: string) { win.dispatchEvent(new Event(name)); await vi.advanceTimersByTimeAsync(0); } });
}

for (const [what, no] of [["no connection", DOWN], ["a server having trouble", () => new Response("", { status: 503 })]] as const) {
  test(`${what}: asked again on coming online`, async () => { const t = await open(no); expect(t.can()).toBe(false); t.answer = YES; await t.event("online"); expect(t.can()).toBe(true); });
  test(`${what}: asked again on focus`, async () => { const t = await open(no); t.answer = YES; await t.wait(6000); expect(t.asked).toBe(1); await t.event("focus"); expect(t.can()).toBe(true); });
  test(`${what}: asked again once a minute while someone's looking, and no more after a yes`, async () => {
    const t = await open(no); await t.wait(300_000); expect(t.asked).toBeGreaterThanOrEqual(5); expect(t.asked).toBeLessThanOrEqual(6);
    page.hidden = true; const n = t.asked; await t.wait(300_000); expect(t.asked).toBe(n);
    page.hidden = false; t.answer = YES; await t.wait(1000); expect(t.can()).toBe(true); await t.wait(300_000); await t.event("focus"); await t.event("online"); expect(t.asked).toBe(n + 1);
  });
}
test("focus again and again asks at most every five seconds", async () => { const t = await open(DOWN); for (let i = 0; i < 50; i++) { await t.event("focus"); await t.wait(100); } expect(t.asked).toBeLessThanOrEqual(2); });
test("a plain host's no is a no: the clock doesn't ask again", async () => { const t = await open(() => new Response("<html>", { status: 404 })); await t.wait(600_000); expect(t.asked).toBe(1); expect(t.can()).toBe(false); });
test("the address changed while the old one was still answering: only the new one counts", async () => {
  let late!: (r: Response) => void; const t = await open(() => new Promise((ok) => { late = ok; }));
  t.answer = () => new Response("", { status: 404 }); t.sync.recheck(); await t.wait(0); late(YES()); await t.wait(0); expect(t.can()).toBe(false);
});
