# IB: Assumed fills
Scope: the days an IB run assumes filled, what a day's close and candles imply for each sent order, flags and the fit of the books, the take-profit judged by candles, the day itself (early take-profits), and a fill's place in its day.
Read with: [Settles](settles.md), [Writes](writes.md), [Day log](day-log.md), [States](states.md#day).
Main code: `apps/server/src/domain/ib/assumed.ts`, `apps/server/src/domain/ib/assumed-fit.ts`, `apps/server/src/domain/ib/assumed-early.ts`, `apps/server/src/domain/ib/day-judgement.ts`, `apps/server/src/domain/ib/slice.ts`, `apps/server/src/domain/ib/fill-place.ts`, `packages/strategies/src/ib/assume.ts`, `packages/strategies/src/ib/take-profit.ts`, `packages/strategies/src/ib/books.ts`

## Assumed fills count in the books and are never stored
An IB run's books count assumed fills next to the booked ones. They are worked out on every read and never stored. `sliceOf` is the booked entries plus the assumed fills that count (those of the assumed days and the early take-profits, for the latest cycle only); `bookedSliceOf` is the booked entries alone. `countedFillsOf` lists every assumed fill that counts: those of the days, then the early ones.
- Code: `apps/server/src/domain/ib/slice.ts` (`sliceOf`), `apps/server/src/domain/ib/load.ts` (`bookedSliceOf`), `apps/server/src/domain/ib/assumed.ts` (`assumption`, `countedFillsOf`)
- Tests: `apps/server/test/ib-assumed.test.ts`, `apps/server/test/http-ib-runs-assumed.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 1, "How the replay uses it")

## An assumed day
An assumed day is a trading day of the run's latest cycle, on or after the cycle's start and the run's `assume_from`, before the order day (`parts.assumeBefore`), with sent orders, that is not settled. With `assume_from` null nothing is assumed (every day reads as settled); a new run gets its start date.

A day is settled by a row in `ib_settled_days` (a mark) or by a booked fill dated that day whose order kind is not `take-profit`. A booked take-profit fill stands in for that day's take-profit order only: that row reads `booked` and the rest of the day stays assumed, so its other rows follow the day's close when that changes. A settled day is never re-assumed whatever its close.

Days of earlier cycles are never assumed (`assumption` answers nothing for a cycle that is not the latest). The order day itself and the newest finished day while its close is not stored are not assumed days. That newest day is `notCountedYet`: the trading day before the order day, with sent orders and no stored close; it waits without a flag for the evening job or the next 04:30 job to store its close. The take-profit of these two days alone can be assumed (see [The day itself](#the-day-itself-early-take-profits)).

Every day carries `book`: every order of the day as judged, in the order sent, each with the outcome the assumption gives it (no second rule); it never makes a fill. It is the day's `rows` for an unflagged or `misfit` day; for a `no-close` or `old-cycle` day the orders judged by `ibAssumeDay` with the day's stored close and high (a null close when none is stored, read as above: MOC `filled` with no price, LOC `uncertain`); empty for `bad-log`. A booked take-profit reads `booked` in it too. A filled row with no fill price (a MOC on a null close) keeps `outcome: 'filled'`, `place: 'close'`, `fillPrice: null`, `feeCents: null`.

`IbAssumption.closePending` is the not-counted-yet day shaped as an assumed day: its `book` judged with no stored close (the candles alone decide a take-profit), `close` and `high` null, `flag` null, `rows` and `fills` empty, `open` false; null when there is no such day. The plan view carries it as `closePendingDay`. `IbAssumption.takeProfitBookedOn` is true when a take-profit fill is booked dated the order day (`parts.assumeBefore`); the plan view carries it as `takeProfitBooked`. A cycle that is not the latest has `closePending: null` and `takeProfitBookedOn: false`.
- Code: `apps/server/src/domain/ib/assumed.ts` (`assumption`, `isSettled`, `settledIn`, `assumedDays`, `closePending`, `takeProfitBookedOn`, `book`), `apps/server/src/domain/ib/assumed-views.ts` (`assumedForPlan`)
- Tests: `apps/server/test/ib-assumed.test.ts`, `apps/server/test/ib-assumed-booked.test.ts`, `apps/server/test/ib-assumed-views-book.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 1, "Words"), `docs/superpowers/specs/2026-12-07-ib-assumptions-design.md` (decision 2)

