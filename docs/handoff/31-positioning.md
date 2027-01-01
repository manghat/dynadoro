# 31 · Positioning, and being ready for people

The owner wants to reposition Dynadoro **as an app**, with a new marketing point of view, and to be ready for what comes with having users: support, a blog and so on. This session works out the point of view with the owner first, then builds what follows from it.

Read first: `CLAUDE.md`, `docs/PRODUCT.md`, `docs/SYNC.md` ("Hosting and money"), `docs/handoff/12-launch.md`, `docs/handoff/25-web-site.md` and its report, `README.md`, `site/`. Use the app itself before writing about it.

## Where things stand
- The live site is https://www.dynadoro.app. It leads with the web app ("Write your day like a note. It runs itself."), then phone, sync, and the Mac app.
- There's a privacy page. I found no support page, contact address, blog, changelog page, email signup or analytics.
- `12-launch.md` is from 5 December and partly out of date: it says Tempo throughout, and its naming section is settled (the app is Dynadoro, at dynadoro.app). Its launch sequence and drafts are still the starting point.
- GitHub's homepage link for the repo still points to the old `tempo-xi-livid.vercel.app`.

## Decided, don't reopen
- **Write for the app as it will be at launch** (owner, 1 Jan 2027): dates and Ahead (Days, Week, Runway, Lay it out), the first-day list and the web app's new sidebar are due on main and live tonight. Treat them as shipped when positioning and drafting. Before any page goes live, check each claim against the live build, on the Mac and the web separately.
- **No "free for now, paid later"** (owner, 1 Jan 2027; this replaces "launch is free, sync included"). Charge as early as possible. What's charged for is hosted sync (`docs/SYNC.md`, "Hosting and money"); the repo stays MIT and anyone can host their own. The price, and what exactly is free, aren't settled: leave a marked gap for them. Payment isn't built yet, so nothing about it goes live until it is.
- MIT, repo public, server included.
- Notarisation waits until the last minute (owner, 1 Jan 2027). Until it's done, keep the "Open Anyway" instructions.
- The words and drawings that come alive while a line runs are an Easter egg: never mention them.

## 1. The point of view (start here, with the owner)
"Reposition as an app" can be read several ways: one app on every device, or a product with a company-like front door where it now reads as an open source project, or the Mac app first. Ask which before drafting.

Then bring two or three distinct positions, each with who it's for, what they use today, the one-sentence claim, the headline, and what it would make us leave out. Recommend one. **Stop there and get the owner's choice before changing the site.**

## 2. What follows from it
- The site's copy and order, and the README's opening.
- The Show HN title and first comment, the other launch posts, with the right name and facts. The repo's homepage link and description: propose them, and ask before changing them on GitHub.

## 3. Ready for people
Propose the smallest version of each that one person can keep up, and say what it costs in time each week. Build what the owner picks.
- **Support:** where people write, what they can look up first (the recovery key, pages folder, "Open Anyway", sync limits), how bugs get to GitHub issues.
- **Blog:** static, in `site/`, same rules as the rest of it. The owner is writing a first post about why they built this. It's theirs: offer edits, don't replace it.
- **Changelog, press kit, email list, analytics:** say which are worth having before launch. An email list or analytics changes what the privacy page says, and the site currently promises no trackers.

## Rules
- Every claim must be true of the shipped build. No invented quotes, numbers or users. The native app is Mac only; Windows and phones use the web app.
- People who know the field will read this. Check facts about other products and people at their own sites.
- Site: static, nothing loaded from elsewhere, both themes, fast on a slow phone. Keep `/app/`, `/privacy`, `/install.sh` and `latest.json` or any other existing address working.
- Copy: plain, warm, short. No exclamation marks.
- You own `site/`, the README's opening and new docs. Don't touch `web/`, `mac/`, `apps/`, `packages/` or `server/`. Because of that, `./build.sh --install` isn't needed here.
- Work in this worktree (`dynadoro-wt/marketing`, branch `ux/marketing`). Other sessions are running in the others. Commit here; don't push, deploy, post, or sign up for a service without asking.
- This repo is public. Don't put the owner's private pages, addresses or keys in it.

## When done
Write `31-positioning.REPORT.md`: what was decided, what was built, what was tested, what wasn't, and what's left for the owner. Record the chosen position in `docs/PRODUCT.md`.
