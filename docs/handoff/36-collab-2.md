# 36, part 2: the rest of the spec

The owner has gone to bed and asked both of us to take collaboration live without them (3 Jan 2027). So carry on past step 3, under the same rules as `36-collab.md`.

- **Claude does the releasing**: the test Worker, the live Worker, merging and the Mac release. You still don't deploy, push, merge or install.
- **After step 3**, stop, write the report so far, and say "Steps 1 to 3 ready for review". Claude reviews and brings you what to fix.
- **Then step 4, mentions**, the same way.
- **Then step 5, bells**, built and tested locally but **off unless the server has `BELLS` set to `on`**: no offer in the app, `/api/config` doesn't list it, and `/api/bells` answers 501. Its gate includes the owner's own phone, so it goes out switched off. Don't change what `site/privacy.html` says now; put the proposed words in the report.
- A new Durable Object class needs a new migration tag in `wrangler.jsonc`, for live and for test.
- The live server must go on working with the Mac app as installed (2.18) at every step: an app that doesn't know `people`, or `ver` with words, mustn't break or lose words. It may drop the roster, and a newer device puts its own name back.
- **Questions:** write them in your terminal and stop. Claude answers technical ones, and makes the call on the others, noting it for the owner.
