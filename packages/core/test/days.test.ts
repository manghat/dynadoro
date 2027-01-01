// What each day holds, what's due and whether it fits: web/dates/core.js on real pages, read by the real parser.
import { describe, expect, it } from "vitest";
import { Days, createCore, migrate, type Core, type Typed } from "../src/index";
import { loadOracle } from "./oracle";

const NOW = Date.UTC(2027, 0, 4, 9); // a Monday
const page = (id: string, kind: "plan" | "project", name: string, text: string, more = {}) => ({ id, kind, name, text, progress: {}, took: {}, folded: {}, zoom: null, created: 0, dir: "", file: null, meta: [] as string[], ...more });
const open = (docs: ReturnType<typeof page>[], settings = {}) => createCore({ v: 4, current: docs[0]!.id, docs, settings, run: null, wins: { day: "", n: 0 } }, { now: () => NOW, timeZone: "UTC" });
const named = (c: Core, name: string) => { c.dates.index(); const all = (c.dates.all as () => { id: string; name: string }[])(); const x = all.find((y) => y.name === name); if (!x) throw new Error(`no ${name}`); return c.dates.X(x.id)!; };
const T = Days.day("2027-01-04"), D = (iso: string) => Days.day(iso);
const read = (q: string, today = T) => Days.readDate(q, today);
const on = (q: string, today = T) => { const r = read(q, today); return r && r.d != null ? Days.iso(r.d) : null; };

describe("reading a date", () => {
  it("knows days, months, distances and the usual words", () => {
    expect(["today", "tom", "wed", "mon", "next week", "next tue", "15", "20 jan", "jan 20", "3 dec", "1/2", "in 3 days", "+4", "2w", "eom", "2027-03-04", "weekend"].map((q) => on(q)))
      .toEqual(["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-11", "2027-01-11", "2027-01-12", "2027-01-15", "2027-01-20", "2027-01-20", "2027-12-03", "2027-02-01", "2027-01-07", "2027-01-08", "2027-01-18", "2027-01-31", "2027-03-04", "2027-01-09"]);
  });
  it("crosses the end of a month and a year", () => {
    expect(on("1", D("2027-12-31"))).toBe("2028-01-01"); expect(on("30", D("2027-01-31"))).toBe("2027-03-30"); expect(on("31", D("2027-12-31"))).toBe("2027-12-31");
    expect(on("29 feb")).toBe("2028-02-29"); expect(on("3 jan")).toBe("2028-01-03");
  });
  it("tells a deadline from a day, with a time or a repeat", () => {
    expect(read("by 15 jan")).toMatchObject({ kind: "by", d: D("2027-01-15") }); expect(read("!15 jan")).toMatchObject({ kind: "by" });
    expect(read("fri 2pm")).toMatchObject({ d: D("2027-01-08"), time: "14:00" }); expect(read("by 3pm")).toBeNull();
    expect(["every fri", "every mon", "every other week", "every month", "every 31st", "every day"].map((q) => (read(q) as Typed).every)).toEqual(["fri", "mon", "2 weeks", "4th", "31st", "day"]);
  });
  it("isn't fooled by ordinary writing", () => { for (const q of ["wow", "important thing", "2027-02-30", "99", "!!"]) { const r = read(q); expect(r && r.d != null ? q : null).toBeNull(); } });
});

describe("repeating", () => {
  it("comes round on the right day, short months and leap years too", () => {
    const next = (e: string, from: string) => Days.iso(Days.nextEvery(e, D(from)));
    expect([next("31st", "2027-01-31"), next("31st", "2027-02-28"), next("month", "2027-12-15"), next("weekday", "2027-01-08"), next("29th", "2028-01-29"), next("3 months", "2027-11-30"), next("1st", "2027-12-31")])
      .toEqual(["2027-02-28", "2027-03-31", "2028-01-15", "2027-01-11", "2028-02-29", "2028-02-29", "2028-01-01"]);
  });
  it("goes to its next day when it's checked off, and back to today when it isn't", () => {
    const c = open([page("h", "project", "Home", "Review - 1 !2027-01-01 !every fri\nRent - 15m !by 2027-02-01")]);
    c.dispatch({ do: "check", docId: "h", lines: [0] }); expect(c.doc("h")!.text.split("\n")[0]).toBe("✓ Review - 1 !2027-01-08 !every fri");
    expect(c.dates.comeRound()).toEqual([]);
    c.dispatch({ do: "check", docId: "h", lines: [0] }); expect(c.doc("h")!.text.split("\n")[0]).toBe("Review - 1 !2027-01-04 !every fri");
  });
  it("is fresh again when its day comes: checks off, its steps' too, and its logged time", () => {
    const c = open([page("h", "project", "Home", "✓ Review !2027-01-04 !every mon\n  ✓ Inbox - 1\n- [x] Water - 1 !2027-01-03 !every day\n✓ Other - 1", { progress: { "review › inbox": 1, water: 1, other: 1 } })]);
    c.dates.index(); const due = c.dates.comeRound(); c.dispatch({ do: "comeRound", pages: due.map((e) => ({ docId: e.doc.id, text: e.text, keys: e.keys })) });
    expect(c.doc("h")!.text).toBe("Review !2027-01-04 !every mon\n  Inbox - 1\n- [ ] Water - 1 !2027-01-03 !every day\n✓ Other - 1");
    expect(c.doc("h")!.progress).toEqual({ other: 1 });
  });
});

