import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCore } from "@dynadoro/core";
import { createKeeper } from "@/state/keeper";
import { memoryStore } from "@/state/store";
import type { Tabs } from "@/state/tabs";
import { createSyncControl, sendIn } from "../sync";

class MockWS extends EventTarget {
  static instances: MockWS[] = [];
  readyState = 0;
  sent: string[] = [];
  constructor(
    public url: string,
    public protocols?: string | string[],
  ) {
    super();
    MockWS.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  receive(msg: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(msg) }));
  }
  send(data: string) {
    this.sent.push(data);
  }
  close(code = 1000) {
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent("close", { code }));
  }
}

describe("WebSocket sync caching, all-sockets gating, and reconnect catch-up", () => {
  const savedGlobals: Record<string, unknown> = {};
  const keys = ["window", "document", "location", "WebSocket"] as const;

  beforeEach(() => {
    MockWS.instances = [];
    for (const k of keys) savedGlobals[k] = (globalThis as Record<string, unknown>)[k];
    const win = new EventTarget();
    (globalThis as Record<string, unknown>).window = win;
    (globalThis as Record<string, unknown>).document = Object.assign(new EventTarget(), { hidden: false });
    (globalThis as Record<string, unknown>).location = { origin: "https://edge.test" };
    (globalThis as Record<string, unknown>).WebSocket = MockWS;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const k of keys) {
      if (savedGlobals[k] === undefined) delete (globalThis as Record<string, unknown>)[k];
      else Object.defineProperty(globalThis, k, { value: savedGlobals[k], configurable: true, writable: true });
    }
  });

  function setup(syncState: Record<string, unknown>) {
    const core = createCore(
      {
        v: 4,
        current: "p1",
        docs: [{ id: "p1", kind: "plan", name: "Today", text: "Task - 10m", progress: {}, took: {}, folded: {}, zoom: null, created: 1000, dir: "", file: null, meta: [] }],
      },
      { now: Date.now },
    );
    const store = memoryStore();
    const tabs: Tabs = { id: "t1", leading: () => true, lead: async () => {}, stepDown() {}, saved() {}, close() {} };
    const keeper = createKeeper({ core, store, memory: false, stored: null, tab: "t1", notes: null, saved() {}, lostLead() {} });
    keeper.sync.state = JSON.stringify(syncState);

    const calls: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/api/config")) {
        return new Response(JSON.stringify({ dynadoro: 1, ws: true }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.includes("/api/vault")) {
        return new Response(JSON.stringify({ version: 1 }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.includes("/api/rooms/")) {
        return new Response(JSON.stringify({ version: 1 }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
    };

    const ctrl = createSyncControl({
      core,
      keeper,
      tabs,
      store,
      origin: "https://edge.test",
      fetch: fakeFetch,
      isSample: () => false,
      say() {},
    });
    return { core, keeper, ctrl, calls };
  }

  it("6) caches parsed shared-line rooms instead of calling JSON.parse on every edit", async () => {
    const { core, ctrl } = setup({
      server: "https://edge.test",
      account: { server: "https://edge.test", id: "acc1", token: "tok1", email: "a@b.com", key: "k", isNew: false },
      lines: { line_room_1: { d: "p1", s: "https://edge.test", r: "line_room_1", k: "k", t: "Task - 10m", i: 0 } },
      on: { p1: "Task - 10m" },
      at: { line_room_1: 0 },
    });
    ctrl.start();
    await new Promise((ok) => setTimeout(ok, 30));

    // Both vault socket AND shared-line room socket were opened
    expect(MockWS.instances.some((s) => s.url.includes("kind=vault"))).toBe(true);
    expect(MockWS.instances.some((s) => s.url.includes("kind=rooms&id=line_room_1"))).toBe(true);

    // Only when BOTH sockets are connected is wsConnected() true!
    const [s1, s2] = MockWS.instances;
    s1!.open();
    expect(ctrl.wsConnected?.()).toBe(false);
    s2!.open();
    expect(ctrl.wsConnected?.()).toBe(true);

    // Repeated wsConnected() checks (as in the 500ms interval) and core edits MUST NOT re-parse sync state in readSyncMeta!
    let syncMetaParses = 0;
    const origParse = JSON.parse;
    vi.spyOn(JSON, "parse").mockImplementation((...args: Parameters<typeof JSON.parse>) => {
      if (new Error().stack?.includes("readSyncMeta")) syncMetaParses++;
      return origParse(...args);
    });
    for (let i = 0; i < 30; i++) {
      expect(ctrl.wsConnected?.()).toBe(true);
    }
    for (let i = 0; i < 10; i++) {
      core.dispatch({ do: "set", settings: { volume: 60 + i } });
    }
    expect(syncMetaParses).toBe(0);

    ctrl.stop();
  });

  it("7) runs round() on WS (re)connect and hello with version > 0 to catch up missed changes", async () => {
    const { ctrl, calls } = setup({
      server: "https://edge.test",
      account: { server: "https://edge.test", id: "acc1", token: "tok1", email: "a@b.com", key: "k", isNew: false },
    });
    ctrl.start();
    await new Promise((ok) => setTimeout(ok, 30));

    const ws = MockWS.instances.find((s) => s.url.includes("kind=vault"))!;
    expect(ws).toBeTruthy();

    // Clear initial calls, then connect & send hello with newer version
    calls.length = 0;
    ws.open();
    ws.receive({ t: "hello", clientId: "c1", version: 5 });
    await new Promise((ok) => setTimeout(ok, 30));

    expect(calls.some((u) => u.includes("/api/vault"))).toBe(true);
    ctrl.stop();
  });

  it("8) sendIn waits 0.3s after pause when together, and 4s without a pause", () => {
    expect(sendIn({ together: true, sinceUnsent: 0 })).toBe(300);
    expect(sendIn({ together: false, sinceUnsent: 0 })).toBe(900);
    expect(sendIn({ together: true, sinceUnsent: 3500 })).toBe(300);
    expect(sendIn({ together: true, sinceUnsent: 3900 })).toBe(100);
    expect(sendIn({ together: true, sinceUnsent: 4500 })).toBe(0);
  });

  it("9) passes ver data on a room socket through pushRoom without extra GET", async () => {
    const { ctrl, calls } = setup({
      server: "https://edge.test",
      links: { p1: { s: "https://edge.test", r: "room_1234567890", k: "k".repeat(43) } },
      rooms: { room_1234567890: { base: { kind: "plan", name: "Today", text: "Task - 10m" }, version: 1 } },
    });
    ctrl.start();
    await new Promise((ok) => setTimeout(ok, 30));
    const ws = MockWS.instances.find((s) => s.url.includes("kind=rooms&id=room_1234567890"))!;
    expect(ws).toBeTruthy();
    const spy = vi.spyOn(ctrl.client, "pushRoom");
    ws.open();
    calls.length = 0;
    ws.receive({ t: "ver", version: 2, data: "sealed-payload" });
    expect(spy).toHaveBeenCalledWith("room_1234567890", 2, "sealed-payload");
    ctrl.stop();
  });
});
