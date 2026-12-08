# IB: Settles
Scope: settling an IB run's assumed days ("Filled as assumed" and "Edit and book"), the settle record in `ib_settles`, the orders sent after a settle, the Undo of the latest settle, and a fill's place in its day.
Read with: [Assumed fills](assumed.md), [Writes](writes.md), [States](states-more.md#settle-record).
Main code: `apps/server/src/domain/ib/settle.ts`, `apps/server/src/domain/ib/fill-place.ts`, `apps/server/src/domain/ib/settle-undo.ts`, `apps/server/src/db/repos-ib-settle.ts`, `apps/server/src/http/routes/ib-entries.ts`, `apps/server/src/wire/ib-orders.ts`

## Two ways settle an assumed day
Two ways settle an [assumed day](assumed.md#an-assumed-day): "Filled as assumed" and "Edit and book". Each is one transaction of the settle record, its fills and its marks, under the run lock. Both store each fill's place ([A fill has a place in its day](#a-fill-has-a-place-in-its-day)). Both take the lock of an ended cycle ([The lock](writes.md#the-lock-beginwrite-and-landing)): a day of an ended cycle answers 422 `ib-cycle-closed`. "Filled as assumed" sees assumed days only: the day not counted yet has no assumed fill to book before its close is stored, and the order day has none. "Edit and book" also takes the day not counted yet ([below](#edit-and-book)).
- Code: `apps/server/src/domain/ib/settle.ts` (`settleAsAssumed`, `settleByHand`)
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 2)

## "Filled as assumed"
`POST /api/ib/runs/:id/assumed` with `{ through }` books the assumed fills of every unflagged assumed day up to that day and marks those days `assumed`. The fills are booked as the assumption stands under the lock: source `assumed`, the order's kind and price (none for a MOC order) and the assumed fee, in the order the assumption numbers them, so the stored ids keep that order and no figure moves. A day with nothing assumed filled gets its mark only. A flagged day is left: the owner settles it by hand.

When the booked fills would end the cycle on a morning M, the press stops there: the days from M on are left and listed as `old-cycle` (orders were sent on them for a cycle that is over). It moves no figure within the cycle; when it ends the cycle, the days it leaves from the end morning on stop counting once the next cycle opens.

In this order: `through` that is not a real day is `invalid-date`; a press with no day to book answers at once and writes nothing; then the lock (`landing`); then `checkWrite` on the run with those days booked and marked, whose `ib-settle-first` is answered `ib-settle-with-later` (a booked fill fits only together with a later assumed day; any other code stays as it is); then [the cycle end](#a-settle-that-ends-the-cycle); then `ib-settle-flagged-first` when any day the press leaves (or the day not counted yet) would be judged differently afterwards (another flag or other fills): the owner books the flagged days by hand first. The answer is 200 `{ days, left, fillIds, resent, delivered }`: `days` the days settled, each with its number of fills, and `left` the days up to `through` not settled, each with its flag.
- Code: `apps/server/src/domain/ib/settle.ts` (`settleAsAssumed`, `endAfterBooking`, `leftDays`), `apps/server/src/domain/ib/cycle-end.ts` (`assumedFillsOf`), `apps/server/src/http/routes/ib-entries.ts` (`ibEntriesRouter`)
- Tests: `apps/server/test/http-ib-settle.test.ts`, `apps/server/test/http-ib-settle-left.test.ts`, `apps/server/test/http-ib-settle-candles.test.ts`

## "Edit and book"
`PUT /api/ib/runs/:id/assumed/:date` with `{ fills }` books the owner's fills for one day (at most 50, possibly none: no fills records that nothing filled) as manual fills and marks the day `manual`. The mark settles the day whatever the fills are. The day is an assumed day of the latest cycle, flagged or not, or the assumption's `closePending` day: the newest finished day with sent orders and no stored close ([the not-counted-yet day](assumed.md#an-assumed-day), whose `book` the run detail carries as `plan.closePendingDay`). Once it is marked, the close stored later changes nothing for it (the day is settled, so it is never assumed) and its early take-profit sale stops counting.

In this order (decision 14 of the G5 design): the date (`invalid-date`); the body (`invalid-body` when `fills` is not an array or has more than 50); each fill read as a typed fill, with the day as its date whatever the body says (a typed fill's codes); then the lock (`landing`: `ib-before-start`, `ib-cycle-closed`); then `ib-day-not-assumed` for any day that is neither an assumed day of the latest cycle (a flagged one is accepted) nor the not-counted-yet day (the order day stays refused); then `checkWrite` with its own codes; then [the cycle end](#a-settle-that-ends-the-cycle); then the early-sale check (`checkEarlyLoss`, with `acceptEarlyLoss` the body's): another day's early take-profit that would stop counting is 409 `ib-early-sale-lost` with its dates and nothing is written, while the settled day's own early sale is left out ([the early sale that stops counting](writes.md#the-early-sale-that-stops-counting)).

On the web [the dialog lists the day's orders](web-entries.md#edit-and-book-lists-every-order-of-the-day) (`book`) with how likely each filled; the lines it sends are the fills the owner leaves.

Each line's place follows the typed rule, its box included. The fills that answer a limit order of that day are stored before the others and those after the close last (`limitFirst`), as the assumption counts them; the day's orders are the day's as judged ([A day's orders as judged](assumed.md#a-days-orders-as-judged)), or the newest sent row's for a flagged day and for the day not counted yet. The answer is 201 `{ ids, resent }`, `ids` the owner's own fills.
- Code: `apps/server/src/domain/ib/settle.ts` (`settleByHand`, `limitFirst`), `apps/server/src/domain/ib/booking.ts` (`parseIbFill`, `checkEarlyLoss`)
- Tests: `apps/server/test/http-ib-early-lost-confirm.test.ts`, `apps/server/test/http-ib-settle-by-hand.test.ts`, `apps/server/test/http-ib-settle-by-hand-order.test.ts`, `apps/server/test/http-ib-settle-by-hand-pending.test.ts`
- Spec: `docs/superpowers/specs/2026-12-07-ib-assumptions-design.md` (decision 2)

## A settle that ends the cycle
A settle that ends the cycle ("Filled as assumed" through the sell-out day or later, or an "Edit and book" whose fills sell out) asks first: 409 `ib-cycle-ends` with `book` the days it books before the end morning ([A write that ends the cycle](writes.md#a-write-that-ends-the-cycle)). With `acceptCycleEnd` the 409's `token` ([the token](writes.md#a-write-that-ends-the-cycle); `acceptsEnd`; another token answers the 409 again and writes nothing) it books every open day before the end morning (each assumed day before it is booked as assumed and marked `assumed`) and writes its record with `ended_cycle` true; for "Edit and book" those days come first in the stored ids, then the owner's lines.

It is refused as [an end that a day blocks](writes.md#an-end-that-a-day-blocks) (422 `ib-cycle-end-blocked`), so a "Filled as assumed" press that would end the cycle books nothing then. `ib-settle-with-later` and `ib-settle-flagged-first` keep their meaning for a press that does not end the cycle and for the days it leaves from the end morning on. "Edit and book" is never held to its day's close (`sale-before-close` does not apply: its mark settles the day).
- Code: `apps/server/src/domain/ib/settle.ts` (`settleAsAssumed`, `settleByHand`), `apps/server/src/domain/ib/cycle-end.ts` (`endsCycleAfter`, `bookDays`)
- Tests: `apps/server/test/http-ib-settle-ends.test.ts`, `apps/server/test/http-ib-settle-cycle-end.test.ts`, `apps/server/test/http-ib-settle-blocked.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-fills-vs-assumed-design.md` (decisions 15 and 16)

## The settle record
Every settle writes a record in `ib_settles` in its transaction (`ibSettledDayRepo.settle(runId, { cycleId, how, endedCycle }, days, fills)`): `how` `assumed` ("Filled as assumed") or `manual` ("Edit and book"), `ended_cycle`, and the run's greatest fill and correction ids right after the settle's own fills, `fill_high_id` and `correction_high_id`. The fills (`ib_fills.settle_id`) and the marks (`ib_settled_days.settle_id`) carry its id. A settle that books nothing, marks nothing and does not end the cycle writes no record; a record that ends the cycle is written even then, because it is what locks the cycle. A mark that is already there is kept as it is.

Any other write that ends a cycle writes a record with `how` `close` ([IbClosing](writes.md#ibclosing-an-accepted-end-in-the-writes-transaction)). Marks are written only by the two settles and by an accepted cycle end (`assumed`, for the days it books), and only the Undo of a settle removes them.
- Code: `apps/server/src/db/repos-ib-settle.ts` (`writeSettle`, `writeClosing`, `getIbSettleRepos`)
- Tests: `apps/server/test/db-ib-settle.test.ts`, `apps/server/test/db-ib-settled.test.ts`, `apps/server/test/ib-fakes-settle.test.ts`, `apps/server/test/migration-sql-ib-settles.test.ts`

## Orders sent after a settle
After either settle, by the Telegram button or on the web, when the order day's final orders differ from the ones last sent (or none were sent), they go to every allowed chat and are logged as a `resend` row (`sendChangedOrders`, `resendIfChanged`; nothing for a blocked or provisional plan; their options are in [morning.md](morning.md#sending-changed-orders-sendchangedorders-and-resendifchanged)). Orders that replace earlier ones say so, and the two routes answer `resent` and `delivered` ("Filled as assumed" only when it settled a day). The button's reply goes to the pressing chat. A failed send leaves the settle done ([`sendChangedOrders` never throws](morning.md#sending-changed-orders-sendchangedorders-and-resendifchanged)). When the next cycle cannot be opened after a committed settle or Undo, the failure is logged and the next read opens it (`openNextCycle`, which is `endWrite`: [the lock](writes.md#the-lock-beginwrite-and-landing)).

A typed fill resends nothing; the change it makes to a day whose orders were sent is not sent by itself: it goes out with the next send of changed orders for that day (a gained-candle step, a settle, a settings save, [the start-up check](morning.md#the-passes) of the next start), or when the owner resends. The run detail's `sent` (`none`, `same` or `differs`: the plan against the row last sent for its day, also for a blocked plan; [day-log.md](day-log.md#what-the-log-records-and-what-reads-it-back)) lets the run page say that the shown orders were not sent, differ from the sent ones, or were sent before the plan had none, and the owner resends them (`POST /api/ib/runs/:id/resend`).
- Code: `apps/server/src/wire/ib-orders.ts` (`sendChangedOrders`), `apps/server/src/domain/ib/resend.ts` (`resendIfChanged`), `apps/server/src/domain/ib/settle.ts` (`openNextCycle`)
- Tests: `apps/server/test/http-ib-settle-resend.test.ts`, `apps/server/test/http-ib-settle-late-failure.test.ts`

## Undo the latest settle
`DELETE /api/ib/runs/:id/settles/:settleId` (`undoIbSettle`, `ibSettleRepo.undo`) deletes the newest record of the latest cycle with its fills (as they stand now: an edited fill of it goes too) and its marks in one transaction, so that its days are assumed again, and sends the changed orders of the order day as a settle does. Under the run lock, in this order:
1. 404 `not found`: no such record of the run.
2. 422 `ib-cycle-closed`: the record ended the cycle (this covers the `close` record of an accepted end and the days it booked), or its cycle is not the latest, or the latest cycle has ended.
3. 409 `ib-settle-not-latest`: not the newest record of its cycle.
4. 409 `ib-settle-has-later`: a fill or a correction with an id above the record's `fill_high_id` or `correction_high_id`. A typed fill, a confirm, "Confirm all", a split answer, an owner's split and a cash correction all count; one deleted again no longer does; an edit or a delete of the settle's own fills never does.
5. The booked entries without the record's fills and marks must pass the books check and the cycle-end check on their own (`checkBooked`, their own codes, no remap to `ib-settle-first`).
6. 422 `ib-undo-ends-cycle`: the cycle would end or look ended without them (an older fill edited after the settle can rest on the settle's fills).

Steps 5 and 6 are `undoRefusal` (`why` `books`, then `ends-cycle`); the run detail asks the same function for `blockedBy` ([what the run detail says](#what-the-run-detail-says-about-settles)). An Undo never ends a cycle and asks no acceptance. The answer is `{ days, fills, resent, delivered }`. A settle made before migration `0038`, one that ended its cycle, a typed fill and a confirm cannot be undone.
- Code: `apps/server/src/domain/ib/settle-undo.ts` (`undoIbSettle`, `hasLaterEntry`, `undoRefusal`), `apps/server/src/db/repos-ib-settle.ts` (`undo`)
- Tests: `apps/server/test/ib-settle-undo.test.ts`, `apps/server/test/http-ib-settle-undo.test.ts`, `apps/server/test/ib-settle-undo-predict.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-fills-vs-assumed-design.md` (decision 11)

## What the run detail says about settles
`lastSettle` (`lastSettleView`) is the latest cycle's newest record as `{ id, how, days, fills, at, undoable, blockedBy }`, null for a cycle with no record: `days` the marks that carry its id, ascending; `fills` the fills that carry it now; `at` an ISO instant; `blockedBy` `ended-cycle` (the record ended the cycle) or `later-entry` (a fill or a correction was written after it), `ends-cycle` or `books` exactly when the press would answer `ib-undo-ends-cycle` or a books code (`undoRefusal`, the one rule the Undo applies, run on the detail's order day; `ended-cycle` and `later-entry` come first), null when it can be undone. The web says each in words in place of the button ([the Undo on the web](#the-undo-on-the-web)).

`settledByFills` lists the days of the latest cycle that would be assumed days but for their booked fills: trading days with sent orders, from the cycle's start and the run's `assume_from` (none when that is null), on or before today, with no mark and at least one booked fill that is not a take-profit fill, each with those fills' ids, oldest first.
- Code: `apps/server/src/domain/ib/settle-undo.ts` (`lastSettleView`), `apps/server/src/domain/ib/assumed-views.ts` (`settledByFills`)
- Tests: `apps/server/test/ib-settled-by-fills.test.ts`

## The Undo on the web
The Pending tab shows one line for `lastSettle` (`apps/web/src/components/ib/IbSettleUndo.tsx`, rendered by `IbPendingPanel`: "Last settle: ...", with the reason while it is blocked: one text per `blockedBy`, `BLOCKED_KEY`, among them the two predicted refusals, "without its fills, the fills booked so far would sell every share and end the cycle" and "without its fills, the other booked fills would leave shares or cash below 0") and the button "Undo" with its question. A refused Undo closes its dialog and the refusal is worded on the tab; the dialog acts only on the settle it was opened for; and the panel's busy guard covers the Undo too.
- Code: `apps/web/src/components/ib/IbSettleUndo.tsx` (`IbSettleUndo`, `BLOCKED_KEY`), `apps/web/src/components/ib/IbPendingPanel.tsx` (`IbPendingPanel`)
- Tests: `apps/web/src/components/ib/IbSettleUndo.test.tsx`, `apps/web/src/components/ib/IbSettleUndoBlocked.test.tsx`, `apps/web/src/components/ib/IbPendingPanelUndo.test.tsx`

## A fill has a place in its day
`ib_fills.day_part` (migration `0032`) is `before-close`, `close` or `after-close`, NOT NULL, default `close`, so a fill booked before the migration is at the close. The engine's type is `IbDayPlace` in `packages/strategies/src/ib/take-profit.ts` and the fill's field `IbFill.place` (absent reads as `close`). Within a day the books apply the fills by place ([the order of a day's events](engine.md#the-books-walk-and-the-order-of-a-days-events)), because the average price depends on the order. The assumption numbers a day's assumed fills the same way (`filledRows`), and an assumed id is above every stored one, so the booked fills of a place come before the assumed ones of it.

`placeOfFill` works a booked fill's place out: the place the assumption gave the order the fill answers, when that order was assumed filled (`judged`), wins. Otherwise a take-profit fill of a run whose take-profit type is `normal` is `before-close`, or `after-close` when the owner says so (`afterClose` in the body, a boolean; anything else is `invalid-body`), and every other fill, and every take-profit fill of a LOC take-profit, is `close`.
- Code: `apps/server/src/domain/ib/fill-place.ts` (`placeOfFill`), `packages/strategies/src/ib/books.ts` (`events`, `PLACE_RANK`), `packages/strategies/src/ib/take-profit.ts` (`IbDayPlace`), `apps/server/src/domain/ib/booking.ts` (`parseIbFill`)
- Tests: `apps/server/test/ib-fill-place.test.ts`, `packages/strategies/test/ib-books-place.test.ts`, `apps/server/test/db-ib-fill-place.test.ts`, `apps/server/test/migration-sql-ib-place.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("A fill's place in its day")

## How each path sets a fill's place
- "Filled as assumed" stores the place of the assumed row (`assumedFillsOf`).
- "Edit and book" reads each line as a typed fill, the box included (`settleByHand`); its lines are stored by `limitFirst`.
- A typed fill (`bookIbFillLocked`) follows `placeOfFill` with no `judged`.
- A confirm of a waiting row, and "Confirm all" per row, store the judged place of the order the row is labelled against, else the typed rule, never the box: [what a confirm books](pending.md#a-confirm-books-the-row-as-a-typed-fill) and [how "Confirm all" ranks a day's rows](pending.md#confirm-all-books-a-day-whole-or-not-at-all).
- An edit (`editedPlace`): the stored place stays unless the body has the box or the edit moves the kind to or from `take-profit`; then it is worked out as for a typed fill. The web sends the box only when it ends up different from the stored place (`apps/web/src/components/ib/IbFillDialog.tsx`), so an unrelated edit never moves an old fill, and an old fill at the close cannot be moved to before the close by the box alone: changing its kind away and back does.

`GET /api/ib/runs/:id/fills` carries `dayPart` (`fillDto`). On the web [the fill dialog](web-entries.md#the-fills-tab-and-the-fill-dialog) and the take-profit lines of the "Edit and book" dialog have the box "Filled after the close" for a run whose take-profit is `normal`, when "Which order" is take-profit (`hasBox` in `apps/web/src/components/ib/IbFillDialog.tsx`; `apps/web/src/components/ib/IbAssumedLine.tsx`; a line judged after the close comes ticked); a booked fill's place is shown nowhere else.
- Code: `apps/server/src/domain/ib/cycle-end.ts` (`assumedFillsOf`), `apps/server/src/domain/ib/settle.ts` (`settleByHand`, `limitFirst`), `apps/server/src/domain/ib/booking.ts` (`bookIbFillLocked`, `bookIbFillsLocked`, `editedPlace`), `apps/server/src/domain/ib/pending-list.ts` (`listIbPendingPlaced`), `apps/server/src/domain/ib/pending.ts` (`editIbPending`), `apps/server/src/domain/ib/pending-all.ts` (`rankOf`), `apps/server/src/domain/ib/entry-views.ts` (`fillDto`), `apps/web/src/components/ib/IbFillDialog.tsx`, `apps/web/src/components/ib/IbAssumedLine.tsx`
- Tests: `apps/server/test/http-ib-fills-place.test.ts`, `apps/server/test/http-ib-settle-place.test.ts`, `apps/web/src/components/ib/IbFillDialogPlace.test.tsx`

## Known limits
- A typed fill's change to the orders of a day already sent is not sent by itself: it goes out with the next send of changed orders for that day (for example the start-up check of the next start, decision 1 of the G6 design) or by "Resend".
- "Filled as assumed" books the assumption as it stands when it is pressed, which after a late candle can differ from what the message above it showed: `docs/superpowers/followups/2026-12-01-ib-candles-in-use-followups.md`.
- No Undo of a settle older than the latest, of one made before this change or of one that ended its cycle, and no Telegram text speaks of the Undo: `docs/superpowers/followups/2026-12-04-ib-fills-vs-assumed-followups.md`.
- A cycle end is refused while a day before it is flagged or waits for its close, so a press that would end the cycle books nothing: `docs/superpowers/followups/2026-12-04-ib-fills-vs-assumed-followups.md`.
