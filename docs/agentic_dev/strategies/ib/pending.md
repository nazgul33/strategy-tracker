# IB: Waiting screenshot rows, confirm and "Confirm all"
Scope: the routes of an IB run's waiting screenshot rows (list, edit, confirm, reject, "Confirm all"), what a confirm books, how "Confirm all" books day by day, and the counts of waiting rows.
Read with: [capture.md](capture.md), [vision-review.md](vision-review.md), [web-entries.md](web-entries.md), [States](states-more.md#waiting-screenshot-row).
Main code: `apps/server/src/http/routes/ib-pending.ts`, `apps/server/src/domain/ib/pending.ts`, `apps/server/src/domain/ib/pending-list.ts`, `apps/server/src/domain/ib/pending-all.ts`, `apps/server/src/domain/ib/booking.ts`, `apps/server/src/db/repos-ib-pending.ts`, `apps/web/src/components/ib/IbPendingRows.tsx`

How rows arrive, their labels and their marks: [capture.md](capture.md). What a decision records and whether the screenshot is kept: [vision-review.md](vision-review.md).

## The routes under `/api/ib/runs/:id/pending`
| Route | Answer |
| --- | --- |
| `GET /api/ib/runs/:id/pending` | 200, the waiting rows by day, then id ([the list](#the-list)) |
| `PUT /:pid` | 204, the row edited ([edit](#editing-a-waiting-row)) |
| `POST /:pid/confirm` | 201 `{ fillId, resent, delivered }` ([confirm](#a-confirm-books-the-row-as-a-typed-fill)) |
| `POST /confirm-all` | 200, the result ([Confirm all](#the-answer-of-confirm-all)) |
| `POST /:pid/reject` | 204 |

Every route answers 404 `{ error: 'not found' }` for an unknown run, a run of another strategy or a malformed id, and a row of another run or an unknown row id is 404 too. A row that is not waiting any more is 409 `ib-not-pending`, a row that reads otherwise than `seen` says is 409 `ib-pending-changed`, and a confirm that would end the cycle without `acceptCycleEnd` (that 409's token) is 409 `ib-cycle-ends` with the row kept waiting, and a confirm that would make another day's early sale stop counting is 409 `ib-early-sale-lost` unless `acceptEarlyLoss: true` ([a confirm](#a-confirm-books-the-row-as-a-typed-fill)): the 409s of these routes (`ibFail` in `apps/server/src/http/routes/ib-entries.ts`). Any other refusal is 422 with the code of a typed fill (`ib-cycle-closed` for a row dated in an ended cycle, `ib-cycle-end-blocked` for an end a day blocks). Prices in the answers are bigint figures as strings (`jsonBig`). The screenshot is deleted once its last waiting row is decided, unless it is kept (`dropImageIfDone`, see [vision-review.md](vision-review.md#the-screenshot-goes-with-its-last-decision-unless-kept)).
- Code: `apps/server/src/http/routes/ib-pending.ts` (`ibPendingRouter`), `apps/server/src/http/routes/ib-entries.ts` (`ibRouteHelpers`, `ibFail`, `CONFLICTS`), `apps/server/src/http/routes/ib.ts` (`ibPendingRouter`)
- Tests: `apps/server/test/http-ib-pending.test.ts`, `apps/server/test/http-ib-pending-confirm.test.ts`, `apps/server/test/http-ib-pending-confirm-all.test.ts`

## The list
`GET` lists the waiting rows by day, then id (`listIbPendingDays`; the run's rows are labelled and marked together, see [capture.md](capture.md)), each with:
- its `label` and `edited` (see [vision-review.md](vision-review.md#an-edited-row); the values read are not returned);
- `orderKind`: the kind the owner saved on the row, null for none;
- `bookKind`: what a confirm books: the saved kind, else the matched order's, else none (null);
- `settledByHand`: its day carries a `manual` mark ("Edit and book");
- `cycleClosed`: its date is on or after the first cycle's start and before the latest cycle's start, or the latest cycle has ended (worked out with the parts loaded for the order day, `latestEnded` with the cycle's newest settle record): it cannot be booked. The route opens the next cycle first, under the run lock, and then lists with the parts that open returned (`openedParts`; `listIbPending`'s `parts`: one load), so a row dated the end morning M is in the new cycle and is open. `inEndedCycleOf` stays pure: where the replay finds the latest cycle ended on M with a next cycle to open (`nextCycleAt`: not waiting, funded) and no cycle opened yet, a row dated before M is closed and one dated on or after M is not; any other ended latest cycle (a record that locks it, an end the order day has not reached, no funds for the next) closes every row. A run with no cycle reads true for every row. A row dated before the run began is in no cycle, and its confirm answers `ib-before-start`;
- `order`, the order it matches: side, type, kind, price, shares, the assumed `outcome` and `fillPrice` (both null for a `not-checked` row that names an order); null for `not-expected`, `no-orders` and a `not-checked` row that names none;
- `dupPrice` (the shown mark), `orderPrice`, `dateRead`, `dateAfterToday` (dated after New York's today; a confirm of such a row is refused with the typed fill's `fill-date-in-future` until its date is edited), `hasImage` (its capture still has an image) and `imageKept`.

`imageKept`: the row's capture has an image whose `keep` flag is raised, read with the images by `captureImageRepo.keptIds` in `listIbPendingDays`. A decision on such a row records as before, and the screenshot stays kept whatever `keepImage` says.
- Code: `apps/server/src/domain/ib/pending-list.ts` (`listIbPendingDays`, `listIbPendingPlaced`, `inEndedCycleOf`, `IbPendingView`), `apps/server/src/http/routes/ib-pending.ts` (`ibPendingRouter`), `apps/server/src/domain/ib/read-open.ts` (`openedParts`), `apps/server/src/db/repos-vision.ts` (`keptIds`)
- Tests: `apps/server/test/ib-pending.test.ts`, `apps/server/test/ib-assumption-once.test.ts`, `apps/server/test/ib-pending-list-open.test.ts`, `apps/server/test/ib-pending-settled-by-hand.test.ts`, `apps/server/test/http-ib-pending.test.ts`

## Editing a waiting row
`PUT /:pid` edits a row under the run lock and answers 204. The row must be waiting (404, 409 `ib-not-pending`). The body is read as a typed fill (`parseIbFill`, with any date allowed so that a row dated after today can be moved back, and the box `afterClose` not read: a waiting row has no place): side, shares, price, fee (absent, null or an empty string clears it) and `filledOn`, with the typed fill's 422 codes. `orderKind` is read as a typed fill reads it: absent or null stores null, a kind of `ORDER_KINDS` stores it, any other value is 422 `invalid-order-kind`. The kind is the owner's statement of what the fill is, so it does not make the row `edited` and is not in the vision review record. An edit does not change `dateRead` (a row that arrived without a date stays out of "Confirm all") nor what was read (the `detected_*` columns).
- Code: `apps/server/src/domain/ib/pending.ts` (`editIbPending`, `loadIbPending`), `apps/server/src/domain/ib/booking.ts` (`parseIbFill`, `ORDER_KINDS`), `apps/server/src/db/repos-ib-pending.ts` (`update`)
- Tests: `apps/server/test/ib-pending-kind.test.ts`, `apps/server/test/http-ib-pending.test.ts`

## The bodies of a confirm and a reject
- `POST /:pid/confirm` takes `{ seen: { label, kind, marked }, keepImage, acceptCycleEnd, acceptEarlyLoss }`. `seen` is required, read by `parseSeen`: the row's label, its `bookKind` or null, and whether its `dupPrice` was non-null. An absent `seen`, or one that is not an object of that shape, is 422 `invalid-body`, answered before the row is read, so also for a decided or unknown row. `keepImage: true` keeps the screenshot (`parseKeepImage`: only `true` does; no body or any other value does not). `acceptCycleEnd: <token>` accepts that the confirm ends the cycle (`readAccept`: only the 409's token, 12 lowercase hex characters, counts; a bare `true` does not).
- `POST /confirm-all` takes no `keepImage` and reads only `acceptCycleEnd` and `acceptCycleEndOn` from its body.
- `POST /:pid/reject` takes an optional body `{ keepImage }`, read the same way as a confirm's.
- Code: `apps/server/src/domain/ib/pending.ts` (`parseSeen`, `parseKeepImage`, `IbSeen`), `apps/server/src/domain/ib/write-errors.ts` (`readAccept`)
- Tests: `apps/server/test/ib-pending-confirm-seen.test.ts`, `apps/server/test/http-ib-pending-keep.test.ts`

## A confirm books the row as a typed fill
`confirmIbPending` books the row as a fill under the write rule of a typed fill: `bookIbFillLocked`, in one hold of the run lock that reads the run once (`beginWrite`) and lists the row and books it on those parts, so every check of a typed fill applies (`checkWrite`, `ib-settle-first` included; the order of the checks is in [writes.md](writes.md#the-order-of-a-writes-checks)) and a refusal leaves the row waiting. The fill has:
- source `capture` and the row's order price;
- the row's `bookKind` as its order kind: the kind the owner saved on the row, else the kind of the order the row is labelled against (named by `as-expected`, `differs`, `already-booked` and a `not-checked` row that names an order), else none. A saved kind wins and may be set on any row, with or without a matched order; labels and marks do not read it;
- the fee read, or the automatic fee at the cycle's fee rate when none was read (`confirmBody`, `withFee`);
- the place the assumption gives the order the row is labelled against, when that order was assumed filled and the book kind is its kind (`judged`, from `listIbPendingPlaced`), else the place of a typed fill, never the box (see [settles.md](settles.md#how-each-path-sets-a-fills-place) on a fill's place). A take-profit row of a day not checked yet (no stored close) takes the place of the day's candle judgement (`judgeDay`, run with the day's `before`) when its matched order is the judged one (identity) and a candle showed it filled (`labelUnchecked`, `judgement` of `loadDaysExpected`); its label stays `not-checked`, with no outcome or fill price. Any other row of that day gets the typed rule.

The row turns `confirmed` in the same transaction as the fill's insert, the frozen record and, for `keepImage`, the keep flag (`ibPendingRepo.confirm`, whose guarded update `WHERE status = 'pending'` answers null, read as `ib-not-pending`, for a row that stopped waiting). A single confirm is held to the early-sale check of a typed fill (`refuseEarlyLoss`, after the cycle-end check): a confirm that would make another day's early take-profit stop counting is 409 `ib-early-sale-lost` with the dates, the row keeps waiting, and the body's `acceptEarlyLoss: true` books it ([the early sale that stops counting](writes.md#the-early-sale-that-stops-counting)); "Confirm all" has no such check. After the lock is released, `dropImageIfDone` runs, then the route sends the changed orders.
- Code: `apps/server/src/domain/ib/pending.ts` (`confirmIbPending`, `confirmBody`), `apps/server/src/domain/ib/booking.ts` (`bookIbFillLocked`, `withFee`, `WriteRead`), `apps/server/src/domain/ib/pending-list.ts` (`listIbPendingPlaced`), `apps/server/src/domain/ib/pending-labels.ts` (`labelUnchecked`), `apps/server/src/domain/ib/pending-days.ts` (`loadDaysExpected`), `apps/server/src/db/repos-ib-pending.ts` (`confirm`)
- Tests: `apps/server/test/ib-pending-confirm-place.test.ts`, `apps/server/test/ib-pending-confirm.test.ts`, `apps/server/test/ib-pending-confirm-refusals.test.ts`, `apps/server/test/ib-pending-confirm-booked.test.ts`, `apps/server/test/ib-pending-kind.test.ts`, `apps/server/test/http-ib-pending-place.test.ts`, `apps/server/test/http-ib-early-lost-confirm.test.ts`
- Spec: `docs/superpowers/specs/2026-12-09-ib-safe-candles-design.md` (decision 7)

## A confirm checks what the page showed
Under the same lock hold, before anything is written, the row's day is read again (`listIbPendingPlaced`, the read behind `listIbPendingDays`, with that day: labels, matching and the loose rule are all per day, so the day alone is the day of the full list). When the row's label, its `bookKind` (none read as null) or `dupPrice !== null` differs from `seen`, the confirm throws `ib-pending-changed` and writes nothing. So a confirm from a page that was stale (the day was booked with "Filled as assumed" since) is refused instead of being booked on top.
- Code: `apps/server/src/domain/ib/pending.ts` (`confirmIbPending`)
- Tests: `apps/server/test/ib-pending-confirm-seen.test.ts`

## What a confirmed fill settles
No `ib_settled_days` mark is written. As a typed fill does, the confirmed fill settles its day while it is there, unless its order kind is `take-profit`, which stands in for that day's take-profit order only and leaves the rest of the day assumed. After a confirm or a "Confirm all", the orders of the order day are sent again when they changed, as after the two settles (`sendChangedOrders`); both answers carry `resent`, and the send never rejects. A confirm that ends the cycle books the cycle's open assumed days with it and writes a `close` record through `ibPendingRepo.confirm`'s closing, in the same transaction as the row's flip (the cycle end: [writes.md](writes.md#ibclosing-an-accepted-end-in-the-writes-transaction)).
- Code: `apps/server/src/wire/ib-orders.ts` (`sendChangedOrders`), `apps/server/src/http/routes/ib-entries.ts` (`resendAfter`), `apps/server/src/db/repos-ib-pending.ts` (`confirm`), `apps/server/src/db/repos-ib-settle.ts` (`writeClosing`)
- Tests: `apps/server/test/ib-pending-confirm-ends.test.ts`, `apps/server/test/ib-pending-confirm-day.test.ts`

## A reject
`rejectIbPending`, under the run lock: the row must be waiting (404, 409 `ib-not-pending`); `ibPendingRepo.reject` flips it to `rejected` with the guarded update and freezes its record (and the keep flag for `keepImage`) in one transaction; then `dropImageIfDone` runs, still inside the lock. A rejected row stays an entry of later matching (see [capture.md](capture.md)).
- Code: `apps/server/src/domain/ib/pending.ts` (`rejectIbPending`), `apps/server/src/db/repos-ib-pending.ts` (`reject`)
- Tests: `apps/server/test/ib-pending-keep.test.ts`, `apps/server/test/http-ib-pending.test.ts`

## Which rows "Confirm all" books
`confirmAllIbPending` books the rows that need no second look: labelled `as-expected`, not marked as a possible duplicate (the mark the list shows, stored or computed) and dated from the screenshot (`dateRead`). Each waiting row of a day is counted once, by the first reason that holds:
1. a row dated in an ended cycle (`cycleClosed`): `skippedClosedCycle`;
2. a row of a day settled with "Edit and book" (a `manual` mark; a day with an `assumed` mark is not skipped for it): `skippedSettledByHand`;
3. a marked row: `skippedDuplicates`;
4. an unmarked row with no date read: `skippedUndated`;
5. any other unmarked row (it has a date read) that is not `as-expected`, or that is `as-expected` with a saved kind that is not the matched order's kind: `skippedLabel`;
6. the rest go in.

A day with no row to book only counts its skips. A single confirm keeps its own path (`bookIbFillLocked`): it books a marked, undated, settled-by-hand or otherwise labelled row under the checks of a typed fill, while a `cycleClosed` row is refused by `landing` (422 `ib-cycle-closed`) unless an earlier check of a typed fill refuses it first: `fill-date-in-future` (`parseIbFill`) for a row dated after today, `ib-before-start` (`landing`'s first check) for a row dated before the run began, which reads `cycleClosed` once the latest cycle has ended.
- Code: `apps/server/src/domain/ib/pending-all.ts` (`confirmAllIbPending`, `confirmDay`)
- Tests: `apps/server/test/ib-pending-confirm-all.test.ts`, `apps/server/test/ib-pending-settled-by-hand.test.ts`

## "Confirm all" books a day whole or not at all
It works one day at a time, oldest first; the days are those of the waiting rows when the press arrives (one unlocked read of `ibPendingRepo.listForRun`, for the dates only). Each day (`confirmDay`) runs in one hold of the run lock, which first reads the run once (`beginWrite`: the run read again and the next cycle opened, so a row dated the end morning is booked) and passes that read on to the listing, the booking and `namedRefusals`:
1. The day's waiting rows are read again with their labels and marks (`listIbPendingPlaced` with that day and the read's parts, as [a confirm reads its day](#a-confirm-checks-what-the-page-showed)), the rows that go in are chosen from that fresh read and its skips are counted from it.
2. The rows are ordered by `rankOf`, by the place the row's fill is stored with: before the close, then buys at the close, then sells at the close, then after the close; then by id (ids follow the order the books apply the day's fills in).
3. They are checked together as one write and stored in one transaction with their status flips, or not at all: `bookIbFillsLocked` (one `landing`, one `checkWrite` over every would-be fill built by `wouldBeFills`, each row read as `confirmBody` reads a single confirm's), then `ibPendingRepo.confirmMany`. `confirmMany` flips every row with the guarded `WHERE status = 'pending'`, inserts every fill in the order given, freezes a record for each (it never keeps a screenshot) and rolls everything back when one row is not waiting (answer null): then every row that was to go in is listed refused `ib-not-pending`, with no `by` (the day's skipped rows are counted as skips, not listed).
4. After the day's lock is released, `dropImageIfDone` runs for each capture of the rows it booked.
- Code: `apps/server/src/domain/ib/pending-all.ts` (`confirmDay`, `rankOf`), `apps/server/src/domain/ib/booking.ts` (`bookIbFillsLocked`), `apps/server/src/domain/ib/entry.ts` (`wouldBeFills`, `landing`, `checkWrite`), `apps/server/src/db/repos-ib-pending.ts` (`confirmMany`)
- Tests: `apps/server/test/ib-pending-confirm-day.test.ts`, `apps/server/test/ib-pending-list-open.test.ts`, `apps/server/test/ib-pending-rank.test.ts`, `apps/server/test/db-ib-pending.test.ts`

## A refused day names the fill it failed on
When the day's check refuses with a `DomainError` (other than a cycle end), nothing of the day is written, the press goes on with the next day, and the fill the check failed on is named under the same lock hold, on the day's own `beginWrite` read (`namedRefusals`, which writes nothing):
1. a row that fails on its own when read as a typed fill (`parseIbFill` of its `confirmBody`) is named with its own code, every such row;
2. otherwise the rows in storing order are checked as growing prefixes with the check alone (`checkIbFillsLocked`), and the last row of the shortest refused prefix is named with that prefix's code;
3. with no refused prefix, every row carries the day's code.

Only the rows that were to go in are listed; the day's skipped rows are counted as skips. The named rows are listed `{ id, error }` and every other row that was to go in `{ id, error: 'ib-confirm-day-held', by }`, `by` the id of the first named row. A day refused with `ib-cycle-end-blocked` lists every row that was to go in with that code and no `by`.
- Code: `apps/server/src/domain/ib/pending-all.ts` (`namedRefusals`), `apps/server/src/domain/ib/booking.ts` (`checkIbFillsLocked`, `parseIbFill`)
- Tests: `apps/server/test/ib-pending-confirm-named.test.ts`, `apps/server/test/ib-pending-confirm-refusals.test.ts`

## A day that would end the cycle
A day whose booking would end the cycle stops the press before it: `cycleEnds: { date, endsOn, seq, book, token, leaves }`, the day's rows stay waiting and its skipped rows are not counted. With `{ acceptCycleEnd: <token>, acceptCycleEndOn: <date> }` that day is booked with the open days before the end and the press goes on: an end is accepted only on the day the warning named and only by an equal token (an earlier day that now ends the cycle stops the press with its own `cycleEnds`, as does a changed end on the named day). One end only: a later day that would end the new cycle stops the press again. In process, `true` with no `acceptCycleEndOn` accepts the first end (tests only). A day whose end is blocked is refused like any refused day and the press goes on, `cycleEndBlocked: { date, days }` naming the first. A day whose rows are a sell-out that needs earlier assumed buys ([writes.md](writes.md#a-sell-out-that-needs-assumed-buys)) asks with those days in `book` (the day pressed is not one of them), or is blocked when a day it would book has a row still waiting (`rows-waiting`): the press books the oldest day first, so a row of an earlier day that the press leaves (a duplicate mark, another label) blocks the end.
- Code: `apps/server/src/domain/ib/pending-all.ts` (`confirmDay`, `confirmAllIbPending`)
- Tests: `apps/server/test/ib-pending-confirm-ends.test.ts`, `apps/server/test/ib-pending-confirm-all-token.test.ts`, `apps/server/test/http-ib-fills-one-step.test.ts`

## An error that is not a refusal
An error that is not a `DomainError` ends the press as `IbConfirmAllAborted`, which carries the result so far and the cause. The route sends the orders that the days booked before it changed (only when `confirmed` is above 0, never rejecting) and then raises the cause, which answers 500. The web adds "Some of them may have been booked." (`ib.confirmAll.maybeBooked`).
- Code: `apps/server/src/domain/ib/pending-all.ts` (`IbConfirmAllAborted`), `apps/server/src/http/routes/ib-pending.ts` (`ibPendingRouter`)
- Tests: `apps/server/test/http-ib-pending-confirm-abort.test.ts`

## The answer of "Confirm all"
200 `{ confirmed, refused, skippedDuplicates, skippedUndated, skippedLabel, skippedSettledByHand, skippedClosedCycle, cycleEnds, cycleEndBlocked, resent, delivered }` (`cycleEnds` and `cycleEndBlocked` null when they did not happen). The orders are sent again once, after the last day, and only when something was booked (`resent` and `delivered` are false otherwise).
- Code: `apps/server/src/domain/ib/pending-all.ts` (`IbConfirmAllResult`), `apps/server/src/http/routes/ib-pending.ts` (`ibPendingRouter`)
- Tests: `apps/server/test/http-ib-pending-confirm-all.test.ts`

## The counts
`waitingCount` (the number of waiting rows, `ibPendingRepo.countPending`) is on the IB run detail and in the runs list, next to `pendingCount` (open assumed days). These follow them:
- the run page's banners and the Pending tab's count ([the run page](web.md#the-run-page), [its tabs](web.md#the-run-pages-tabs));
- the runs list's badges ([the runs list](web.md#the-runs-list));
- `#/ib/pending` ([the IB Pending page](web.md#the-ib-pending-page));
- the dashboard's waiting figure of an IB run ([dashboard.md](../../shared/dashboard.md#shares-cash-and-waiting-of-each-strategy));
- `/status` ([telegram-days.md](telegram-days.md#status-and-orders)).
- Code: `apps/server/src/domain/ib/runs.ts` (`loadIbDetail`, `loadIbSummaries`), `apps/server/src/domain/ib/view.ts` (`buildIbDetail`, `buildIbSummary`), `apps/server/src/domain/dashboard.ts` (`ibWaiting`), `apps/server/src/wire/ib-status.ts` (`ibStatusBlocks`), `packages/telegram/src/ib-status.ts` (`renderIbStatus`), `apps/web/src/pages/IbRun.tsx` (`openCount`), `apps/web/src/pages/IbRuns.tsx` (`waitingCount`), `apps/web/src/pages/IbPending.tsx` (`waitingCount`)
- Tests: `apps/server/test/http-ib-runs-assumed.test.ts`, `apps/server/test/dashboard-ib.test.ts`, `apps/web/src/pages/IbPending.test.tsx`, `apps/web/src/pages/IbRunPending.test.tsx`

## Where the rows are shown and uploaded
"Upload screenshot" is on an IB run's page (pinned to the run) and on `#/ib/pending` (strategy `ib`). How the Pending tab lays the rows out by day: [web-entries.md](web-entries.md#the-pending-tab-says-what-a-confirm-does); its warnings and buttons: [web-entries.md](web-entries.md#the-pending-tab-assumed-days-and-the-settles); the keep question: [vision-review.md](vision-review.md).
- Code: `apps/web/src/components/ib/IbPendingRows.tsx` (`IbPendingRows`), `apps/web/src/components/ib/IbPendingRowTable.tsx` (`IbPendingRowTable`), `apps/web/src/pages/IbRun.tsx` (`UploadDialog`), `apps/web/src/pages/IbPending.tsx` (`UploadDialog`)
- Tests: `apps/web/src/components/ib/IbPendingRows.test.tsx`, `apps/web/src/components/ib/IbPendingRowsDay.test.tsx`, `apps/web/src/pages/IbPendingUpload.test.tsx`, `apps/web/src/pages/IbRunUpload.test.tsx`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 3, "The Pending tab")

## Known limits
- With more than 10 calendar days of missing closes, `apps/server/src/domain/ib/pending-days.ts` (it looks back at most 10 days for the previous close) and `earlyDaysOf` (through `parts.closes` to the cycle start) can read different previous closes: `docs/superpowers/followups/2026-12-09-ib-safe-candles-followups.md`.
- Two equal fills with no order price, confirmed one at a time: the second shows as a possible duplicate: `docs/superpowers/followups/2026-11-30-ib-screenshot-intake-followups.md`.
- A fill dated after today is never "as expected", so "Confirm all" leaves it: `docs/superpowers/followups/2026-11-30-ib-screenshot-intake-followups.md`.
