# Strategy menus — deferred follow-ups

Date: 2026-11-29
Branch: `feat/strategy-menus`
Spec: `docs/superpowers/specs/2026-11-29-strategy-menus-design.md`

The branch rebuilds the web menu around the three strategies and makes every screenshot name a
run or a strategy, on the web and on Telegram. The whole-branch review found one real defect
(a VR Pending section left stale after an upload), an out-of-date README and a few small
items; those were fixed on the branch. What follows is what the reviews noted and the branch
deliberately left.

## Known limits

1. **Six React "not configured to support act(...)" warnings in the web suites.** They come
   from `RecalcSummary.test.tsx` and are on `main` too, so this branch did not add them. The
   test file does not set `IS_REACT_ACT_ENVIRONMENT` before rendering; fix it there.
2. **Every message in an allowed chat runs a locking sweep over `capture_choices.created_at`,
   which has no index.** The sweep deletes the rows older than 24 hours. At this table's size
   (a few rows at most) it is harmless; add an index on `created_at` if the table ever grows.
3. **A queued pinned photo's failure lines read "for #7".** "for run #7" would read better.
   The label is built in `carryOut` (`apps/server/src/wire/capture-queue.ts`); the same label
   now serves a pinned photo taken in at once.
