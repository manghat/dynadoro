import { Days, type Kind } from "@dynadoro/core";
import { Button, IconButton } from "@dynadoro/ui/components/button";
import { cn } from "@dynadoro/ui/lib/utils";
import { X } from "lucide-react";
import { keyFor } from "./keys";
import { useCore, useShell } from "./shell";
import { useTouch } from "./size";
import { useTried } from "./try-list";
import { tried } from "@/state/tried";

/** How a page works, by example. Under an empty page, and whenever it's asked for. */
export function Guide({ kind, closable }: { kind: Kind; closable: boolean }) {
  const s = useShell(), core = useCore(), touch = useTouch(), put = useTried()?.away, { pomo, short, tags } = core.state.settings, plan = kind === "plan";
  const rows: [string, string, boolean?][] = plan ? [
    ["Write proposal - 20", "20 minutes in one go. A number alone is minutes here"],
    ["Deep work - 1.5h", "an hour and a half"],
    ["Write pitch - 2p", `2 pomodoros of ${pomo} min, with a ${short} min break between`],
    ["break (call mom) - 5", "rest. Lunch, walk and coffee are too"],
  ] : [
    ["Research - 3", `3 pomodoros, ${pomo} minutes each. A number alone is pomodoros here`],
    ["Reply to Sam - 15m", "15 minutes in one go: a chore, not a pomodoro"],
  ];
  rows.push(["  links, ideas, anything", "a note. Any line without a time is just text"], [`  First draft - ${plan ? 30 : 2}`, "indented: a step inside the line above"], ["  ask Sam about the budget", touch ? "a subline: a quiet note that belongs to the line above. ↳ on the key row goes to it and back" : "a subline: a quiet note that belongs to the line above. ⇧↵ goes to it and back", true], [`✓ Outline - ${plan ? 20 : 1}`, "checked off"], [`${plan ? "Call the bank - 15" : "Send the draft - 1"} !${Days.iso(Days.day(s.dates.store.get().day) + 3)}`, `a day to do it. Type ! and a day, like !fri or !8 jan. !by fri is a deadline, !every mon comes back, ! on its own finds the first day with room. ${touch ? "Ahead, with your pages, shows" : `${keyFor("ahead")} opens Ahead:`} which days it all fits`], [plan ? "? finish" : "? left", `a question, answered on the right. Also ${plan ? "left, focus, breaks, next, wins" : "days, done, next, wins"}`], ["Call Priya #work/clients", "a tag, nested under #work"], ["See [[Launch]]", "a link to another page"]);
  return (
    <section id="guide" aria-labelledby="guide-h" className="mt-8 scroll-mt-20 rounded-xl px-5 py-4.5 ring-1 ring-inset ring-line phone:px-4">
      <div className="flex items-start justify-between gap-3"><div><h2 id="guide-h" className="text-[16px] font-semibold tracking-[-.015em] phone:text-[18px]">{plan ? "How a plan works" : "How a project works"}</h2>
        <p className="mt-0.5 max-w-[62ch] text-pretty text-muted">{plan ? "Write your day like a list. Blocks run back to back, top to bottom." : "Write how big each piece of work is, and fill it in over as many days as it takes."}</p></div>
        {put && <Button look="quiet" className="ml-auto shrink-0 text-focus-ink" onClick={tried.bring}>Things to try</Button>}
        {closable && <IconButton small label="Close" onClick={() => s.set({ guide: false })}><X size={15} /></IconButton>}</div>
      <dl className="mt-3 divide-y divide-line">{rows.map(([code, read, sub]) => <div key={code} className="grid grid-cols-[minmax(190px,auto)_1fr] items-baseline gap-x-5 py-1.75 phone:grid-cols-1"><dt className={cn("page-text text-[13.5px] whitespace-pre phone:text-[15px]", sub && "text-[12px] text-muted phone:text-[13.5px]")}>{code}</dt><dd className="text-[13px] text-muted phone:text-[14px]">{read}</dd></div>)}</dl>
      <p className="mt-3 max-w-[68ch] text-[13px] text-pretty text-muted phone:text-[14px]">
        {touch ? "Swipe a line right to check it off, left for more. Tap its dot to open it. Press and hold to move it." : <>The page is the timer. {keyFor("start")} starts from the line you’re on, {keyFor("toggle")} pauses, {keyFor("done")} checks off the running step. <button type="button" className="text-focus-ink underline underline-offset-2" onClick={() => s.ui.set({ keys: true })}>Every key</button></>}
        {!!tags.length && <> Tags to start with: {tags.map((t, i) => <span key={t.name}>{!!i && ", "}<span data-t={t.name} title={t.hint} className="text-tag">#{t.name}</span></span>)}.</>}
      </p>
    </section>
  );
}
