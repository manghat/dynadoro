// Which place the address means, and drawing it. Each place's code comes when it's first wanted; until it's here, what
// you were looking at stays. Going places, Back, and putting the scroll back are the shell's (shell.ts).
import { Button } from "@dynadoro/ui/components/button";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { later } from "./later";
import { searchOf, type Place } from "./places";
import { useShell } from "./shell";

interface Room { ready(): boolean; fetch(): Promise<boolean>; draw(p: Place): ReactNode }
function room<K extends Place["k"], P extends object>(load: () => Promise<ComponentType<P>>, props: (p: Extract<Place, { k: K }>) => P & { key?: string }, /** For what doesn't settle by itself: again when this changes. */ settle?: (p: Extract<Place, { k: K }>) => string): Room {
  const code = later<P>(load);
  return {
    ready: () => !!code.get(), fetch: code.fetch,
    draw(at) { const p = at as Extract<Place, { k: K }>, C = code.get() as ComponentType<object>, { key, ...rest } = props(p); return <><C key={key} {...rest} />{settle && <Settle by={settle(p)} />}</>; },
  };
}
/** After what it stands beside is on screen. */
function Settle({ by }: { by: string }) { const s = useShell(); useLayoutEffect(() => { s.settle(); }, [s, by]); return null; }

const ROOMS: Partial<Record<Place["k"], Room>> = {
  page: room<"page", { id: string; at?: string; tag?: string }>(() => import("./page").then((m) => m.PageView), (p) => ({ key: p.id, id: p.id, at: p.at, tag: p.tag })),
  ahead: room<"ahead", object>(() => import("./ahead").then((m) => m.AheadView), () => ({})),
  tag: room<"tag", { tag: string }>(() => import("./tag").then((m) => m.TagView), (p) => ({ tag: p.tag }), (p) => p.tag),
  search: room<"search", { q: string }>(() => import("./search").then((m) => m.SearchView), (p) => ({ q: p.q }), () => ""),
  settings: room<"settings", object>(() => import("./settings").then((m) => m.SettingsView as ComponentType<object>), (p) => ({ section: p.section }), () => ""),
  // It stays in the address (after the `#`, which no server sees), so a reload shows it again.
  view: room<"view", { code: string }>(() => import("./shared-view").then((m) => m.SharedView), (p) => ({ key: p.code, code: p.code }), (p) => p.code),
};

/** Runs once, and then the address is a page's. */
function Once({ run }: { run(): void }) { const did = useRef(false); useEffect(() => { if (did.current) return; did.current = true; run(); }); return null; }
/** Addresses that do something, for the installed app's shortcuts and text shared into it. Any other goes to your page. */
function Errand({ path, search }: { path: string; search: string }) {
  const s = useShell();
  return <Once key={path + search} run={() => {
    if (path === "/new") { 
      const q = searchOf(search), plan = q.kind !== "project";
      // A plan is asked about first, as anywhere else.
      if (plan && !q.name && !q.text) { s.openPage(s.core.state.current, { replace: true }); return s.ui.set({ newPlan: true }); }
      return s.newPage(plan ? "plan" : "project", q.name?.slice(0, 60) || undefined, q.text || undefined, true, { list: plan });
    }
    if (path === "/start") { // today's plan, running (or carrying on with what already is)
      if (s.core.run()) return s.goToRun();
      const d = s.core.state.docs.find((x) => x.kind === "plan" && x.name.toLowerCase() === "today") ?? s.core.state.docs.find((x) => x.kind === "plan") ?? s.page();
      if (d) { s.openPage(d.id, { replace: true }); s.run({ do: "start", docId: d.id }); }
      return;
    }
    s.openPage(s.core.state.current, { replace: true });
  }} />;
}

interface Shown { at: { pathname: string; search: string }; place: Place; /** Its code didn't come. */ lost?: boolean }
export function Places() {
  const s = useShell(), [shown, show] = useState<Shown | null>(null);
  useLayoutEffect(() => {
    const look = () => {
      const at = s.history.location, place = s.place(), r = ROOMS[place.k];
      if (!r || r.ready()) return show({ at, place });
      void r.fetch().then((ok) => { if (s.history.location === at) show({ at, place, lost: !ok }); });
    };
    look(); return s.history.subscribe(look);
  }, [s]);
  // After what's shown has settled, as its effects come first.
  useLayoutEffect(() => { if (shown) s.arrive(); }, [s, shown]);
  if (!shown) return null;
  const { at, place, lost } = shown;
  if (lost) return (
    <section className="mx-auto flex max-w-[60ch] flex-col items-start gap-3 px-5 pt-16">
      <h1 className="text-[19px] font-semibold">That didn’t open</h1><p className="text-muted">Check your connection and try again.</p>
      <Button onClick={() => location.reload()}>Try again</Button>
    </section>
  );
  return <Fragment key={place.k}>{ROOMS[place.k]?.draw(place) ?? <Errand path={at.pathname.replace(/\/+$/, "")} search={at.search} />}</Fragment>;
}
