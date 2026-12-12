# Strategy menus — deferred follow-ups

Date: 2026-11-29
Branch: `feat/strategy-menus`
Spec: `docs/superpowers/specs/2026-11-29-strategy-menus-design.md`

The branch rebuilds the web menu around the three strategies and makes every screenshot name a
run or a strategy, on the web and on Telegram. The whole-branch review found one real defect
(a VR Pending section left stale after an upload), an out-of-date README and a few small
items. A follow-up batch then fixed the small ones: a Telegram file download that answers with
an error status, the "for #7" wording and log text of a pinned photo's failures, the README
line about failure replies, the act(...) warnings in the web suites, and a few test gaps. The
owner's rulings after the review (amendments A1 to A4 of the spec) then settled five more: one
configurable time limit for every vision read, screenshots sent as files, any address that is not
a page (so also an old address opened while signed out), group chats, and `redirectFor` itself.
What follows is what is still open, in the order a later session might pick it up. Sizes are rough:
small is a change to one file and its test, medium touches several files or needs a new test
setup, large is a feature of its own.

Deployment note: behind a reverse proxy set up from the old README ("allow at least 60 s"), raise
the proxy's read timeout to 255 seconds, or a slow read can end as the proxy's 504 instead of the
time-out line.

## Open items

1. **A crash between claiming a parked photo and taking it in loses the photo without a message.**
   The claim (`answer` in `domain/capture-choice.ts`, called from `wire/capture-queue.ts`) empties
   the stored image in the same step, and pressing the button again only says to send the screenshot
   again. Suggested: keep the image until the take-in finishes, and at server start report or
   re-queue claimed rows that were never finished (`wire/boot-sweeps.ts`). Size: medium.
2. **`useAsync` does not guard against answers arriving out of order**
   (`apps/web/src/components/hooks.tsx`). A quiet `reload` that races an earlier read can be
   overwritten by the older answer. Suggested: a request counter, ignoring any answer that is not
   the latest. Small in code, but the hook serves every page, so it wants its own change and tests.
   Size: medium.
3. **A question that could not be sent holds the VR runs for up to 24 hours with no buttons in the
   chat** if nothing more is written to the bot; the morning hold notice is the only prompt
   (`wire/capture-queue.ts`, `pipeline/vr-day.ts`). Suggested: have the morning job re-send the open
   question. Size: medium.
4. **Every message in an allowed chat runs a locking sweep over `capture_choices.created_at`, which
   has no index** (`db/schema.ts`, `db/repos-capture-choice.ts`). The sweep deletes the rows older
   than 24 hours; at this table's size, a few rows at most, it is harmless. Suggested: an index on
   `created_at` if the table ever grows. Size: small (one generated migration).
5. **The count-and-delete race test relies on a 200 ms wait**
   (`apps/server/test/db-vr-pending.test.ts`), so on a slow database it can pass without exercising
   the race. Suggested: wait until the sweep is seen waiting on the lock
   (`information_schema.innodb_trx`) before releasing it. Size: small.
6. **The VR hold message says a screenshot "is still waiting for its strategy"** even when the only
   parked row left is a queued pinned photo behind an expired question (the line is in
   `packages/telegram/src/i18n.ts`, set by `pipeline/vr-day.ts`). Rare wording mismatch. Suggested:
   word the line for either case, or tell the two apart. Size: small.
7. **Done 2026-12-12** (reads run on a per-chat lane off the update loop: `docs/agentic_dev/shared/capture-lane.md`).
   **The bot handles one update at a time, so a vision read in flight blocks everything else it
   would answer**, for up to the time limit, or N times the limit for N queued pinned photos taken
   in back to back (`packages/telegram/src/bot.ts`, `wire/capture-queue.ts`). Suggested: take reads
   off the update loop, or cap how many pinned photos are taken in per update. Size: medium.
8. **Done (2026-12-12, capture and bot fixes):** the photo download has a 30 s limit and an 8 MB cap. **The Telegram photo download has no time limit** (`packages/telegram/src/bot.ts`). Suggested:
   an abort signal with a fixed limit, answered with `photo-download-failed`. Size: small.
9. **The Settings page mirrors the limit's range as literals** (`min={5} max={240}` and the catalog
   text in `apps/web/src/pages/Settings.tsx` and `apps/web/src/i18n/`) instead of sharing them with
   the server's constants (`wire/deps.ts`). Suggested: one shared constant or a source-text pin
   test. Size: small.
10. **Each capture reads the settings table twice**, once for the API key and once for the time
    limit (`apps/server/src/main.ts`). Harmless at this size; one read would do. Suggested: one
    `getAll()` per capture, shared by both getters. Size: small.
11. **The signed-out address test waits a real 20 ms** for happy-dom's timer-driven `hashchange`
    (`apps/web/src/App.test.tsx`). Suggested: poll for the password input instead. Size: small.
