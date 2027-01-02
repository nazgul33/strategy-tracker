# IB: Cycle view
Scope: the cycle view of an Infinite Buying run: the cycle list, a cycle's days and a day's detail on the server, and the run page's Cycles tab with the cycle and day tables it shares with the simulator.
Read with: [IB: Simulator](sim.md) (the other user of the shared tables), [IB: Day log](day-log.md) (the log rows and their light read), [IB: Assumed fills](assumed.md) (assumed days, flags, early take-profits).
Main code: `apps/server/src/domain/ib/cycle-days.ts`, `apps/server/src/domain/ib/cycle-day-detail.ts`, `apps/server/src/domain/ib/day-filled.ts`, `apps/server/src/domain/ib/view-cycles.ts`, `apps/server/src/http/routes/ib-cycles.ts`, `apps/web/src/components/ib/IbRunCyclesPanel.tsx`, `apps/web/src/components/ib/IbRunDayDetail.tsx`, `apps/web/src/components/ib/ibCycleText.ts`, `apps/web/src/components/ib/cycles/`

## Worked out at every request, stored nowhere
The cycle view is worked out from the run's records at every request and is not stored. Its three routes are in `apps/server/src/http/routes/ib-cycles.ts`, mounted by `apps/server/src/http/routes/ib.ts`. Each reads the run's parts under the run lock with the next cycle opened first (`openedParts` for the order day of the request's clock, `orderDay(nyNowOf(deps))`, so `parts.assumeBefore` is that order day; opening can write the next cycle's row): after a sell-out booked with no read since, the list has cycle 2 and its days answer. A failed open is logged and the unopened parts answer ([the cycle](states.md#cycle)). The two lists read the run's log rows with `ibDayLogRepo.listLight` (every row, light fields only: [the reads of the log](day-log.md#the-reads-of-the-log)); a day's detail reads its rows whole with `ibDayLogRepo.listForDate`. What was sent, and when, is read from [the stored plan](day-plan.md#the-two-tables): the days route reads the parts and the cancel marks from the shown cycle's start (`ibDayPlanRepo.listFrom`, `ibDayCancelRepo.listFrom`), because `parts.plans` and `parts.cancelled` start at the latest cycle's and leave cancelled days out; the day route reads the date's (`forDates`, `get`). The views write no part, mark or log row. The run is read by `ibRunParam` (a route id is a canonical positive decimal); an unknown run, or a run of another strategy, answers 404 `not found`.
- Code: `apps/server/src/http/routes/ib-cycles.ts` (`ibCyclesRouter`), `apps/server/src/http/routes/ib.ts` (`ibRouter`), `apps/server/src/http/routes/ib-entries.ts` (`ibRunParam`), `apps/server/src/domain/ib/load.ts` (`loadIbParts`), `apps/server/src/domain/ib/read-open.ts` (`openedParts`)
- Tests: `apps/server/test/http-ib-cycles.test.ts`, `apps/server/test/http-ib-cycles-open.test.ts`, `apps/server/test/ib-read-open.test.ts`
- Spec: `docs/superpowers/specs/2026-12-02-ib-sim-design.md` (Stage 3: the run page)

## A cycle's days and a day's head row
A cycle's days are the trade dates of the log rows that `cycleOfLog` puts in it (the cycle the row's state names, else, for a row that names none or one the run lacks, the last cycle that started on or before the row's trade date, else the first cycle; [the log check](day-log.md#the-log-check)), so a date can be in two cycles' lists, and the dates of the cycle's own fills (`cycleDates`, ascending; the day list answers them newest first). A cycle's fills are `cycleFillRows` in `apps/server/src/domain/ib/load.ts`: the fills with an id above the cycle's `openFillId` and, when a next cycle exists, not above the next cycle's `openFillId`. It is the one rule for a cycle's fills, also used by `bookedSliceOf` (which the day list reads them through) and by the day detail.

A day's head row is its newest `morning` or `resend` row (the kinds of `SENT_KINDS`), else its newest row that is no notice (a `changed` or `cancelled` row, `isNoticeKind`), else its newest row (`headOf`, by id). A day with fills and no row has no head.

A date has one set of stored parts, which belong to one cycle: the one their cycle number names, by the date without one (`isCycleDay`, the rule of `cycleOfLog`). In the other cycle's list of that date nothing was sent, and the day is not cancelled.
- Code: `apps/server/src/domain/ib/cycle-days.ts` (`cycleDates`, `headOf`, `isCycleDay`), `apps/server/src/domain/ib/sent-orders.ts` (`isNoticeKind`), `apps/server/src/domain/ib/day-log.ts` (`cycleOfLog`), `apps/server/src/domain/ib/load.ts` (`cycleFillRows`, `bookedSliceOf`)
- Tests: `apps/server/test/ib-cycle-days.test.ts`, `apps/server/test/ib-cycle-days-seq.test.ts`

## The fields of a day
Per day (`cycleDays`, type `IbRunDay`):
- `headKind`, `kind` (the head's mode), `reverseDay` and `t` come from the head's light fields; all are null for a day with no head (and a field the light read could not take is null).
- `refPrice` and `refSource` are the price of the day's stored `close` part, else of its `limit` part, else the head's.
- `sent` lists the day's stored parts, `limit` first: `{ part, at, price, source }`, `at` the moment the part was fixed, `price` and `source` null for a part without a price. A repeated message adds nothing. A day with no part has an empty list, whatever rows it has.
- `cancelled` is the day's cancel mark, by [a split or by the owner's pause](day-cancel.md). `sent` still lists a cancelled day's parts: it was sent, then cancelled.
- `filled` holds `booked` (`bought` and `sold` shares of the cycle's booked fills dated that day; null for none), `assumed` (`filledOf` of the assumed day's view, set only for an open assumed day of the latest cycle, so a settled day shows its booked fills alone), `flag` (the day's assumed flag, latest cycle only), `early` (an early take-profit of the day whose `why` is `assumed`: its shares and where its price was seen), `notCountedYet` and `orderDay`. `orderDay` is true for the latest cycle's day that is `parts.assumeBefore`, the order day the parts were loaded for, when it has a stored part and is not cancelled. A cancelled day has no `assumed`, `flag`, `early` or `notCountedYet`, as the assumption reads no orders of it ([a cancelled day](day-cancel.md#a-cancelled-day-has-no-orders-for-any-reader)); its booked fills show as any day's. A cycle that is not the latest never has `assumed`, `flag`, `early`, `notCountedYet` or `orderDay`.
- `shares`, `avg` and `cashCents` are the books of the next trading morning, walked by `ibBooksStepper`. For the latest cycle the walk takes the booked fills plus the assumed fills that count (`countedFillsOf`), as the summary has them; for any other cycle the booked entries alone. `avg` is null when no share is held.

The assumed day views, the flags and the early entries come from one `assumption` of the latest cycle; the rules they follow are in [IB: Assumed fills](assumed.md).
- Code: `apps/server/src/domain/ib/cycle-days.ts` (`cycleDays`, `IbRunDay`, `IbRunDaySent`, `IbCycleStored`, `sentOfDay`, `IbRunDayFilled`, `assumedByDate`, `bookedOf`), `apps/server/src/domain/ib/assumed.ts` (`assumption`, `countedFillsOf`), `packages/strategies/src/ib/books.ts` (`ibBooksStepper`)
- Tests: `apps/server/test/ib-cycle-days.test.ts`, `apps/server/test/ib-cycle-days-stored.test.ts`, `apps/server/test/ib-cycle-days-seq.test.ts`, `apps/server/test/http-ib-cycles.test.ts`

## What a day's filled rows come to
`filledOf` turns an assumed day's view into the three figures the day lists show (the cycle view's `filled.assumed` and the simulator's `filled`): `bought`, the shares of the filled buy rows; `sold`, the shares of the filled sell rows other than the limit take-profit; `takeProfit`, the limit take-profit row (kind `take-profit`, type `limit`): `{ outcome: 'filled', shares, place, seen }` when filled, `{ outcome: 'uncertain' }` when uncertain, null in every other case (no such row, not placed, `not-filled`, `booked`). A flagged day, and no view, give 0, 0 and null. A filled limit take-profit whose place is neither `before-close` nor `after-close` throws.
- Code: `apps/server/src/domain/ib/day-filled.ts` (`filledOf`, `IbDayFilled`)
- Tests: `apps/server/test/ib-cycle-days.test.ts`, `apps/server/test/ib-sim.test.ts`

## The Close of a day
The Close of a day of the latest cycle, ended or not, is its stored close read in the day's own share basis (`dayPrices`, through the recorded splits and the run's answers; a closed run's closes stop at its close date). A cycle that has a next one reads no stored close (the rule [a closed cycle reads no `price_history`](day-log.md#a-closed-cycle-reads-no-price_history)): its Close is the `lastClose` that the head row of the next trading day logged, in that morning's share basis (which differs from the day's own only when a split takes effect that morning). The head is looked up among every row of the run whatever its cycle, and the Close is null when that day has no row or its row logged no close. In such a cycle a fill dated on a day that is not a trading day gets the previous trading day's close, because the next trading day's row names it.
- Code: `apps/server/src/domain/ib/cycle-days.ts` (`cycleDays`), `apps/server/src/domain/ib/day-judgement.ts` (`dayPrices`)
- Tests: `apps/server/test/ib-cycle-days.test.ts`, `apps/server/test/http-ib-cycles.test.ts`

## GET /api/ib/runs/:id/cycles
`GET /api/ib/runs/:id/cycles` answers the cycles newest first, each as `cycleViews` has it plus `days` (the number of its dates), `highestT` and `reverseDays`, and shows no close. `cycleViews` reads each cycle from its own fills and corrections (`cycleViewOf` over `sliceOf`, which adds the latest cycle's assumed fills and early take-profits, made from stored closes and candles): `id`, `seq`, `startDate`, `endDate` (for an ended cycle, the day it ended on: the newest fill date of its slice, or the end morning M itself when a `split` or `manual` answer dated M took the last shares with no sale; null for one that has not ended), `poolCents`, `surplusCents`, `splits`, `volatilityPpm`, `costPpm`, `feesCents`, `realizedCents`, `ended` (see below) and `laterSplits` (an ended cycle's later recorded splits, `splitsAfter(parts, cycle, from, until, afterClose)`: every recorded split, of either source, dated after the cycle's `endDate`, oldest first, each `{ effectiveOn, ratioNum, ratioDen, afterClose }`; none for the open one, except a closed run's (below)). `splitsAfter` skips a split the run denied (a `none` answer) and one whose `split` or `manual` answer belongs to the cycle (`correctionCycleOf`): the split that ended the cycle on its end morning is the cycle's own answer, not a later split of it. For a closed run with a close date C ([the record](closed-run.md#a-closed-run-as-a-record)) a cycle that starts on or before C and has not ended before C (it is open, or its `endDate` is C or later) lists the splits after C with `afterClose: true` (`splitsAfter(parts, c, C, null, true)`); one whose `endDate` is before C lists its own later splits up to and including C (`until`) with `afterClose: false`, and, when it is the last cycle that starts on or before C, the splits after C too (`afterClose: true`), so no split is listed twice; a cycle that starts after C lists none. A run that is not closed, or closed with no date, reads as above, every `afterClose` false. `ended` comes from the replay of the cycle's own books (`endOf`), never from "is it the latest": a cycle that has a next one has ended; the latest has ended when the replay to the order day finds it ended on a morning that does not rest on an assumption (`endsOnAssumption`), so a cycle that ended with no funds for the next and a closed run's sold-out last cycle are ended, while a cycle waiting on an unanswered split (plan `cycle-ended` blocked `unsettled`) and a closed run that still holds shares are not. A cycle that an accepted write ended before its end morning is ended too, read from its newest settle record (`ibCyclesRouter` passes `lockedLatest` to `cycleList`: dated its last fill, the end being a sale in that window). `laterSplits` counts from the cycle's `endDate`. `highestT` is the greatest head `t` of the cycle's days, compared as thousandths; a head whose `t` is not of the form `\d+\.\d{3}` is skipped, and it is null for none. `reverseDays` counts the days whose head's mode is `reverse`.
- Code: `apps/server/src/domain/ib/cycle-days.ts` (`cycleList`, `thousandths`), `apps/server/src/http/routes/ib-cycles.ts` (`ibCyclesRouter`), `apps/server/src/domain/ib/view-cycles.ts` (`cycleViews`, `cycleViewOf`, `splitsAfter`, `endOf`)
- Tests: `apps/server/test/ib-cycle-days.test.ts`, `apps/server/test/http-ib-cycles.test.ts`, `apps/server/test/ib-view-later-splits.test.ts`, `apps/server/test/ib-cycle-view-ended.test.ts`

## GET /api/ib/runs/:id/cycles/:seq/days
`GET /api/ib/runs/:id/cycles/:seq/days?offset=&limit=` answers `{ days, total }`: a cycle's days newest first, `limit` of them from the `offset`-th, and the cycle's number of days. `offset` is a whole number from 0 (default 0) and `limit` 1 to 100 (default 10); every day carries its `sent` moments as ISO strings and no state, orders or explanation. In the order the route decides:
1. 400 `invalid offset`, then 400 `invalid limit` (both checked first);
2. 404 `not found` for a `seq` that is not a positive whole number up to 2147483647 (checked before any repository read);
3. 404 `not found` for an unknown run;
4. 404 `not found` for a cycle that is not there.

Each page builds all of the cycle's days and slices them.
- Code: `apps/server/src/http/routes/ib-cycles.ts` (`ibCyclesRouter`), `apps/server/src/http/params.ts` (`wholeIn`, `parseId`, `DEFAULT_PAGE`, `MAX_PAGE`), `apps/server/src/domain/int32.ts` (`INT32_MAX`)
- Tests: `apps/server/test/http-ib-cycles.test.ts`

## GET /api/ib/runs/:id/cycles/:seq/days/:date
`GET /api/ib/runs/:id/cycles/:seq/days/:date` answers one day (`cycleDayDetail`):
- `rows`: the rows of the date that belong to the cycle by `cycleOfLog` (a date in two cycles lists each cycle's own rows only), ascending id, as `logDto` has them plus `at` as an ISO string, so each carries its own `checkable` and `laterSplits`;
- `headId` (`headOf` of those rows; null for none);
- `assumed`: the day's assumed view (with its `book`: [the assumed day](assumed.md#an-assumed-day)), for the latest cycle only (null for a day that is not an assumed day);
- `open` (that assumed day is open);
- `fills`: the cycle's booked fills dated that day (`cycleFillRows`), ascending id, as `fillDto` has them;
- `notCountedYet`;
- `fixed`: the date's stored parts (orders, price, `fixedAt` in epoch seconds) and the cause of its cancel mark in `cancelled`, as `fixedDayOf` has them with no plan to hold them against, so `differs` is empty; null with neither, and for a date whose parts are another cycle's. The rows of a cancelled day, `cancelled` among them, stay listed;
- `voided`: the day's lists of this cycle that [a split voided and a new one replaced](second-list.md), newest first, each `{ n, fixedAt, orders }` (`n`: the voiding's number, from 1; `fixedAt` in epoch seconds; `orders` empty when they cannot be read). A day that is only marked has none.

It answers 404 `not found` for a date that is not a real day or a malformed `seq` (both before any repository read), an unknown run, a cycle that is not there, or a date that is no day of the cycle (no row of the date in it and no fill of it on that date). The route is per cycle, so a date in two cycles is never ambiguous.
- Code: `apps/server/src/domain/ib/cycle-day-detail.ts` (`cycleDayDetail`, `IbStoredDayRows`), `apps/server/src/domain/ib/view-types.ts` (`IbVoidedList`), `apps/server/src/domain/ib/day-plan.ts` (`fixedDayOf`), `apps/server/src/domain/ib/day-log.ts` (`logDto`, `logContextOf`), `apps/server/src/sim/ib-sim-run.ts` (`realDay`)
- Tests: `apps/server/test/ib-cycle-day-detail.test.ts`, `apps/server/test/ib-cycle-days-seq.test.ts`, `apps/server/test/http-ib-cycles.test.ts`, `apps/server/test/http-ib-cycles-voided.test.ts`

## The shared cycle and day tables
`apps/web/src/components/ib/cycles/` holds `IbCycleTable`, `IbCycleDayTable` and `cycleText`: the cycle table and day table that the simulator's result page and a run's Cycles tab share. The cycles (in the order given), a day loader (`loadDays`), a detail renderer (`renderDetail`) and the page's differences (`badge`, `resultNote`, `cycleLine`, `filledText`, the optional `sentText`, `idPrefix`, `initiallyOpen`) are props.
- The cycle table's columns are Cycle, Start, End, Days, Pool, Highest T, Reverse days, Fees, Result and % (`percentText`: a signed percent of the pool with one decimal, half away from zero, integer arithmetic only; "—" for a pool of 0 or less and for a null result).
- A click opens a cycle: its `cycleLine`, then its days, read `DAY_PAGE` (10) at a time, with "Show {n} more days" and "{shown} of {total} days" while fewer than `total` are shown. What was read stays while the table lives, so closing and opening a cycle again asks for nothing; a page that repeats a day already shown (a day arrived meanwhile and shifted the offsets) drops it; a failed first read shows the error and a retry button.
- The day table's columns are Day, Mode, T, Reference, Close, Sent (only when `sentText` is given), Filled, Shares, Average price and Cash. A click opens a day into `renderDetail`.
- Code: `apps/web/src/components/ib/cycles/IbCycleTable.tsx` (`IbCycleTable`), `apps/web/src/components/ib/cycles/IbCycleDayTable.tsx` (`IbCycleDayTable`, `DAY_PAGE`), `apps/web/src/components/ib/cycles/cycleText.ts` (`percentText`, `TONE_CLASS`)
- Tests: `apps/web/src/components/ib/cycles/IbCycleTable.test.tsx`

## The Cycles tab
The Cycles tab of `#/ib/<id>` (`IbRunCyclesPanel`, in `apps/web/src/pages/IbRun.tsx`) reads `GET /api/ib/runs/:id/cycles` and renders the shared `IbCycleTable` (test ids `ibRun...`):
- the cycles newest first, as the server answers them; the running ones (not ended) open on mount with their first page read; "No cycles yet." when there is none;
- a badge on a cycle that has not ended: "running" (`ib.cycles.running`), or "closed" (`ib.cycles.closed`) on a closed run; an ended cycle has none (also a no-funds cycle and a closed run's sold-out last cycle: the server reads `ended` from the replay);
- Result is the realized amount of an ended cycle; Result and % are "—" for a cycle that has not ended;
- the cycle line gives the surplus, splits, volatility and fee rate (`ib.sim.cycleLine`) and one line per later split (`laterSplitTexts`);
- a cycle's days come newest first, [a page of `DAY_PAGE` at a time](#the-shared-cycle-and-day-tables), with the Sent column;
- a day opens into `IbRunDayDetail`.

The page remounts the tab (its panel key) when a tab is selected and after a resend or a split answer, so the list and an opened day are read again then.
- Code: `apps/web/src/components/ib/IbRunCyclesPanel.tsx` (`IbRunCyclesPanel`), `apps/web/src/pages/IbRun.tsx` (`IbRunCyclesPanel`, `ordersChanged`), `apps/web/src/api.ib.ts` (`listCycles`, `cycleDays`, `cycleDay`)
- Tests: `apps/web/src/components/ib/IbRunCyclesPanel.test.tsx`, `apps/web/src/pages/IbRunCyclesRefresh.test.tsx`

## The Sent and Filled cells
The Sent cell (`runSentText`) lists the New York times the day's parts were fixed (`nyClock`, "HH:MM ET": [event times](../../shared/web-shell.md#event-times-carry-et)), each time once, so two parts fixed at one moment read as one; a cancelled day adds "cancelled" (`ib.cycles.sent.cancelled`), all joined by " · ". A day with no part shows its head row's kind (`logKindText`), or "—" when it has no head.

The Filled cell (`runFilledText`), in this order of precedence:
1. a flag: the flag's text alone; a `no-close` flag with an `early` entry says that only its take-profit is assumed ([`assumedFlagText`](assumed.md#a-day-the-app-cannot-judge-is-flagged)), the opened day's flag too (`IbRunDayDetail` takes the cell's `early`);
2. else the parts that apply, joined: booked fills as "booked bought 6 · sold 4" (`ib.cycles.filled.booked` over `ib.sim.filled.bought` and `ib.cycles.filled.sold`, each side only when it has shares), an open assumed day's rows as "assumed ..." (`ib.cycles.filled.assumed` over the simulator's `simFilledText`, only when something was bought or sold or the take-profit has an outcome), the early take-profit with its half hour and session (`ib.cycles.filled.early`; one seen only in the day's high reads as the simulator's `ib.sim.filled.tpHigh`), and "not counted yet" (`ib.cycles.filled.notCountedYet`);
3. else "no fill booked" (`ib.cycles.filled.cancelledNone`) for a cancelled day: an order may have filled before the cancel, such a fill is booked by hand, and the day is not assumed, so the app cannot say that nothing filled;
4. else "—" for a day with no stored part;
5. else "orders out" (`ib.cycles.filled.ordersOut`) for the order day (`filled.orderDay`);
6. else "nothing filled".
- Code: `apps/web/src/components/ib/ibCycleText.ts` (`runSentText`, `runFilledText`)
- Tests: `apps/web/src/components/ib/ibCycleText.test.ts`, `apps/web/src/components/ib/IbRunDayDetail.test.tsx`

## A day's detail on the web
`IbRunDayDetail` reads `GET /api/ib/runs/:id/cycles/:seq/days/:date` once per mount (a failure shows a retry button). With no head row it shows only the booked fills, if any. Otherwise:
- the head row by `IbLogEntry` (its state, orders, explanation, check button, or for a row that is not `checkable` the note `ib.logNotCheckable` in its place, and later-splits remark), titled with its sent time: "Sent 04:30 ET" (`ib.cycles.detail.sent`), or "Sent 11:00 ET (replaced the 04:30 ET orders)" (`ib.cycles.detail.sentReplaced`) when the sent row before it has other orders (only a day [sent before the stored plan](day-plan.md#days-before-the-stored-plan) has two such rows: a repeated message carries the same orders); a head that is not a sent row is titled with its kind;
- a cancelled day (`fixed.cancelled`) titles its head "Sent 04:30 ET, then cancelled after a stock split or a price move like one." (`ib.cycles.detail.cancelled.split`) or "..., then cancelled when you paused the run." (`ib.cycles.detail.cancelled.pause`); with no part, or a head that is not a sent row, the title above with " · cancelled" (`ib.cycles.sent.cancelled`);
- while the day is assumed and not flagged, the day's assumption (`IbAssumedDayTable`, an outcome per order) in place of the logged orders; a flagged assumed day keeps the logged orders and shows the flag's text;
- the booked fills ("Booked fills": side, source badge for a fill that is not `manual`, shares, price, fee, kind);
- for an open assumed day, a link "Settle this day on the Pending tab." that opens the Pending tab;
- the rows after the head below it, each titled with its kind and time (`ib.cycles.detail.later`), and the rows before the head behind "show the {time} row" (one) or "show the {n} earlier rows", titled as the head is.
- Code: `apps/web/src/components/ib/IbRunDayDetail.tsx` (`IbRunDayDetail`), `apps/web/src/components/ib/IbLogEntry.tsx` (`IbLogEntry`), `apps/web/src/components/ib/IbAssumedDayTable.tsx` (`IbAssumedDayTable`)
- Tests: `apps/web/src/components/ib/IbRunDayDetail.test.tsx`

## Removed or legacy
- The sent rows of a day are no longer its `sent` list: the `{ kind: 'morning' | 'resend', at }` entries and the "resent HH:MM ET" wording (`ib.cycles.sent.resend`) are gone.
- The Daily log tab, `IbLogPanel` and `IbCyclesPanel` are gone: the Cycles tab is the cycle view. What became of the paged log route is in [IB: Day log](day-log.md#removed-or-legacy).

## Known limits
- A day sent before the stored plan whose `morning` row names one cycle and whose re-sent row names the next gets its parts for the next cycle at start-up, so the first cycle's list shows the row's kind and "—" for it, with no send time; [the two-step day followups](../../../superpowers/followups/2026-12-31-ib-two-step-day-followups.md#known-limits).
- The cycle list and every page of a cycle's days read all of the run's light log rows and build all of the cycle's days before slicing: `docs/superpowers/followups/2026-12-03-ib-sim-stage3-followups.md`.
- The Close of the last day of a cycle that has a next one is empty when the next trading day has no log row in the run: `docs/superpowers/followups/2026-12-03-ib-sim-stage3-followups.md`.
- After the day's close (`sessionCloseOf`: 16:00, 13:00 early) the order day is the next trading day, so the day that has just closed reads "not counted yet" until its close is stored: `docs/superpowers/followups/2026-12-03-ib-sim-stage3-followups.md`.
- An opened day is not read again after a settle on another tab until the Cycles tab is opened again: `docs/superpowers/followups/2026-12-03-ib-sim-stage3-followups.md`.
