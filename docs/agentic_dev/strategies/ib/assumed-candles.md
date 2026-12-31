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
`ibJudgeTakeProfit` judges the take-profit by one limit part and the day's candles ([the judgement's rule](engine.md#the-take-profit-judgement-takes-one-limit-part)); it does not import the server. `judgeDay` makes the part from the day's sent rows, taken by id: its orders are the newest row's, and its moment is `takeProfitSince`, the moment of the first row of the unbroken series, ending at the newest, with one cycle number and an equal placed take-profit (side, type, price, shares). So an unchanged re-send does not move the moment, and a re-send with another take-profit is judged from its own moment: a candle before it does not fill the new price, and the earlier row's take-profit is not judged. A row with no placed take-profit, one that cannot be read, or one of another or an unreadable cycle number ends the series. A day whose newest row cannot be read is not judged (`bad-log`). The start-up backfill gives an old day's limit part the same moment ([the backfill](day-plan.md#days-before-the-stored-plan)).

`judgeDay` also hands the engine the day's candles converted to the day's own share basis exactly as the close is (`ibCloseAt({ date, close: high }, priceSplits, date)`, so a candle before a recorded split is read in its day's basis), 09:30 New York of the day as `regularOpenAt`, and the daily high as `high ?? close` (the high of `dayPrices`): a day with no usable high is judged on its close; a take-profit filled by the close alone has no `seen` and gets no Telegram line; a day with no stored candle is judged by the daily high alone.
- Code: `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`, `regularOpenAt`, `dayPrices`), `apps/server/src/domain/ib/sent-orders.ts` (`takeProfitSince`)
- Tests: `apps/server/test/ib-day-judgement.test.ts`, `apps/server/test/ib-assumed-candles.test.ts`, `apps/server/test/ib-assumed-candles-splits.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("Which candles judge a take-profit")

## Candles that disagree with the stored prices are not used
`judgeDay` checks a day's candles against the stored prices (`candlesAgree`) before the engine sees them, all read in the day's own basis (`ibCloseAt`). The first test that fails is the reason:
- **A** (`high`): the regular candles' highest high × 50 is at most `H` × 51; only with a usable high `H` (`dayPrices`) and a regular candle.
- **B** (`close`): the close of the regular candle starting 30 minutes before `sessionCloseOf(date)` ('15:30', '12:30' on a 13:00 day) is within 2% of the stored close `C` (|c − C| × 50 ≤ C); only when it is stored.
- **C** (`terms`): no candle's close of any session `differs` (`apps/server/src/market/price-bar-terms.ts`, the factor 1.4 either way) from `C`; the candle collector's line for a change of terms is its own predicate at 1.1 ([guard 4](../../shared/candles-collect.md#guard-4-a-majority-up-to-a-day-at-the-line-of-11)), and `differs` stays at 1.4 because real intraday moves of a leveraged ETF reach 10%.
- With no stored close only `before` is tested (`closeBefore`, the newest stored close dated before the day, converted to the day's basis): no candle's close `differs` from it (`before`); with none the candles are used.

A dropped day is judged with `bars: []` (the judgement then reads the daily high whatever the moment of the part). `DayJudged.candles` is `used`, `none` or `dropped`; no caller branches on it. The drop writes `[ib-candles] dropped TICKER DATE (REASON): DETAIL; judged without candles` (amounts in four decimals; `logCandleDrop`), once per process, ticker, date and reason (the memory is emptied at `DROP_LOG_LIMIT` keys). Every caller passes `ticker` and `before` (the assumption, the early days, `loadDaysExpected`, the take-profit notices, and the simulator through `assumption`: [sim](sim.md#a-day-in-this-order)). A settled day is not judged by the assumption; the notices that read one use the same check.
- Code: `apps/server/src/domain/ib/candle-check.ts` (`candlesAgree`, `closeBefore`, `logCandleDrop`), `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`)
- Tests: `apps/server/test/ib-candle-check.test.ts`, `apps/server/test/ib-day-judgement-guard.test.ts`
- Spec: `docs/superpowers/specs/2026-12-09-ib-safe-candles-design.md` (decisions 1 to 3)

## A day's orders as judged
`judgeDay` answers the newest row's orders with the judgement. The assumption (`dayOf`), the labels of waiting screenshot rows (`loadDaysExpected`), "Filled as assumed" and "Edit and book" (`settleByHand` reads the day's `assumed.rows`) and the Pending tab read this one list. A `bad-log`, `old-cycle` or `no-close` day and the day not counted yet keep no rows (a `misfit` day keeps them): for these `settleByHand` takes the newest row's orders (`limitFirst` reads them so).
- Code: `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`), `apps/server/src/domain/ib/assumed.ts` (`dayOf`), `apps/server/src/domain/ib/settle.ts` (`settleByHand`, `limitFirst`)
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("Which candles judge a take-profit")

## Removed or legacy
- `partsOf` in `take-profit.ts` (the folding of sent rows into windows), `ibJudgedOrders` (an earlier row's reached take-profit put into the newest row's orders) and `IbSentDay` are gone: the judgement takes one limit part.

## Known limits
- A day an earlier version sent twice with different take-profits is judged from its rows on the newest one only too: [the same limit of the stored parts](day-plan.md#known-limits).
