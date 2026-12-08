# IB: Writes
Scope: the rules every write of an IB run's fills, corrections and splits follows: the books checks and `ib-settle-first`, the order of checks, the lock of an ended cycle, a write that ends a cycle (409 and 422), the early sale that stops counting, cash and "fix shares and price" corrections, and why no cycle opens on an assumption.
Read with: [Assumed fills](assumed.md), [Settles](settles.md), [Splits and answers](splits.md), [States](states.md#cycle).
Main code: `apps/server/src/domain/ib/entry.ts`, `apps/server/src/domain/ib/slice.ts`, `apps/server/src/domain/ib/cycle-end.ts`, `apps/server/src/domain/ib/write-errors.ts`, `apps/server/src/domain/ib/booking.ts`, `apps/server/src/domain/ib/corrections.ts`, `apps/server/src/domain/ib/cash-rule.ts`, `apps/server/src/domain/ib/early-loss.ts`, `apps/server/src/domain/ib/cycles.ts`, `apps/server/src/http/routes/ib-entries.ts`

## Booked entries stand on their own
The booked entries of an IB run always pass the books check and the cycle-end check on their own: no booked fill rests on an assumed one. `checkWrite` runs for every write of fills, corrections and splits, on `now` (the run as stored) and `then` (the run as the write would leave it), with the latest cycle (`landing`):
1. `checkBooked`: the would-be booked entries (`bookedSliceOf(then)`) must pass the books check (`bookFault`: `ib-negative-shares`, `ib-negative-cash`, `ib-too-large`) and the cycle-end check (`ib-fill-after-cycle-end`: the replay finds the cycle ended on a morning M while a would-be booked fill is dated on or after M).
2. When `checkBooked` refuses: [`ib-split-answer-first`](split-holds.md#the-books-block-and-ib-split-answer-first) when an assumed split breaks the run's books as stored; otherwise `ib-settle-first` when the reader's would-be slice (`sliceOf(then)`: every assumed fill that counts then) passes both checks, since the write fails only because an assumed fill is not booked yet; otherwise the check's own code. That slice is judged with the days the write itself puts back on assumed fills kept settled (`keepSettled`): a refusal that only the day a delete, a move or a kind change un-settles causes keeps the books check's own code (`ib-negative-shares`, `ib-negative-cash`, `ib-fill-after-cycle-end` and so on), and only a day assumed now can carry a write.
3. When `checkBooked` passes, `checkSettleFirst` refuses `ib-settle-first` when an assumed day before the day written that counts now (no flag, at least one fill) would give way (`misfit`) after the write (`writeSliceOf`), or when the cycle would end before a booked fill in both of two readings: with the assumed fills of the days before the day written counted (`writeSliceOf`) and with every assumed fill that counts then (`sliceOf`, only the booked would-be fills looked for on or after the end morning). A later assumed buy that keeps the cycle alive makes the write acceptable.

Assumed days dated on or after the day written may turn `misfit`; they never refuse a write. An early take-profit counts as an assumed fill in these checks (`writeSliceOf` adds the early fills dated before the day written; [The day itself](assumed.md#the-day-itself-early-take-profits)).
- Code: `apps/server/src/domain/ib/entry.ts` (`checkWrite`, `checkBooked`, `checkSettleFirst`, `keepSettled`, `shownPasses`), `apps/server/src/domain/ib/slice.ts` (`writeSliceOf`, `sliceOf`), `apps/server/src/domain/ib/assumed-fit.ts` (`bookFault`)
- Tests: `apps/server/test/ib-write-remap.test.ts`, `apps/server/test/http-ib-fills-assumed.test.ts`, `apps/server/test/http-ib-fills-assumed-code.test.ts`, `apps/server/test/http-ib-fills-assumed-cycle.test.ts`, `apps/server/test/http-ib-fills-assumed-edit.test.ts`, `apps/server/test/http-ib-corrections-assumed.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 2)

## A typed fill writes no mark
A typed fill writes no mark: it settles its day only while it is there, so moving or deleting the last fill of a day that is not a take-profit fill puts the day back on assumed fills. Who writes and removes marks: [the settle record](settles.md#the-settle-record). An edited fill whose source was `assumed` becomes `manual` (in the store's update). An edit that moves a fill is a write on the earlier of its two days; the fill keeps its id, and so its place among the stored fills.
- Code: `apps/server/src/domain/ib/booking.ts` (`editIbFill`, `deleteIbFill`), `apps/server/src/db/repos-ib.ts` (`ibFillRepo`)
- Tests: `apps/server/test/http-ib-fills-assumed-edit.test.ts`

## The order of a write's checks
Every write checks in one order (decision 14 of the G5 design): the run (404), the body and its date, `ib-before-start`, the lock, the write's own rules, `checkWrite`, the cycle end, the early sale, the store. A typed fill (`bookIbFillLocked`): `beginWrite`, `parseIbFill` (the body's codes, `fill-date-in-future`), `landing`, `guardWrite` (`checkWrite`, then `guardCycleEnd`), the early-sale check, then `ibFillRepo.insert`. An edit or a delete first looks the fill up (404 `not found` for a fill the run does not have). A correction: [Cash corrections](#cash-corrections) and ["Fix shares and price"](#fix-shares-and-price-only-answers-a-split). A settle: [settles.md](settles.md#two-ways-settle-an-assumed-day).

The routes answer through `ibFail`; which refusal is a 409 and which a 422, and the fields they carry, are in [api.md](api.md).
- Code: `apps/server/src/domain/ib/booking.ts` (`bookIbFillLocked`, `addIbFill`, `parseIbFill`), `apps/server/src/http/routes/ib-entries.ts` (`ibFail`, `CONFLICTS`)
- Tests: `apps/server/test/http-ib-fills.test.ts`, `apps/server/test/ib-cycle-lock.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-fills-vs-assumed-design.md` (decision 14)

## The lock: beginWrite and landing
`beginWrite` reads the run again under the run lock, freezes the next cycle when the last one has ended (`ensureCycle`), and answers `ended`: the replay finds the latest cycle ended on booked entries with no funds for the next, not resting on an assumption (`ensureCycle`'s `waiting` is false), or the newest `ib_settles` record of the latest cycle has `ended_cycle`. `latestEnded` is the same test without opening a cycle, for readers outside a write (the pending list's `cycleClosed`, the split merge).

`landing(parts, date, belongs, ended)` answers the latest cycle, the only one that takes writes, or throws, in this order: `ib-before-start` for a date before the first cycle; then 422 `ib-cycle-closed` for a fill of a cycle that is not the latest (`belongs`: an edit or a delete), a date before the latest cycle's start (this also catches an edit that moves a fill into an earlier cycle), or a latest cycle that has ended.

`endWrite(run, deps, target)` is the last step of every write that stores (a fill, a confirm, "Confirm all", a correction, an owner's split entered, removed or merged), run only after the commit: it opens the next cycle (`ensureCycle`). When that fails it logs `ib cycle after a committed write failed:` with the run id and returns, so the stored write answers success, never 500, and the next read opens the cycle (`openedParts`). `openNextCycle` (the settles, Undo) is the same function.

So nothing of an ended cycle is added, edited, deleted or taken back: a fill, a confirm of a waiting row, an owner's split, a correction. A split answer an ended cycle stands on (`cycleEndedBySplit`, or an answer dated inside an ended cycle) cannot be taken back. [No cycle is reopened](#no-cycle-opens-on-an-assumption), and a fill the owner forgot to book before a cycle ended cannot be booked into it. A correction dated in an ended cycle reads `ib-cycle-closed` before any split rule; a `cash` correction keeps its own `ib-cash-after-buy` first; and a "no split" marker that answers no recorded split is not locked (it is no books event).
- Code: `apps/server/src/domain/ib/entry.ts` (`beginWrite`, `endWrite`, `landing`, `latestEnded`), `apps/server/src/domain/ib/cycles.ts` (`ensureCycle`, `cycleEndedBySplit`), `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`, `removeIbSplitAnswer`)
- Tests: `apps/server/test/ib-cycle-lock.test.ts`, `apps/server/test/http-ib-corrections-locked.test.ts`, `apps/server/test/ib-booking-cycles.test.ts`, `apps/server/test/http-ib-end-write-failure.test.ts`, `apps/server/test/http-ib-end-write-failure-more.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-fills-vs-assumed-design.md` (decision 14), `docs/superpowers/specs/2026-12-08-ib-cycle-bounds-design.md` (decision 6)

## A write that ends the cycle
`guardCycleEnd` runs `endsCycleAfter(then, cycle, horizon, saleDay)` after `checkWrite`. `horizonOf` is the later of the order day and the trading day after the newest date the write writes, so that a sell-out typed during its own day is caught at the write.

The write ends the cycle when the replay of the latest cycle, with the run as the write would leave it, finds it ended on the same morning M with the booked entries alone and with every assumed fill that counts, and no recorded split of the cycle is unanswered before M (or on M while shares were held). An end that rests on an unanswered split is no end: the write is taken and the cycle waits on the split, and the write that answers the split gets the warning. Neither is an end that only an assumed sell-out finds.

Such a write is refused with 409 `ib-cycle-ends` (`IbCycleEndsError`: `endsOn`, `seq`, `book`, the days and fills the accepted write books (prices in `book` are decimal strings, `jsonBig`), `token` and `leaves`) unless the request accepts that end. The token (`endToken`) is the first 12 hex characters of the SHA-256 of `JSON.stringify([endsOn, seq, book])`, `book` as `bookDays` gives it: the same run state gives the same token. `leaves` (`endsCycleAfter`'s `ends.leaves`) are the trade dates, ascending, of the orders sent on or after `endsOn`; they are not part of the token.

A request accepts the end by `acceptCycleEnd: <token>`. `readAccept` reads it only as a string of 12 lowercase hex characters; a bare `true` over HTTP, an upper-case or short string reads as not accepted, so the write answers 409 again. `acceptsEnd` decides for `guardCycleEnd`, `guardWrite`, `settleAsAssumed` and `settleByHand`: an equal token accepts, an unequal one answers the 409 with the new book and token and writes nothing (the run changed since the warning, or the clock passed 16:00 and moved the order day). In process `acceptCycleEnd: true` accepts any end (tests only; no production path passes it). `acceptEarlyLoss` counts only when exactly `true`; `acceptCycleEndOn` is a date, read by "Confirm all" ([a day that would end the cycle](pending.md#a-day-that-would-end-the-cycle)). The domain functions take them as `IbWriteAccept`.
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

## The early sale that stops counting
A write that makes an early take-profit of an earlier, not-yet-counted day no longer fit makes the early sale stop counting (`misfit`). A typed fill, its edit or its delete that does so is refused with 409 `ib-early-sale-lost` and the dates (`IbEarlyLostError`), and writes nothing unless the body carries `acceptEarlyLoss: true`. `earlyLostDates` names the days whose early entry is `assumed` before the write and `misfit` after it (a day the write settles is not one); the check runs after the cycle-end check. A confirm, a settle or a correction that does so is accepted, and the sale just stops counting (known limit).
- Code: `apps/server/src/domain/ib/early-loss.ts` (`earlyLostDates`), `apps/server/src/domain/ib/booking.ts` (`checkEarlyLoss`), `apps/server/src/domain/ib/write-errors.ts` (`IbEarlyLostError`)
- Tests: `apps/server/test/http-ib-early-lost.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-fills-vs-assumed-design.md` (decision 8)

## Cash corrections
Cash and `manual` corrections of an IB run are narrowed (`addIbCorrection`); one stored before this rule keeps counting in the books as it did, and only new ones are refused.

A `cash` correction is accepted only while the latest cycle has no buy and does not wait to be settled (`cashLanding`: no booked buy fill of the cycle, `cycleFillRows`, and no buy among the assumed fills that count, `countedFillsOf`). The server dates it the cycle's `startDate`; the body's `effectiveOn` is not read for `cash` (so the future-date check never applies to it). Any other time it answers 422 `ib-cash-after-buy`. Its amount is a whole number of cents other than 0 within int32 (`invalid-amount`). The rule does not depend on the run's status: an active, a paused and a closed run alike accept one (the correction route has no status check).

While the latest cycle looks ended and waits to be settled (`ensureCycle`'s `waiting`, the plan's `unsettled`), a cash correction is refused with `ib-cash-after-buy` too: the owner settles the day first, and if the sale filled, the next cycle opens with no buy and the adjustment is allowed. A run whose cycle ended with too little cash for a new one (the plan's `no-funds`) is not funded by a cash correction (its cycle has bought, so it is refused): the owner closes it and starts a new run. The app does not close it, and `ib.blocked.noFunds` and `ib-skipped-no-funds` say so.

`cashAdjustable` on the run detail (`IbRunDetail`) is exactly this test. The Corrections tab shows its cash button only while it is true; `IbCashDialog` has no date field, shows the cycle's start in its hint and posts no `effectiveOn`.
- Code: `apps/server/src/domain/ib/cash-rule.ts` (`cashLanding`, `cycleHasBuy`), `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`, `cashDate`), `apps/server/src/domain/ib/view.ts` (`IbRunDetail`), `apps/web/src/components/ib/IbCashDialog.tsx` (`IbCashDialog`), `apps/web/src/components/ib/IbCorrectionsPanel.tsx` (`cashAdjustable`)
- Tests: `apps/server/test/http-ib-corrections-rules.test.ts`, `apps/web/src/components/ib/IbCashDialog.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md` (decision 5)

## "Fix shares and price" only answers a split
A `manual` correction ("fix shares and price") is accepted only as the answer to a split, else 422 `ib-manual-not-split`:
- (a) a recorded split of the latest cycle dated `effectiveOn` that has no answer (an answered one stays `ib-split-answered`);
- (b) a run held by a split hold (`holdReason` `split-suspected`) when the correction covers the hold (`coversHold`, [split-holds.md](split-holds.md#which-answer-covers-a-hold); a held run whose hold row cannot be found counts as covered). While a run is held, a `manual` whose only ground is the hold and that does not cover it is refused before anything is written, so that an answer that leaves the run held never looks like an answer; one that answers a recorded or an expected split stays allowed and does not release the hold;
- (c) a plan blocked by an expected split (`expectedSplitFor` not null) with `effectiveOn` on or after the entry's day.

The whole order of a correction's checks is in [Answering a split](splits.md#answering-a-split). Within it, the fields of a `cash` or `manual` correction are read with the body (`invalid-amount`, `invalid-shares`, `invalid-price`); the cash date (`ib-cash-after-buy`) is set right after the dateless rule, before the lock; and `ib-manual-not-split` comes after the lock and the day's recorded-split checks (`ib-no-recorded-split`, `ib-split-answered`), next to `ib-none-not-hold`, before the books check. It applies to a run that is not held too: there (a) or (c) must hold.
- Code: `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`, `parseIbCorrection`, `answersExpectedSplit`)
- Tests: `apps/server/test/http-ib-corrections-rules.test.ts`, `apps/server/test/http-ib-corrections-hold-cover.test.ts`, `apps/server/test/http-ib-corrections.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md` (decision 5)

## The cash of a fraction
A `manual` correction may carry the cash the broker paid for a fraction of a share: `amountCents` in the body, absent or null for none, else a whole number of cents above 0 up to int32 (422 `invalid-amount`), stored in the existing column `ib_corrections.amount_cents` (no migration). With cash, `shares` may be 0 (a reverse split that leaves no share) and `avgPrice` is then not read and stored as 0; `shares: 0` with no cash stays 422 `invalid-shares`. `cashLanding` and `cashAdjustable` judge `kind: 'cash'` rows only: this cash is bound to one split answer and to its day.

In the engine the `manual` variant of `IbCorrection` carries `cashCents` (mapped by `correctionOf`), and `apply` sets the shares and the average (0 for no shares). With cash it also adds the cash, keeps T as a cash correction does (T rounded half up to 10⁻⁹ of a turn and K set from the new cash, so that the next buy's budget is `cash / (N − T)` of the larger cash), and adds to the realized figure the cash less the cost basis the correction removed (`roundDiv(sharesBefore × avgBefore − shares × avgPrice, 100)`, with the average the owner typed). A correction that leaves no shares from a positive count counts as the cycle's last sale. A correction counts on its own morning (a fill from the next), so the write asks first, 409 `ib-cycle-ends` and `acceptCycleEnd`, as every write that ends a cycle does; a correction dated on the end morning belongs to the next cycle, as a split's does (its cash and realized amount are booked there: a known limit).

The cash is a field of the answer, so taking the answer back (`DELETE /api/ib/runs/:id/corrections/:id`) removes shares, price and cash in one delete.
- Code: `apps/server/src/domain/ib/corrections.ts` (`parseIbCorrection`), `apps/server/src/domain/ib/load.ts` (`correctionOf`), `packages/strategies/src/ib/books.ts` (`apply`, `setK`), `packages/strategies/src/ib/types.ts` (`IbCorrection`, `cashCents`)
- Tests: `packages/strategies/test/ib-books-manual-cash.test.ts` (the cash of a "fix shares and price"), `apps/server/test/http-ib-corrections-manual-cash.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 1)

## A sell-out that needs assumed buys
When `checkWrite` refuses `ib-settle-first` and the write would end the cycle once the earlier assumed days are booked, it asks once (`guardWrite`, `settleFirstEnd`). `pre`: the unflagged assumed days before the write's day; `then'`: the write with their fills booked and marked `assumed`. If `checkWrite(then')` passes and `endsCycleAfter(then')` finds an end, the 409 `ib-cycle-ends` and its token cover `pre` and the end's own days, and the accepted write stores them as `closingOf` does, in one transaction. A blocked end is 422 `ib-cycle-end-blocked`, as is a `pre` day with a screenshot row still waiting (`rows-waiting`, `waitingDaysOf`). Else `ib-settle-first` stays. Paths: `bookIbFillLocked`, `bookIbFillsLocked`, `editIbFill`, `settleByHand`; not `settleAsAssumed`, `deleteIbFill`, corrections, owner splits.
- Code: `apps/server/src/domain/ib/cycle-end.ts` (`settleFirstEnd`, `guardWrite`, `PRE_BOOK_ID_BASE`), `apps/server/src/domain/ib/booking.ts` (`IbBookDeps`, `waitingDaysOf`), `apps/server/src/domain/ib/settle.ts` (`settleByHand`)
- Tests: `apps/server/test/ib-booking-one-step-end.test.ts`, `apps/server/test/http-ib-fills-one-step.test.ts`

## No cycle opens on an assumption
When the latest cycle looks ended but that end rests on an unanswered split (one dated before the end morning, or one dated on it that takes the last shares), the run waits (`blocked: 'unsettled'`, `ensureCycle`'s `waiting`) and the first pass that finds it logs a skipped day. The run also waits while, before the end morning, the latest cycle has an open assumed day, the day that is not counted yet, or an early take-profit's fill (the last clause cannot change the answer for a real caller: an early day is the day not counted yet, the order day or a `no-close` day, which is an open day). The next cycle's pool comes from booked fills only (`endsOnAssumption`; the ended cycle's books leave out a correction dated on the end morning).

No cycle is ever reopened: taking back the answer a cycle ended on is refused with `ib-cycle-closed`, whether the next cycle is empty or not. A cycle opens only on the read after a write that ended the previous one, or, for data written before the deploy, as `ensureCycle` always did. An accepted end whose end morning the order day has not reached yet (a sell-out typed during its own day) locks the cycle by its `ib_settles` record until the order day reaches it. An accepted end books the cycle's open assumed days before the end morning with it ([IbClosing](#ibclosing-an-accepted-end-in-the-writes-transaction)), or is [refused while one of them cannot be booked](#an-end-that-a-day-blocks).

On the read side, an assumed sell-out no write caused, and an end that rests on an unanswered split, wait (`unsettled`): the first-block "cycle looks finished" message and `ib-waiting-after-candles` are sent for them, and the press of their "Filled as assumed" button leads to the warning and its Confirm (or to the blocked reply); the texts are in [telegram-days.md](telegram-days.md#skipped-day-messages).
- Code: `apps/server/src/domain/ib/cycles.ts` (`endsOnAssumption`, `nextCycleAt`, `ensureCycle`, `endBooks`), `apps/server/src/domain/ib/entry.ts` (`beginWrite`)
- Tests: `apps/server/test/ib-cycles-assumed.test.ts`, `apps/server/test/ib-cycles-early.test.ts`, `apps/server/test/ib-cycles.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 1, "A cycle never ends on an assumption")

## Removed or legacy
- `canReopen`, `reopenEarlier`, `removeLatest`, `ibCycleRepo.deleteById`, `moveReverseChangesOnDelete` and `carryReverseChanges` no longer exist: no cycle is reopened, so no reverse-change row moves from one cycle to another.

## Known limits
- A fill forgotten before a cycle ended cannot be booked into it; the early-loss check covers the three typed-fill routes only: `docs/superpowers/followups/2026-12-04-ib-fills-vs-assumed-followups.md`.
- A "fix shares and price" with cash that takes the last shares books its cash and realized amount in the next cycle: `docs/superpowers/followups/2026-12-05-ib-splits-followups.md`.
- A run blocked `split-jump` but not held has no "fix shares and price" ([split-holds.md](split-holds.md#known-limits)): `docs/superpowers/followups/2026-12-05-ib-splits-followups.md`.
