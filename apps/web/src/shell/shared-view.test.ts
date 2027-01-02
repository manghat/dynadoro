import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SharedWatcherPlatform } from "./shared-view";
import type { SharedPage } from "./ports";

let createSharedWatcher: typeof import("./shared-view").createSharedWatcher;
beforeAll(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  ({ createSharedWatcher } = await import("./shared-view"));
});

const page = (text: string): SharedPage => ({ kind: "plan", name: "Shared", text });

describe("SharedView watcher (Step 1 review point 1)", () => {
  const saved: Record<string, unknown> = {};
  const win = new EventTarget();
  let doc: EventTarget & { hidden: boolean };

  beforeEach(() => {
    vi.useFakeTimers();
    saved.document = (globalThis as Record<string, unknown>).document;
    saved.addEventListener = (globalThis as Record<string, unknown>).addEventListener;
    saved.removeEventListener = (globalThis as Record<string, unknown>).removeEventListener;
    doc = Object.assign(new EventTarget(), { hidden: false });
    (globalThis as Record<string, unknown>).document = doc;
    (globalThis as Record<string, unknown>).addEventListener = win.addEventListener.bind(win);
    (globalThis as Record<string, unknown>).removeEventListener = win.removeEventListener.bind(win);
  });

  afterEach(() => {
    vi.useRealTimers();
    for (const k of Object.keys(saved)) {
      if (saved[k] === undefined) delete (globalThis as Record<string, unknown>)[k];
      else (globalThis as Record<string, unknown>)[k] = saved[k];
    }
  });

  it("remembers hello/ver arriving during a busy look and looks again", async () => {
    let resolveFirst!: (v: { version: number; page: SharedPage | null }) => void;
    let calls = 0;
    let handlers!: Parameters<NonNullable<SharedWatcherPlatform["watchView"]>>[1];
    const platform: SharedWatcherPlatform = {
      look: async () => {
        calls++;
        if (calls === 1) return new Promise((ok) => { resolveFirst = ok; });
        return { version: 2, page: page("v2 words") };
      },
      watchView(_code, h) { handlers = h; return () => {}; },
    };
    let latest: SharedPage | null = null;
    const stop = createSharedWatcher("Vcode", platform, (n) => { if (n.page) latest = n.page; });
    handlers.onState?.(true);
    // hello arrives with v2 while first look (which will return v1) is in flight
    handlers.onVersion(2);
    resolveFirst({ version: 1, page: page("v1 words") });
    await vi.advanceTimersByTimeAsync(10);
    expect(calls).toBe(2);
    expect((latest as SharedPage | null)?.text).toBe("v2 words");
    stop();
  });

  it("looks once when returning from hidden tab even with wsConnected=true", async () => {
    let calls = 0;
    let handlers!: Parameters<NonNullable<SharedWatcherPlatform["watchView"]>>[1];
    const platform: SharedWatcherPlatform = {
      look: async () => {
        calls++;
        return calls === 1 ? { version: 1, page: page("v1") } : { version: 3, page: page("v3 after hidden") };
      },
      watchView(_code, h) { handlers = h; return () => {}; },
    };
    let latest: SharedPage | null = null;
    const stop = createSharedWatcher("Vcode", platform, (n) => { if (n.page) latest = n.page; });
    handlers.onState?.(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(calls).toBe(1);

    // Tab hides, socket reconnects and sends hello v3 while hidden
    doc.hidden = true;
    handlers.onVersion(3);
    await vi.advanceTimersByTimeAsync(10);
    expect(calls).toBe(1);

    // Tab becomes visible again -> must look once even though wsConnected is true
    doc.hidden = false;
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(10);
    expect(calls).toBe(2);
    expect((latest as SharedPage | null)?.text).toBe("v3 after hidden");
    stop();
  });

  it("recovers from a failed look while wsConnected=true instead of staying offline", async () => {
    let calls = 0;
    let handlers!: Parameters<NonNullable<SharedWatcherPlatform["watchView"]>>[1];
    const platform: SharedWatcherPlatform = {
      look: async () => {
        calls++;
        if (calls === 1) throw new Error("network blip");
        return { version: 1, page: page("recovered") };
      },
      watchView(_code, h) { handlers = h; return () => {}; },
    };
    let state = "opening";
    const stop = createSharedWatcher("Vcode", platform, (n) => { if (n.state) state = n.state; });
    handlers.onState?.(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(state).toBe("offline");

    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(state).toBe("live");
    stop();
  });

  it("keeps a slow 2-minute fallback look when wsConnected=true", async () => {
    let calls = 0;
    let handlers!: Parameters<NonNullable<SharedWatcherPlatform["watchView"]>>[1];
    const platform: SharedWatcherPlatform = {
      look: async () => { calls++; return { version: 1, page: calls === 1 ? page("v1") : null }; },
      watchView(_code, h) { handlers = h; return () => {}; },
    };
    const stop = createSharedWatcher("Vcode", platform, () => {});
    handlers.onState?.(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(calls).toBe(1);

    // No polling at 10s
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toBe(1);

    // Slow fallback at 120s
    await vi.advanceTimersByTimeAsync(115_000);
    expect(calls).toBe(2);
    stop();
  });
});