describe("room", () => {
  it("counts what's left, and a step planned for today only once", () => {
    const c = open([page("t", "plan", "Today", "[[Site › Copy]] - 2p\nEmail - 50"), page("s", "project", "Site", "Copy - 3 !2027-01-04\nPrice - 2 !2027-01-05\n✓ Old - 4 !2027-01-05\nSoup - 2", { progress: { price: 1 } })]);
    c.dates.index(); expect([c.dates.load(T), c.dates.load(T + 1), c.dates.cap(T), c.dates.cap(D("2027-01-09"))]).toEqual([4, 1, 5, 0]);
    expect(c.dates.soon(2)).toBe(T + 1); expect(c.dates.soon(9)).toBe(T + 2);
  });
  it("follows your own days off and a day set apart", () => {
    const c = open([page("s", "project", "Site", "Copy - 2")], { dayRoom: 3, daysOff: [1], roomOn: { "2027-01-05": 0 } });
    c.dates.index(); expect([0, 1, 2, 5].map((n) => c.dates.cap(T + n))).toEqual([0, 0, 3, 3]);
  });
  it("leaves a line for a later day out of today's run", () => {
    const c = open([page("t", "plan", "Today", "Now - 20\nLater - 30 !2027-01-06\nThis - 10 !2027-01-04")]);
    expect(c.summary(c.doc("t")!).sub).not.toContain("1h");
    c.dispatch({ do: "start", docId: "t" }); expect(c.run()!.title).toBe("Now"); c.dates.index(); expect(c.dates.load(T + 2)).toBeCloseTo(30 / 25);
  });
});

describe("deadlines", () => {
  const site = () => open([page("t", "plan", "Today", ""), page("s", "project", "Site", "Launch !by 2027-01-08\n  Copy - 4\n  Build - 8\nLater - 3"), page("n", "project", "Deck", "Draft - 6\nPolish - 2", { meta: ["due: 2027-01-07"] })]);
  it("say whether the work fits, counting everything else due by then", () => {
    const c = site(); c.dates.index(); // Mon to Fri holds 25; 12 for the launch, 8 for the deck
    const f = (c.dates.fits as (x: unknown) => { spare: number; need: number; others: number })(named(c, "Launch"));
    expect(f).toMatchObject({ need: 12, others: 8, spare: 5 });
    expect(c.dates.answer("fits", c.doc("s")!, 1)).toBe("yes, 5p to spare by Fri");
    c.dispatch({ do: "text", docId: "s", text: c.doc("s")!.text.replace("Build - 8", "Build - 16") });
    expect(c.dates.verdict(named(c, "Launch"))).toMatchObject({ tone: "warn", text: "3p too much by Fri", lay: true });
  });
  it("lay a branch out before its deadline, in order, without moving anything until it's kept", () => {
    const c = site(), E = c.dates as unknown as { layOut(id: string, pace: string): { map: Map<string, number>; no: string[] }; drop(): void }, was = c.doc("n")!.text;
    c.dates.index(); for (const pace of ["soon", "steady", "late"]) {
      const p = E.layOut("n", pace), ds = [...p.map.values()]; expect(p.no.length + ds.length).toBe(2); expect(ds.every((d) => d >= T && d <= D("2027-01-07"))).toBe(true); expect([...ds].sort((a, b) => a - b)).toEqual(ds);
    }
    E.drop(); expect(c.doc("n")!.text).toBe(was);
  });
  it("offer what came due, and what has to start now", () => {
    const c = open([page("t", "plan", "Today", "[[Site › Taken]] - 1p"), page("s", "project", "Site", "Missed - 1 !2027-01-01\nNow - 1 !2027-01-04\nTaken - 1 !2027-01-04\nNext - 1 !2027-01-05\nBig !by 2027-01-04\n  First - 4\n✓ Gone - 1 !2027-01-01")]);
    c.dates.index(); expect(c.dates.arrivals().map((a) => [a.x.name, a.why])).toEqual([["Missed", "since"], ["Now", "today"], ["First", "start"]]);
  });
});

