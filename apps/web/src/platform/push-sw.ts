/// <reference lib="webworker" />
// A push has arrived. If the app is open it has rung already, so this stays quiet, except where the browser takes
// pushes away from an app that shows nothing (Safari, and so every iPhone): there it's shown without a sound.
import { Merge, Sync } from "@dynadoro/sync";
import { openStore, type Store } from "@/state/store";
import { unseal, type Answer, type End, type PushRecord } from "./push-words";

interface Push { id: string; gen: string; data: string }
type Scope = Pick<ServiceWorkerGlobalScope, "clients" | "registration">;
const PAGE_MS = 1200, SERVER_MS = 2500, LATE = 60_000, TAG = "dynadoro-run";
/** Safari and everything on iPhone; Chrome and its family say AppleWebKit too. */
export const mustShow = (ua: string) => /AppleWebKit/.test(ua) && !/Chrome\/|Chromium\//.test(ua);

export async function onPush(sw: Scope, push: Push, o: { ua: string; store?: () => Promise<Store>; fetch?: typeof fetch; now?: () => number }): Promise<void> {
  const now = o.now ?? Date.now, ask = o.fetch ?? ((u, i) => fetch(u, i)), scope = sw.registration.scope;
  const store = await (o.store ?? openStore)().catch(() => null), rec = (await store?.get<PushRecord>("push").catch(() => undefined)) ?? null;
  // Without its key (site data was cleared, say) the words are gone, but it still rang.
  const end: End | null = rec ? await unseal(rec.key, push.data).catch(() => null) : null;
  const shown = await sw.registration.getNotifications({ tag: TAG }).catch(() => [] as Notification[]);
  if (shown.some((n) => (n.data as { id?: string } | null)?.id === push.id)) return; // the same push twice
  let said: Answer = end ? await fromPages(end.at) : null;
  if (!said && store && rec && (await takenOver().catch(() => false))) { said = "elsewhere"; await takeBack().catch(() => {}); }

  if (said && !mustShow(o.ua)) return;
  const late = end && now() - end.at > LATE ? `Ended at ${new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit" }).format(end.at)}. ` : "";
  const [title, body] = said === "elsewhere" || said === "changed" ? ["Dynadoro", "Your timer has changed since."] : end ? [end.title, late + end.body] : ["Time’s up", "Open Dynadoro to see what’s next."];
  await sw.registration.showNotification(title, { body, tag: TAG, renotify: !said, silent: !!said || !!end?.quiet, icon: `${scope}icons/icon-192.png`, badge: `${scope}icons/badge.png`, data: { go: "run", id: push.id } } as NotificationOptions);

  /** Ask every open page. One that's frozen doesn't answer, and then this rings. */
  async function fromPages(at: number): Promise<Answer> {
    const pages = (await sw.clients.matchAll({ type: "window", includeUncontrolled: true })).filter((c) => c.url.startsWith(scope));
    const answers = await Promise.all(pages.map((c) => new Promise<Answer>((ok) => {
      const { port1, port2 } = new MessageChannel(), done = (a: Answer) => { clearTimeout(t); port1.close(); ok(a); }, t = setTimeout(() => done(null), PAGE_MS);
      port1.onmessage = (e: MessageEvent<Answer>) => done(e.data); c.postMessage({ ends: at }, [port2]);
    })));
    return answers.find(Boolean) ?? null;
  }
  /** Has another of your devices moved the timer since this one was open? A web app would have replaced this push, but
   *  the Mac app doesn't know about pushes, so look at the account's own copy. No answer in time: ring. */
  async function takenOver(): Promise<boolean> {
    type Run = { v: unknown; by?: string | null };
    const st = JSON.parse((await store!.get<string>("sync")) ?? "{}") as { device?: string; ringer?: string | null; version?: number; base?: { run?: Run } | null; account?: { server: string; token: string; key: string | null } | null };
    const a = st.account; if (!a?.key || !st.base) return false;
    if (st.ringer && st.ringer !== st.device) return true;
    const r = await ask(`${a.server}/api/vault?v=${st.version ?? 0}`, { headers: { authorization: `Bearer ${a.token}` }, cache: "no-store", signal: AbortSignal.timeout(SERVER_MS) });
    const { data } = (r.ok ? await r.json() : {}) as { data?: string }; if (!data) return false;
    const run = ((await Sync.open(a.key, data)) as { run?: Run }).run;
    return !!run?.by && run.by !== st.device && !Merge.same(run.v, st.base.run?.v);
  }
  /** So the rest of this plan doesn't come either. */
  async function takeBack() {
    const p = rec!.posted; if (!p) return;
    await ask(`${p.server}/api/push`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ timer: p.timer, ends: [], only: push.gen }), signal: AbortSignal.timeout(SERVER_MS) });
  }
}

export async function onNotificationClick(
  sw: Scope,
  data: { go?: string; docId?: string; roomId?: string } | null | undefined,
): Promise<void> {
  const scope = new URL(sw.registration.scope).pathname;
  const open = (await sw.clients.matchAll({ type: "window", includeUncontrolled: true })).filter((c) =>
    new URL(c.url).pathname.startsWith(scope),
  );
  const c = open.find((x) => x.visibilityState === "visible") ?? open[0];
  if (data?.go === "page" && (data.docId || data.roomId)) {
    const payload = {
      go: "page" as const,
      ...(data.docId ? { docId: data.docId } : {}),
      ...(data.roomId ? { roomId: data.roomId } : {}),
    };
    if (!c) {
      const target = data.docId
        ? `${scope}#/p/${encodeURIComponent(data.docId)}`
        : `${scope}?room=${encodeURIComponent(data.roomId!)}`;
      await sw.clients.openWindow(target);
      return;
    }
    await c.focus();
    c.postMessage(payload);
    return;
  }
  if (!c) {
    await sw.clients.openWindow(`${scope}?run`);
    return;
  }
  await c.focus();
  c.postMessage("go-to-run");
}

export function listenForPush(sw: ServiceWorkerGlobalScope) {
  sw.addEventListener("push", (e) => {
    let p: Partial<Push> = {}; try { p = (e.data?.json() as Partial<Push>) ?? {}; } catch { /* shown all the same */ }
    e.waitUntil(onPush(sw, { id: String(p.id ?? ""), gen: String(p.gen ?? ""), data: String(p.data ?? "") }, { ua: navigator.userAgent }));
  });
}
