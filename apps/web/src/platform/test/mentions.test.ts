import { describe, expect, test, vi } from "vitest";
import { createCore, type Doc } from "@dynadoro/core";
import { Sync } from "@dynadoro/sync";
import { createKeeper } from "@/state/keeper";
import { memoryStore } from "@/state/store";
import { baseHandle, createMentions, findNewMentions, resolveMentionPeople, type RosterEntry } from "../mentions";
import * as pushSw from "../push-sw";
import { createSyncControl } from "../sync";

const doc = (id: string, name: string, text = ""): Doc => ({
  id,
  kind: "plan",
  name,
  text,
  progress: {},
  took: {},
  folded: {},
  zoom: null,
  created: 0,
  dir: "",
  file: null,
  meta: [],
});

describe("mention handles and collisions", () => {
  test("derives clean lowercase handles from display names and skips unmentionable/unnamed entries", () => {
    expect(baseHandle("Sam")).toBe("sam");
    expect(baseHandle("Sam Lee")).toBe("sam");
    expect(baseHandle("Mary-Jane")).toBe("mary-jane");
    expect(baseHandle("José García")).toBe("josé");
    expect(baseHandle("O'Brien")).toBe("obrien");
    expect(baseHandle("@Sam")).toBe("sam");
    expect(baseHandle("42 Sam")).toBe("sam");
    expect(baseHandle("12345")).toBe("");
    expect(baseHandle("   ")).toBe("");
  });

  test("resolves collisions deterministically by personId and excludes unnamed/removed guests", () => {
    const people: Record<string, RosterEntry> = {
      p_c: { name: "Sam Park", updatedAt: 100 },
      p_a: { name: "Sam Lee", updatedAt: 300 },
      p_b: { name: "Sam", updatedAt: 200 },
      p_guest: { name: "", updatedAt: 400 },
      p_gone: { name: "Alex", removed: true, updatedAt: 500 },
      p_ok: { name: "Alex", updatedAt: 150 },
    };
    const resolved = resolveMentionPeople(people);
    expect(resolved.map((p) => [p.personId, p.handle, p.name])).toEqual([
      ["p_a", "sam", "Sam Lee"],
      ["p_b", "sam-2", "Sam"],
      ["p_c", "sam-3", "Sam Park"],
      ["p_ok", "alex", "Alex"],
    ]);
  });

  test("avoids colliding with an explicit '-2' handle", () => {
    const people: Record<string, RosterEntry> = {
      p1: { name: "Sam-2", updatedAt: 1 },
      p2: { name: "Sam", updatedAt: 2 },
      p3: { name: "Sam", updatedAt: 3 },
    };
    expect(resolveMentionPeople(people).map((p) => [p.personId, p.handle])).toEqual([
      ["p1", "sam-2"],
      ["p2", "sam"],
      ["p3", "sam-3"],
    ]);
  });
});

describe("findNewMentions", () => {
  test("detects newly added mentions on existing or new lines", () => {
    expect(findNewMentions("Write spec - 2p", "Write spec @sam - 2p", "sam")).toEqual(["Write spec @sam - 2p"]);
    expect(findNewMentions("Line one", "Line one\nCheck pricing @sam - 1p", "sam")).toEqual(["Check pricing @sam - 1p"]);
  });

  test("ignores line shifts and edits to lines that already mention you", () => {
    expect(findNewMentions("Review @sam - 2p", "New line\nReview @sam - 2p", "sam")).toEqual([]);
    expect(findNewMentions("Write spec @sam - 2p", "Write spec @sam - 3p", "sam")).toEqual([]);
    expect(findNewMentions("Write spec @sam - 2p", "Write final spec @sam - 2p", "sam")).toEqual([]);
  });

  test("still detects a distinct new line when an old mentioning line is replaced", () => {
    expect(findNewMentions("Old task @alexandra - 1p", "Deploy release @alexandra - 2p", "alexandra")).toEqual([
      "Deploy release @alexandra - 2p",
    ]);
  });

  test("ignores code blocks, inline code, emails, sizes, and links", () => {
    const next = [
      "Email @ 20",
      "bob@sam.com - 10m",
      "Run `@sam` now",
      "See [ping @sam](https://example.com)",
      "```",
      "hello @sam",
      "```",
    ].join("\n");
    expect(findNewMentions("", next, "sam")).toEqual([]);
  });
});

