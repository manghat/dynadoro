import { describe, expect, test } from "vitest";
import { createCore, MENTION_RE, mentionsOf, migrate, stripMentions } from "../src/index";
import { loadOracle } from "./oracle";

const NOW = Date.UTC(2027, 0, 3, 9, 0, 0);

describe("@mentions parsing and tokens", () => {
  test("recognizes @mentions at start, after whitespace or '(', with unicode/digits/hyphens/underscores", () => {
    expect(mentionsOf("@sam review this")).toEqual(["sam"]);
    expect(mentionsOf("Review copy @sam and (@alex-2) with @josé_1")).toEqual(["sam", "alex-2", "josé_1"]);
    expect([...("@Sam".matchAll(MENTION_RE))].map((m) => m[2])).toEqual(["Sam"]);
  });

  test("ignores size separator 'Email @ 20' and email addresses", () => {
    expect(mentionsOf("Email @ 20")).toEqual([]);
    expect(mentionsOf("Email @ 2p")).toEqual([]);
    expect(mentionsOf("Reply to bob@example.com - 15m")).toEqual([]);
    expect(mentionsOf("Contact alice.smith@sub.domain.co.uk @ 10m")).toEqual([]);

    const core = createCore({ v: 4, current: "d", docs: [{ id: "d", kind: "plan", name: "Today", text: "Email @ 20\nReply to bob@example.com - 15m\nCheck spec @sam - 25m" }] }, { now: () => NOW });
    const doc = core.doc("d")!;
    const lines = core.lines(doc);
    expect(lines[0]).toMatchObject({ type: "task", mins: 20, title: "Email", key: "email" });
    expect(lines[1]).toMatchObject({ type: "task", mins: 15, key: "reply to bob@example.com" });
    expect(lines[2]).toMatchObject({ type: "task", mins: 25, title: "Check spec @sam", key: "check spec" });

    expect(core.tokens("Email @ 20", "plan", lines[0]).filter((t) => t.cls === "hl-mention")).toEqual([]);
    expect(core.tokens("Reply to bob@example.com - 15m", "plan", lines[1]).filter((t) => t.cls === "hl-mention")).toEqual([]);
    expect(core.tokens("Check spec @sam - 25m", "plan", lines[2]).filter((t) => t.cls === "hl-mention")).toEqual([
      { from: 11, to: 15, cls: "hl-mention", mention: "sam" },
    ]);
  });

  test("ignores mentions inside inline code, code blocks, URLs and links", () => {
    const text = [
      "Run `@sam` in terminal - 10m",
      "See https://example.com/@sam and [ask @sam](https://example.com)",
      "Open [[Notes @sam]]",
      "```",
      "const x = '@sam';",
      "```",
    ].join("\n");
    const core = createCore({ v: 4, current: "d", docs: [{ id: "d", kind: "plan", name: "Today", text }] }, { now: () => NOW });
    const doc = core.doc("d")!;
    const lines = core.lines(doc);
    for (const l of lines) {
      expect(core.tokens(l.raw, "plan", l).filter((t) => t.cls === "hl-mention"), l.raw).toEqual([]);
    }
  });

  test("matches web/app.js oracle for mention parsing, keys, and tokens", () => {
    const oracle = loadOracle(null, NOW);
    try {
      const text = "Launch @sam\n  Write copy @alex - 2p\n  Email @ 20\n  bob@example.com - 1p\n  Review (@sam-2) - 1p";
      const core = createCore({ v: 4, current: "p", docs: [{ id: "p", kind: "project", name: "P", text }] }, { now: () => NOW });
      const doc = core.doc("p")!;
      const L = core.lines(doc);
      const W = oracle.T.parseLines(text, "project");
      expect(L.map((l) => l.key)).toEqual(W.map((l: { key: string }) => l.key));
      expect(L[0]!.key).toBe("launch");
      expect(L[1]!.key).toBe("launch › write copy");
      expect(L[2]!.key).toBe("launch › email");
      expect(L[3]!.key).toBe("launch › bob@example.com");
      expect(L[4]!.key).toBe("launch › review");
      expect(oracle.T.hlLine("Write copy @alex - 2p", "project")).toContain('<span class="hl-mention" data-m="alex">@alex</span>');
      expect(oracle.T.hlLine("Email @ 20", "project")).not.toContain("hl-mention");
      expect(oracle.T.hlLine("bob@example.com - 1p", "project")).not.toContain("hl-mention");
    } finally {
      oracle.close();
    }
  });
});

