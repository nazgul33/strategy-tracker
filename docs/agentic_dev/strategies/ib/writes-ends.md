# IB: Writes that end a cycle
Scope: a write that ends a cycle (409 and 422), an end that a day blocks, `IbClosing` in the write's transaction, and a sell-out that needs assumed buys.
Read with: [Writes](writes.md), [Assumed fills](assumed.md), [Settles](settles.md), [States](states.md#cycle).
Main code: `apps/server/src/domain/ib/cycle-end.ts`, `apps/server/src/domain/ib/write-errors.ts`, `apps/server/src/domain/ib/booking.ts`, `apps/server/src/db/repos-ib-settle.ts`

## A write that ends the cycle
`guardCycleEnd` runs `endsCycleAfter(then, cycle, horizon, saleDay)` after `checkWrite`. `horizonOf` is the later of the order day and the trading day after the newest date the write writes, so that a sell-out typed during its own day is caught at the write.

The write ends the cycle when the replay of the latest cycle, with the run as the write would leave it, finds it ended on the same morning M with the booked entries alone and with every assumed fill that counts, and no recorded split of the cycle is unanswered before M (or on M while shares were held). An end that rests on an unanswered split is no end: the write is taken and the cycle waits on the split, and the write that answers the split gets the warning. Neither is an end that only an assumed sell-out finds.

Such a write is refused with 409 `ib-cycle-ends` (`IbCycleEndsError`: `endsOn`, `seq`, `book`, the days and fills the accepted write books (prices in `book` are decimal strings, `jsonBig`), `token` and `leaves`) unless the request accepts that end. The token (`endToken`) is the first 12 hex characters of the SHA-256 of `JSON.stringify([endsOn, seq, book])`, `book` as `bookDays` gives it: the same run state gives the same token. `leaves` (`endsCycleAfter`'s `ends.leaves`) are the trade dates, ascending, of the orders sent on or after `endsOn`; they are not part of the token.

A request accepts the end by `acceptCycleEnd: <token>`. `readAccept` reads it only as a string of 12 lowercase hex characters; a bare `true` over HTTP, an upper-case or short string reads as not accepted, so the write answers 409 again. `acceptsEnd` decides for `guardCycleEnd`, `guardWrite`, `settleAsAssumed` and `settleByHand`: an equal token accepts, an unequal one answers the 409 with the new book and token and writes nothing (the run changed since the warning, or the clock passed the day's close and moved the order day). In process `acceptCycleEnd: true` accepts any end (tests only; no production path passes it). `acceptEarlyLoss` counts only when exactly `true`; `acceptCycleEndOn` is a date, read by "Confirm all" ([a day that would end the cycle](pending-all.md#a-day-that-would-end-the-cycle)). The domain functions take them as `IbWriteAccept`.
- Code: `apps/server/src/domain/ib/cycle-end.ts` (`guardCycleEnd`, `endsCycleAfter`, `horizonOf`, `bookDays`, `endToken`, `acceptsEnd`, `cycleEndsError`), `apps/server/src/domain/ib/write-errors.ts` (`IbCycleEndsError`, `readAccept`, `IbWriteAccept`), `apps/server/src/http/app.ts` (`jsonBig`)
- Tests: `apps/server/test/ib-cycle-end.test.ts`, `apps/server/test/http-ib-cycle-end.test.ts`, `apps/server/test/ib-booking-cycle-end.test.ts`, `apps/server/test/ib-cycle-end-token.test.ts`, `apps/server/test/http-ib-cycle-end-token.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-fills-vs-assumed-design.md` (decision 15)

## An end that a day blocks
An end that a day before M blocks is refused with 422 `ib-cycle-end-blocked` (`IbCycleEndBlockedError`: `endsOn`, `seq` and `days: [{ date, why, flag? }]`, ascending), whatever the request accepts, and writes nothing. A day blocks it when it is:
- a flagged assumed day: `why: 'flagged'`, with its `flag`;
- the day not counted yet, or the order day with its orders out, no stored close and not settled: `wait-close`;
- the write's own day when the write is a take-profit sale and its close is not stored: `sale-before-close`, because a take-profit fill settles nothing ("Confirm all" counts a day as a sale only when every row of it is one);
- a day [a sell-out books](#a-sell-out-that-needs-assumed-buys) with a screenshot row still waiting: `rows-waiting`; the owner confirms or rejects the row first.

The owner books such a day by hand or waits for its close (the evening job stores it from 17:00 New York).
- Code: `apps/server/src/domain/ib/cycle-end.ts` (`endsCycleAfter`), `apps/server/src/domain/ib/write-errors.ts` (`IbCycleEndBlockedError`), `apps/server/src/domain/ib/booking.ts` (`saleDayOf`, `bookIbFillsLocked`)
- Tests: `apps/server/test/ib-cycle-end.test.ts`, `apps/server/test/http-ib-settle-blocked.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-fills-vs-assumed-design.md` (decision 17)

## IbClosing: an accepted end in the write's transaction
An accepted end is stored in the write's own transaction: the store methods take an optional `IbClosing` (`ibFillRepo.insert`, `update` and `deleteById`, `ibCorrectionRepo.insert`, `ibPendingRepo.confirm` and `confirmMany`, and the settle). The closing writes a record in `ib_settles` with `ended_cycle` true (`how` `close` for a write that is no settle), books the assumed fills of the assumed days of the cycle before M exactly as "Filled as assumed" books them (source `assumed`, the order's kind, price and place, the assumed fee), and writes an `assumed` mark for each of those days, all carrying the record's id. The record locks the cycle until the order day reaches M.
- Code: `apps/server/src/domain/ib/cycle-end.ts` (`closingOf`, `assumedFillsOf`), `apps/server/src/db/repos-ib-settle.ts` (`writeClosing`), `apps/server/src/db/repos-ib.ts` (`inTransaction`)
- Tests: `apps/server/test/ib-booking-cycle-end.test.ts`, `apps/server/test/db-ib-settle.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-fills-vs-assumed-design.md` (decision 16)

## A sell-out that needs assumed buys
When `checkWrite` refuses `ib-settle-first` and the write would end the cycle once the earlier assumed days are booked, it asks once (`guardWrite`, `settleFirstEnd`). `pre`: the unflagged assumed days before the write's day; `then'`: the write with their fills booked and marked `assumed`. If `checkWrite(then')` passes and `endsCycleAfter(then')` finds an end, the 409 `ib-cycle-ends` and its token cover `pre` and the end's own days, and the accepted write stores them as `closingOf` does, in one transaction. A blocked end is 422 `ib-cycle-end-blocked`, as is a `pre` day with a screenshot row still waiting (`rows-waiting`, `waitingDaysOf`). Else `ib-settle-first` stays. Paths: `bookIbFillLocked`, `bookIbFillsLocked`, `editIbFill`, `settleByHand`; not `settleAsAssumed`, `deleteIbFill`, corrections, owner splits.
- Code: `apps/server/src/domain/ib/cycle-end.ts` (`settleFirstEnd`, `guardWrite`, `PRE_BOOK_ID_BASE`), `apps/server/src/domain/ib/booking.ts` (`IbBookDeps`, `waitingDaysOf`), `apps/server/src/domain/ib/settle.ts` (`settleByHand`)
- Tests: `apps/server/test/ib-booking-one-step-end.test.ts`, `apps/server/test/http-ib-fills-one-step.test.ts`
