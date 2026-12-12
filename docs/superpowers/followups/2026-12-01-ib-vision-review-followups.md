# Infinite Buying keep image and Vision review — deploy notes, where the build departs from the design, known limits and deferred follow-ups

Date: 2026-12-01
Branch: `feat/ib-vision-review` (on top of `main` at `42f6389`)
Spec: `docs/superpowers/specs/2026-12-01-ib-vision-review-design.md`
Plan: `docs/superpowers/plans/2026-12-01-ib-vision-review.md` (piece 1 of 3; the intraday-candles designs of the same day are not part of it)

## What the branch does

- **A waiting IB fill remembers what the intake read.** `ib_pending_fills` has `detected_side`,
  `detected_shares`, `detected_price`, `detected_fee`, `detected_filled_on` and `detected_at`,
  written once when the row is stored and never changed by an edit. The list of waiting rows says
  `edited` for a row whose side, shares, price, date or fee is no longer what was read
  (`isIbEdited`).
- **Every confirm or reject of a waiting row freezes one record** in the new table
  `ib_vision_reviews`: what was read, what was booked (nothing, for a reject), whether the row was
  edited and whether the owner set its fee.
- **A confirm or a reject can keep the screenshot** (`keepImage: true` in the body of
  `POST /api/ib/runs/:id/pending/:pid/confirm` and `.../reject`). The record and the keep flag are
  written inside the decision's own transaction, so a refused decision keeps nothing and records
  nothing. Keeping changes nothing that is booked, refused or sent again. "Confirm all" records
  every row it books and never keeps.
- **`dropImageIfDone`** deletes a capture's image and records once none of its rows waits, unless
  the image is kept. The start-up sweep also removes IB records whose image is gone.
- **Two routes for the IB page:** `GET /api/ib/vision-reviews` and
  `DELETE /api/ib/vision-reviews/:captureId`. Mean reversion's two routes now list and delete
  only captures with a mean reversion record, so the two pages stay apart.
- **On the web** the Pending tab asks whether to keep the screenshot when an edited fill is
  confirmed and when a fill is rejected (not for a screenshot that is kept already), and `#/ib/vision-review` lists the kept screenshots with
  what vision read next to what was booked (it was a "not available yet" page). The shared page
  takes its strategy's source and run link as props.
