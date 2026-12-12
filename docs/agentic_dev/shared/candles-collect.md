# Shared: The candle collector
Scope: `collectBars`, which stores one ticker's answer for one size and range: its guards in the order the code runs them, the split calendar's factor, the hold and its release, its outcomes, and the job's backfill rules.
Read with: [candles-store.md](candles-store.md), [candles-job.md](candles-job.md), [candles-ui.md](candles-ui.md).
Main code: `apps/server/src/market/price-bars.ts`, `apps/server/src/market/price-bar-terms.ts`, `apps/server/src/wire/price-bars.ts`, `apps/server/src/pipeline/price-bars.ts`

## What collectBars stores and answers
`collectBars` (`apps/server/src/market/price-bars.ts`) stores one ticker's answer for one size and one range (`5d`, `60d` or `730d`; the request carries `events=splits`) behind the four guards of the invariant ([the invariant](candles-store.md#the-invariant-of-stored-candles)), the split calendar's factor and the hold. The sections below follow the order the code runs them in and name the guards by the design's numbers. The outcomes are `stored`, `split-pending`, `splits-changed`, `terms-changed`, `gap`, `failed` and `no-data`: it never throws, an error is logged and answers `failed`, and it stores nothing unless it answers `stored`. Nothing is stored while a ticker is held. A split it records is announced to the owner like any other (the recorder is the one `apps/server/src/main.ts` builds). Its callers are the candle job (`serveTicker`, through `makePriceBarsDeps` in `apps/server/src/wire/price-bars.ts`) and the collect route ([candles-ui.md](candles-ui.md#post-apiprice-barstickercollect)).
- Code: `apps/server/src/market/price-bars.ts` (`collectBars`, `CollectOutcome`, `CollectRange`, `CollectDeps`), `apps/server/src/wire/price-bars.ts` (`makePriceBarsDeps`)
- Tests: `apps/server/test/price-bars-collect.test.ts`, `apps/server/test/wire-price-bars.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` (Splits)

## First reads: the splits key and the hold
`collectBars` first reads the ticker's recorded splits key (`providerSplitsKey`) and whether the ticker is held and the day its hold kept (`tickers.get`: `held`, `heldThrough`).
- Code: `apps/server/src/market/price-bars.ts` (`collectBars`)

## Guard 3: a split dated before the answer's range
When the newest stored candle of that size is dated before `rangeStart(range, today)`, one daily request with splits (`fetchDaily`) goes to the split recorder first, also an answer with no split (a pending split of the ticker answers `split-pending`) and the ticker's recorded splits key is read again. For `5d`, `rangeStart` is five trading days back from a trading day and six from any other day; the other ranges are taken as calendar days, though the provider's `60d` and `730d` are trading days (60 and 730 session windows), so guard 3 only asks more often. A held ticker's `5d` call makes no such request: when guard 3 would fire, the `5d` answer begins after every stored candle, so it overlaps nothing, is never stored and judges nothing. The answer carries its splits only (`DailyAnswer` has no bars: the wiring's `fetchDaily` hands on `{ splits }`).
- Code: `apps/server/src/market/price-bars.ts` (`rangeStart`, `DailyAnswer`), `apps/server/src/wire/price-bars.ts` (`fetchDaily`)
- Tests: `apps/server/test/price-bars-guards.test.ts`, `apps/server/test/wire-price-bars.test.ts`

## A held ticker with nothing stored is released
A held ticker with no stored candle of either size is then released at once (`tickers.release`): there is nothing to mix with.
- Code: `apps/server/src/market/price-bars.ts` (`collectBars`)
- Tests: `apps/server/test/price-bars-hold.test.ts`

