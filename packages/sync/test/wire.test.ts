// A write that landed while its answer was lost, against the real server.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createWire, Sync, type SyncHost, type Wire } from "../src/index";
import { startServer, type TestServer } from "./server";

let server: TestServer;

type Page = { kind: string; name: string; text: string };
function device(pages: Record<string, Page>, wired = true) {
  const d = { docs: pages, lose: false as boolean | string, down: "", wire: null as Wire | null, hang: "", letGo: () => {}, ready: 0, disk: { state: null as string | null, sent: null as string | null, changed() {}, flush: async () => {} } };
  const held: (() => void)[] = []; d.letGo = () => held.splice(0).forEach((f) => f());
  const net = (async (u: string, o: RequestInit) => { if (d.hang && u.includes(d.hang)) await new Promise<void>((ok) => held.push(ok)); if (d.down && u.includes(d.down)) throw new TypeError("no connection"); const r = await fetch(u, o); if (o.method === "PUT" && (d.lose === true || (d.lose && u.includes(d.lose)))) throw new TypeError("connection lost"); return r; }) as typeof fetch;
  const host: SyncHost = {
    pages: () => structuredClone(d.docs) as never, order: () => Object.keys(d.docs), extras: () => ({ settings: {}, wins: { day: "", n: 0 }, pomoStreak: 0, run: null }),
    apply: (v) => { d.docs = structuredClone(v.pages) as never; }, page: (id) => (d.docs[id] ? { ...d.docs[id] } : null), applyPage: (id, p) => { Object.assign(d.docs[id]!, p); },
    addPage: (p) => { d.docs.got = p as never; return "got"; }, untouched: () => false, busy: () => false, backup() {}, changed() {}, note() {},
  };
  // A new client each time: what a killed tab comes back with is only what's on disk.
  const start = () => {
    const wire = createWire({ disk: d.disk, fetch: net, allowed: () => true, ready: () => { d.ready++; } }); d.wire = wire;
    const client = Sync.createSync({ host, server: server.url, storage: wire.storage, fetch: wired ? wire.fetch : net });
    return { client, async round() { if (wired && (await wire.settle())) client.reload(); await client.sync(); } };
  };
  return Object.assign(d, { start });
}
async function signIn(c: ReturnType<ReturnType<typeof device>["start"]>["client"]) {
  let at = await c.signInUrl("web");
  for (let i = 0; i < 3 && !at.includes("#auth="); i++) at = (await fetch(at, { redirect: "manual" })).headers.get("location")!;
  await c.redeem(at.split("#auth=")[1]!);
}
const text = (t: string): Page => ({ kind: "plan", name: "Today", text: t });

