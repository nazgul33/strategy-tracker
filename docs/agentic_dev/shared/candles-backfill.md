# Shared: Candle backfill
Scope: the job's backfill rules: which ticker asks `60d` or `730d`, how many a run, the stale mark, a split the calendar listed late, and a gap or a hold that asks for `60d`.
Read with: [candles-collect.md](candles-collect.md), [candles-job.md](candles-job.md), [candles-store.md](candles-store.md).
Main code: `apps/server/src/pipeline/price-bars.ts`, `apps/server/src/pipeline/price-bars-late.ts`

## Backfill
Backfill is in `serveTicker` of `apps/server/src/pipeline/price-bars.ts`: a ticker whose `backfilled_30m_at` is null is fetched with `60d` instead of `5d`, and its 1-hour candles are fetched once with `730d` (`bar_size` `1h`, while `backfilled_1h_at` is null), that request only after the same run's 30-minute request answered `stored`. No backfill starts in a run that starts before 08:00 New York (`BACKFILL_FROM`), and at most two tickers are backfilled a run (`BACKFILLS_PER_RUN`): a ticker counts only when a backfill of it answered `stored`, its 30-minute and 1-hour backfills together as one, so a ticker whose 30-minute fetch did not store gets no 1-hour request that run. A mark is written only after `stored`, and a mark that cannot be written is logged and the backfill is made again at the next run.
- Code: `apps/server/src/pipeline/price-bars.ts` (`serveTicker`, `mark`, `BACKFILL_FROM`, `BACKFILLS_PER_RUN`)
- Tests: `apps/server/test/price-bars-job.test.ts`, `apps/server/test/price-bars-job-gaps.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` (Backfill)

## A stale mark is cleared before the fetch
A marked ticker whose newest 30-minute candle is more than 5 days old (or none) and whose mark is itself more than 5 days old is unmarked before its fetch, so that its need for a `60d` survives the `5d` fetches it gets while it waits for a place. A stale ticker with a recent mark (its last backfill found nothing newer: a suspended ticker) is left alone and so retried with `60d` once in 5 days. The newest 30-minute candle is read once per ticker and run, when the ticker is marked and its mark time is known, and [the late-entry step](#a-split-listed-late-gets-one-60d) uses the same read.
- Code: `apps/server/src/pipeline/price-bars.ts` (`serveTicker`, `STALE_AFTER_MS`)
- Tests: `apps/server/test/price-bars-job-gaps.test.ts`, `apps/server/test/price-bars-job-late-entry.test.ts`

## A split listed late gets one 60d
After the stale-mark step and before the fetch, a ticker marked backfilled for 30 minutes (`backfilled_30m_at` known) with a stored 30-minute candle is unmarked when one of its `calendarFactors(ticker, today)` entries was listed late: its first sight (`split_calendar.first_seen_at`, carried as `CalendarFactor.firstSeenAtMs`) is strictly later than the mark, and its day is on or before the trading day after `rangeStart('5d', <New York day of the first sight>)` (an entry dated on a `5d` answer's first day compares nothing, so one extra `60d` is the cheaper error). One log line `[price-bars] a split the calendar listed late asks for 60d:` names the ticker and the first such entry; two late entries on one ticker are one unmark and one `60d`. The ticker then asks `60d` as a gap does (before 08:00 it asks `5d`, the unmark stays); the `60d` that stores stamps a mark later than the first sight, so the entry asks no more. `PriceBarsDeps.calendarFactors` is optional: absent, there is no such step; a throw of it is logged and the step skipped; a failed unmark is logged (`unmarkQuietly`) and the fetch goes on.
- Code: `apps/server/src/pipeline/price-bars-late.ts` (`listedLate`, `unmarkForLateEntry`), `apps/server/src/pipeline/price-bars.ts` (`serveTicker`, `PriceBarsDeps`), `apps/server/src/market/price-bars.ts` (`rangeStart`), `apps/server/src/wire/price-bars.ts` (`calendarFactorsOf`), `apps/server/src/market/price-bar-terms.ts` (`CalendarFactor`)
- Tests: `apps/server/test/price-bars-job-late-entry.test.ts`, `apps/server/test/wire-price-bars.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-collector-guards-design.md` (decision 5, C4)

## A gap or a hold asks for 60d
A 30-minute outcome of `gap` or `terms-changed` clears the 30-minute mark at once (`tickers.unmark`), whatever its age, because only the range that overlaps what is stored (`60d`) can bridge the gap or end the hold: the ticker asks `60d` at every run that may backfill until one stores (before 08:00 it asks `5d`: a held ticker's `5d` answer that compares no candle of the held days is `terms-changed` again, and it asks no daily price); a `60d` that does not answer `stored` takes no place of the two. The `60d` may also end the hold of a ticker whose held days it does not hold, [by a recorded split](candles-collect.md#a-hold-whose-days-no-answer-compares-ends-when-a-recorded-split-adjusted-them), and then answers `stored`. A failed unmark is logged and the outcome stands. A ticker that was held when its run began gets no 1-hour request in that run.
- Code: `apps/server/src/pipeline/price-bars.ts` (`serveTicker`, `unmarkQuietly`)
- Tests: `apps/server/test/price-bars-job-holds.test.ts`, `apps/server/test/price-bars-job-gaps.test.ts`