## The request
The clock (`asked`, the code's `askedAt`) is read and then the request goes out, so a candle that ends while the request is out is not over for this answer. An answer that says the provider does not know the symbol (`MarketDataError('no-data')`) is logged and answers `no-data`; any other error is `failed`.
- Code: `apps/server/src/market/price-bars.ts` (`collectBars`)
- Tests: `apps/server/test/price-bars-collect.test.ts`

## Guard 1: the answer's splits are recorded first
The splits the answer reports, also none, go to the recorder before any of its candles is stored, and while one of them or one pending for the ticker is not recorded nothing is stored (`split-pending`; [the pending rows](split-pending.md#while-pending)); when one was recorded, the splits key is read again. Then `finishedBars` keeps the candles that are over ([which candles are stored](candles-store.md#which-candles-are-stored)).
- Code: `apps/server/src/market/price-bars.ts` (`recorded`, `collectBars`)
- Tests: `apps/server/test/price-bars-guards.test.ts`

## What is compared
`past` is the finished candles dated on or before the previous trading day, and the stored closes of the finished candles are read with `closesOn` (`storedCloses`). Two comparisons can hold the ticker, each with the figures it saw (`tickers.hold(ticker, { compared, differed, factorPpm, through })`, one log line, the outcome `terms-changed`, nothing stored): first the split calendar's factor, then a majority up to a day at the line of 1.1 (guard 4).
- Code: `apps/server/src/market/price-bars.ts` (`collectBars`), `apps/server/src/db/repos-price-bars.ts` (`closesOn`, `hold`)
- Spec: `docs/superpowers/specs/2026-12-01-candle-holds-design.md` (A hold starts only when most compared candles moved)

## The split calendar's factor
For each entry of `calendarFactors(ticker, today)` (oldest first), `calendarShown` (`apps/server/src/market/price-bar-terms.ts`) counts, among the candles of `past` that are stored with a close above 0 and dated before the entry's day, how many came back within 1% of the stored close times d/n (cross-multiplied, nothing rounded). When at least one is compared and more than half of the compared ones matched, the ticker is held with those figures (the median of fetched over stored among the matching ones in millionths, the day of the newest matching candle as the day kept) and one `[price-bars] terms changed as the split calendar lists, ticker held:` line names them (`calendarLine`). This catches a split of a factor under 1.1, which guard 4's line below does not see. It is looked for after guard 1, so a split the answer reported (recorded, the stored candles adjusted, the entry recorded) is no longer listed.

`calendarFactors` is `calendarFactorsOf` in `apps/server/src/wire/price-bars.ts`, which the job's wiring gives the collector, read from `splitCalendarRepo` and `priceSplitRepo`: an entry of the ticker with a ratio n for d whose d/n is at least 3% from 1 (`|d - n| * 100 >= 3 * n`; an entry within 3% of 1, a 2% stock dividend, is not looked for), open (not gone, not dismissed), dated from 120 calendar days back to 10 ahead, not recorded (no provider's split row within three trading days) and between 60 trading days back and 3 trading days ahead of today. What open and recorded mean: `docs/agentic_dev/shared/split-calendar.md`.
- Code: `apps/server/src/market/price-bar-terms.ts` (`calendarShown`, `calendarLine`, `CalendarFactor`), `apps/server/src/wire/price-bars.ts` (`calendarFactorsOf`)
- Tests: `apps/server/test/price-bars-calendar-factor.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (The calendar's factor)

## Guard 4: a majority up to a day, at the line of 1.1
`compareTerms(stored, fetched, dayOf)` works over the candles of `past` that are stored with a close above 0. A candle has moved when its fetched close is 1.1 times the stored one or more, either way (`shifted`, cross-multiplied: the collector's own line; `differs` stays at 1.4 for [IB's candle check](../strategies/ib/assumed-candles.md#candles-that-disagree-with-the-stored-prices-are-not-used)). A change of terms moves every candle before one day and leaves the ones from it on as they were, so a day D carries the change when more than half of the compared candles dated on or before D moved and at least `MIN_DIFFERED` (3) did: a revision dated after the change no longer outvotes it, and one or two corrected candles carry nothing.

When some day carries, the figures are those of the newest carrying day whose own compared candles mostly moved (the newest carrying day when none does, so a revised candle after the change cannot pull `through` past it): `through` is that day (a candle's `tradeDate`), `compared` and `differed` count the candles dated on or before it, `factorPpm` is the median of fetched over stored among its moved candles in millionths (the lower middle one of an even count) and `first` the moved candle with the smallest key. When none does, the figures are those of the newest moved day (`through` null when nothing moved, `compared` all of them then), and `termsMoved` is false.

`termsMoved` says the terms changed (`differed * 2 > compared` and `differed >= MIN_DIFFERED`: nothing compared is not a change, exactly half is not a change); the ticker is then held with the figures and the day, and one `[price-bars] terms changed, ticker held:` line names them and the first moved candle (`termsLine`: its start as an ISO instant, the stored close, the fetched close). When some moved and no day carries, they are revisions: one `[price-bars] revised candles, stored as they are:` line with the same figures, the stored candles are not overwritten (an earlier day is insert-only, see [`store`](candles-store.md#store-is-the-only-writer-of-candles)) and the answer counts as agreeing.
- Code: `apps/server/src/market/price-bar-terms.ts` (`compareTerms`, `shifted`, `MIN_DIFFERED`, `termsMoved`, `termsLine`)
- Tests: `apps/server/test/price-bar-terms.test.ts`, `apps/server/test/price-bar-terms-scope.test.ts`, `apps/server/test/price-bar-terms-carry.test.ts`, `apps/server/test/price-bars-hold-majority.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-candle-holds-design.md` (Candles dated after the change are no evidence), `docs/superpowers/specs/2026-12-10-collector-guards-design.md` (decisions 1 and 2)

## A held ticker is released only on agreement
A held ticker is then released only on agreement, judged by the candles dated on or before `T`, the day its hold kept (every candle when it kept none): more than half of the compared candles within 2% of the stored close (`agreement` and `termsAgree`, `apps/server/src/market/price-bar-terms.ts`; exactly half is not more than half). Before that, the comparison of guard 4 has already run over the whole answer and holds the ticker whenever a held day carries a change of terms: a block of 3 candles or more at 1.1 or more that more than half of the candles up to that day share keeps the hold, whatever the days after it show (196.16). A second `compareTerms` over the held days alone follows, as a safety net only: it is implied by that first comparison, because the compared candles up to a day are the same in both, and it keeps the hold with a `hold kept, answer against stored candles` line should the first ever change. Then the hold is released (`tickers.release`) and the answer goes on.

When nothing of the held days is compared (no stored candle of those days in the answer, or only stored closes of 0) the hold is kept, with one `[price-bars] hold kept, answer compares no candle of the held days` line and the outcome `terms-changed`: no price but a candle's ends a hold, and no daily price is read for it; the one exception is a recorded split of a wider answer, in the next section. A hold kept by the other two checks logs `hold kept, answer against stored candles` with the figures.
- Code: `apps/server/src/market/price-bar-terms.ts` (`agreement`, `termsAgree`, `within`), `apps/server/src/market/price-bars.ts` (`collectBars`)
- Tests: `apps/server/test/price-bars-hold-agree.test.ts`, `apps/server/test/price-bars-hold-through.test.ts`, `apps/server/test/price-bars-hold-compared.test.ts`, `apps/server/test/price-bar-terms-agree.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-candle-holds-design.md` (A `5d` answer never ends a hold it cannot compare)

## A hold whose days no answer compares ends when a recorded split adjusted them
When an answer of a range wider than `5d` compares nothing of the held days and the days left its window (a `60d` is the widest 30-minute answer, so no answer will), `releasedByRecordedSplit` asks whether a recorded provider split explains the hold (196.15). `adjustedHoldSplit` (`apps/server/src/domain/hold-adjusted.ts`) answers the oldest provider split row of the ticker (`CollectDeps.providerSplits`, wired from `priceSplitRepo.listForTicker`) that has all of: its day one to five trading days after the day the hold kept (`REACH_TRADING_DAYS`, the reach of [a hold's explanation](split-decisions.md)); a ratio that fits the hold's factor as a split the provider applied before reporting it (`factorPpm * numerator` within 2% of `denominator * 1,000,000`, `WITHIN_PPM`: the fit of the `calendar` explanation, so a `lagging` hold, which has the inverse factor, never fits); `recordedAtMs` strictly after the hold's `held_at` (a row with no recorded time does not count); and no "Start again" on its day or after (`restarted_on` null or before it: `adjustBarsBefore` adjusts nothing then). A hold with no kept day or no factor (made before the factor was kept) is never released this way. The stored candles of the held days were then adjusted by that split into the provider's terms: the ticker is released (`tickers.release`, which stamps `released_at`, so [the day's candle message](candles-ui.md) names it with `bars-released`), one `[price-bars] hold released, a recorded split adjusted the held days by the hold's factor:` line names the ticker, size, range, the split and the hold's figures, and the answer goes on as for a ticker not held (the gap rule, then `store`). A `5d` answer that compares nothing keeps the hold as before, and so does a wider one with no finished candle or whose window still reaches the held days (`through` not before `rangeStart(range, today)`): they may be in a later answer.
- Code: `apps/server/src/domain/hold-adjusted.ts` (`adjustedHoldSplit`), `apps/server/src/domain/split-decisions.ts` (`inReach`, `REACH_TRADING_DAYS`, `WITHIN_PPM`), `apps/server/src/market/price-bars.ts` (`releasedByRecordedSplit`, `CollectDeps`), `apps/server/src/wire/price-bars.ts` (`makePriceBarsDeps`)
- Tests: `apps/server/test/hold-adjusted.test.ts`, `apps/server/test/price-bars-hold-adjusted.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-collector-guards-design.md` (decision 4, C3, C7, C8)

## A 5d answer that overlaps nothing is a gap
After the release: when the ticker is not held, has stored candles of this size, the answer has finished candles and none of them is stored already (`storedCloses` is empty) and the range is `5d`, the outcome is `gap` and nothing is stored. Only a wider range may bridge a gap: a `60d` or `730d` answer with no overlap is stored, guard 3 having asked for the splits of the gap; an unreported split there cannot be seen. An answer with nothing finished is `stored` with nothing written when the ticker is not held.
- Code: `apps/server/src/market/price-bars.ts` (`collectBars`)
- Tests: `apps/server/test/price-bars-job-gaps.test.ts`, `apps/server/test/price-bars-hold.test.ts`

## Guard 2: a split recorded during the request
The ticker's recorded provider splits are read before the request and compared again inside `store` ([`splits-changed`](candles-store.md#store-is-the-only-writer-of-candles)).
- Code: `apps/server/src/market/price-bars.ts` (`collectBars`)
- Tests: `apps/server/test/price-bars-guards.test.ts`

## The past days that gained candles are reported
After a 30-minute answer that answered `stored`, the collector reports the past days that gained candles to `CollectDeps.onGained` (`reportGained`); a throw there is logged and the outcome stands. What it reports and who reads it: [orders sent again](../strategies/ib/telegram.md#orders-sent-again-after-a-past-day-gains-candles).
- Code: `apps/server/src/market/price-bars.ts` (`collectBars`, `reportGained`)
- Tests: `apps/server/test/price-bars-collect-gained.test.ts`

## How a hold ends, and what ends none
A hold ends in three ways, whatever its age: an overlapping answer that compares candles dated on or before `T` and agrees, a `60d` answer that compares none of the held days when [a recorded split adjusted them](#a-hold-whose-days-no-answer-compares-ends-when-a-recorded-split-adjusted-them), and the owner's "Start again" (`restart`; [the restart route](candles-ui.md#post-apiprice-barstickerrestart) refuses it while the hold has an explanation). What a hold's explanation is: `docs/agentic_dev/shared/split-decisions.md`.

What ends no hold by itself: a ticker whose held days have left every answer when no recorded split fits it (see the known limits), and a provider that changed its prices and never reports the split. "Start again" is the way out of those; and when the split is reported later, the candles fetched after that restart are left as they are ([a split dated on or before a restart](candles-store.md#a-split-dated-on-or-before-a-restart-adjusts-nothing)).
- Code: `apps/server/src/market/price-bars.ts` (`collectBars`), `apps/server/src/db/repos-price-bars.ts` (`restart`)
- Tests: `apps/server/test/price-bars-hold.test.ts`, `apps/server/test/price-bars-hold-repro.test.ts`, `apps/server/test/price-bars-hold-sequence.test.ts`, `apps/server/test/price-bars-hold-restart.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-candle-holds-design.md` ("Start again")

## Backfill
Backfill is in `serveTicker` of `apps/server/src/pipeline/price-bars.ts`: a ticker whose `backfilled_30m_at` is null is fetched with `60d` instead of `5d`, and its 1-hour candles are fetched once with `730d` (`bar_size` `1h`, while `backfilled_1h_at` is null), that request only after the same run's 30-minute request answered `stored`. No backfill starts in a run that starts before 08:00 New York (`BACKFILL_FROM`), and at most two tickers are backfilled a run (`BACKFILLS_PER_RUN`): a ticker counts only when a backfill of it answered `stored`, its 30-minute and 1-hour backfills together as one, so a ticker whose 30-minute fetch did not store gets no 1-hour request that run. A mark is written only after `stored`, and a mark that cannot be written is logged and the backfill is made again at the next run.
- Code: `apps/server/src/pipeline/price-bars.ts` (`serveTicker`, `mark`, `BACKFILL_FROM`, `BACKFILLS_PER_RUN`)
- Tests: `apps/server/test/price-bars-job.test.ts`, `apps/server/test/price-bars-job-gaps.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` (Backfill)

## A stale mark is cleared before the fetch
A marked ticker whose newest 30-minute candle is more than 5 days old (or none) and whose mark is itself more than 5 days old is unmarked before its fetch, so that its need for a `60d` survives the `5d` fetches it gets while it waits for a place. A stale ticker with a recent mark (its last backfill found nothing newer: a suspended ticker) is left alone and so retried with `60d` once in 5 days.
- Code: `apps/server/src/pipeline/price-bars.ts` (`serveTicker`, `STALE_AFTER_MS`)
- Tests: `apps/server/test/price-bars-job-gaps.test.ts`

## A split listed late gets one 60d
After the stale-mark step and before the fetch, a ticker marked backfilled for 30 minutes (`backfilled_30m_at` known) with a stored 30-minute candle is unmarked when one of its `calendarFactors(ticker, today)` entries was listed late: its first sight (`split_calendar.first_seen_at`, carried as `CalendarFactor.firstSeenAtMs`) is strictly later than the mark, and its day is on or before the trading day after `rangeStart('5d', <New York day of the first sight>)` (an entry dated on a `5d` answer's first day compares nothing, so one extra `60d` is the cheaper error). One log line `[price-bars] a split the calendar listed late asks for 60d:` names the ticker and the first such entry; two late entries on one ticker are one unmark and one `60d`. The ticker then asks `60d` as a gap does (before 08:00 it asks `5d`, the unmark stays); the `60d` that stores stamps a mark later than the first sight, so the entry asks no more. `PriceBarsDeps.calendarFactors` is optional: absent, there is no such step; a throw of it is logged and the step skipped; a failed unmark is logged (`unmarkQuietly`) and the fetch goes on.
- Code: `apps/server/src/pipeline/price-bars-late.ts` (`listedLate`, `unmarkForLateEntry`), `apps/server/src/pipeline/price-bars.ts` (`serveTicker`, `PriceBarsDeps`), `apps/server/src/market/price-bars.ts` (`rangeStart`), `apps/server/src/wire/price-bars.ts` (`calendarFactorsOf`), `apps/server/src/market/price-bar-terms.ts` (`CalendarFactor`)
- Tests: `apps/server/test/price-bars-job-late-entry.test.ts`, `apps/server/test/wire-price-bars.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-collector-guards-design.md` (decision 5, C4)

## A gap or a hold asks for 60d
A 30-minute outcome of `gap` or `terms-changed` clears the 30-minute mark at once (`tickers.unmark`), whatever its age, because only the range that overlaps what is stored (`60d`) can bridge the gap or end the hold: the ticker asks `60d` at every run that may backfill until one stores (before 08:00 it asks `5d`: a held ticker's `5d` answer that compares no candle of the held days is `terms-changed` again, and it asks no daily price); a `60d` that does not answer `stored` takes no place of the two. The `60d` may also end the hold of a ticker whose held days it does not hold, [by a recorded split](#a-hold-whose-days-no-answer-compares-ends-when-a-recorded-split-adjusted-them), and then answers `stored`. A failed unmark is logged and the outcome stands. A ticker that was held when its run began gets no 1-hour request in that run.
- Code: `apps/server/src/pipeline/price-bars.ts` (`serveTicker`, `unmarkQuietly`)
- Tests: `apps/server/test/price-bars-job-holds.test.ts`, `apps/server/test/price-bars-job-gaps.test.ts`

## Removed or legacy
- No daily price judges a hold: `judgeByDaily`, the file `price-bar-daily.ts` of `apps/server/src/market/` and `priceBarRepo.lastRegularCloses` no longer exist.

## Known limits
- A hold whose days no answer compares ends by a recorded split only when `price_splits.recorded_at` (set at insert, never changed) shows the split recorded strictly after the hold began: a provider report that replaces an owner's row recorded before the hold or amends a provider row adjusts the candles at a moment the row does not show, and a record in the hold's own second does not count; such a hold stays until "Start again" (`docs/superpowers/specs/2026-12-10-collector-guards-design.md`, C7).
- 189.4: a first backfill made after the provider adjusted its prices and before it reports the split overlaps nothing stored, so it is stored with only the provider's reported splits to go by; IB's candle check keeps IB's books safe, the simulators and the chart may read a mis-adjusted stretch: [the G11c followups](../../superpowers/followups/2026-12-10-collector-guards-followups.md#known-limits).
- 189.5: a `60d` or `730d` answer that overlaps nothing stored (a ticker back after more than 60 trading days) is stored unchecked, as 189.4: [the G11c followups](../../superpowers/followups/2026-12-10-collector-guards-followups.md#known-limits).
- A split under 1.1 (a factor between 1 and 1.1, such as a 21-for-20) that the calendar does not list and the provider never reports passes every guard (a reported split is recorded by guard 1; a listed one is caught down to 3%): [the G11c followups](../../superpowers/followups/2026-12-10-collector-guards-followups.md#known-limits).
- A provider that changed its prices and never reports the split keeps the ticker held until "Start again": [the G11c followups](../../superpowers/followups/2026-12-10-collector-guards-followups.md#known-limits).
- The 30-minute candles of a held stretch are lost as they leave the provider's window while the ticker is held (nothing is stored meanwhile; "Start again" refetches only what the provider still serves): [the G11c followups](../../superpowers/followups/2026-12-10-collector-guards-followups.md#known-limits).
- After a gap of more than five trading days a ticker stores nothing until its `60d` gets a place, and a held ticker flaps when its 1-hour request is the one whose terms changed: `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`.
