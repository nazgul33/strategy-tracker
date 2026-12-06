# Shared: Daily prices and closes
Scope: `price_history`, the last-close fetch every daily job uses, the morning catch-up and the evening close job, the bar cache and `bar_coverage`, and the price provider's request limits.
Read with: [splits.md](splits.md), [dashboard.md](dashboard.md), [jobs.md](jobs.md).
Main code: `apps/server/src/pipeline/close.ts`, `apps/server/src/pipeline/close-catchup.ts`, `apps/server/src/pipeline/evening-closes.ts`, `apps/server/src/market/bars.ts`, `apps/server/src/db/repos-bars.ts`, `packages/market-data/src/provider.ts`, `packages/market-data/src/yahoo.ts`

Intraday candles (`price_bars`) are a separate store: `docs/agentic_dev/shared/candles-store.md`.

## `price_history`: one daily row per ticker and day
A shared table keyed by (`ticker`, `trade_date`) with `open`, `high`, `low` (nullable: a close-only row has none) and `close`, in myriadths. It holds the provider's split-adjusted figures, adjusted for exactly the splits recorded with source `provider` ([splits.md](splits.md#stored-prices-follow-the-providers-splits)). Every write normalises the ticker (`normTicker`). Three writers: `upsertClose` (the close of a day and, when given, its high; a stored high is never emptied and open and low stay as they are), used by the last-close fetch; `upsertBars` (whole bars, overwriting in place), used by the bar cache and by a split's refresh; and `upsertMany` (closes only). `listBars` skips close-only rows.
- Code: `apps/server/src/db/schema.ts` (`priceHistory`), `apps/server/src/db/repos-bars.ts` (`upsertClose`, `upsertBars`, `listBars`, `oldestDate`)
- Tests: `apps/server/test/db-price-high.test.ts`, `apps/server/test/price-high.test.ts`

