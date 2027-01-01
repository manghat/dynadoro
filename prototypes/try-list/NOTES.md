# Things to try, prototype (throwaway)

**Question:** do these lists teach, and are these the right words? The thinking is in `docs/handoff/30-try-list.REPORT.md`.

Run `python3 -m http.server 4230 -d .` from the repo root, then open `http://localhost:4230/prototypes/try-list/`. The bar at the bottom goes between them:

| | |
|---|---|
| **New person**, **First project**, **Folders**, **Updating** | the app's own page (`web/`) with the lists in its sidebar |
| **Phone** | a stand-in drawn here, not the web app. `phone.html?as=project`, `?as=gestures` |
| **Dates**, **Ahead** | an unchanged copy of `prototypes/dates` from 1 Jan 2027, with these lists in place of its own. To refresh it, copy `core.js`, `ui.js`, `proto.css` and `NOTES.md` into `dates/` again |
| **Lists** | every word, to edit or leave out. **Copy for the build agent** gives the final lists with when each opens, when each item ticks and where the app would know |

`lists.js` holds the words, `try.js` how a list behaves. Changes made on the Lists page are kept in that browser only, so the copied text is what to hand over.

Pages are kept in memory: nothing else saved in the browser is read or changed. Start over reloads.

**Not like the real thing:** ticks are read off the app's saved state, so they land a moment late. The app has the first-day list itself now: it's hidden here, so the one you see is the prototype's, with your edited words. Writing a line ticks when the app's own list does. The menu bar panel can't open in a browser. Each experience starts afresh: what you did in one isn't known in the next.
