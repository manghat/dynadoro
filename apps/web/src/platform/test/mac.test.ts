import { toMarkdown } from "@dynadoro/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMacPlatform, newestSync } from "../mac";

describe("Mac WKWebView platform adapter (data-safety & disk parity)", () => {
  const savedGlobals: Record<string, unknown> = {};
  const keys = [
    "window",
    "document",
    "location",
    "navigator",
    "localStorage",
    "requestAnimationFrame",
    "addEventListener",
    "removeEventListener",
  ] as const;

  let store: Map<string, string>;

  beforeEach(() => {
    for (const k of keys) savedGlobals[k] = (globalThis as Record<string, unknown>)[k];
    store = new Map<string, string>();
    const body = { dataset: {} as Record<string, string> };
    const win = new EventTarget() as unknown as Record<string, unknown>;
    (globalThis as Record<string, unknown>).window = win;
    (globalThis as Record<string, unknown>).addEventListener = () => {};
    (globalThis as Record<string, unknown>).removeEventListener = () => {};
    (globalThis as Record<string, unknown>).document = { body, hidden: false, addEventListener() {}, removeEventListener() {} };
    (globalThis as Record<string, unknown>).location = { search: "", origin: "dynadoro-app://local" };
    Object.defineProperty(globalThis, "navigator", { value: { onLine: true }, configurable: true });
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    (globalThis as Record<string, unknown>).requestAnimationFrame = (fn: () => void) => {
      fn();
      return 1;
    };
  });

  afterEach(() => {
    for (const k of keys) {
      if (savedGlobals[k] === undefined) delete (globalThis as Record<string, unknown>)[k];
      else Object.defineProperty(globalThis, k, { value: savedGlobals[k], configurable: true, writable: true });
    }
  });

  function setupHost(opts: {
    state?: Record<string, unknown>;
    disk?: Record<string, unknown>;
    sync?: string;
  }) {
    const posted: Array<Record<string, unknown>> = [];
    const win = globalThis.window as any;
    win.webkit = {
      messageHandlers: { tempo: { postMessage: (msg: Record<string, unknown>) => posted.push(msg) } },
    };
    win.__TEMPO_STATE__ = opts.state;
    win.__TEMPO_DISK__ = opts.disk;
    win.__TEMPO_SYNC__ = opts.sync;
    return { win, posted };
  }

  it("1) preserves debounced local edits when outside file changes, removals, or external() arrive", async () => {
    const { win } = setupHost({
      state: {
        v: 4,
        onDisk: true,
        current: "a",
        unsynced: [],
        docs: [
          { id: "a", kind: "plan", name: "Alpha", text: "Alpha v1 - 10m", progress: {}, took: {}, folded: {}, zoom: null, created: 1000, dir: "", file: "Alpha.md", meta: [] },
          { id: "b", kind: "plan", name: "Beta", text: "Beta v1 - 10m", progress: {}, took: {}, folded: {}, zoom: null, created: 1000, dir: "", file: "Beta.md", meta: [] },
          { id: "c", kind: "plan", name: "Gamma", text: "Gamma v1 - 10m", progress: {}, took: {}, folded: {}, zoom: null, created: 1000, dir: "", file: "Gamma.md", meta: [] },
        ],
        settings: { theme: "dark", sound: "bowl", ambience: "off", volume: 70, warn: true },
      },
      disk: {
        ok: true,
        error: "",
        folder: "/tmp/scratch",
        display: "/tmp/scratch",
        names: ["Alpha.md", "Beta.md", "Gamma.md"],
        dirs: [],
        shown: [],
        files: [
          { file: "Alpha.md", md: "---\ntempo: 1\nid: a\nkind: plan\ncreated: 1970-01-01T00:00:01.000Z\n---\n- [ ] Alpha v1 - 10m\n" },
          { file: "Beta.md", md: "---\ntempo: 1\nid: b\nkind: plan\ncreated: 1970-01-01T00:00:01.000Z\n---\n- [ ] Beta v1 - 10m\n" },
          { file: "Gamma.md", md: "---\ntempo: 1\nid: c\nkind: plan\ncreated: 1970-01-01T00:00:01.000Z\n---\n- [ ] Gamma v1 - 10m\n" },
        ],
      },
    });

    const platform = await createMacPlatform();
    // Edit Alpha locally — still inside 150ms debounce, NOT flushed yet!
    platform.core.dispatch({ do: "text", docId: "a", text: "Alpha UNSAVED EDIT - 25m" });

    // Outside edit lands on Beta, and Gamma is removed on disk
    win.Tempo.disk({
      ok: true,
      error: "",
      folder: "/tmp/scratch",
      display: "/tmp/scratch",
      names: ["Alpha.md", "Beta.md"],
      changed: [{ file: "Beta.md", md: "---\ntempo: 1\nid: b\nkind: plan\ncreated: 1970-01-01T00:00:01.000Z\n---\n- [ ] Beta edited in VS Code - 15m\n" }],
      removed: ["Gamma.md"],
    });

    // Sibling popover sends external() with older Alpha text before debounce fires
    win.Tempo.external({
      ...platform.core.state,
      docs: platform.core.state.docs.map((d) => (d.id === "a" ? { ...d, text: "Alpha v1 - 10m" } : d)),
    });

    expect(platform.core.doc("a")?.text).toBe("Alpha UNSAVED EDIT - 25m");
    expect(platform.core.doc("b")?.text).toBe("Beta edited in VS Code - 15m");
    expect(platform.core.doc("c")).toBeNull();

    // Flush MUST still emit Alpha's edit to disk!
    const flushed = JSON.parse(win.Tempo.flush());
    expect(flushed.type).toBe("save");
    expect(flushed.pages.some((p: any) => p.id === "a" && p.md.includes("Alpha UNSAVED EDIT - 25m"))).toBe(true);
    // Beta matched disk and must not be spuriously rewritten
    expect(flushed.pages.some((p: any) => p.id === "b")).toBe(false);

    platform.stop();
  });

  it("2) protects state.unsynced across boot mergeDisk, applyDisk, write failure, and confirmation", async () => {
    const { win } = setupHost({
      state: {
        v: 4,
        onDisk: true,
        current: "p1",
        unsynced: ["p1"],
        docs: [
          { id: "p1", kind: "plan", name: "Today", text: "Local newer words - 30m", progress: {}, took: {}, folded: {}, zoom: null, created: 1000, dir: "", file: "Today.md", meta: [] },
        ],
        settings: { theme: "dark", sound: "bowl", ambience: "off", volume: 70, warn: true },
      },
      disk: {
        ok: true,
        error: "",
        folder: "/tmp/scratch",
        display: "/tmp/scratch",
        names: ["Today.md"],
        dirs: [],
        shown: [],
        files: [{ file: "Today.md", md: "---\ntempo: 1\nid: p1\nkind: plan\n---\n- [ ] Stale disk words - 10m\n" }],
      },
    });

    const platform = await createMacPlatform();
    // On boot, unsynced local copy MUST win over older disk file
    expect(platform.core.doc("p1")?.text).toBe("Local newer words - 30m");

    // While unsynced, outside removal MUST NOT drop the page
    win.Tempo.disk({ ok: true, error: "", folder: "/tmp/scratch", display: "/tmp/scratch", names: [], removed: ["Today.md"] });
    expect(platform.core.doc("p1")?.text).toBe("Local newer words - 30m");

    // While unsynced, outside change MUST NOT overwrite local words (creates copy instead)
    win.Tempo.disk({
      ok: true,
      error: "",
      folder: "/tmp/scratch",
      display: "/tmp/scratch",
      names: ["Today.md"],
      changed: [{ file: "Today.md", md: "---\ntempo: 1\nid: p1\nkind: plan\n---\n- [ ] Conflicting outside words - 5m\n" }],
    });
    expect(platform.core.doc("p1")?.text).toBe("Local newer words - 30m");
    expect(platform.core.state.docs.some((d) => d.name.includes("(edited elsewhere)"))).toBe(true);

    // Flush marks p1 unsynced; write failure retries on next flush; wrote confirmation clears unsynced
    const first = JSON.parse(win.Tempo.flush());
    expect(first.pages.some((p: any) => p.id === "p1")).toBe(true);
    expect(platform.core.state.unsynced).toContain("p1");

    win.Tempo.disk({ ok: false, error: "disk full", folder: "/tmp/scratch", display: "/tmp/scratch", failed: ["p1"] });
    expect(platform.core.state.unsynced).toContain("p1");
    // Any subsequent save (even on another setting/page) MUST retry the failed page p1!
    platform.core.dispatch({ do: "set", settings: { volume: 75 } });
    const retry = JSON.parse(win.Tempo.flush());
    expect(retry.pages.some((p: any) => p.id === "p1")).toBe(true);

    win.Tempo.disk({ ok: true, error: "", folder: "/tmp/scratch", display: "/tmp/scratch", wrote: [{ id: "p1", file: "Today.md" }] });
    expect(platform.core.state.unsynced).not.toContain("p1");

    platform.stop();
  });

  it("3) moves and renames files and folders via planFiles, diskPayload, and dirPayload", async () => {
    const { win } = setupHost({
      state: {
        v: 4,
        onDisk: true,
        current: "p1",
        unsynced: [],
        folders: ["Work"],
        docs: [
          { id: "p1", kind: "plan", name: "Today", text: "Ship it - 20m", progress: {}, took: {}, folded: {}, zoom: null, created: 1000, dir: "", file: "Today.md", meta: [] },
        ],
        settings: { theme: "dark", sound: "bowl", ambience: "off", volume: 70, warn: true },
      },
      disk: {
        ok: true,
        error: "",
        folder: "/tmp/scratch",
        display: "/tmp/scratch",
        names: ["Today.md"],
        dirs: ["Work"],
        shown: ["Work"],
        files: [{ file: "Today.md", md: "---\ntempo: 1\nid: p1\nkind: plan\ncreated: 1970-01-01T00:00:01.000Z\n---\n- [ ] Ship it - 20m\n" }],
      },
    });

    const platform = await createMacPlatform();

    // Move page into Work folder -> file moves with moved: true and prev: "Today.md"
    platform.core.dispatch({ do: "place", rows: ["p1"], dir: "Work" });
    const movedSave = JSON.parse(win.Tempo.flush());
    expect(movedSave.pages).toHaveLength(1);
    expect(movedSave.pages[0].file).toBe("Work/Today.md");
    expect(movedSave.pages[0].prev).toBe("Today.md");
    expect(movedSave.pages[0].moved).toBe(true);
    win.Tempo.disk({ ok: true, error: "", folder: "/tmp/scratch", display: "/tmp/scratch", wrote: [{ id: "p1", file: "Work/Today.md" }] });

    // Rename page -> file renames inside Work/
    platform.core.dispatch({ do: "rename", docId: "p1", name: "Sprint" });
    const renamedSave = JSON.parse(win.Tempo.flush());
    expect(renamedSave.pages[0].file).toBe("Work/Sprint.md");
    expect(renamedSave.pages[0].prev).toBe("Work/Today.md");
    win.Tempo.disk({ ok: true, error: "", folder: "/tmp/scratch", display: "/tmp/scratch", wrote: [{ id: "p1", file: "Work/Sprint.md" }] });

    // Rename folder Work -> Clients -> dirPayload emits atomic rename
    platform.core.dispatch({ do: "renameFolder", path: "Work", name: "Clients" });
    const dirSave = JSON.parse(win.Tempo.flush());
    expect(dirSave.dirs?.renames).toEqual([{ from: "Work", to: "Clients" }]);
    expect(dirSave.pages[0].file).toBe("Clients/Sprint.md");
    expect(dirSave.pages[0].prev).toBe("Work/Sprint.md");

    platform.stop();
  });

  it("4) persists backup-before-sync to both localStorage and native backup message on redeem()", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/auth/redeem")) {
        return new Response(JSON.stringify({ token: "tok1", account: "acc1", email: "me@example.com", hasData: true }), { status: 200 });
      }
      if (url.includes("/api/account")) {
        return new Response(JSON.stringify({ email: "me@example.com", plan: { state: "free" } }), { status: 200 });
      }
      return new Response(JSON.stringify({ dynadoro: 1, version: 0 }), { status: 200 });
    }) as typeof fetch;

    try {
      const { posted } = setupHost({
        state: {
          v: 4,
          onDisk: true,
          current: "p1",
          unsynced: [],
          docs: [{ id: "p1", kind: "plan", name: "Today", text: "Important - 10m", progress: {}, took: {}, folded: {}, zoom: null, created: 1000, dir: "", file: "Today.md", meta: [] }],
          settings: { theme: "dark", sound: "bowl", ambience: "off", volume: 70, warn: true },
        },
        disk: { ok: true, error: "", folder: "/tmp/scratch", display: "/tmp/scratch", files: [], dirs: [], shown: [] },
      });

      const platform = await createMacPlatform();
      await platform.inside.sync.ready();
      await platform.inside.sync.act((c) => c.signInUrl("app"));
      await platform.inside.sync.act((c) => c.redeem("code_123"));

      // Backup persisted in localStorage AND posted to native Swift for Application Support/Tempo
      const localBackup = store.get("dynadoro.backup-before-sync");
      expect(localBackup).toBeTruthy();
      expect(localBackup).toContain("Important - 10m");

      const nativeBackup = posted.find((m) => m.type === "backup" && m.tag === "before-sync");
      expect(nativeBackup).toBeTruthy();
      expect(String(nativeBackup!.data)).toContain("Important - 10m");

      platform.stop();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("5) hands over dynadoro.sync from window.__TEMPO_SYNC__ into dynadoro-app:// localStorage and mirrors updates back to native", async () => {
    const legacySync = JSON.stringify({
      server: "https://www.dynadoro.app",
      account: { server: "https://www.dynadoro.app", id: "acc_1", token: "tok_abc", email: "me@example.com", key: "k_secret", isNew: false },
    });
    const { posted } = setupHost({
      state: {
        v: 4,
        onDisk: true,
        current: "p1",
        unsynced: [],
        docs: [{ id: "p1", kind: "plan", name: "Today", text: "Sync me - 10m", progress: {}, took: {}, folded: {}, zoom: null, created: 1000, dir: "", file: "Today.md", meta: [] }],
        settings: { theme: "dark", sound: "bowl", ambience: "off", volume: 70, warn: true },
      },
      disk: { ok: true, error: "", folder: "/tmp/scratch", display: "/tmp/scratch", files: [], dirs: [], shown: [] },
      sync: legacySync,
    });

    // localStorage starts completely empty on the new dynadoro-app:// origin
    expect(store.get("dynadoro.sync")).toBeUndefined();

    const platform = await createMacPlatform();
    await platform.inside.sync.ready();

    // Sync state was handed over from __TEMPO_SYNC__ into localStorage and hydrated the account!
    expect(store.get("dynadoro.sync")).toBe(legacySync);
    expect(platform.inside.sync.client.account()?.email).toBe("me@example.com");
    expect(platform.inside.sync.client.account()?.key).toBe("k_secret");

    // Changing sync state (e.g. setServer or touchedRun) mirrors back via postNative({ type: "syncState" })
    platform.inside.sync.client.touchedRun();
    expect(posted.some((m) => m.type === "syncState" && typeof m.data === "string")).toBe(true);

    platform.stop();
  });

  it("6) never queues files for Trash on applyDisk removed, external() removal, mergeDisk drop, or folder switch, while local delete still trashes", async () => {
    const baseState = () => ({
      v: 4,
      onDisk: true,
      current: "a",
      unsynced: [],
      docs: [
        { id: "a", kind: "plan", name: "Alpha", text: "Alpha v1 - 10m", progress: {}, took: {}, folded: {}, zoom: null, created: 1000, dir: "", file: "Alpha.md", meta: [] },
        { id: "b", kind: "plan", name: "Beta", text: "Beta v1 - 10m", progress: {}, took: {}, folded: {}, zoom: null, created: 1000, dir: "", file: "Beta.md", meta: [] },
      ],
      settings: { theme: "dark", sound: "bowl", ambience: "off", volume: 70, warn: true },
    });
    const baseDisk = () => ({
      ok: true,
      error: "",
      folder: "/tmp/scratch",
      display: "/tmp/scratch",
      names: ["Alpha.md", "Beta.md"],
      dirs: [],
      shown: [],
      files: [
        { file: "Alpha.md", md: "---\ntempo: 1\nid: a\nkind: plan\ncreated: 1970-01-01T00:00:01.000Z\n---\n- [ ] Alpha v1 - 10m\n" },
        { file: "Beta.md", md: "---\ntempo: 1\nid: b\nkind: plan\ncreated: 1970-01-01T00:00:01.000Z\n---\n- [ ] Beta v1 - 10m\n" },
      ],
    });

    // 6a) applyDisk removed -> flush() MUST NOT queue Beta.md into removed
    {
      const { win } = setupHost({ state: baseState(), disk: baseDisk() });
      const platform = await createMacPlatform();

      win.Tempo.disk({
        ok: true,
        error: "",
        folder: "/tmp/scratch",
        display: "/tmp/scratch",
        names: ["Alpha.md"],
        removed: ["Beta.md"],
      });
      expect(platform.core.doc("b")).toBeNull();
      const flushed = JSON.parse(win.Tempo.flush());
      expect(flushed.removed ?? []).toEqual([]);

      platform.stop();
    }

    // 6b) external() removing a page -> flush() MUST NOT queue Beta.md into removed
    {
      const { win } = setupHost({ state: baseState(), disk: baseDisk() });
      const platform = await createMacPlatform();

      win.Tempo.external({
        ...platform.core.state,
        docs: platform.core.state.docs.filter((d) => d.id !== "b"),
      });
      expect(platform.core.doc("b")).toBeNull();
      // Trigger a subsequent save to verify no stale entry was queued in removedFiles
      platform.core.dispatch({ do: "set", settings: { volume: 75 } });
      const flushed = JSON.parse(win.Tempo.flush());
      expect(flushed.removed ?? []).toEqual([]);

      platform.stop();
    }

    // 6c) mergeDisk via full rescan dropping a vanished disk file -> flush() MUST NOT queue Beta.md into removed
    {
      const { win } = setupHost({ state: baseState(), disk: baseDisk() });
      const platform = await createMacPlatform();

      win.Tempo.disk({
        ok: true,
        error: "",
        folder: "/tmp/scratch",
        display: "/tmp/scratch",
        names: ["Alpha.md"],
        full: true,
        files: [
          { file: "Alpha.md", md: "---\ntempo: 1\nid: a\nkind: plan\ncreated: 1970-01-01T00:00:01.000Z\n---\n- [ ] Alpha v1 - 10m\n" },
        ],
      });
      expect(platform.core.doc("b")).toBeNull();
      const flushed = JSON.parse(win.Tempo.flush());
      expect(flushed.removed ?? []).toEqual([]);

      platform.stop();
    }

    // 6d) disk({ switched: true, ... }) switching folders -> flush() MUST NOT queue old folder pages into removed
    {
      const { win } = setupHost({ state: baseState(), disk: baseDisk() });
      const platform = await createMacPlatform();

      win.Tempo.disk({
        ok: true,
        error: "",
        folder: "/tmp/other",
        display: "/tmp/other",
        names: ["Other.md"],
        dirs: [],
        shown: [],
        switched: true,
        files: [
          { file: "Other.md", md: "---\ntempo: 1\nid: o1\nkind: plan\ncreated: 1970-01-01T00:00:01.000Z\n---\n- [ ] Other - 10m\n" },
        ],
      });
      const flushed = JSON.parse(win.Tempo.flush());
      expect(flushed.removed ?? []).toEqual([]);

      platform.stop();
    }

    // 6e) Genuine local delete -> flush() MUST include Beta.md in removed
    {
      const { win } = setupHost({ state: baseState(), disk: baseDisk() });
      const platform = await createMacPlatform();

      platform.core.dispatch({ do: "delete", docId: "b" });
      expect(platform.core.doc("b")).toBeNull();
      const flushed = JSON.parse(win.Tempo.flush());
      expect(flushed.removed).toEqual([{ id: "b", file: "Beta.md" }]);

      platform.stop();
    }

    // 6f) Remote account-sync delete (outside disk/external paths) -> flush() MUST still include Beta.md in removed
    {
      const { win } = setupHost({ state: baseState(), disk: baseDisk() });
      const platform = await createMacPlatform();

      platform.core.replace((s) => {
        s.docs = s.docs.filter((d) => d.id !== "b");
      }, "sync");
      expect(platform.core.doc("b")).toBeNull();
      const flushed = JSON.parse(win.Tempo.flush());
      expect(flushed.removed).toEqual([{ id: "b", file: "Beta.md" }]);

      platform.stop();
    }
  });

  it("7) never overwrites sync.json with no-account state on boot/init, and sends explicit: true only on real signOut()", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch;

    try {
      // 7a) Fresh boot with no account (and even existing no-account localStorage) does NOT post syncState
      {
        store.set("dynadoro.sync", JSON.stringify({ device: "Mac", account: null }));
        const { posted } = setupHost({
          state: {
            v: 4,
            onDisk: true,
            current: "p1",
            unsynced: [],
            docs: [{ id: "p1", kind: "plan", name: "Today", text: "Local - 10m", progress: {}, took: {}, folded: {}, zoom: null, created: 1000, dir: "", file: "Today.md", meta: [] }],
            settings: { theme: "dark", sound: "bowl", ambience: "off", volume: 70, warn: true },
          },
          disk: { ok: true, error: "", folder: "/tmp/scratch", display: "/tmp/scratch", files: [], dirs: [], shown: [] },
        });

        const platform = await createMacPlatform();
        await platform.inside.sync.ready();
        platform.inside.sync.client.touchedRun();

        const syncPosts = posted.filter((m) => m.type === "syncState");
        expect(syncPosts).toEqual([]);

        platform.stop();
      }

      // 7b) Signed in via __TEMPO_SYNC__, then calling signOut() posts { type: "syncState", ..., explicit: true }
      {
        store.clear();
        const signedInSync = JSON.stringify({
          server: "https://www.dynadoro.app",
          account: { server: "https://www.dynadoro.app", id: "acc_1", token: "tok_abc", email: "me@example.com", key: "k_secret", isNew: false },
        });
        const { posted } = setupHost({
          state: {
            v: 4,
            onDisk: true,
            current: "p1",
            unsynced: [],
            docs: [{ id: "p1", kind: "plan", name: "Today", text: "Sync me - 10m", progress: {}, took: {}, folded: {}, zoom: null, created: 1000, dir: "", file: "Today.md", meta: [] }],
            settings: { theme: "dark", sound: "bowl", ambience: "off", volume: 70, warn: true },
          },
          disk: { ok: true, error: "", folder: "/tmp/scratch", display: "/tmp/scratch", files: [], dirs: [], shown: [] },
          sync: signedInSync,
        });

        const platform = await createMacPlatform();
        await platform.inside.sync.ready();
        expect(platform.inside.sync.client.account()?.email).toBe("me@example.com");

        // Non-sign-out update while signed in posts syncState WITHOUT explicit: true
        platform.inside.sync.client.touchedRun();
        const beforeSignOut = posted.filter((m) => m.type === "syncState");
        expect(beforeSignOut.length).toBeGreaterThan(0);
        expect(beforeSignOut.every((m) => !("explicit" in m))).toBe(true);

        // Real sign-out posts syncState WITH explicit: true
        await platform.inside.sync.act((c) => c.signOut());
        const signOutPost = posted.find((m) => m.type === "syncState" && m.explicit === true);
        expect(signOutPost).toBeTruthy();

        // Subsequent updates while signed out do NOT post syncState again
        const countAfterSignOut = posted.filter((m) => m.type === "syncState").length;
        platform.inside.sync.client.touchedRun();
        expect(posted.filter((m) => m.type === "syncState").length).toBe(countAfterSignOut);

        platform.stop();
      }
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  const page = (over: Record<string, unknown> = {}) => ({ id: "p1", kind: "project", name: "Work", text: "Draft - 3p\nReview - 2p", progress: {}, took: {}, folded: {}, zoom: null, created: 1000, dir: "", file: "Work.md", meta: [], ...over });
  const stateOf = (docs: unknown[], over: Record<string, unknown> = {}) => ({ v: 4, onDisk: true, current: "p1", unsynced: [], docs, folders: [], settings: { theme: "dark", sound: "bowl", ambience: "off", volume: 70, warn: true }, ...over });
  const diskOf = (files: unknown[] = []) => ({ ok: true, error: "", folder: "/tmp/scratch", display: "/tmp/scratch", files, dirs: [], shown: [] });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("8) pomodoros follow a line renamed in another app, and the file is written back with them", async () => {
    const doc = page({ progress: { draft: 2 } }), before = toMarkdown(doc as never);
    const { win } = setupHost({ state: stateOf([doc]), disk: diskOf([{ file: "Work.md", md: before }]) });
    const platform = await createMacPlatform();
    expect(platform.core.lines(platform.core.doc("p1")!)[0]!.key).toBe("draft");
    const md = before.replace("Draft", "Write it");
    win.Tempo.disk({ ok: true, error: "", folder: "/tmp/scratch", display: "/tmp/scratch", names: ["Work.md"], changed: [{ file: "Work.md", md }], removed: [] });
    const d = platform.core.doc("p1")!;
    expect(d.text).toContain("Write it");
    expect(d.progress[platform.core.lines(d)[0]!.key]).toBe(2);
    expect("draft" in d.progress).toBe(false);
    const out = JSON.parse(win.Tempo.flush());
    expect(out.pages.some((p: { id: string }) => p.id === "p1")).toBe(true);
    platform.stop();
  });

  it("9) the newest sync state wins, whichever editor wrote it", () => {
    const st = (version: number, id = "a", more = {}) => JSON.stringify({ account: { id }, version, ...more });
    expect(newestSync(st(3), st(9))).toBe(st(9));
    expect(newestSync(st(9), st(3))).toBe(st(9));
    expect(newestSync(st(9, "a"), st(3, "b"))).toBe(st(3, "b"));
    expect(newestSync(null, st(3))).toBe(st(3));
    expect(newestSync(st(3), null)).toBe(st(3));
    const out = JSON.stringify({ account: null, version: 0, archive: { a: { key: "k" } } });
    expect(newestSync(st(9), out)).toBe(out);
    expect(newestSync(st(9), JSON.stringify({ account: null }))).toBe(st(9));
    expect(newestSync(st(9), "{broken")).toBe(st(9));
  });

  it("10) zooms in the old editor's steps, and never below its smallest", async () => {
    const { win } = setupHost({ state: stateOf([page()]), disk: diskOf() });
    const platform = await createMacPlatform();
    platform.core.dispatch({ do: "set", settings: { zoom: 1.2 } });
    win.Tempo.command("zoomIn");
    expect(platform.core.state.settings.zoom).toBe(1.4);
    for (let i = 0; i < 12; i++) win.Tempo.command("zoomOut");
    expect(platform.core.state.settings.zoom).toBe(0.75);
    win.Tempo.command("zoomReset");
    expect(platform.core.state.settings.zoom).toBe(1);
    platform.stop();
  });

  it("11) typing doesn't tell the app the same things again", async () => {
    const { posted } = setupHost({ state: stateOf([page()]), disk: diskOf() });
    const platform = await createMacPlatform();
    platform.core.dispatch({ do: "text", docId: "p1", text: "Draft - 3p\nReview - 2p\nA" });
    const n = posted.filter((m) => ["theme", "sidebar", "state"].includes(m.type as string)).length;
    platform.core.dispatch({ do: "text", docId: "p1", text: "Draft - 3p\nReview - 2p\nAb" });
    expect(posted.filter((m) => ["theme", "sidebar", "state"].includes(m.type as string)).length).toBe(n);
    platform.stop();
  });

  it("12) writes a page that couldn't be written last time, without waiting for a change", async () => {
    const { posted } = setupHost({ state: stateOf([page({ text: "Kept words - 1p" })], { unsynced: ["p1"] }), disk: diskOf([{ file: "Work.md", md: "---\ntempo: 1\nid: p1\nkind: project\n---\nOld - 1p\n" }]) });
    const platform = await createMacPlatform();
    await wait(300);
    const saves = posted.filter((m) => m.type === "save") as unknown as { pages: { md: string }[] }[];
    expect(saves.some((m) => m.pages?.some((p) => p.md.includes("Kept words")))).toBe(true);
    platform.stop();
  });

  it("13) someone new gets the things to try; someone with pages in the folder doesn't", async () => {
    const { tried } = await import("@/state/tried");
    tried.never();
    setupHost({ disk: diskOf([{ file: "Work.md", md: "---\ntempo: 1\nid: p1\nkind: project\n---\nOld - 1p\n" }]) });
    (await createMacPlatform()).stop();
    expect(tried.get()).toBeNull();
    setupHost({ disk: diskOf() });
    const platform = await createMacPlatform();
    expect(tried.get()).toEqual({ did: [], away: false });
    platform.stop();
    tried.never();
  });

  it("14) posts mention notifications to the native Mac bridge and handles Tempo.openPage from notification clicks", async () => {
    const { Sync } = await import("@dynadoro/sync");
    const b64u = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const roomKey = b64u(new Uint8Array(32).fill(5));
    const roomCipher = await Sync.seal(roomKey, {
      kind: "project",
      name: "Shared",
      text: "Draft - 1p\nCheck copy @sam - 2p",
      people: { p_other: { name: "Alex", updatedAt: 100 }, p_me: { name: "Sam", updatedAt: 100 } },
    });
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/config")) return new Response(JSON.stringify({ dynadoro: 1 }), { status: 200 });
      if (url.includes("/api/rooms/r-mac") && (init?.method ?? "GET") === "GET") {
        return new Response(JSON.stringify({ version: 2, data: roomCipher }), { status: 200 });
      }
      return new Response(JSON.stringify({ version: 2 }), { status: 200 });
    }) as typeof fetch;

    try {
      const syncState = JSON.stringify({
        links: { p1: { s: "https://sync.dynadoro.app", r: "r-mac", k: roomKey } },
        rooms: { p1: { base: { kind: "project", name: "Shared", text: "Draft - 1p" }, version: 1, people: {} } },
        person: { "r-mac": "p_me" },
      });
      const { win, posted } = setupHost({
        state: stateOf(
          [
            page({ id: "p1", name: "Shared", text: "Draft - 1p", file: "Shared.md" }),
            page({ id: "p2", name: "Other", text: "Other - 1p", file: "Other.md" }),
          ],
          { current: "p2", settings: { displayName: "Sam" } },
        ),
        disk: diskOf([
          { file: "Shared.md", md: "---\ntempo: 1\nid: p1\nkind: project\n---\nDraft - 1p\n" },
          { file: "Other.md", md: "---\ntempo: 1\nid: p2\nkind: project\n---\nOther - 1p\n" },
        ]),
        sync: syncState,
      });

      const opened: string[] = [];
      const platform = await createMacPlatform();
      platform.attach({
        say() {},
        goToRun() {},
        openPage(id) { opened.push(id); },
        openSettings() {},
        celebrate() {},
        cue() {},
      });
      platform.mentions?.setViewing("p2");

      await platform.inside.sync.round();
      const mentionMsg = posted.find((m) => m.type === "mention");
      expect(mentionMsg).toEqual({
        type: "mention",
        title: "Mentioned on Shared",
        body: "Check copy @sam - 2p",
        room: "r-mac",
        docId: "p1",
      });

      // Clicking the macOS notification calls window.Tempo.openPage(docId)
      expect(typeof win.Tempo.openPage).toBe("function");
      win.Tempo.openPage("p1");
      expect(opened).toEqual(["p1"]);

      platform.stop();
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
