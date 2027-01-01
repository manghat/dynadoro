# Session 30: "things to try", where could it teach?

## The owner's ask, in their words
"I also like the things to try as an onboarding activity which can be triggered when a new user is exploring a new feature. Can you kick off another agent using rex to identify places where we can incorporate this?" (1 Jan 2027)

## What they liked
The dates prototype has a short list in the corner, *Things to try*. Each item is one real action ("Put the caret on a line, type `!`, then `wed`"). Clicking an item takes you to the page where it can be done; doing the action ticks it, however you got there. Nothing is a popover or a tour.
- Run from the main checkout (it isn't in your worktree, and isn't committed): `/Users/ashwinmanghat/Documents/Code/products/dynadoro/prototypes/dates/`. Read only. The list is `TRY`, `tick()` and `drawTry()` in `ui.js`. See it at `http://localhost:4211/prototypes/dates/` if the lead's server is up, otherwise serve that folder yourself on another port.

## The job: find the places, don't build it
Write `docs/handoff/30-try-list.REPORT.md`, for the owner to read in five minutes. It should hold:
1. **What teaches today.** The sample pages, placeholders, the shortcuts list, the guide, the launch page's demo, hints and empty states, in the Mac app, the menu bar panel, the web app and on a phone. What a new person is likely never to find.
2. **The places, ranked.** For each feature or moment where a list would help: what sets it off (first use, first visit, an update that brings it, asking for it), the three to five actions with their exact words, how the app would know each one was done, and where it would sit. Say which are worth doing first and why.
3. **Where not to.** Features that explain themselves, and moments when a list would be in the way (a run in progress, someone mid-sentence, someone who has used the app for months).
4. **How it should behave.** One list at a time or several; real pages or a practice page; putting it away and getting it back; what someone updating sees compared with someone new; what is remembered, and whether that syncs; the panel and a phone. Recommend one answer to each, with the reason.
5. **What it would take.** Where it hooks into the code (`file:line`), what state it needs, a rough size, and the smallest first version.
6. **Questions for the owner**, five at most, each with your recommendation.

Dates are coming (see the prototype's `NOTES.md`), so include their list, but most of the value is in what already ships.

Small mockups are welcome if a picture settles something: put them in `prototypes/try-list/`, throwaway, no dependencies.

## Keep in mind
- Calm and minimal. Copy is plain, warm and short: no exclamation marks, no emoji. No streaks, points or nagging.
- The Easter egg in `web/fx.js` is never mentioned anywhere a user can see, so no list may point to it. The report can leave it out too.
- Decisions in `docs/PRODUCT.md` are made. If a list would need one changed, say so as a question.

## How to work
- Read first: `CLAUDE.md`, `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/WEBAPP.md`.
- You're in the worktree `/Users/ashwinmanghat/Documents/Code/products/dynadoro-wt/try-list`, branch `ux/try-list`, from `main`. Never edit the main checkout or another worktree. Other sessions are running: `line-edit` (editing one line together) and the lead (dates).
- **Don't change `web/`, `mac/`, `apps/`, `packages/`, `server/` or `site/`.** This overrides CLAUDE.md: don't run `./build.sh --install`.
- Never open, edit or copy the owner's pages (`~/Documents/Dynadoro`, or the `Dynadoro` folder in iCloud Drive) or `~/Library/Application Support/Tempo/`. Try the app in a browser with its sample pages.
- For browsing use blood-browser. This Mac has 8 GB: close what you open, and don't start subagents.
- Commit the report (and mockups) to your branch, with the attribution trailer from your system reminder. **Don't push, merge, release or deploy.** Writing the report is how you say you're finished.
