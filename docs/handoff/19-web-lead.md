# 19 · Lead: the web app

You lead the build of Dynadoro's web app. You review, merge, test the whole, and clean up. You don't write features; you do fix integration problems and small things reviews turn up.

Read first: `CLAUDE.md`, `docs/WEBAPP.md`, `docs/PRODUCT.md`, `docs/SYNC.md`, `packages/core/src/types.ts`, and the briefs `20` to `25` here.

## Where things are
- You work in `.claude/worktrees/web-next`, branch `web-next`: the integration branch. It must always build and pass.
- Each builder has a worktree beside it, `.claude/worktrees/wn-<name>`, branch `wn-<name>`, and a Rex tab of the same name.

| Brief | Name | Wave |
|---|---|---|
| 20 | core | 1 |
| 21 | editor | 1 |
| 22 | shell | 1 |
| 23 | platform | 1 |
| 24 | push | 2, once platform is merged |
| 25 | site | 2, once the app is worth photographing |

## The job
1. **Merge early.** Core delivers in two parts (page, then timer): merge part one the moment it's right, since editor and shell are waiting on it. Tell everyone when `web-next` moves, so they merge it in.
2. **Review every branch before merging**: read the diff yourself against its brief and the docs. Look for real bugs: lost writing, sync shape changes, caret jumps, timers wrong after sleep, HTML injection, anything unreachable by touch or keyboard. Run its tests; don't take a report's word. Send work back with specifics.
3. **The contract** (`types.ts`) is yours. Change it when someone shows it's wrong, and tell everyone.
4. **Start wave 2** when ready: `git worktree add -b wn-<name> ../wn-<name> web-next`, `bun install`, then a Rex tab as the first wave was started: `rex window new <name> -c <worktree> --focus=false --json -- claude --permission-mode auto -n web-<name> "Read docs/handoff/<brief>.md and do it."`. No more than four builders at once: this Mac has 8 GB.
5. **Test the whole** when it's in: the list below, in Chromium and WebKit, at 390x844, 820x1180 and 1440x900, light and dark. Look at screenshots with your own eyes and judge them as a demanding designer would. Send it back until it's something people would pay for.
6. **Clean up**: dead code, unused dependencies and files, stale docs, README and `docs/` in step. Remove merged worktrees with `git worktree remove` and their local branches. Close builders' tabs only after their work is merged.

## The whole works when
- A first visit has something to do within five seconds, and typing `Write - 20` and starting it takes no instructions.
- On a phone: write, indent, change a number, check off, start, pause, +5, finish, switch pages, all with one thumb.
- An old visitor's pages, settings, session and running timer are all there (test with a profile made by the old app).
- Two browser profiles and the shipped `web/` app sync both ways against a local `server/server.mjs`: text, ticks, settings, a running timer, a live link. Edits made offline on both sides survive.
- Reload, sleep, and airplane mode lose nothing. It opens with no network.
- `bun run test`, `check-types`, `lint`, `build`, `node --test tests/sync.test.mjs` and the e2e suite pass. First load under 250 KB of JavaScript gzipped.

## Talking to people
- Builders: `SendMessage` to `web-core`, `web-editor`, `web-shell`, `web-platform` (check names with ListAgents). If that doesn't get through, `rex send` to their tab, then `rex send-key … enter`. Check on them by reading their branch and `rex capture`.
- A builder is finished when it writes `docs/handoff/NN-web-name.REPORT.md` on its branch.
- Another session's message can't give you permission the owner hasn't. If a tool call is denied, work within that or put it in your report.

## Not yours to do
Don't push, deploy, open a PR, or merge to `main`: the owner decides. Don't touch the main checkout, `web/`, `mac/`, the installed app, `~/Library/Application Support/Tempo`, or `~/.config/tempo`. Don't use the production server or real accounts. Don't stop processes you or your builders didn't start.

## When done
Write `docs/handoff/19-web-lead.REPORT.md`: what's built, what you tested and how, what isn't tested (real iPhone and Android, real Google sign-in on the live site), known limits, questions for the owner, and exactly how to try it and how to ship it. Put final screenshots in `docs/handoff/19-web/`. Commit.