## The last close of a ticker
`fetchCloseOutcome(deps, ticker, today, expected)` asks the provider for the ticker's last 10 daily bars with their split events (`fetchLastClose`: the newest bar that has a close, and that bar's high). The splits the answer reports go to the split recorder first ([before any price](splits.md#every-price-request-hands-its-splits-to-the-recorder-first); `splitsPending` is true while one cannot be recorded, as the close is on a basis the stored prices are not on yet). A close dated other than `expected` (the previous trading day unless the caller says otherwise) counts as missing as well. Otherwise the close and its high are stored (`persistClose`; a failed store is logged and the close is still answered) and answered. A failed fetch is logged and counts as missing. `fetchClose` answers the close alone (null for any reason it is missing); `fetchCheckedClose` (mean reversion's morning) also sends the run's `warn-data-error` notice when it is missing. Its callers: the mean-reversion and VR mornings, the catch-up, the evening job and the 04:30 Infinite Buying job.
- Code: `apps/server/src/pipeline/close.ts` (`fetchCloseOutcome`, `fetchClose`, `fetchCheckedClose`), `packages/market-data/src/yahoo.ts` (`fetchLastClose`)
- Tests: `apps/server/test/close-splits.test.ts`, `apps/server/test/day-data-error.test.ts`

## Which tickers the close jobs cover
The morning catch-up and the evening job cover the distinct tickers of the active and paused runs of all three strategies (mean reversion first, then VR, then IB). A run list that cannot be read is logged and counts as empty; the other strategies' tickers are still served.
- Code: `apps/server/src/pipeline/close-catchup.ts` (`liveTickers`)

## The morning catch-up
After the mean-reversion and VR runs of the 07:30 morning pipeline, `catchUpCloses` fetches and stores the last close of every covered ticker whose newest stored close is older than the previous trading day, so that a paused run's ticker, or one whose run skipped or failed, is not left behind; a ticker stored that morning is not fetched again. It runs only on the mornings the pipeline gets that far (not on weekends, closed days, a calendar conflict or a pipeline that stopped early). It sends no message, takes no run lock and changes no run or order; a failing ticker is logged and the next one is tried; it never throws.
- Code: `apps/server/src/pipeline/close-catchup.ts` (`catchUpCloses`), `apps/server/src/pipeline/day.ts` (`runMorningPipeline`)
- Tests: `apps/server/test/day-close-catchup.test.ts`
- Spec: `docs/superpowers/specs/2026-11-26-runs-dashboard-design.md` ("Keeping closes current for paused runs")

## The evening close job
`runEveningCloses` runs at 17:00, 18:00 and 19:00 New York on weekdays and stores today's close for every covered ticker that has none for today yet. It answers `closed` on a day the market is closed and `too-early` before 16:30 New York (`EVENING_FROM`), so a bar of a session still open is never stored, and it stores only a close dated today (`expected` is today). A ticker that could not be stored is logged and counted `behind`, and the next of the three runs tries it again; the answer is `{ stored, behind }`. It sends no message, takes no run lock, changes no run, order or books and never throws. `price_history` holds a row dated today only from this job; for the tickers of active runs the next morning's fetch stores the same day again (a late correction by the provider wins), while a ticker of paused runs only keeps the evening's value.
- Code: `apps/server/src/pipeline/evening-closes.ts` (`runEveningCloses`, `EVENING_FROM`, `nyNow`), `apps/server/src/pipeline/wire.ts` (`startJobs`)
- Tests: `apps/server/test/evening-closes.test.ts`
- Spec: `docs/superpowers/specs/2026-11-26-runs-dashboard-design.md` ("The evening close job")

## The bar cache: daily bars read through `price_history`
`makeCachedBarReader` is the reader behind `HttpDeps.fetchDailyBars` (the mean-reversion simulator, a run's price chart and the Infinite Buying simulator's daily prices). It stores finished sessions only: anything after the last finished trading day (`prevTradingDay(today)`), today included, is asked of the provider on every call and never stored or marked covered, so a half-formed bar is never frozen. The stored part is fetched only where `bar_coverage` has no range: the gaps are cut at calendar-year boundaries and read newest first (the uncached tail, then the gap pieces newest year first), so that a split is recorded before any older price of the same read is stored (an answer reports only the splits dated inside it). The gap pieces hand their splits to the recorder as `quiet` (a simulator reading ten years is no reason to announce a split of eight years ago: [announced or quiet](splits.md#what-follows-a-record)); the tail's are not. A piece asks only for its span of trading days and is skipped when it has none. A piece the provider has no data for (a holiday the calendar does not know, a time before the listing) is covered too, but only once the assembled answer is not empty, with one `[bars] <ticker> <from>..<to>: provider returned no data; recorded as covered. ...` warning; a range with no data anywhere throws `no-data`. The splits an answer reports go to the recorder before any of its bars is used, an answer with no split too, so that a split pending for the ticker is retried and holds the read ([what a pending split does to the read](splits.md#every-price-request-hands-its-splits-to-the-recorder-first)). A close-only row dated today (the evening job's) is skipped by the read and overwritten by the full bar once that day is backfilled.
- Code: `apps/server/src/market/bars.ts` (`makeCachedBarReader`, `uncovered`, `splitByYear`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/bars.test.ts`, `apps/server/test/bars-chunking.test.ts`, `apps/server/test/bars-splits.test.ts`, `apps/server/test/bars-db.test.ts`

## `bar_coverage`: the date ranges fetched in full
A shared table of calendar-date ranges (`ticker`, `from_date`, `to_date`) already fetched for a ticker; a covered range is never fetched again. `add` keeps a ticker's ranges merged: every stored range that overlaps or touches the new one (adjacent days count) is replaced by the union, in a transaction that reads the ticker's ranges `FOR UPDATE`; an inverted range throws and stores nothing; a deadlock (two first writers) is retried, five attempts in all.
- Code: `apps/server/src/db/schema.ts` (`barCoverage`), `apps/server/src/db/repos-bars.ts` (`barCoverageRepo`)
- Tests: `apps/server/test/db-bar-coverage-lock.test.ts`

## A restatement the provider does not report as a split
Splits the provider reports are handled by the server ([splits.md](splits.md)). A restatement it does not report as a split leaves cached bars on the old scale next to fresh ones on the new, silently. The way out is to clear the ticker's coverage so that the next read fetches again (`DELETE FROM bar_coverage WHERE ticker = '...'`, and optionally its `price_history` rows, which are otherwise overwritten in place); the `[bars] ... recorded as covered` warning names the ticker and range a no-data cover hides.
- Code: `apps/server/src/market/bars.ts` (`makeCachedBarReader`)

## Every provider request has a 15-second limit
Every request to the price provider goes through `request`, which passes `AbortSignal.timeout(REQUEST_TIMEOUT_MS)` (15 seconds) to the injectable `fetch`: `fetchDailyBarsAndSplits`, `fetchLastClose` and `fetchPreMarketPrice` in `yahoo.ts` and `fetchIntradayBars` in `intraday.ts`. The limit also covers the reading of the body: in the three fetches that throw (`fetchDailyBarsAndSplits`, `fetchLastClose`, `fetchIntradayBars`) a request that runs out, one that stalls after its headers and a 200 body that is not JSON are `MarketDataError('http')` (`readJson`). Vision reads have their own limit ([capture-and-bot.md](capture-and-bot.md#the-vision-read-and-its-time-limit)).
- Code: `packages/market-data/src/provider.ts` (`request`, `REQUEST_TIMEOUT_MS`, `readJson`), `packages/market-data/src/yahoo.ts` (`fetchDailyBarsAndSplits`, `fetchLastClose`), `packages/market-data/src/intraday.ts` (`fetchIntradayBars`)
- Tests: `packages/market-data/test/timeout.test.ts`

## No data and failures: `no-data` against `http`
`MarketDataError` has two kinds. `no-data` is a symbol or range the provider has nothing for: a 404 whose `chart.error.code` is `Not Found` (an unknown or delisted symbol), a `chart.error` in a 200 answer, a 200 with no usable result, and for the daily bars also a 400 whose error says "Data doesn't exist" (a range before the listing) and an answer with no complete bar. Every other failure is `http`. `fetchIntradayBars` tells two kinds of empty answer apart: a 404 `Not Found`, a `chart.error` in a 200 answer, and a 200 with no result at all are `MarketDataError('no-data')`, a symbol the provider does not know (a 404 whose body is not `Not Found` is `http`); a 200 whose result has no `timestamp` array is a symbol it knows with no candle in the range (measured: FRCB, SBNY, GTII; fixture `packages/market-data/test/fixtures/intraday-30m-no-rows.json`) and answers `{ bars: [], splits }`, which the candle collector stores as `stored` with nothing written.
- Code: `packages/market-data/src/provider.ts` (`MarketDataError`, `notOkError`), `packages/market-data/src/intraday.ts` (`fetchIntradayBars`)
- Tests: `packages/market-data/test/yahoo.test.ts`, `packages/market-data/test/intraday-answers.test.ts`

## The pre-market price
`fetchPreMarketPrice(ticker, date)` reads the day's 1-minute bars with the pre-market and answers the close of the last bar from 04:00 through 04:30 New York of `date` with a close above 0. It reads its body itself and answers null on any failure, a request that runs out included, so a pre-market price that hangs falls back after 15 seconds to the day's stored 04:00 candle when there is one, and otherwise the Infinite Buying plan is provisional on the last close and nothing is stored (`storeReference`; see `docs/agentic_dev/strategies/ib/reference.md`).
- Code: `packages/market-data/src/yahoo.ts` (`fetchPreMarketPrice`), `apps/server/src/domain/ib/reference-price.ts` (`storeReference`)
- Tests: `packages/market-data/test/premarket.test.ts`

## Known limits
- The 17:00 close is what the page shows all day; half days; a clock an hour fast; a missed session's close never backfilled by these jobs; whole-history reads for the newest close; no Telegram signal when the evening job stores nothing: `docs/superpowers/followups/2026-11-27-runs-dashboard-followups.md`.
