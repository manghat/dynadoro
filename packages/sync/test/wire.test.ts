// A write that landed while its answer was lost, against the real server.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createWire, Sync, type SyncHost } from "../src/index";
import { startServer, type TestServer } from "./server";

let server: TestServer;

type Page = { kind: string; name: string; text: string };
/** Which writes lose their answer: all, or those to addresses with this in them. "cut" loses it half way through the body. */
type Lose = boolean | string;
function device(pages: Record<string, Page>, flushes = true) {
  const d = {
    docs: pages, lose: false as Lose, cut: false, down: "", hang: "", letGo: () => {},
    /** The next write lands and this tab never hears of anything again. */ kill: null as (() => void) | null,
    state: null as string | null, disk: { state: null as string | null, docs: structuredClone(pages) },
  };
  const save = () => { d.disk = { state: d.state, docs: structuredClone(d.docs) }; };
  const held: (() => void)[] = []; d.letGo = () => held.splice(0).forEach((f) => f());
  const net = (async (u: string, o: RequestInit) => {
    if (d.hang && u.includes(d.hang)) await new Promise<void>((ok) => held.push(ok));
    if (d.down && u.includes(d.down)) throw new TypeError("no connection");
    const r = await fetch(u, o); if (o.method !== "PUT") return r;
    if (d.kill) { d.kill(); d.kill = null; return new Promise(() => {}); }
    if (d.lose !== true && !(d.lose && u.includes(d.lose))) return r;
    if (!d.cut) throw new TypeError("connection lost");
    return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("{")); c.error(new TypeError("connection lost")); } }), { status: r.status });
  }) as typeof fetch;
  const host: SyncHost = {
    pages: () => structuredClone(d.docs) as never, order: () => Object.keys(d.docs), extras: () => ({ settings: {}, wins: { day: "", n: 0 }, pomoStreak: 0, run: null }),
    apply: (v) => { d.docs = structuredClone(v.pages) as never; }, page: (id) => (d.docs[id] ? { ...d.docs[id] } : null), applyPage: (id, p) => { Object.assign(d.docs[id]!, p); },
    addPage: (p) => { d.docs.got = p as never; return "got"; }, branch: () => null, title: () => "", untouched: () => false, busy: () => false, backup() {}, changed() {}, note() {},
  };
  /** A new tab. After one that closed in peace everything is saved; after a killed one there's only what it had flushed. */
  const start = (killed = false) => {
    if (killed) { d.state = d.disk.state; d.docs = structuredClone(d.disk.docs); } else save();
    const client = Sync.createSync({ host, server: server.url, storage: { get: () => d.state, set: (s) => { d.state = s; } }, fetch: createWire({ fetch: net, allowed: () => true, flush: async () => { if (flushes) save(); } }) });
    return { client, round: () => client.sync() };
  };
  return Object.assign(d, { start });
}
const noted = (d: ReturnType<typeof device>) => Object.keys((JSON.parse(d.state!) as { sent: object }).sent).length;
async function signIn(c: ReturnType<ReturnType<typeof device>["start"]>["client"]) {
  let at = await c.signInUrl("web");
  for (let i = 0; i < 3 && !at.includes("#auth="); i++) at = (await fetch(at, { redirect: "manual" })).headers.get("location")!;
  await c.redeem(at.split("#auth=")[1]!);
}
const text = (t: string): Page => ({ kind: "plan", name: "Today", text: t });