- **Three small fixes that touched the same files.** The reply to a screenshot counts the possible
  duplicates the list will show (`shownMarks`, one function called by the list and by the intake;
  #173). The sent orders of a day are read without the two MEDIUMTEXT columns of the log
  (`ibDayLogRepo.ordersForDates`; #181). Three wordings (#177): "{n} differing from the order",
  and the lines "Some of them may have been booked." and "That screenshot fill was already
  confirmed or rejected." no longer claim that the list was read or tell the owner to reload.
- **The operator smoke** has a keep step on days 11 to 13 of the IB screenshot story (a refused
  confirm that asks to keep, a confirm that keeps, a reject, both Vision review pages, the delete,
  "Confirm all" keeping nothing, and a reject with `keepImage` whose screenshot is then kept, with
  `imageKept` shown on the sibling that waits); **the demo seed** uploads a real sample picture for every
  screenshot (#179) and run G holds one kept screenshot.

## Deploy notes

- **Migration `0026_ib_vision_reviews.sql` is applied at start-up.** It creates
  `ib_vision_reviews` and adds the six nullable `detected_*` columns to `ib_pending_fills`. It
  changes no existing row and drops nothing. Take the usual database backup before the first start.
- **Screenshot rows that were already waiting have no read values** (`detected_at` is null). They
  never count as edited, so confirming one asks nothing; if one is rejected the owner is asked, and
  a kept screenshot's record for it has every read value empty.
- **Browser tabs open on the old version must be reloaded** to get the keep question and the
  page. An old Pending tab sends no `keepImage`, so nothing breaks, but it never asks.
- **No new environment variable and no new setting.**
- **Nobody has looked at the prompt or the page in a browser.** The unit suites, the database
  suites and the operator smoke cover the server and the routes; the web is covered by component
  tests on hand-written fixtures. Before relying on it, run the demo seed
  (`bun scripts/demo-seed.ts --at <an ISO instant before 16:00 New York on a trading day>`, see
  `AGENTS.md`), start a server on it and look at run G: its Vision review page lists one kept
  screenshot with a picture, and its Pending tab asks the keep question on Reject (its screenshot
  rows are not kept, so each asks). No waiting row of the seed is edited: edit one first to see
  the question on a confirm. The seed has no waiting sibling of a kept screenshot, no record of a
  fill that arrived without a date and no row from before migration `0026`, so the cases that
  need them (no question for a kept screenshot, no mark on an undated or pre-migration fill) are
  covered by the tests only.

## Where the build departs from the design

The behaviour is the design's. These are the places where the build chose, or the design left a
choice to the builder:

1. **The records have a repository of their own** (`db/repos-ib-vision.ts`, `ibVisionReviewRepo`:
   `listForCaptures`, `deleteFor`, `discard`) and the table is in `db/schema-ib.ts`, not in
   `repos-ib-pending.ts` (left to the builder; the size limit decided). The writes of a decision stay
   in `ibPendingRepo` (`confirm`, `confirmMany`, `reject`), inside its transaction.
2. **The two Vision review routes share their entry builder** (`http/routes/vision-review-entries.ts`:
   `KEPT_LIMIT`, `FrozenFill`, `visionReviewEntries`); mean reversion's route no longer holds a copy.
   `captureImageRepo.listKeptIb` is on the HTTP repository surface only.
3. **The page takes its source as props** (`VisionReviewProps` in `visionreviewsources.ts`:
   `MR_VISION_REVIEW`, `IB_VISION_REVIEW`) and `VisionReviewEntry` takes the run link; the app keys
   the page by strategy. There is no thin IB page.
4. **The sweep does a little more than the design says.** The design has it remove the IB records
   of an image it deletes. It does, and it also removes IB records that have no image and no
   waiting IB row (a record whose image delete failed, or a confirm that raced a delete).
5. **While the keep question is open no row action, Edit or Confirm all starts** (the design only
   says that closing the question cancels). Opening the question makes nothing busy: the panel's
   settle buttons stay as they were.
6. **The reply's possible-duplicate count uses all three sources of the list** (stored mark,
   `currentMarks`, `looseMarks`), so the reply, the Telegram message and the upload dialog agree with
   the page.
7. **The Vision review page marks a field with no read value only for an edited fill** (the design
   reused the page as it was, which marks every field whose read value differs from the booked
   one). A fill that arrived without a date and was confirmed as it stands, and a fill decided before
   migration `0026`, would otherwise show fields as changed under an "As read" badge. The "auto"
   tag of the fee is not shown when nothing at all was read (`changedFields`, `feeWasDerived` in
   `VisionReviewEntry.tsx`). Mean reversion's page, which shares the component, loses a mark only on
   its legacy rows (`edited: false` with every read value null).
8. **The keep question is not asked for a screenshot that is kept already, and its second button
   reads "Don't keep"** (the design asks on every reject and every edited confirm, and calls the button
   "Discard"). The flag is only ever raised, so the question could change nothing for a kept
   screenshot, and "Discard" next to a screenshot that stays was untrue. The list of waiting rows carries
   `imageKept` for it (`captureImageRepo.keptIds`); the two body texts say that a screenshot that
   is not kept is deleted once its last fill is decided. The texts are shared with mean reversion,
   whose flag is also only ever raised, so its prompt reads "Don't keep" too (its question is
   still asked on every reject and every edited confirm).
9. **The label count reads "{n} differing from the order"** (`ib.pendingLabelCount.differs`,
   `ib-capture-label-differs`), the design's example read "1 that differs from the order".

## Known limits

- **A day with no sent orders makes the reply say "possible duplicate" for any booked fill of the
  side.** Every booked fill of such a day is loose (it can be tied to no order), so each new row of
  that side is shown marked; the reply and the page agree, and "Confirm all" leaves those rows.
- **When the list of waiting rows empties while the keep question is open**, the question
  disappears without being closed (the component returns early), and the old question can come back
  when rows return. Nothing is sent in between. The reviewers' note: a person cannot reach this (the
  question is modal and nothing re-reads the list under it).
- **Deleting an entry on the Vision review page while fills of that screenshot still wait** removes
  the picture those rows show; they then ask nothing (the next read of the list says `hasImage:
  false`).
- **An edited fill that arrived without a date has its date marked as changed on the page**
  also when only another field was changed (the read date is empty and the fill is edited).
- **Fills decided before migration `0026` have no record**, so a screenshot kept afterwards lists
  without them, and a row that waited across the upgrade shows its fee without the "auto" tag and
  nothing as read.
- **A decision with keep and a delete of the same capture at the same instant take their locks in
  opposite order**, so the database may abort one of them: an error answer, nothing half written,
  and a retry works. Changed by #184 (IB wave 1): `freeze` locks the screenshot row first, as the
  discard does, so a decision and a delete wait for each other instead of deadlocking; "Confirm all"
  locks all its screenshots up front in ascending capture id, so two presses on different runs that
  share screenshots cannot deadlock either.
- **`keepImage: true` sent for a capture with no stored image** answers as usual and keeps nothing.
- **"Don't keep" on a middle fill followed by "Keep for review" on a later one** keeps the
  screenshot with the first fill listed too: the first fill's record was written when it was
  decided, and the flag is raised by the later decision.
- **A confirm with keep that races a delete of the same capture** (`DELETE /api/ib/vision-reviews/:id`
  while the confirm is in flight) can leave a record with no picture until the next start, when the
  sweep removes it. The list keys on kept images, so the record is never shown. Changed by #184 (IB
  wave 1): the decision locks the image row first and, when a discard committed before it, writes no
  record, so none is left to sweep.