## What a day's close implies for each order
`ibAssumeDay` reads the day's close and high in that day's share basis (`dayPrices`: a stored high below the day's close is no high) and takes the day's take-profit judgement (see [A take-profit is judged by the candles](#a-take-profit-is-judged-by-the-candles)):
- an order with a range remark (`below-range`, `above-range`) was not placed (`not-placed`);
- a MOC order fills at the close;
- a LOC buy at P fills at the close when the close is at or below P, a LOC sell when it is at or above P; otherwise it is `not-filled`;
- the limit take-profit's row is the judgement's: filled at the judged order's price, with its place and where its price was seen, or `uncertain`;
- a limit sell handed in with no judgement (a direct call, as the unit tests make; every day the app judges has one) fills at P, before the close, when the high reached P (with no high: when the close did), and is otherwise `uncertain`; a limit buy is never assumed filled (the planner sends none).

A null close (`ibAssumeDay` takes `close: bigint | null`; `dayOf` calls it with one only to fill a day's `book`, and a day with a null close makes no fill) is read as: a MOC order is `filled` with no fill price, a LOC order is `uncertain`, a limit sell is the judgement's or `uncertain`, a limit buy is `not-filled`, an order out of range is `not-placed`. A null close also drops the high (it is read as no high), so such a day never has a `highReached` row.

Every row carries `highReached`: true for an `uncertain` limit take-profit row whose price the given high (the day's, in the day's basis) is at or above, false on every other row and with no high.

Every assumed fill is for the order's full share count at the cycle's fee rate. Within a day the assumed fills count by place: before the close, then at the close, then after it, each place in the order of the day's rows (`filledRows`; the rows are in the order the day's orders were sent). The day's high is stored with its close (`priceHistoryRepo.upsertClose`, [its write rule](../../shared/prices-and-closes.md#price_history-one-daily-row-per-ticker-and-day)).
- Code: `packages/strategies/src/ib/assume.ts` (`ibAssumeDay`, `IbAssumedRow`, `highReached`), `apps/server/src/domain/ib/assumed.ts` (`dayOf`, `filledRows`), `apps/server/src/domain/ib/day-judgement.ts` (`dayPrices`), `apps/server/src/db/repos-bars.ts` (`upsertClose`)
- Tests: `packages/strategies/test/ib-assume.test.ts`, `packages/strategies/test/ib-assume-no-close.test.ts`, `apps/server/test/ib-assumed-prices.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 1, "What is assumed for each order")

## A day the app cannot judge is flagged
A flagged day counts as nothing filled. `dayOf` checks, in this order: `bad-log` (the day's newest sent row cannot be read), `old-cycle` (its orders were sent for a cycle that has since ended: the row's cycle number is below the cycle's), `no-close` (an older day without a stored close; the newest finished day without one is "not counted yet", not flagged). These three keep no rows (`no-close` and `old-cycle` judge their `book` apart; `bad-log` has none). The fourth flag, `misfit`, comes from the fit below; a `misfit` day keeps its rows and loses its fills.

The books are judged whole (`daysThatGiveWay`): the booked entries (every booked fill and correction of the cycle, whatever their dates) plus the fills of every unflagged day. While they do not fit, the newest counted day dated on or before the first failing date gives way (`misfit`); when no such day is left, the booked entries alone fail there and nothing more is dropped. Then each dropped day, oldest first, counts again when the whole books fit with it, and that pass is repeated until one brings no day back. So whenever the booked entries alone pass the books check, the shown books pass it too, and when everything fits together no day is dropped. "Fit" is `bookFault` (negative shares or cash at the end of a day, or figures too large for the books), the same judgement a write's books check uses. The fills that count are numbered from `ASSUMED_FILL_ID_BASE` up without a gap: above every stored id, so an assumed fill sorts after the booked fills of its place.

A day is open when it has a counted assumed fill or a flag; `pendingCount` (`openDays`) is the number of open days. A day that has turned `no-close` counts as nothing, its early take-profit too: the early days are only the order day and the day not counted yet.
- Code: `apps/server/src/domain/ib/assumed-fit.ts` (`daysThatGiveWay`, `bookFault`), `apps/server/src/domain/ib/assumed.ts` (`dayOf`, `ASSUMED_FILL_ID_BASE`), `apps/server/src/domain/ib/view.ts` (`openDays`)
- Tests: `apps/server/test/ib-assumed-flags.test.ts`, `apps/server/test/ib-assumed-whole.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 1, "Flags")

## The candles a read judges
The candles are loaded once with the run's other parts: `loadIbParts` calls `priceBarRepo.barsOn(ticker, dates)` once, for the trade dates of the sent days of the latest cycle that have no `ib_settled_days` mark and for the order day, and keeps them as `parts.bars`. `barsOn` answers the ticker's stored 30-minute candles dated on any of the given trade dates, ascending start, as `DayBar` `{ startAt, tradeDate, session, high, close }`, in one query on the index of ticker, size and trade date.

A day settled by a booked fill alone still has its candles read (the settled-day line of the take-profit notice judges them). A caller that hands in no candle gets the daily-high judgement (the last paragraph of the next section). Every assumption, label and plan computed from the same parts reads the same candles; `loadDaysExpected` does its own single read for the days it labels. `IbLoadRepos.priceBarRepo` is `Pick<PriceBarRepo, 'barsOn'>`.
- Code: `apps/server/src/domain/ib/load.ts` (`loadIbParts`, `IbLoadRepos`), `apps/server/src/db/repos-price-bars.ts` (`barsOn`), `apps/server/src/domain/ib/pending-days.ts` (`loadDaysExpected`)
- Tests: `apps/server/test/ib-load.test.ts`, `apps/server/test/db-price-bars-days.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("Which candles judge a take-profit")

## A take-profit is judged by the candles
`ibJudgeTakeProfit` judges the take-profit by the candles of every session; it does not import the server. `judgeDay` hands it the day's sent rows by id, the day's candles converted to the day's own share basis exactly as the day's close is (`ibCloseAt({ date, close: high }, priceSplits, date)`, so a candle before a recorded split is read in the basis of its day), the daily high, and 09:30 New York of the day as `regularOpenAt`.

Which rows take part (`partsOf`): the rows of the cycle of the newest row. A row logged for another known cycle takes no part at all (its shares belong to a cycle that is over, and it closes no window). A row whose cycle number is unreadable while the newest row's is known takes part with no take-profit and closes the window before it (`unknownCycle`). A day whose newest row cannot be read is not judged (`bad-log`).

A row with a placed limit take-profit (type `limit`, a price, no range remark) has a window of candles: a candle belongs to the last row written before the candle's end (`sentAt < start + 30 minutes`). So the candle that holds a row's moment is that row's, and the 04:00 candle, over before the 04:30 row, is nobody's. The last row's window runs to the day's last stored candle. Consecutive rows with an equal placed take-profit (side, type, price, shares) are one part: the first row's moment, the union of their windows, the later row's order (the one at the broker, which `ibJudgedOrders` compares by identity). A row with no take-profit (unreadable, unknown cycle, none placed) is never merged and splits the windows.

In the order of the rows, the first that holds decides:
1. A `pre` or `regular` candle of a row's window has a high at or above that row's price (the earliest such candle): filled at that price with that row's shares, place before the close, `seen` the candle (its start and session). Later rows' take-profit orders are not judged.
2. The daily high, when the day's close is stored, is at or above the price, in the two cases where it can be put to one order: the day has a single part (one row, or consecutive rows with an equal take-profit), first written before 09:30 New York, or the day has no stored `regular` candle and the newest row has a placed take-profit. The high is read even when candles are stored, because the regular candles' highest high was measured below the daily bar's high on many days. Filled, before the close, `seen` the day's high.
3. A `post` candle of the last row's window has a high at or above the last row's price: filled at its price, place after the close, `seen` the candle.
4. Otherwise `uncertain` with no `seen`, about the newest row's own take-profit only: no stored price of the day reached it, and the app does not say "not filled".

With no row that has a placed limit take-profit, or when the newest row has none and no earlier row's was reached, there is no judgement.

`judgeDay` hands the engine the daily high as `high ?? close` (the high of `dayPrices`). So a day with no usable high is judged on its close; a take-profit filled by the close alone has no `seen` and gets no Telegram line; and a day with no stored candle is judged by the daily high alone.
- Code: `packages/strategies/src/ib/take-profit.ts` (`ibJudgeTakeProfit`, `partsOf`, `sameTakeProfit`, `unknownCycle`), `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`, `regularOpenAt`, `dayPrices`)
- Tests: `packages/strategies/test/ib-take-profit.test.ts`, `packages/strategies/test/ib-take-profit-merge.test.ts`, `apps/server/test/ib-day-judgement.test.ts`, `apps/server/test/ib-assumed-candles.test.ts`, `apps/server/test/ib-assumed-candles-splits.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("Which candles judge a take-profit")

## A day's orders as judged
`ibJudgedOrders`, returned by `judgeDay` with the judgement, is the newest row's orders unchanged, except when an earlier row's take-profit was reached. Then every take-profit order of the newest row, of any type and with any remark, is removed and the judged order takes the place of the first one removed (the end of the list when there was none), so a later row's LOC take-profit is not counted next to it.

The assumption (`dayOf`), the labels of waiting screenshot rows (`loadDaysExpected`), "Filled as assumed" and "Edit and book" (`settleByHand` reads the day's `assumed.rows`) and the Orders and Pending tabs read this one list, so a fill of an earlier row's take-profit is matched to the order it answered. A flagged day keeps no rows; its orders are the newest row's, unjudged (`limitFirst` reads them so).
- Code: `packages/strategies/src/ib/take-profit.ts` (`ibJudgedOrders`), `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`), `apps/server/src/domain/ib/assumed.ts` (`dayOf`), `apps/server/src/domain/ib/settle.ts` (`settleByHand`, `limitFirst`)
- Tests: `packages/strategies/test/ib-take-profit-rows.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("Which candles judge a take-profit")

## The day itself (early take-profits)
The take-profit of the order day (before 16:00 New York) and of the newest finished day while its close is not stored (`notCountedYet`) is assumed alone when the stored candles show its price reached (`earlyDaysOf`; `IbAssumption.early`, judged after the days so that it never moves one). The day must be a trading day of the latest cycle, on or after the cycle's start, with sent orders that can be read and belong to the cycle (a row's cycle number not below the cycle's), and not settled (`settledIn`: a mark, or a booked fill that is not a take-profit fill). Its judgement is made with no stored close, so only steps 1 and 3 can decide, and `seen` is always a candle.

`why` is:
- `booked` when a take-profit fill is booked for the day: nothing is assumed, the fill stands;
- `misfit` when the run's books do not hold with the sale: the booked entries, the fills of the assumed days that count and the early fills before it must pass `bookFault`; nothing is assumed;
- otherwise `assumed`: the fill is the judged order's shares at its price with the cycle's fee, its place before the close (after it when the candle seen is a `post` one), numbered after the fills of the assumed days (`ASSUMED_FILL_ID_BASE` plus the number counted).

An early fill counts like any assumed fill: in the run page's books and fees (`countedFillsOf`, `sliceOf`), in the runs list and the dashboard, in `endsOnAssumption` (no cycle opens on it) and in `writeSliceOf`. It does not count in the plan's own figures when it is dated the plan's day (a fill dated d counts from the next morning: the day's orders stay as sent), nor in `pendingCount` (`openDays` counts days only), and the day [cannot be settled before its close is stored](settles.md#two-ways-settle-an-assumed-day).

A booked entry never rests on an early sale (`checkWrite`): a write that holds only with it is refused with `ib-settle-first`, and typing the take-profit fill for that day is the way out. A write that makes an early sale stop counting is [the early-sale rule](writes.md#the-early-sale-that-stops-counting). A fill of another kind typed for the day settles it, so the early sale is gone with it (the fill dialog's warning says so); a typed or confirmed take-profit fill makes the day `booked` and the sale counts once.

`plan.early` (`IbEarlyView`: `date`, `order`, `seen`, `place`, `why`) is on the run detail, kept on a blocked plan too. Every status counts: a paused or closed run keeps the day's orders assumed, and so its take-profit.
- Code: `apps/server/src/domain/ib/assumed-early.ts` (`earlyDaysOf`, `IbEarlyWhy`), `apps/server/src/domain/ib/assumed.ts` (`assumption`, `countedFillsOf`), `apps/server/src/domain/ib/assumed-views.ts` (`IbEarlyView`, `earlyViews`)
- Tests: `apps/server/test/ib-assumed-early.test.ts`, `apps/server/test/ib-assumed-early-books.test.ts`, `apps/server/test/ib-cycles-early.test.ts`, `apps/server/test/http-ib-early.test.ts`, `apps/server/test/http-ib-early-orders.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("The day itself")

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
- Partial fills are not modelled, which day gives way is a rule and not a search, and an assumption that moves without changing today's orders is told only by the next orders message: `docs/superpowers/followups/2026-11-30-ib-assumed-fills-followups.md`.
- A candle's high at the price is taken as a fill, and the window starts with the candle the orders were written in: `docs/superpowers/followups/2026-12-01-ib-candles-in-use-followups.md`.
- No way to say "it did not fill" before the day's close is counted: `docs/superpowers/followups/2026-12-01-ib-candles-in-use-followups.md`.
- A confirm, a settle or a correction that makes an early sale stop counting is accepted: `docs/superpowers/followups/2026-12-04-ib-fills-vs-assumed-followups.md`.
