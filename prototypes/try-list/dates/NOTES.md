# Dates prototype (throwaway)

**Question:** how should dates work for someone with many lists who is trying to plan everything out?

Run `python3 -m http.server 4211 -d .` from the repo root, then open `http://localhost:4211/prototypes/dates/`.
`?page=today|web|north|hire|course|home`, `?ahead=days|week|runway`, `?show=pick|by|lay|open`, `&theme=light`.
Made-up pages, all in memory. It pretends today is Monday 4 January 2027. Reload to start over. It is a stand-in page, not the app's real editor.

## The idea
Lines already have a size, so a date can answer "does it fit?", not only "when?".
- **Two kinds of date.** *Do on* (`!fri`) takes room on that day. *Done by* (`!by 15 jan`) is a deadline on a step or a whole branch.
- **Room.** A day holds 5p by default, weekends none, any day adjustable.
- **`!` opens one picker** in a line, on a date, on several lines, or on a block in Ahead. A bare `!` offers the first day with room.
- **Lay it out** puts a branch's undated steps on days before its deadline, as dashed suggestions until you keep them. It keeps room free for nearer deadlines.
- **Today** lists what came due, under the plan. Nothing is written into the plan until you take it, and nothing is ever moved on its own.
- **Ahead**, one page with three views: Days (a list), Week (blocks as tall as their size), Runway (four weeks, a line per deadline).
- **Runway, second round:** a thin line is slack, the solid stretch is the latest you can start, the flag is the deadline. Drag a flag (or arrow keys) and the slack answers as you go. A row opens into its steps; click a day to give a step that day. What each day holds is on top, coloured by project.

## To settle before building
- Whether Ahead sits beside the map or inside it (the map is built on branch `map`, not merged).
- Text format: `!2027-01-15`, `!by 2027-01-15`, `!every fri`. Needs the parser in `web/app.js` and `packages/core`, and a check that no existing line already contains one.
- A step bigger than a day can't be split across days here.
- Keys on a phone, and the menu bar panel.

## Verdict (owner, 1 Jan 2027)
- **The picker is right as it is**, and so is Lay it out.
- **All three views stay**, and a person sets which one Ahead opens with. Runway is the favourite; the look needed work (second round above, not yet judged).
- **5p a day, weekends off**, to start with. Any day can change.
- **Dates replace the Tomorrow list.** Today and Someday stay.
- **Do on / done by** feels natural. Keep both.
- **Things to try** could teach new features across the app: session 30, `docs/handoff/30-try-list.md` on branch `ux/try-list`.

## Third round (owner, 1 Jan 2027): scrolling, getting to a list, a due date for a project
- **The Runway scrolls sideways**, twelve weeks or as far as the last deadline. Names and the day bars stay put. A deadline past the right edge leaves a small flag there; click it to go to it. `T` or "Today" comes back. Dragging to an edge scrolls.
- **A name opens its list**, here and in "Needs a day"; the arrow beside it opens its steps. Cmd-[ comes back.
- **A whole project can be due.** Hover its row and click a day, or "Set a due date", or "Add a due date" by the project's title. It covers every top line without a deadline of its own, and laying out works on it too.
- To settle: in the file, a project's own due date would go in the front matter (`due: 2027-01-15`), since the title is the file's name.