describe("createMentions manager", () => {
  test("marks unread and notifies on remote sync when away or hidden, clears on open, and respects collisions", () => {
    const docs = [doc("d1", "Sprint plan", "Initial"), doc("d2", "Today", "Mine")];
    let activeDocId: string | null = "d2";
    let hidden = false;
    let myName = "Sam";
    const myPid = "p_b";
    let roster: Record<string, RosterEntry> = {
      p_a: { name: "Sam Lee", updatedAt: 1 },
      p_b: { name: "Sam", updatedAt: 2 },
    };
    const notify = vi.fn();
    const listener = vi.fn();

    const m = createMentions({
      getDocs: () => docs,
      getActiveDocId: () => activeDocId,
      isHidden: () => hidden,
      isShared: (id) => id === "d1",
      getRoomId: (id) => (id === "d1" ? "room-1" : null),
      getPeople: (id) => (id === "d1" ? roster : {}),
      getMyPersonId: (id) => (id === "d1" ? myPid : null),
      getMyName: () => myName,
      notify,
    });
    m.subscribe(listener);

    // Non-shared page has no mention roster
    expect(m.people("d2")).toEqual([]);
    // Shared page has deterministic collision handles
    expect(m.people("d1").map((p) => p.handle)).toEqual(["sam", "sam-2"]);

    // Mentioning @sam (the other Sam) does NOT notify us (@sam-2)
    m.onSyncedText("d1", "Initial", "Initial\nAsk @sam - 10m");
    expect(m.unread().size).toBe(0);
    expect(notify).not.toHaveBeenCalled();

    // Mentioning @sam-2 while on another page sets sidebar badge and fires local notification
    m.onSyncedText("d1", "Initial\nAsk @sam - 10m", "Initial\nAsk @sam - 10m\n- [ ] Check copy @sam-2 - 15m");
    expect(m.unread().has("d1")).toBe(true);
    expect(notify).toHaveBeenCalledWith("Mentioned on Sprint plan", "Check copy @sam-2 - 15m", {
      tag: "dynadoro-mention-room-1",
      silent: false,
      docId: "d1",
      roomId: "room-1",
    });

    // Opening the page clears the badge
    activeDocId = "d1";
    m.clear("d1");
    expect(m.unread().size).toBe(0);

    // While actively viewing d1 and visible, new mentions do NOT badge or notify
    notify.mockClear();
    m.onSyncedText("d1", "Initial", "Initial\nAnother @sam-2");
    expect(m.unread().size).toBe(0);
    expect(notify).not.toHaveBeenCalled();

    // While viewing d1 with tab hidden, new mention badges AND notifies
    hidden = true;
    m.onSyncedText("d1", "Initial\nAnother @sam-2", "Initial\nAnother @sam-2\nHidden ping @sam-2");
    expect(m.unread().has("d1")).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);

    // Unnamed user never gets notified
    notify.mockClear();
    myName = "";
    roster = { p_a: { name: "Sam Lee", updatedAt: 1 }, p_b: { name: "", updatedAt: 3 } };
    m.onSyncedText("d1", "Initial", "Initial\nPing @sam-2");
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("Step 4 review regressions", () => {
  test("point 1: SW notificationclick opens the mentioned page instead of the timer, while timer clicks still go to run", async () => {
    const onNotificationClick = (pushSw as { onNotificationClick?: (sw: unknown, data: unknown) => Promise<void> }).onNotificationClick;
    expect(typeof onNotificationClick).toBe("function");

    // Open window: mention notification posts { go: "page", docId }
    const focus = vi.fn(async () => {});
    const postMessage = vi.fn();
    const openWindow = vi.fn(async () => null);
    const swOpen = {
      registration: { scope: "https://dynadoro.app/app/" },
      clients: {
        matchAll: async () => [{ url: "https://dynadoro.app/app/#/p/other", visibilityState: "visible", focus, postMessage }],
        openWindow,
      },
    };
    await onNotificationClick!(swOpen, { go: "page", docId: "doc-42" });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ go: "page", docId: "doc-42" });
    expect(openWindow).not.toHaveBeenCalled();

    // Closed app: mention notification opens /app/#/p/<docId>
    const swClosed = {
      registration: { scope: "https://dynadoro.app/app/" },
      clients: { matchAll: async () => [], openWindow },
    };
    await onNotificationClick!(swClosed, { go: "page", docId: "doc-42" });
    expect(openWindow).toHaveBeenCalledWith("/app/#/p/doc-42");

    // Timer notifications still behave identically
    postMessage.mockClear();
    openWindow.mockClear();
    await onNotificationClick!(swOpen, { go: "run", id: "t1" });
    expect(postMessage).toHaveBeenCalledWith("go-to-run");
    await onNotificationClick!(swClosed, { go: "run", id: "t1" });
    expect(openWindow).toHaveBeenCalledWith("/app/?run");
  });

  test("point 3: account vault sync (your own other device) does not trigger onSyncedText, while room sync does", async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevLoc = globalThis.location;
    (globalThis as Record<string, unknown>).document = { hidden: false, addEventListener() {}, removeEventListener() {} };
    (globalThis as Record<string, unknown>).window = { addEventListener() {}, removeEventListener() {} };
    (globalThis as Record<string, unknown>).location = { origin: "https://sync.test" };
    try {
      const store = memoryStore();
      const core = createCore({
        v: 4,
        current: "p1",
        docs: [
          { id: "p1", kind: "plan", name: "Shared", text: "Start - 10m" },
          { id: "p2", kind: "plan", name: "Personal", text: "Mine - 5m" },
        ],
        settings: { displayName: "Sam" },
      }, { now: Date.now });
      const keeper = createKeeper({ core, store, memory: true, stored: null, tab: "t1", notes: null, saved() {}, lostLead() {} });
      const tabs = { id: "t1", leading: () => true, lead: async () => {}, stepDown() {}, saved() {}, close() {} };
      const synced = vi.fn();

      const keyBytes = new Uint8Array(32).fill(7);
      const b64u = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      const acctKey = b64u(keyBytes);
      const roomKey = b64u(new Uint8Array(32).fill(9));

      const vaultPayload = {
        pages: {
          p1: { kind: "plan", name: "Shared", text: "Start - 10m", progress: {}, took: {}, folded: {}, zoom: null, meta: [], created: 1 },
          p2: { kind: "plan", name: "Personal", text: "Mine - 5m\nOwn phone note @sam - 5m", progress: {}, took: {}, folded: {}, zoom: null, meta: [], created: 1 },
        },
        order: ["p1", "p2"],
        settings: { ...core.state.settings },
        wins: { day: "", n: 0 },
        pomoStreak: 0,
        run: { v: null, at: 0 },
      };
      const roomPayload = {
        kind: "plan",
        name: "Shared",
        text: "Start - 10m\nCollaborator note @sam - 15m",
        people: { p_other: { name: "Alex", updatedAt: 100 } },
      };

      const vaultCipher = await Sync.seal(acctKey, vaultPayload);
      const roomCipher = await Sync.seal(roomKey, roomPayload);

      let vaultVer = 2;
      let roomVer = 1;
      const fakeFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.includes("/api/config")) return new Response(JSON.stringify({ dynadoro: 1 }), { status: 200 });
        if (url.includes("/api/vault") && method === "GET") {
          return new Response(JSON.stringify({ version: vaultVer, data: vaultCipher }), { status: 200 });
        }
        if (url.includes("/api/vault") && method === "PUT") {
          const body = JSON.parse(String(init?.body ?? "{}")) as { version?: number };
          if (body.version !== vaultVer) return new Response(JSON.stringify({ error: "conflict" }), { status: 409 });
          vaultVer++;
          return new Response(JSON.stringify({ version: vaultVer }), { status: 200 });
        }
        if (url.includes("/api/rooms/r1") && method === "GET") {
          return new Response(JSON.stringify({ version: roomVer, data: roomVer > 1 ? roomCipher : null }), { status: 200 });
        }
        if (url.includes("/api/rooms/r1") && method === "PUT") {
          const body = JSON.parse(String(init?.body ?? "{}")) as { version?: number };
          if (body.version !== roomVer) return new Response(JSON.stringify({ error: "conflict" }), { status: 409 });
          roomVer++;
          return new Response(JSON.stringify({ version: roomVer }), { status: 200 });
        }
        return new Response("{}", { status: 200 });
      };

      // Pre-seed sync state with an account + a linked room at version 1
      keeper.sync.state = JSON.stringify({
        account: { server: "https://sync.test", token: "tok", key: acctKey, id: "u1", email: "sam@example.com" },
        version: 1,
        base: {
          pages: {
            p1: { kind: "plan", name: "Shared", text: "Start - 10m", progress: {}, took: {}, folded: {}, zoom: null, meta: [], created: 1 },
            p2: { kind: "plan", name: "Personal", text: "Mine - 5m", progress: {}, took: {}, folded: {}, zoom: null, meta: [], created: 1 },
          },
          order: ["p1", "p2"],
          settings: { ...core.state.settings },
          wins: { day: "", n: 0 },
          pomoStreak: 0,
          run: { v: null, at: 0 },
        },
        links: { p1: { s: "https://sync.test", r: "r1", k: roomKey } },
        rooms: { p1: { base: { kind: "plan", name: "Shared", text: "Start - 10m" }, version: 1, people: {} } },
        person: { r1: "p_me" },
      });

      const sc = createSyncControl({
        core,
        keeper,
        tabs,
        store,
        isSample: () => false,
        say() {},
        fetch: fakeFetch,
        origin: "https://sync.test",
        onSyncedText: synced,
      });

      // Round 1: vault updates text with "@sam" from own phone (room still at version 1) -> must NOT call onSyncedText
      await sc.round();
      expect(core.doc("p2")!.text).toContain("Own phone note @sam");
      expect(synced).not.toHaveBeenCalled();

      // Round 2: collaborator pushes room version 2 with "@sam" -> MUST call onSyncedText
      roomVer = 2;
      await sc.round();
      expect(core.doc("p1")!.text).toContain("Collaborator note @sam");
      expect(synced).toHaveBeenCalledTimes(1);
      expect(synced.mock.calls[0]![0]).toBe("p1");
      expect(synced.mock.calls[0]![2]).toContain("Collaborator note @sam");

      sc.stop();
      keeper.close();
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
      (globalThis as Record<string, unknown>).window = prevWin;
      (globalThis as Record<string, unknown>).location = prevLoc;
    }
  });
});
