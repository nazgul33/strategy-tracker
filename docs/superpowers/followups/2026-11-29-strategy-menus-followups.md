# Strategy menus — deferred follow-ups

Date: 2026-11-29
Branch: `feat/strategy-menus`
Spec: `docs/superpowers/specs/2026-11-29-strategy-menus-design.md`

The branch rebuilds the web menu around the three strategies and makes every screenshot name a
run or a strategy, on the web and on Telegram. The whole-branch review found one real defect
(a VR Pending section left stale after an upload), an out-of-date README and a few small
items. A follow-up batch then fixed the small ones: a Telegram file download that answers with
an error status, the "for #7" wording and log text of a pinned photo's failures, the README
line about failure replies, the act(...) warnings in the web suites, and a few test gaps. What
follows is what is still open, in the order a later session might pick it up. Sizes are rough:
small is a change to one file and its test, medium touches several files or needs a new test
setup, large is a feature of its own.

## Open items

1. **No time limit on the vision read on the Telegram path.** The web upload passes a
   50-second limit to the routing core (`visionTimeoutMs`); the bot passes none. Since this
   branch, queued pinned photos are taken in back to back inside one handler, so one slow read
   delays everything behind it. Suggested: pass a limit from `wire/capture-queue.ts` and word
   the timeout reply in the Telegram catalog (`packages/telegram/src/i18n.ts`); the owner
   decides the number. Size: medium.
2. **A crash between claiming a parked photo and taking it in loses the photo without a
   message.** The claim (`answer` in `domain/capture-choice.ts`, called from
   `wire/capture-queue.ts`) empties the stored image in the same step, and pressing the button
   again only says to send the screenshot again. Suggested: keep the image until the take-in
   finishes, and at server start report or re-queue claimed rows that were never finished
   (`wire/boot-sweeps.ts`). Size: medium.
3. **`useAsync` does not guard against answers arriving out of order**
   (`apps/web/src/components/hooks.tsx`). A quiet `reload` that races an earlier read can be
   overwritten by the older answer. Suggested: a request counter, ignoring any answer that is
   not the latest. Small in code, but the hook serves every page, so it wants its own change
   and tests. Size: medium.
4. **A screenshot sent "as file" (a document) is ignored without a reply**
   (`packages/telegram/src/bot.ts`: the last handler sees it and does nothing). Suggested:
   either take image documents in like photos, or answer with a line asking for it as a photo;
   the owner decides which. Size: small to medium.
5. **A question that could not be sent holds the VR runs for up to 24 hours with no buttons in
   the chat** if nothing more is written to the bot; the morning hold notice is the only
   prompt (`wire/capture-queue.ts`, `pipeline/vr-day.ts`). Suggested: have the morning job
   re-send the open question. Size: medium.
6. **An old web address opened while signed out lands on the Dashboard after sign-in**
   (`apps/web/src/App.tsx`, `pages/Login.tsx`), because the login flow has never kept the
   target address. Suggested: keep the target through login. Size: small to medium.
7. **In a group chat a parked photo makes every member's message get the reminder.** Blocking
   is per chat (`wire/capture-queue.ts`, `blocked`), written for the owner's own chat.
   Suggested: decide whether group chats are supported; if so, block per sender. Size: medium,
   and it needs a decision first.
8. **Every message in an allowed chat runs a locking sweep over `capture_choices.created_at`,
   which has no index** (`db/schema.ts`, `db/repos-capture-choice.ts`). The sweep deletes the
   rows older than 24 hours; at this table's size, a few rows at most, it is harmless.
   Suggested: an index on `created_at` if the table ever grows. Size: small (one generated
   migration).
9. **The count-and-delete race test relies on a 200 ms wait**
   (`apps/server/test/db-vr-pending.test.ts`), so on a slow database it can pass without
   exercising the race. Suggested: wait until the sweep is seen waiting on the lock
   (`information_schema.innodb_trx`) before releasing it. Size: small.
10. **`redirectFor` rewrites more than the six old addresses** (`apps/web/src/routes.ts`):
    `#/runs/pending` becomes `#/mr/pending`, for example, though it was never an address.
    Harmless. Suggested: redirect `runs` only when it is bare or followed by a run id. Size:
    small.
11. **The VR hold message says a screenshot "is still waiting for its strategy"** even when the
    only parked row left is a queued pinned photo behind an expired question (the line is in
    `packages/telegram/src/i18n.ts`, set by `pipeline/vr-day.ts`). Rare wording mismatch. Suggested: word the line for either case, or
    tell the two apart. Size: small.
