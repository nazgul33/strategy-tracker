# IB: Assumed fills, the candles
Scope: how a read loads the candles, the take-profit judged by them, the guard that drops candles that disagree with the stored prices, a day's orders as judged.
Read with: [Assumed fills](assumed.md), [Settles](settles.md), [Day log](day-log.md).
Main code: `apps/server/src/domain/ib/day-judgement.ts`, `apps/server/src/domain/ib/candle-check.ts`, `apps/server/src/domain/ib/load.ts`, `packages/strategies/src/ib/take-profit.ts`

## The candles a read judges
`loadIbParts` calls `priceBarRepo.barsOn(ticker, dates)` once, for the trade dates of the latest cycle's sent days with no `ib_settled_days` mark and for the order day (a closed run with a close date leaves out the dates after it), and keeps the result as `parts.bars`. `barsOn` answers the ticker's stored 30-minute candles dated on any of the dates, ascending start, as `DayBar` `{ startAt, tradeDate, session, high, close }`, in one query on the index of ticker, size and trade date.

A day settled by a booked fill alone still has its candles read (the settled-day line of the take-profit notice judges them). A caller that hands in no candle gets the daily-high judgement (the last paragraph of the next section). Every assumption, label and plan computed from the same parts reads the same candles; `loadDaysExpected` does its own single read for the days it labels. `IbLoadRepos.priceBarRepo` is `Pick<PriceBarRepo, 'barsOn'>`.
- Code: `apps/server/src/domain/ib/load.ts` (`loadIbParts`, `IbLoadRepos`), `apps/server/src/db/repos-price-bars.ts` (`barsOn`), `apps/server/src/domain/ib/pending-days.ts` (`loadDaysExpected`)
- Tests: `apps/server/test/ib-load.test.ts`, `apps/server/test/db-price-bars-days.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("Which candles judge a take-profit")

## A take-profit is judged by the candles
`ibJudgeTakeProfit` judges the take-profit by the candles of every session; it does not import the server. `judgeDay` hands it the day's sent rows by id, the day's candles converted to the day's own share basis exactly as the close is (`ibCloseAt({ date, close: high }, priceSplits, date)`, so a candle before a recorded split is read in its day's basis), the daily high, and 09:30 New York of the day as `regularOpenAt`.

Which rows take part (`partsOf`): the rows of the newest row's cycle. A row logged for another known cycle takes no part (its shares belong to a cycle that is over, and it closes no window). A row whose cycle number is unreadable while the newest row's is known takes part with no take-profit and closes the window before it (`unknownCycle`). A day whose newest row cannot be read is not judged (`bad-log`).

A row with a placed limit take-profit (type `limit`, a price, no range remark) has a window of candles: a candle belongs to the last row written before the candle's end (`sentAt < start + 30 minutes`). So the candle holding a row's moment is that row's, and the 04:00 candle, over before the 04:30 row, is nobody's. The last row's window runs to the day's last stored candle. Consecutive rows with an equal placed take-profit (side, type, price, shares) are one part: the first row's moment, the union of their windows, the later row's order (the one at the broker, which `ibJudgedOrders` compares by identity). A row with no take-profit (unreadable, unknown cycle, none placed) is never merged and splits the windows.

In the order of the rows, the first that holds decides:
1. A `pre` or `regular` candle of a row's window has a high at or above that row's price (the earliest such candle): filled at that price with that row's shares, place before the close, `seen` the candle (its start and session). Later rows' take-profit orders are not judged.
2. The daily high, when the day's close is stored, is at or above the price, in the two cases where it can be put to one order: the day has a single part (one row, or consecutive rows with an equal take-profit), first written before 09:30 New York, or the day has no stored `regular` candle and the newest row has a placed take-profit. The high is read even when candles are stored, because the regular candles' highest high measured below the daily bar's high on many days. Filled, before the close, `seen` the day's high.
3. A `post` candle of the last row's window has a high at or above the last row's price: filled at its price, place after the close, `seen` the candle.
4. Otherwise `uncertain` with no `seen`, about the newest row's own take-profit only: the stored prices do not show it reached while the order was live, and the app does not say "not filled".

With no row that has a placed limit take-profit, or when the newest row has none and no earlier row's was reached, there is no judgement.

`judgeDay` hands the engine the daily high as `high ?? close` (the high of `dayPrices`): a day with no usable high is judged on its close; a take-profit filled by the close alone has no `seen` and gets no Telegram line; a day with no stored candle is judged by the daily high alone.
- Code: `packages/strategies/src/ib/take-profit.ts` (`ibJudgeTakeProfit`, `partsOf`, `sameTakeProfit`, `unknownCycle`), `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`, `regularOpenAt`, `dayPrices`)
- Tests: `packages/strategies/test/ib-take-profit.test.ts`, `packages/strategies/test/ib-take-profit-merge.test.ts`, `apps/server/test/ib-day-judgement.test.ts`, `apps/server/test/ib-assumed-candles.test.ts`, `apps/server/test/ib-assumed-candles-splits.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("Which candles judge a take-profit")

