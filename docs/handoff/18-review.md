# 18 · Review the last two days and fix what's wrong

You're a reviewer with a fresh pair of eyes. Read `CLAUDE.md` first and follow its working rules. Then read `docs/PRODUCT.md`, `docs/ARCHITECTURE.md` and `docs/OUTLINE.md`. Decisions recorded in PRODUCT.md were made with the owner: don't re-litigate them, and don't "fix" a behaviour just because you'd have designed it differently.

## Scope
1. **Committed:** everything from `34f8c59..HEAD` (`git log 34f8c59..HEAD`, `git diff 34f8c59 HEAD`). That's 43 commits: units per line, hide done, drag to move, back/forward, the run on its line, confirmed start, the rename to Dynadoro (2.7), Settings rework, Faces, Markdown in the editor.
2. **Uncommitted, in the working tree:** the menu bar panel at 420px with answers only where there is one, a shallower indent (`--ind-k`) and a two-line run card; and the keyboard shortcuts list (⌘/, `KEYS` in app.js, Help menu). See the two newest sections in PRODUCT.md. Review these too.

## What to look for
Real bugs, not style: wrong behaviour, crashes and exceptions, state or data loss (`state.json`, page files, front matter, `migrate()`), keys that clash or don't do what PRODUCT.md says, stale references left over from renamed or removed code, the rename (the hidden `Tempo` identifiers must stay, see CLAUDE.md), `site/demo.js` parser rules that no longer match `app.js`, and the `KEYS` list not matching the real handlers.

## Fixing
- Fix what you're confident about, in small focused edits. Keep it dependency-free. Copy stays plain, warm and short.
- For anything that needs the owner's judgement, or that you aren't sure is a bug, don't change it. List it in the report.
- Test in a browser (`python3 -m http.server <new port> -d .`, then `/web/` and `/web/?view=pop`). Run `node --check web/app.js` after every JS edit. Run any outline tests that exist.
- Do **not** touch `~/.config/tempo/update-signing.key` or the user's `state.json`. Don't commit or push; the owner reviews first.
- Finish with `./build.sh --install` and confirm it launches (`cmp web/app.js ~/Applications/Dynadoro.app/Contents/Resources/web/app.js`).

## When done
Write `docs/handoff/18-review.REPORT.md` with these sections:
- What you fixed, each with file:line and why.
- What you found but left alone, and the question for the owner.
- What you tested, and what you couldn't test.
