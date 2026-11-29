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
4. **`README.md` overstates one failure reply.** It says a photo the bot cannot download, save
   or take in is answered with a line asking for it again. The save-failure line says to send
   it from the web app instead (`capture-choice-park-failed`). Correct the sentence.
5. **A failed Telegram file download that does not throw is treated as an image.** When
   Telegram answers the file request with a non-OK status (a 404, say), `packages/telegram/src/bot.ts`
   passes the error body on as the photo: the owner is asked the strategy question and then
   gets a vision failure. Check `res.ok` and answer `photo-download-failed`. Older than this
   branch.
6. **`useAsync` does not guard against answers arriving out of order.** A quiet `reload` that
   races an earlier read can be overwritten by the older answer
   (`apps/web/src/components/hooks.tsx`). Older than this branch; the VR Pending refresh is one
   more caller.
7. **A pinned photo taken in at once logs its failures as a "strategy question" failure** with
   `id: null`, though it never had a question. Log text only (`capture-queue.ts`, `carryOut`).
8. **Small test notes.** `bot-photo-failed.test.ts` checks the Korean reply only for Hangul, not
   for the catalog line. `pages/VrPending.test.tsx` is at 302 lines, on the size limit. The
   count-and-delete race test in `db-vr-pending.test.ts` relies on a 200 ms wait, so on a slow
   database it can pass without exercising the race.

## Noted, outside the design

The whole-branch review set these aside as outside the design; none is new with this branch
unless it says so.

- A screenshot sent "as file" (a document) is ignored without a reply.
- In a group chat a parked photo makes every member's message get the reminder.
- A crash between claiming a parked photo and taking it in loses that photo without a message;
  pressing its button again says to send it again.
- The Telegram path has no time limit on the vision read. New with this branch: queued pinned
  photos are taken in back to back inside one handler, so a slow read delays what follows.
- An old address opened while signed out lands on the Dashboard after sign-in.
- If a question could not be sent and nothing more is written to the bot, the photo holds the
  VR runs for up to 24 hours with no buttons in the chat; the morning hold notice is the only
  prompt.
