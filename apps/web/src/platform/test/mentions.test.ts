import { describe, expect, test, vi } from "vitest";
import type { Doc } from "@dynadoro/core";
import { baseHandle, createMentions, findNewMentions, resolveMentionPeople, type RosterEntry } from "../mentions";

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
