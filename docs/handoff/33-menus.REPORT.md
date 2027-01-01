# Menus, plans at the top, Settings search (2.15)

Built in both apps and released as 2.15. The decisions are in docs/PRODUCT.md, "Plans at the top" and "Right-click, folding, and search in Settings".

## Checked
- Types, lint, unit tests and server tests pass. The web app's whole browser suite ran one commit before the last (524 passed, 290 skipped); after the last one, the plans and dates specs.
- `tests/editor.html?only=keys` 98 of 98. `tests/outline.html` 98 of 100: both failures look for `.side-sub`, which is gone from the app, and main had them too.
- Reviewed by agents that didn't write it, with each round of fixes reviewed again.
- In the built Mac app, with sample pages: the light theme, the folder and bullet menus, Show in Finder on a folder, and that the menu bar panel opens.

## Not checked
- Real sync between two devices, a real phone, Safari, a screen reader.
- The bullet menu in the built app's menu bar panel (only in a browser), and dragging sidebar rows by hand.

## Left as is
- A duplicated line shares its logged pomodoros with the first, as any two lines with the same name do.
- In Ahead, a step far down the page can't reach the plans row in one drag.
- A step on two lists, each line with its own day: dropping it on one leaves the other line's day in the text.
- "Keep at the top" is `kept` on the plan's entry in `settings.planFor`. Versions before 2.15 ignore it.
