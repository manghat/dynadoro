# Things to try, mockup (throwaway)

**Question:** where does a list sit, and how loud is it? The report is `docs/handoff/30-try-list.REPORT.md`.

Run `python3 -m http.server 4230 -d .` from the repo root, then open `http://localhost:4230/prototypes/try-list/`.
- `?show=day` a first day, `?show=project` a first project, `?show=offer` the one line someone updating sees. `&theme=light`.
- `phone.html` is a picture of the same list at the foot of a page on a phone.

The first is the app's own page (`web/`) with the list added, so writing, starting and dragging really tick it. Pages are
kept in memory: nothing saved in the browser is read or changed. Reload to start over. The menu bar panel can't open here,
so ⌃⌥Space only ticks.
