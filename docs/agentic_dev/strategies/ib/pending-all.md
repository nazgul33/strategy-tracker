# IB: Waiting rows, Confirm all
Scope: which waiting rows "Confirm all" books, how it books a day whole or not at all, a refused day, a day that would end the cycle, an error that is not a refusal and its answer.
Read with: [Waiting rows](pending.md), [Writes](writes.md), [Capture](capture.md).
Main code: `apps/server/src/domain/ib/pending-all.ts`, `apps/server/src/domain/ib/booking.ts`, `apps/server/src/http/routes/ib-pending.ts`, `apps/server/src/db/repos-ib-pending.ts`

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
1. The day's waiting rows are read again with their labels and marks (`listIbPendingPlaced` with that day and the read's parts, as [a confirm reads its day](pending.md#a-confirm-checks-what-the-page-showed)), the rows that go in are chosen from that fresh read and its skips are counted from it.
2. The rows are ordered by `rankOf`, by the place the row's fill is stored with (worked out once, from the run as re-read under the lock, and handed to the booking as the place to store, so the two cannot differ): before the close, then buys at the close, then sells at the close, then after the close; then by id (ids follow the order the books apply the day's fills in).
3. They are checked together as one write and stored in one transaction with their status flips, or not at all: `bookIbFillsLocked` (one `landing`, one `checkWrite` over every would-be fill built by `wouldBeFills`, each row read as `confirmBody` reads a single confirm's), then `ibPendingRepo.confirmMany`. `confirmMany` flips every row with the guarded `WHERE status = 'pending'`, inserts every fill in the order given, freezes a record for each (it never keeps a screenshot) and rolls everything back when one row is not waiting (answer null): then every row that was to go in is listed refused `ib-not-pending`, with no `by` (the day's skipped rows are counted as skips, not listed).
4. After the day's lock is released, `dropIbImageIfDone` runs for each capture of the rows it booked.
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
A day whose booking would end the cycle stops the press before it: `cycleEnds: { date, endsOn, seq, book, token, leaves }`, the day's rows stay waiting and its skipped rows are not counted. With `{ acceptCycleEnd: <token>, acceptCycleEndOn: <date> }` that day is booked with the open days before the end and the press goes on: an end is accepted only on the day the warning named and only by an equal token (an earlier day that now ends the cycle stops the press with its own `cycleEnds`, as does a changed end on the named day). One end only: a later day that would end the new cycle stops the press again. In process, `true` with no `acceptCycleEndOn` accepts the first end (tests only). A day whose end is blocked is refused like any refused day and the press goes on, `cycleEndBlocked: { date, days }` naming the first. A day whose rows are a sell-out that needs earlier assumed buys ([writes-ends.md](writes-ends.md#a-sell-out-that-needs-assumed-buys)) asks with those days in `book` (the day pressed is not one of them), or is blocked when a day it would book has a row still waiting (`rows-waiting`): the press books the oldest day first, so a row of an earlier day that the press leaves (a duplicate mark, another label) blocks the end.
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