- **A decision that asks to keep when the image row is already gone** writes its record and the keep
  update matches nothing; the record is removed by the next sweep. Changed by #184 (IB wave 1): a
  decision whose image row is gone writes neither the record nor the keep; the decision itself
  stands.
- **A fee set by the owner on a row whose fee was read is `fee_overridden` only for a confirm**; a
  reject records no final values and no override.
- **`isIbEdited` calls a row with `detected_at` set and a null read value edited**, except a null
  read fee with no fee, which is not an edit; a null read side, shares, price or date is (no writer
  produces such a row).
- **`ordersForDates` reads every sent row of the given days and keeps the newest in code**; a
  `MAX(id)` subquery would do it in SQL (the orders are small).
- **The demo seed's run G has numbers that follow from the kept screenshot**: today's confirmed main
  fill is booked (three fills in all), and because today's orders have no stored close the app cannot
  tie that fill to a sent order, so the row with no date read is shown as a possible duplicate (three
  marked rows, not two). The row with no date read has three shares, not one, so that the kept
  screenshot's one-share fills are not its twins.

Closed here from `docs/superpowers/followups/2026-11-30-ib-screenshot-intake-followups.md`: the reply
that did not count the day-total marks, `latestForDate` reading the MEDIUMTEXT columns for every day,
the three wordings (the singular "1 that differ from the order", "The list was read again", "Reload
the page") and the demo seed's screenshots that were not images.

## Deferred follow-ups

Code:

- **Value Rebalancing has neither the keep question nor a Vision review page**
  (`#/vr/vision-review` is still "not available yet"); IB's pieces (the records, the keep flag, the
  routes, the page's props) can be repeated for `vr_` tables.
- Close the keep question when the list empties under it (its state is in `useKeepAsk` now).
- Make the keep flag and the record of a decision that races a delete impossible (lock the image row
  in `freeze`), instead of leaving the repair to the sweep.
- Share `dropImageIfDone` with VR and mean reversion (three near copies).

Tests:

- **The keep UPDATE's place inside the transaction is not pinned by a test**, and neither is a
  record insert moved before the transaction in `reject` (the carried reject test passes either way
  while the flip is written through `tx`).
- **The DB suites still leave runs, captures and pending rows in `st_test`** (#150); the new files
  delete their own captures, images and records.
- **No IB page test for a failing delete** (the shared code is covered for mean reversion), and the
  app-level stub for `/api/ib/vision-reviews` has no test that uses it.
- **The smoke does not drive the web**, and the Telegram bot has no keep question: a screenshot read
  from Telegram is kept or deleted by the decisions made on the web.
- The smoke's keep step sends a `seen` that is out of date to make the confirm refuse; it does not
  race two requests.

Documents:

- The task bodies of the plan are as first written; its head and Global Constraints are current.
