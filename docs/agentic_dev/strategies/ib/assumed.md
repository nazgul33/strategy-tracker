# IB: Assumed fills
Scope: the days an IB run assumes filled, what a day's close and candles imply for each sent order, flags and the fit of the books, the take-profit judged by candles, the day itself (early take-profits); a fill's place in its day is in [Settles](settles.md#a-fill-has-a-place-in-its-day).
Read with: [Settles](settles.md), [Writes](writes.md), [Day log](day-log.md), [States](states.md#day).
Main code: `apps/server/src/domain/ib/assumed.ts`, `apps/server/src/domain/ib/assumed-fit.ts`, `apps/server/src/domain/ib/assumed-early.ts`, `apps/server/src/domain/ib/day-judgement.ts`, `apps/server/src/domain/ib/slice.ts`, `packages/strategies/src/ib/assume.ts`, `packages/strategies/src/ib/take-profit.ts`, `packages/strategies/src/ib/books.ts`

## Assumed fills count in the books and are never stored
An IB run's books count assumed fills next to the booked ones. They are worked out on every read and never stored. `sliceOf` is the booked entries plus the assumed fills that count (those of the assumed days and the early take-profits, for the latest cycle only); `bookedSliceOf` is the booked entries alone. `countedFillsOf` lists every assumed fill that counts: those of the days, then the early ones.
- Code: `apps/server/src/domain/ib/slice.ts` (`sliceOf`), `apps/server/src/domain/ib/load.ts` (`bookedSliceOf`), `apps/server/src/domain/ib/assumed.ts` (`assumption`, `countedFillsOf`)
- Tests: `apps/server/test/ib-assumed.test.ts`, `apps/server/test/http-ib-runs-assumed.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 1, "How the replay uses it")

## An assumed day
An assumed day is a trading day of the run's latest cycle, on or after the cycle's start and the run's `assume_from`, before the order day (`parts.assumeBefore`; a closed run's is `asOfDay`'s, [as a record](states-more.md#a-closed-run-as-a-record)), with sent orders, that is not settled. With `assume_from` null nothing is assumed (every day reads as settled); a new run gets its start date.

A day is settled by a row in `ib_settled_days` (a mark) or by a booked fill dated that day whose order kind is not `take-profit`. A booked take-profit fill stands in for that day's take-profit order only: that row reads `booked` and the rest of the day stays assumed, so its other rows follow the day's close when that changes. A settled day is never re-assumed whatever its close. A day whose orders message reached no chat (delivery `none`) is assumed as any sent day: delivery changes nothing here, and its assumed-day block says nothing more.

Days of earlier cycles are never assumed (`assumption` answers nothing for a cycle that is not the latest). The order day itself and the newest finished day while its close is not stored are not assumed days. That newest day is `notCountedYet`: the trading day before the order day, with sent orders and no stored close; it waits without a flag for the evening job or the next 04:30 job to store its close. The take-profit of these two days and of a `no-close` day alone can be assumed (see [The day itself](#the-day-itself-early-take-profits)).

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
A flagged day counts as nothing filled. `dayOf` checks, in this order: `bad-log` (the day's newest sent row cannot be read), `old-cycle` (its orders were sent for a cycle that has since ended: the row's cycle number is below the cycle's), `no-close` (an older day without a stored close, judged again when its close is backfilled: [the hook](../../shared/prices-and-closes.md#price_history-one-daily-row-per-ticker-and-day); the newest finished day without one is "not counted yet", not flagged). These three keep no rows (`no-close` and `old-cycle` judge their `book` apart; `bad-log` has none). The fourth flag, `misfit`, comes from the fit below; a `misfit` day keeps its rows and loses its fills.

A `no-close` day whose take-profit counts as an early sale ([the day itself](#the-day-itself-early-take-profits)) says so in its flag text, where the plain text says "Nothing is assumed": the Telegram line `ib-assumed-flag-no-close-early` (`IbAssumedDayLine.early`, which `assumedLinesOf` fills from the `assumed` entry of `plan.early` of that date; shares, price, the candle's half hour in New York and its session) and, on the web, `ib.assumed.flag.no-close-early` (`assumedFlagText` with the day's assumed early entry: the Pending tab, the Cycles tab's Filled cell and the opened day). A day with no such entry keeps the plain text.

The books are judged whole (`daysThatGiveWay`): the booked entries (every booked fill and correction of the cycle, whatever their dates) plus the fills of every unflagged day. While they do not fit, the newest counted day dated on or before the first failing date gives way (`misfit`); when no such day is left, the booked entries alone fail there and nothing more is dropped. Then each dropped day, oldest first, counts again when the whole books fit with it, and that pass is repeated until one brings no day back. So whenever the booked entries alone pass the books check, the shown books pass it too, and when everything fits together no day is dropped. "Fit" is `bookFault` (negative shares or cash at the end of a day, or figures too large for the books), the same judgement a write's books check uses. The fills that count are numbered from `ASSUMED_FILL_ID_BASE` up without a gap: above every stored id, so an assumed fill sorts after the booked fills of its place.

A day is open when it has a counted assumed fill or a flag; `pendingCount` (`openDays`) is the number of open days. A `no-close` day keeps its flag and stays open (it is settled by hand), but its take-profit can still count: see [the day itself](#the-day-itself-early-take-profits).
- Code: `apps/server/src/domain/ib/assumed-fit.ts` (`daysThatGiveWay`, `bookFault`), `apps/server/src/domain/ib/assumed.ts` (`dayOf`, `ASSUMED_FILL_ID_BASE`), `apps/server/src/domain/ib/view.ts` (`openDays`), `apps/server/src/domain/ib/day-log.ts` (`assumedLinesOf`), `packages/telegram/src/ib-assumed.ts` (`IbAssumedDayLine`), `apps/web/src/components/ib/ibAssumedText.ts` (`assumedFlagText`)
- Tests: `apps/server/test/ib-assumed-flags.test.ts`, `apps/server/test/ib-assumed-whole.test.ts`, `packages/telegram/test/ib-assumed-no-close-early.test.ts`, `apps/web/src/components/ib/IbPendingPanelNoClose.test.tsx`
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
4. Otherwise `uncertain` with no `seen`, about the newest row's own take-profit only: the stored prices do not show it reached while the order was live, and the app does not say "not filled".

With no row that has a placed limit take-profit, or when the newest row has none and no earlier row's was reached, there is no judgement.

`judgeDay` hands the engine the daily high as `high ?? close` (the high of `dayPrices`). So a day with no usable high is judged on its close; a take-profit filled by the close alone has no `seen` and gets no Telegram line; and a day with no stored candle is judged by the daily high alone.
- Code: `packages/strategies/src/ib/take-profit.ts` (`ibJudgeTakeProfit`, `partsOf`, `sameTakeProfit`, `unknownCycle`), `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`, `regularOpenAt`, `dayPrices`)
- Tests: `packages/strategies/test/ib-take-profit.test.ts`, `packages/strategies/test/ib-take-profit-merge.test.ts`, `apps/server/test/ib-day-judgement.test.ts`, `apps/server/test/ib-assumed-candles.test.ts`, `apps/server/test/ib-assumed-candles-splits.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("Which candles judge a take-profit")

## Candles that disagree with the stored prices are not used
`judgeDay` checks a day's candles against the stored prices (`candlesAgree`) before the engine sees them, all read in the day's own basis (`ibCloseAt`). The first test that fails is the reason:
- **A** (`high`): the regular candles' highest high × 50 is at most `H` × 51; only with a usable high `H` (`dayPrices`) and a regular candle.
- **B** (`close`): the close of the regular candle starting 30 minutes before `sessionCloseOf(date)` ('15:30', '12:30' on a 13:00 day) is within 2% of the stored close `C` (|c − C| × 50 ≤ C); only when it is stored.
- **C** (`terms`): no candle's close of any session `differs` (`apps/server/src/market/price-bar-terms.ts`, the factor 1.4 either way) from `C`; the candle collector's line for a change of terms is its own predicate at 1.1 ([guard 4](../../shared/candles-collect.md#guard-4-a-majority-up-to-a-day-at-the-line-of-11)), and `differs` stays at 1.4 because real intraday moves of a leveraged ETF reach 10%.
- With no stored close only `before` is tested (`closeBefore`, the newest stored close dated before the day, converted to the day's basis): no candle's close `differs` from it (`before`); with none the candles are used.

A dropped day is judged with `bars: []`, the engine's rules for a day with no candle (step 2 above reads the daily high whatever the row's time). `DayJudged.candles` is `used`, `none` or `dropped`; no caller branches on it. The drop writes `[ib-candles] dropped TICKER DATE (REASON): DETAIL; judged without candles` (amounts in four decimals; `logCandleDrop`), once per process, ticker, date and reason (the memory is emptied at `DROP_LOG_LIMIT` keys). Every caller passes `ticker` and `before` (the assumption, the early days, `loadDaysExpected`, the take-profit notices, and the simulator through `assumption`: [sim](sim.md#a-day-in-this-order)). A settled day is not judged by the assumption; the notices that read one use the same check.
- Code: `apps/server/src/domain/ib/candle-check.ts` (`candlesAgree`, `closeBefore`, `logCandleDrop`), `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`)
- Tests: `apps/server/test/ib-candle-check.test.ts`, `apps/server/test/ib-day-judgement-guard.test.ts`
- Spec: `docs/superpowers/specs/2026-12-09-ib-safe-candles-design.md` (decisions 1 to 3)

## A day's orders as judged
`ibJudgedOrders`, returned by `judgeDay` with the judgement, is the newest row's orders unchanged, except when an earlier row's take-profit was reached. Then every take-profit order of the newest row, of any type and with any remark, is removed and the judged order takes the place of the first one removed (the end of the list when there was none), so a later row's LOC take-profit is not counted next to it.

The assumption (`dayOf`), the labels of waiting screenshot rows (`loadDaysExpected`), "Filled as assumed" and "Edit and book" (`settleByHand` reads the day's `assumed.rows`) and the Orders and Pending tabs read this one list, so a fill of an earlier row's take-profit is matched to the order it answered. A flagged day keeps no rows; its orders are the newest row's, unjudged (`limitFirst` reads them so).
- Code: `packages/strategies/src/ib/take-profit.ts` (`ibJudgedOrders`), `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`), `apps/server/src/domain/ib/assumed.ts` (`dayOf`), `apps/server/src/domain/ib/settle.ts` (`settleByHand`, `limitFirst`)
- Tests: `packages/strategies/test/ib-take-profit-rows.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("Which candles judge a take-profit")

## The day itself (early take-profits)
The take-profit of the order day (before the day's close, `sessionCloseOf`), of the newest finished day while its close is not stored (`notCountedYet`) and of every `no-close` day (an older day whose close is not stored; it keeps its flag) is assumed alone when the stored candles show its price reached (`earlyDaysOf`; `IbAssumption.early`, judged after the days so that it never moves one; `assumption` lists the dates). A `no-close` day's sale counts when the books hold (`assumed`), else it is `misfit`; once its close is stored the day is judged as any day and is no longer early. The day must be a trading day of the latest cycle, on or after the cycle's start, with sent orders that can be read and belong to the cycle (a row's cycle number not below the cycle's), and not settled (`settledIn`: a mark, or a booked fill that is not a take-profit fill). Its judgement is made with no stored close, so only steps 1 and 3 can decide, and `seen` is always a candle. Its candles are checked against the previous stored close ([`before`](#candles-that-disagree-with-the-stored-prices-are-not-used)): a day whose candle is 1.4 times that close either way is not early.

`why` is:
- `booked` when a take-profit fill is booked for the day: nothing is assumed, the fill stands;
- `misfit` when the run's books do not hold with the sale: the booked entries, the fills of the assumed days that count and the early fills before it must pass `bookFault`; nothing is assumed;
- otherwise `assumed`: the fill is the judged order's shares at its price with the cycle's fee, its place before the close (after it when the candle seen is a `post` one), numbered after the fills of the assumed days (`ASSUMED_FILL_ID_BASE` plus the number counted).

An early fill counts like any assumed fill: in the run page's books and fees (`countedFillsOf`, `sliceOf`), in the runs list and the dashboard, in `endsOnAssumption` (no cycle opens on it: a sale that sells the cycle out makes the plan wait `unsettled`, with no `waitingClose` when the sale is a `no-close` day's, which is open) and in `writeSliceOf`. It does not count in the plan's own figures when it is dated the plan's day (a fill dated d counts from the next morning: the day's orders stay as sent), nor in `pendingCount` (`openDays` counts days only), and "Filled as assumed" cannot settle the day before its close is stored, while ["Edit and book"](settles.md#edit-and-book) can ([the two ways](settles.md#two-ways-settle-an-assumed-day)).

A booked entry never rests on an early sale (`checkWrite`): a write that holds only with it is refused with `ib-settle-first`, and typing the take-profit fill for that day is the way out. A write that makes an early sale stop counting is [the early-sale rule](writes.md#the-early-sale-that-stops-counting). A fill of another kind typed for the day settles it, so the early sale is gone with it (the fill dialog's warning says so); a typed or confirmed take-profit fill makes the day `booked` and the sale counts once.

`plan.early` (`IbEarlyView`: `date`, `order`, `seen`, `place`, `why`) is on the run detail, kept on a blocked plan too. Every status counts: a paused or closed run keeps the day's orders assumed, and so its take-profit.
- Code: `apps/server/src/domain/ib/assumed-early.ts` (`earlyDaysOf`, `IbEarlyWhy`), `apps/server/src/domain/ib/assumed.ts` (`assumption`, `countedFillsOf`), `apps/server/src/domain/ib/assumed-views.ts` (`IbEarlyView`, `earlyViews`)
- Tests: `apps/server/test/ib-assumed-early.test.ts`, `apps/server/test/ib-assumed-early-books.test.ts`, `apps/server/test/ib-assumed-early-no-close.test.ts`, `apps/server/test/ib-cycles-early.test.ts`, `apps/server/test/http-ib-early.test.ts`, `apps/server/test/http-ib-early-orders.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("The day itself"), `docs/superpowers/specs/2026-12-09-ib-safe-candles-design.md` (decision 2)

## Known limits
- Partial fills are not modelled, which day gives way is a rule and not a search, and an assumption that moves without changing today's orders is told only by the next orders message: `docs/superpowers/followups/2026-11-30-ib-assumed-fills-followups.md`.
- A candle's high at the price is taken as a fill, and the window starts with the candle the orders were written in: `docs/superpowers/followups/2026-12-01-ib-candles-in-use-followups.md`.
- A confirm, a settle or a correction that makes an early sale stop counting is accepted: `docs/superpowers/followups/2026-12-04-ib-fills-vs-assumed-followups.md`.
- A price reached in the half hour the orders were written, before the owner placed them, counts; and an undelivered row (delivery `none`) opens a candle window as a delivered one does.
- A rise of 40% or a fall of about 29% or more within a day (`differs`, either way; a real crash or spike) looks like a change of terms to the guard: the day is judged without its candles (`docs/superpowers/followups/2026-12-09-ib-safe-candles-followups.md`).
- A ticker's first session has no previous close, so a day with no stored close and candles on other terms is used (same followups).
- A day with candles for only part of it, a stopped ticker and the winter 19:00 and 19:30 candles of a day not collected live leave a price in the missing part `uncertain` (the coverage side is G11).
- Which assumed day gives way is a rule, not a search (a newer day is flagged though an older one was the cause; two fills that fit only together can both be dropped): accepted, kept; reopen on a real case.
- A changed close or high resends today's orders only through a day the owner has not settled; a settled day's change sends nothing, even when it moves today's orders by another path (the last close in the message, reverse mode's star price): [the G7 followups](../../../superpowers/followups/2026-12-07-ib-assumptions-followups.md).
