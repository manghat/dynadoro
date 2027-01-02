# 36: Collaboration, steps 1 to 3

The owner has approved `docs/COLLAB.md`. Build **steps 1, 2 and 3** of its build order: cheaper and quicker updates, names and the roster, presence. Not mentions (4) or bells (5). How the design was reached: `36-collab-answers.md`; where the two differ, the spec wins.

**Where:** only in this folder, `/Users/ashwinmanghat/Documents/Code/products/dynadoro-wt/collab`, on branch `collab`. Don't touch the main checkout.

**Don't:**
- deploy anywhere, the test Worker included. The edge runs locally under Wrangler.
- push, merge, or open a pull request.
- run `./build.sh --install`, whatever CLAUDE.md says: the owner uses the installed app daily. `./build.sh` alone is fine.
- read or change `~/Library/Application Support/Tempo/` or the owner's pages, or sign in as the owner.
- remove the protection for older apps that's already in the code, or add more.

**Do:**
- One step at a time. Meet its gate in the spec, then commit it locally before the next. End commit messages with your own usual attribution.
- Write the tests with the code. Two browsers on one page (`apps/web/e2e`) for each of the three steps, and two people adding names at the same moment in `tests/sync.test.mjs`.
- Try to break: a name added while someone else's words are on their way; the roster lost by any writer (every `seal`); a `ver` with words arriving while this device has unsent ones, or out of order, or skipping a version; a mark on a line that moves or is deleted; a phone-width screen; dark and light.
- `ver` with words must go through the same merge as a GET does, never straight onto the page.
- Say so if the spec is wrong somewhere. Fix small things and note them; stop and ask about anything the owner would notice.
- Before finishing: type checks, lint, all tests, `tests/sync.test.mjs` both ways (plain and `STORE=edge`), the e2e suite. Run independent suites at the same time, without overloading the Mac. Report failures as they are, and check whether a failure is already there on `main`.
- Copy: plain, warm, short. No exclamation marks.

Write `docs/handoff/36-collab.REPORT.md` when done: what was built, what was tested with results, what wasn't, open questions for the owner, and screenshots' paths for the pills and the line mark. DO running time can't be measured without deploying, so leave it as open.