describe("@mentions task keys and legacy progress migration", () => {
  test("adding or removing @mentions preserves logged pomodoros and folded state", () => {
    const core = createCore({
      v: 4,
      current: "p",
      docs: [{ id: "p", kind: "project", name: "Launch", text: "Write spec - 3p" }],
    }, { now: () => NOW });
    core.dispatch({ do: "logPomodoro", docId: "p", key: "write spec", index: 0 });
    core.dispatch({ do: "logPomodoro", docId: "p", key: "write spec", index: 1 });
    expect(core.doc("p")!.progress["write spec"]).toBe(2);

    core.dispatch({ do: "text", docId: "p", text: "Write spec @sam - 3p" });
    expect(core.lines(core.doc("p")!)[0]!.key).toBe("write spec");
    expect(core.doc("p")!.progress["write spec"]).toBe(2);

    core.dispatch({ do: "text", docId: "p", text: "Write spec (@sam @alex-2) - 3p" });
    expect(core.lines(core.doc("p")!)[0]!.key).toBe("write spec");
    expect(core.doc("p")!.progress["write spec"]).toBe(2);
  });

  test("migrates legacy @sam keys in progress, took, folded, zoom, and run on boot, migrate, and sync", () => {
    const legacy = {
      v: 4,
      current: "p",
      docs: [{
        id: "p",
        kind: "project",
        name: "Launch",
        text: "Phase one @sam\n  Write spec @sam - 3p",
        progress: { "phase one @sam › write spec @sam": 2 },
        took: { "phase one @sam › write spec @sam": { mins: 50, planned: 50 } },
        folded: { "phase one @sam": true },
        zoom: "phase one @sam",
      }],
      run: {
        docId: "p",
        kind: "project",
        phase: "paused",
        segStart: NOW,
        pausedAt: NOW,
        extra: 0,
        startedAt: NOW,
        taskKey: "phase one @sam › write spec @sam",
        lastKey: "phase one @sam › write spec @sam",
        scope: "phase one @sam",
      },
    };

    const migrated = migrate(legacy);
    expect(migrated.docs[0]!.progress).toEqual({ "phase one › write spec": 2 });
    expect(migrated.docs[0]!.took).toEqual({ "phase one › write spec": { mins: 50, planned: 50 } });
    expect(migrated.docs[0]!.folded).toEqual({ "phase one": true });
    expect(migrated.docs[0]!.zoom).toBe("phase one");
    expect(migrated.run?.taskKey).toBe("phase one › write spec");
    expect(migrated.run?.scope).toBe("phase one");

    // Syncing a higher legacy count from an older device merges via Math.max without losing pomodoros
    const core = createCore(legacy, { now: () => NOW });
    expect(core.doc("p")!.progress["phase one › write spec"]).toBe(2);
    core.replace((s) => {
      s.docs[0]!.progress["phase one @sam › write spec @sam"] = 3;
    }, "sync");
    expect(core.doc("p")!.progress).toEqual({ "phase one › write spec": 3 });

    // Direct rows() read also migrates an unmigrated doc object in place
    const rawDoc = { ...core.doc("p")!, progress: { "phase one @sam › write spec @sam": 1 } };
    core.rows(rawDoc);
    expect(rawDoc.progress).toEqual({ "phase one › write spec": 1 });
  });

  test("mention-only line keeps non-empty key and linkedStep still resolves with @mention", () => {
    expect(stripMentions("@sam")).toBe("");
    const core = createCore({
      v: 4,
      current: "plan",
      docs: [
        { id: "plan", kind: "plan", name: "Today", text: "[[Launch › Copy]] @sam - 2p\n@sam - 15m" },
        { id: "proj", kind: "project", name: "Launch", text: "Copy @alex - 2p" },
      ],
    }, { now: () => NOW });
    const planLines = core.lines(core.doc("plan")!);
    expect(planLines[1]!.key).toBe("@sam");
    expect(core.planned().has("proj\u0000copy")).toBe(true);
  });
});
