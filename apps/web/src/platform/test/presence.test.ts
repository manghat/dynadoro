import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sync, type WsChannel } from "@dynadoro/sync";
import { colorFor, createPresence, resolvePeerLine } from "../presence";

describe("presence helpers and manager (Step 3)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("resolves peer lines across moves, brief text edits, and deletions", () => {
    const text = "Alpha - 10m\nBeta - 20m\nGamma - 15m";
    expect(resolvePeerLine(text, 1, "Beta - 20m")).toBe(1);
    // Line moved down by insertions above
    expect(resolvePeerLine("New top\n" + text, 1, "Beta - 20m")).toBe(2);
    // Line moved to top
    expect(resolvePeerLine("Beta - 20m\nAlpha - 10m\nGamma - 15m", 1, "Beta - 20m")).toBe(0);
    // Brief edit to estimate/tick on same line identity
    expect(resolvePeerLine("Alpha - 10m\n✓ Beta - 30m\nGamma - 15m", 1, "Beta - 20m")).toBe(1);
    // Deleted line returns -1 (no stale mark)
    expect(resolvePeerLine("Alpha - 10m\nGamma - 15m", 1, "Beta - 20m")).toBe(-1);
  });

  it("binds encrypted `here` frames with AAD = here|<roomId>", async () => {
    const rawKey = new Uint8Array(32).fill(7);
    const key = btoa(String.fromCharCode(...rawKey)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const payload = { personId: "p1234", name: "Sam", color: colorFor("p1234"), line: 2, words: "Beta - 20m" };
    const sealed = await Sync.sealHere(key, "room-A", payload);
    expect(await Sync.openHere(key, "room-A", sealed)).toEqual(payload);
    await expect(Sync.openHere(key, "room-B", sealed)).rejects.toThrow();
  });

  it("sends `here` only when peers > 1 and visible, throttled to <= 1/sec, and resends on newcomer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const rawKey = new Uint8Array(32).fill(9);
    const key = btoa(String.fromCharCode(...rawKey)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const sent: unknown[] = [];
    let hidden = false;
    const ch: WsChannel = {
      key: "rooms:https://edge.test:room1",
      connected: () => true,
      clientId: () => "c1",
      send(m) { sent.push(m); return true; },
      onMessage: () => () => {},
      onState: () => () => {},
      onClose: () => () => {},
      close() {},
    };
    const p = createPresence({
      isEnabled: () => true,
      isHidden: () => hidden,
      getLink: (id) => (id === "d1" ? { s: "https://edge.test", r: "room1", k: key } : null),
      getDocIdByRoom: (r) => (r === "room1" ? "d1" : null),
      getMyPersonId: () => "person_1",
      getMyName: () => "Sam",
      getChannel: () => ch,
    });

    // Alone (peers = 1): never sends
    p.onPeers("room1", 1);
    p.setLine("d1", 0, "Alpha");
    await vi.advanceTimersByTimeAsync(1500);
    expect(sent).toHaveLength(0);

    // Peer joins (peers = 2): sends once
    p.onPeers("room1", 2);
    await vi.waitFor(() => expect(sent).toHaveLength(1));

    // Rapid line changes within 1s: throttled to 1 trailing send after 1s
    p.setLine("d1", 1, "Beta");
    p.setLine("d1", 2, "Gamma");
    await vi.advanceTimersByTimeAsync(500);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(700);
    await vi.waitFor(() => expect(sent).toHaveLength(2));

    // Hidden tab: never sends
    hidden = true;
    p.setLine("d1", 3, "Delta");
    await vi.advanceTimersByTimeAsync(1500);
    expect(sent).toHaveLength(2);

    // Incoming `here` updates reactive peers view and `left` removes it
    hidden = false;
    const peerData = await Sync.sealHere(key, "room1", { personId: "person_2", name: "Alex", color: "#6366f1", line: 1, words: "Beta" });
    p.onHere("room1", "c2", peerData);
    await vi.waitFor(() => expect(p.view.get().d1).toHaveLength(1));
    expect(p.view.get().d1![0]!.name).toBe("Alex");

    p.onPeers("room1", 1, "c2");
    expect(p.view.get().d1).toBeUndefined();
    p.stop();
  });
});