## Candles that disagree with the stored prices are not used
`judgeDay` checks a day's candles against the stored prices (`candlesAgree`) before the engine sees them, all read in the day's own basis (`ibCloseAt`). The first test that fails is the reason:
- **A** (`high`): the regular candles' highest high × 50 is at most `H` × 51; only with a usable high `H` (`dayPrices`) and a regular candle.
- **B** (`close`): the close of the regular candle starting 30 minutes before `sessionCloseOf(date)` ('15:30', '12:30' on a 13:00 day) is within 2% of the stored close `C` (|c − C| × 50 ≤ C); only when it is stored.
- **C** (`terms`): no candle's close of any session `differs` (`apps/server/src/market/price-bar-terms.ts`, the factor 1.4 either way) from `C`; the candle collector's line for a change of terms is its own predicate at 1.1 ([guard 4](../../shared/candles-collect.md#guard-4-a-majority-up-to-a-day-at-the-line-of-11)), and `differs` stays at 1.4 because real intraday moves of a leveraged ETF reach 10%.
- With no stored close only `before` is tested (`closeBefore`, the newest stored close dated before the day, converted to the day's basis): no candle's close `differs` from it (`before`); with none the candles are used.

A dropped day is judged with `bars: []` (step 2 above then reads the daily high whatever the row's time). `DayJudged.candles` is `used`, `none` or `dropped`; no caller branches on it. The drop writes `[ib-candles] dropped TICKER DATE (REASON): DETAIL; judged without candles` (amounts in four decimals; `logCandleDrop`), once per process, ticker, date and reason (the memory is emptied at `DROP_LOG_LIMIT` keys). Every caller passes `ticker` and `before` (the assumption, the early days, `loadDaysExpected`, the take-profit notices, and the simulator through `assumption`: [sim](sim.md#a-day-in-this-order)). A settled day is not judged by the assumption; the notices that read one use the same check.
- Code: `apps/server/src/domain/ib/candle-check.ts` (`candlesAgree`, `closeBefore`, `logCandleDrop`), `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`)
- Tests: `apps/server/test/ib-candle-check.test.ts`, `apps/server/test/ib-day-judgement-guard.test.ts`
- Spec: `docs/superpowers/specs/2026-12-09-ib-safe-candles-design.md` (decisions 1 to 3)

## A day's orders as judged
`ibJudgedOrders`, returned by `judgeDay` with the judgement, is the newest row's orders unchanged, except when an earlier row's take-profit was reached: then every take-profit order of the newest row, of any type and remark, is removed and the judged order takes the place of the first one removed (the end of the list when there was none), so a later row's LOC take-profit is not counted next to it.

The assumption (`dayOf`), the labels of waiting screenshot rows (`loadDaysExpected`), "Filled as assumed" and "Edit and book" (`settleByHand` reads the day's `assumed.rows`) and the Pending tab read this one list, so a fill of an earlier row's take-profit is matched to the order it answered. A `bad-log`, `old-cycle` or `no-close` day and the day not counted yet keep no rows (a `misfit` day keeps them): for these `settleByHand` takes the newest row's orders, unjudged (`limitFirst` reads them so).
- Code: `packages/strategies/src/ib/take-profit.ts` (`ibJudgedOrders`), `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`), `apps/server/src/domain/ib/assumed.ts` (`dayOf`), `apps/server/src/domain/ib/settle.ts` (`settleByHand`, `limitFirst`)
- Tests: `packages/strategies/test/ib-take-profit-rows.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("Which candles judge a take-profit")