describe("changing dates", () => {
  it("writes the line, keeps everything else, and a whole project's in its details", () => {
    const c = open([page("s", "project", "Site", "  Copy #x - 2 !by 2027-02-01  \nRun - 1", { meta: ["mood: ok"] })]); c.dates.index();
    const x = named(c, "Copy"); expect(c.dates.rewrite([{ id: x.id, set: { when: T + 1, time: "14:00" } }, { id: "s", set: { by: T + 30 } }]).map((e) => [e.text, e.meta]))
      .toEqual([["  Copy #x - 2 !2027-01-05 !14:00 !by 2027-02-01\nRun - 1", ["mood: ok", "due: 2027-02-03"]]]);
    expect(c.dates.rewrite([{ id: x.id, set: { by: null } }])[0]!.text).toBe("  Copy #x - 2\nRun - 1");
  });
});

describe("the Tomorrow list", () => {
  const lists = (docs: ReturnType<typeof page>[], planFor: unknown) => { const s = { v: 4, current: docs[0]!.id, docs, settings: { planFor }, run: null }; const mine = (createCore(s, { now: () => NOW, timeZone: "UTC" }).state.settings.planFor as { name: string }[]).map((x) => x.name); const o = loadOracle(s, NOW); const theirs = o.T.state().settings.planFor.map((x: { name: string }) => x.name); o.close(); expect(mine).toEqual(theirs); return mine; };
  const old = [{ name: "Today", id: "t" }, { name: "Tomorrow", id: "m" }, { name: "Someday" }];
  it("goes when it's empty, and stays while something is written on it", () => {
    expect(lists([page("t", "plan", "Today", "")], [{ name: "Today" }, { name: "Tomorrow" }, { name: "Someday" }])).toEqual(["Today", "Someday"]);
    expect(lists([page("t", "plan", "Today", ""), page("m", "plan", "Tomorrow", " \n")], old)).toEqual(["Today", "Someday"]);
    expect(lists([page("t", "plan", "Today", ""), page("m", "plan", "Tomorrow", "Call Sam - 10")], old)).toEqual(["Today", "Tomorrow", "Someday"]);
  });
});

describe("a fresh day", () => {
  it("clears what's done and steps with a day of their own, and keeps the rest", () => {
    const c = open([page("t", "plan", "Today", "✓ Email - 20\n[[Site › Copy]] - 2p\n[[Site › Price]] - 1p\nMorning\n  ✓ Walk - 10\nLunch - 45\n✓ Review - 10 !2027-01-04 !every mon\n? finish"), page("s", "project", "Site", "Copy - 3 !2027-01-04\nPrice - 2")]);
    expect(c.todayPlan()!.id).toBe("t"); expect(c.freshText(c.doc("t")!)).toBe("[[Site › Price]] - 1p\nLunch - 45\n✓ Review - 10 !2027-01-04 !every mon\n? finish");
    expect(c.freshText({ ...c.doc("t")!, text: "Lunch - 45" })).toBeNull();
  });
});
describe("a date being typed", () => {
  it("leaves the line counting as it was", () => {
    // Without a size the words are part of the name until they're a date; the draft keeps them out of it meanwhile.
    const c = open([page("s", "project", "Site", "Copy !f\n  Hero - 3")]), d = c.doc("s")!;
    c.draftDates({ ...d, text: "Copy\n  Hero - 3" }); c.dates.index(); expect(c.dates.at("s", 0)?.name).toBe("Copy");
    c.draftDates(null); c.dates.index(); expect(c.dates.at("s", 0)?.name).toBe("Copy !f");
  });
});
it("a date half typed after a size leaves the size, the name and the timer alone", () => {
  let now = Date.UTC(2027, 0, 4, 9);
  for (const kind of ["plan", "project"] as const) for (const half of ["!", "!we", "!by 8", "!wensday", "!!", "!we !by 2027-01-20"]) {
    const state = () => ({ v: 4, current: "a", docs: [{ id: "a", kind, name: "Today", text: "Copy - 20\nBuild - 30", progress: {} }], settings: { planForDates: true } });
    const core = createCore(migrate(state()), { now: () => now }), o = loadOracle(state(), now), text = `Copy - 20 ${half}\nBuild - 30`; core.dispatch({ do: "start", docId: "a" });
    core.dispatch({ do: "text", docId: "a", text }); now += 5000; core.tick(); expect(core.run()?.title, half).toBe("Copy");
    const mine = core.lines(core.doc("a")!)[0]!, theirs = o.T.parseLines(text, kind)[0]; expect([mine.type, mine.key]).toEqual(["task", "copy"]); expect([theirs.type, theirs.key, theirs.mins, theirs.count]).toEqual([mine.type, mine.key, mine.mins, mine.count]);
    expect(o.strip(o.T.hlLine(text.split("\n")[0], kind)).replace(/ /g, "")).toContain("20"); o.close();
  }
});