describe.each([["files", false], ["redis", true]] as const)("on %s", (_name, redis) => {
// A new server for each: signing in has a limit per minute.
beforeEach(async () => { server = await startServer({ redis }); });
afterEach(() => server.close());

// What was there, what landed without its answer, and what it was changed to since.
const LANDED: [string, string, string, string][] = [
  ["the line deleted", "Write - 20", "Write - 20\nEmail", "Write - 20"],
  ["the line shortened", "Write - 20", "Write - 20\nEmail the whole team about it", "Write - 20\nEmail"],
  ["its number changed", "Write - 20", "Write - 20\nEmail - 10", "Write - 20\nEmail - 25"],
  ["the line reworded", "Write - 20", "Write - 20\nEmail - 10", "Write - 20\nCall Sam - 10"],
  ["a typo fixed at its start", "Write - 20", "Write - 20\nRmail - 10", "Write - 20\nEmail - 10"],
  ["an older line reworded twice", "Write - 20\nRead - 5", "Write - 20\nSkim notes - 5", "Write - 20\nStudy maps - 5"],
  ["more typed on the line", "Write - 20", "Write - 20\nEmail", "Write - 20\nEmail the whole team about it"],
];
/** "p" agreed on, by an account or a live link, and what someone else there ends up with. */
async function agreed(via: string, sub: string, text0: string, flushes = true) {
  server.who.sub = sub;
  const a = device({ p: text(text0) }, flushes), first = a.start(); let code = "";
  if (via === "account") await signIn(first.client); else code = (await first.client.share("p")).split("#p=")[1]!;
  return { a, first, async theirs() {
    const b = device({}), bc = b.start(); if (code) { await bc.client.join(code); return b.docs.got!.text; }
    await signIn(bc.client); await bc.client.enterKey(first.client.recoveryKey()); return b.docs.p!.text;
  } };
}
for (const via of ["account", "live link"]) for (const [what, was, landed, now] of LANDED) for (const cut of [false, true]) test(`${via}: a write landed, its answer ${cut ? "was cut off half way" : "didn't come"}, then ${what}`, async () => {
  const { a, first, theirs } = await agreed(via, `lost-${what}-${cut}`, was);
  a.docs.p!.text = landed; a.lose = true; a.cut = cut; await first.round(); expect(first.client.status().error).toBe("offline"); a.lose = false; a.docs.p!.text = now;
  const again = a.start(); await again.round(); await again.round(); expect(a.docs.p!.text).toBe(now); expect(await theirs()).toBe(now); expect(noted(a)).toBe(0);
});
/** The tab is gone the moment its write has left. A new one opens from disk, and someone types before its first round. */
async function killed(via: string, sub: string, [, was, landed, now]: [string, string, string, string], flushes: boolean) {
  const { a, first, theirs } = await agreed(via, sub, was, flushes); a.start();
  a.docs.p!.text = landed; await new Promise<void>((ok) => { a.kill = ok; void first.round(); });
  const again = a.start(true), kept = a.docs.p!.text; a.docs.p!.text = now;
  await again.round(); await again.round(); return { kept, here: a.docs.p!.text, there: await theirs() };
}
for (const via of ["account", "live link"]) {
  for (const edit of LANDED) test(`${via}: the tab is killed as its write leaves; in the next one, ${edit[0]} before the first round`, async () => {
    expect(await killed(via, `killed-${edit[0]}`, edit, true)).toEqual({ kept: edit[2], here: edit[3], there: edit[3] });
  });
  test(`${via}: without saving first, a killed tab's words come back beside the newer ones`, async () => {
    expect((await killed(via, "killed-unsaved", LANDED[2]!, false)).here).not.toBe(LANDED[2]![3]);
  });
}
test("a noted write someone else has built on, or that never landed, changes nothing", async () => {
  server.who.sub = "built-on";
  const a = device({ p: text("one") }), first = a.start(); await signIn(first.client);
  const b = device({}), bc = b.start(); await signIn(bc.client); await bc.client.enterKey(first.client.recoveryKey());
  a.docs.p!.text = "one\ntwo"; a.lose = true; await first.round(); a.lose = false;
  await bc.round(); b.docs.p!.text += "\nfrom b"; await bc.round();
  const again = a.start(); await again.round();
  expect(a.docs.p!.text).toBe("one\ntwo\nfrom b"); expect(noted(a)).toBe(0);
});
/** Signed in, with "p" on a live link and "q" only in the account; both agreed on. */
async function both(sub: string) {
  server.who.sub = sub;
  const a = device({ p: text("Write - 20"), q: { ...text("Plan - 20"), name: "Other" } }), first = a.start(); await signIn(first.client);
  const code = (await first.client.share("p")).split("#p=")[1]!; await first.round();
  return { a, first, code, key: first.client.recoveryKey() };
}
const add = (d: ReturnType<typeof device>, id: string, line: string) => { d.docs[id]!.text = `${d.docs[id]!.text.split("\n")[0]}\n${line}`; };
/** What another device on the account, and someone with only the link, end up with. */
async function elsewhere(code: string, key: string) {
  const b = device({}), bc = b.start(); await signIn(bc.client); await bc.client.enterKey(key); await bc.round();
  const c = device({}); await c.start().client.join(code); return { p: b.docs.p!.text, q: b.docs.q!.text, link: c.docs.got!.text };
}
for (const lost of ["/api/vault", "/api/rooms/"]) test(`one round writes the link and the account, and only the answer from ${lost} is lost`, async () => {
  const { a, first, code, key } = await both(`mixed-${lost}`);
  add(a, "p", "Email"); add(a, "q", "Call"); a.lose = lost; await first.round(); a.lose = false;
  expect(noted(a)).toBe(1);
  add(a, "p", "Email the whole team about it"); add(a, "q", "Call the bank about the card");
  const again = a.start(); await again.round(); await again.round();
  const p = "Write - 20\nEmail the whole team about it", q = "Plan - 20\nCall the bank about the card";
  expect({ p: a.docs.p!.text, q: a.docs.q!.text }).toEqual({ p, q }); expect(noted(a)).toBe(0); expect(await elsewhere(code, key)).toEqual({ p, q, link: p });
});
test("both answers lost: each is settled on its own", async () => {
  const { a, first, code, key } = await both("both-lost");
  add(a, "p", "Email"); add(a, "q", "Call"); a.lose = true; await first.round(); a.lose = false;
  add(a, "p", "Email the whole team about it"); add(a, "q", "Call the bank about the card");
  const again = a.start(); await again.round(); await again.round();
  expect(await elsewhere(code, key)).toEqual({ p: "Write - 20\nEmail the whole team about it", q: "Plan - 20\nCall the bank about the card", link: "Write - 20\nEmail the whole team about it" });
});
for (const down of ["/api/rooms/", "/api/vault"]) test(`${down} stays down with a write unanswered: the other keeps syncing, and it catches up later`, async () => {
  const { a, first, code, key } = await both(`down-${down}`), dead = down === "/api/vault" ? "q" : "p", up = dead === "p" ? "q" : "p";
  add(a, dead, "Email"); a.lose = down; await first.round(); a.lose = false; a.down = down;
  add(a, dead, "Email the whole team about it"); add(a, up, "One");
  const again = a.start(); await again.round(); add(a, up, "One and more"); await again.round();
  expect(noted(a)).toBe(1); expect(again.client.status().error).toBe("offline");
  if (up === "q") { const b = device({}), bc = b.start(); await signIn(bc.client); await bc.client.enterKey(key); expect(b.docs.q!.text).toContain("One and more"); }
  else { const c = device({}); await c.start().client.join(code); expect(c.docs.got!.text).toContain("One and more"); }
  a.down = ""; await again.round(); await again.round(); const all = await elsewhere(code, key);
  expect(all[dead].split("\n").slice(1)).toEqual(["Email the whole team about it"]); expect(all[up].split("\n").slice(1)).toEqual(["One and more"]); expect(all.link).toBe(all.p); expect(noted(a)).toBe(0);
});
test("a note from before signing out doesn't stop someone unlocking", async () => {
  const { a, first, key } = await both("unlock"); add(a, "q", "Call"); a.lose = "/api/vault"; await first.round(); a.lose = false;
  const st = JSON.parse(a.state!); st.account.key = null; a.state = JSON.stringify(st);
  expect(await a.start().client.enterKey(key)).toBe(true);
});
for (const hang of ["/api/rooms/", "/api/vault"]) test(`${hang} hangs after an unanswered write: once it answers, both are right`, async () => {
  const { a, first, code, key } = await both(`hang-${hang}`), dead = hang === "/api/vault" ? "q" : "p", up = dead === "p" ? "q" : "p";
  add(a, dead, "Email"); a.lose = hang; await first.round(); a.lose = false; add(a, dead, "Call Sam instead"); add(a, up, "One");
  a.hang = hang; const again = a.start(), going = again.round(); await new Promise((ok) => setTimeout(ok, 50));
  add(a, up, "One and more"); a.hang = ""; a.letGo(); await going; await again.round(); await again.round();
  const all = await elsewhere(code, key); expect(noted(a)).toBe(0);
  expect(all[dead].split("\n").slice(1)).toEqual(["Call Sam instead"]); expect(all[up].split("\n").slice(1)).toEqual(["One and more"]); expect(all.link).toBe(all.p);
});
});