describe.each([["files", false], ["redis", true]] as const)("on %s", (_name, redis) => {
beforeAll(async () => { server = await startServer({ redis }); });
afterAll(() => server.close());

const LANDED: [string, string, string, string][] = [
  ["more typed on the line", "Write - 20\nEmail", "Write - 20\nEmail the whole team about it", "Write - 20\nEmail the whole team about it"], // the client joins these by itself
  ["the line deleted", "Write - 20\nEmail", "Write - 20", "Write - 20\nEmail"],
  ["its number changed", "Write - 20\nEmail - 10", "Write - 20\nEmail - 25", "Write - 20\nEmail - 25\nEmail - 10"],
];
for (const [what, landed, now, alone] of LANDED) for (const wired of [false, true]) test(`account: a write landed, its answer didn't, then ${what}${wired ? "" : " (the shipped client alone)"}`, async () => {
  server.who.sub = `lost-${what}-${wired}`;
  const a = device({ p: text("Write - 20") }, wired), first = a.start(); await signIn(first.client);
  a.docs.p!.text = landed; a.lose = true; await first.round(); a.lose = false; a.docs.p!.text = now;
  await a.start().round(); expect(a.docs.p!.text).toBe(wired ? now : alone);
});
test("live link: the same", async () => {
  const a = device({ p: text("Write - 20") }), first = a.start(), code = (await first.client.share("p")).split("#p=")[1]!;
  a.docs.p!.text += "\nEmail"; a.lose = true; await first.round(); a.lose = false;
  a.docs.p!.text = "Write - 20\nEmail the whole team about it";
  await a.start().round();
  const b = device({}); await b.start().client.join(code);
  expect(b.docs.got!.text).toBe("Write - 20\nEmail the whole team about it"); expect(a.docs.p!.text).toBe(b.docs.got!.text);
});
test("a noted write someone else has built on, or that never landed, changes nothing", async () => {
  server.who.sub = "built-on";
  const a = device({ p: text("one") }), first = a.start(); await signIn(first.client);
  const b = device({}), bc = b.start(); await signIn(bc.client); await bc.client.enterKey(first.client.recoveryKey());
  a.docs.p!.text = "one\ntwo"; a.lose = true; await first.round(); a.lose = false;
  await bc.round(); b.docs.p!.text += "\nfrom b"; await bc.round();
  const again = a.start(); await again.round();
  expect(a.docs.p!.text).toBe("one\ntwo\nfrom b"); expect(a.disk.sent).toBeNull();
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
  expect(a.disk.sent).toContain(lost); expect(a.disk.sent).not.toContain(lost === "/api/vault" ? "/api/rooms/" : "/api/vault");
  add(a, "p", "Email the whole team about it"); add(a, "q", "Call the bank about the card");
  const again = a.start(); await again.round(); await again.round();
  const p = "Write - 20\nEmail the whole team about it", q = "Plan - 20\nCall the bank about the card";
  expect({ p: a.docs.p!.text, q: a.docs.q!.text }).toEqual({ p, q }); expect(a.disk.sent).toBeNull(); expect(await elsewhere(code, key)).toEqual({ p, q, link: p });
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
  expect(a.disk.sent).toContain(down); expect(again.client.status().error).toBe("offline");
  if (up === "q") { const b = device({}), bc = b.start(); await signIn(bc.client); await bc.client.enterKey(key); expect(b.docs.q!.text).toContain("One and more"); }
  else { const c = device({}); await c.start().client.join(code); expect(c.docs.got!.text).toContain("One and more"); }
  a.down = ""; await again.round(); await again.round(); const all = await elsewhere(code, key);
  expect(all[dead].split("\n").slice(1)).toEqual(["Email the whole team about it"]); expect(all[up].split("\n").slice(1)).toEqual(["One and more"]); expect(all.link).toBe(all.p); expect(a.disk.sent).toBeNull();
});
test("an address that couldn't be settled isn't read or written in that round, even if it's back a moment later", async () => {
  const { a, first } = await both("back"); add(a, "q", "Call"); a.lose = "/api/vault"; await first.round(); a.lose = false;
  add(a, "q", "Call the bank about the card"); const again = a.start();
  a.down = "/api/vault"; await a.wire!.settle(); a.down = ""; await again.client.sync();
  expect(a.docs.q!.text).toBe("Plan - 20\nCall the bank about the card"); await again.round(); expect(a.docs.q!.text).toBe("Plan - 20\nCall the bank about the card"); expect(a.disk.sent).toBeNull();
});
test("a note in the old single form still counts", async () => {
  const { a, first } = await both("old-note"); add(a, "q", "Call"); a.lose = "/api/vault"; await first.round(); a.lose = false;
  const n = JSON.parse(a.disk.sent!) as Record<string, string>, [url, data] = n.url ? [n.url, n.data] : Object.entries(n)[0]!; a.disk.sent = JSON.stringify({ url, data });
  add(a, "q", "Call the bank about the card"); await a.start().round(); expect(a.docs.q!.text).toBe("Plan - 20\nCall the bank about the card"); expect(a.disk.sent).toBeNull();
});
test("a note from before signing out doesn't stop someone unlocking", async () => {
  const { a, first, key } = await both("unlock"); add(a, "q", "Call"); a.lose = "/api/vault"; await first.round(); a.lose = false;
  const st = JSON.parse(a.disk.state!); st.account.key = null; a.disk.state = JSON.stringify(st);
  expect(await a.start().client.enterKey(key)).toBe(true);
});
for (const hang of ["/api/rooms/", "/api/vault"]) test(`${hang} hangs after an unanswered write: the other's words go out without waiting for it, and its answer is used when it comes`, async () => {
  const { a, first, code, key } = await both(`hang-${hang}`), dead = hang === "/api/vault" ? "q" : "p", up = dead === "p" ? "q" : "p";
  add(a, dead, "Email"); a.lose = hang; await first.round(); a.lose = false; add(a, dead, "Call Sam instead"); add(a, up, "One");
  a.hang = hang; const again = a.start(); let t = Date.now(); await again.round(); expect(Date.now() - t).toBeLessThan(1600); // one second, once
  add(a, up, "One and more"); t = Date.now(); await again.round(); expect(Date.now() - t).toBeLessThan(500);
  if (up === "q") { const b = device({}), bc = b.start(); await signIn(bc.client); await bc.client.enterKey(key); expect(b.docs.q!.text).toContain("One and more"); }
  else { const c = device({}); await c.start().client.join(code); expect(c.docs.got!.text).toContain("One and more"); }
  a.hang = ""; a.letGo(); await expect.poll(() => a.ready).toBe(1); await again.round(); await again.round();
  expect(a.docs[dead]!.text.split("\n").slice(1)).toEqual(["Call Sam instead"]); expect(a.disk.sent).toBeNull();
  const all = await elsewhere(code, key); expect(all[dead].split("\n").slice(1)).toEqual(["Call Sam instead"]); expect(all.link).toBe(all.p);
});
});
