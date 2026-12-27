// A write that landed while its answer was lost, against the real server.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createWire, Sync, type SyncHost } from "../src/index";
import { startServer, type TestServer } from "./server";

let server: TestServer;

type Page = { kind: string; name: string; text: string };
function device(pages: Record<string, Page>, wired = true) {
  const d = { docs: pages, lose: false, disk: { state: null as string | null, sent: null as string | null, changed() {}, flush: async () => {} } };
  const net = (async (u: string, o: RequestInit) => { const r = await fetch(u, o); if (d.lose && o.method === "PUT") throw new TypeError("connection lost"); return r; }) as typeof fetch;
  const host: SyncHost = {
    pages: () => structuredClone(d.docs) as never, order: () => Object.keys(d.docs), extras: () => ({ settings: {}, wins: { day: "", n: 0 }, pomoStreak: 0, run: null }),
    apply: (v) => { d.docs = structuredClone(v.pages) as never; }, page: (id) => (d.docs[id] ? { ...d.docs[id] } : null), applyPage: (id, p) => { Object.assign(d.docs[id]!, p); },
    addPage: (p) => { d.docs.got = p as never; return "got"; }, untouched: () => false, busy: () => false, backup() {}, changed() {}, note() {},
  };
  // A new client each time: what a killed tab comes back with is only what's on disk.
  const start = () => {
    const wire = createWire({ disk: d.disk, fetch: net, allowed: () => true });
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

for (const wired of [false, true]) test(`account: an edit after a lost answer ${wired ? "is one line" : "(the shipped client alone: twice)"}`, async () => {
  server.who.sub = `lost-${wired}`;
  const a = device({ p: text("Write - 20") }, wired), first = a.start(); await signIn(first.client);
  a.docs.p!.text += "\nEmail"; a.lose = true; await first.round(); a.lose = false;
  a.docs.p!.text = "Write - 20\nEmail the whole team about it";
  await a.start().round();
  expect(a.docs.p!.text.split("\n")).toHaveLength(wired ? 2 : 3);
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
});
