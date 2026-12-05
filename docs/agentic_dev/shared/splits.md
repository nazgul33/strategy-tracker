# Shared: Recorded splits
Scope: the `price_splits` table, how a split the provider reports is recorded with a refresh of the stored prices, what follows a record (the split notice), the owner's rows at the repository level, and the start-up step for old split corrections.
Read with: [prices-and-closes.md](prices-and-closes.md), [notices.md](notices.md), [jobs.md](jobs.md).
Main code: `apps/server/src/market/splits.ts`, `apps/server/src/db/repos-bars.ts`, `apps/server/src/wire/split-notice.ts`, `packages/telegram/src/splits.ts`, `apps/server/src/market/known-splits.ts`

What an Infinite Buying run does with a recorded split (assumes it until answered, holds, owner's splits, pairs) is in `docs/agentic_dev/strategies/ib/splits.md` and `docs/agentic_dev/strategies/ib/split-holds.md`; the split calendar, which records nothing, in `docs/agentic_dev/shared/split-calendar.md`.

## `price_splits`: one row per ticker and day
A shared table keyed by (`ticker`, `effective_on`): `effective_on` is the day from which the new share count holds; `numerator` and `denominator` are the ratio as two whole numbers in lowest terms, new shares for old (a provider's 1.5 and 1 become 3 and 2; each part from 1 to 1,000,000; a ratio whose parts are equal, or that cannot be written so, is no split and the event is logged and left out); `source` is `provider` or `owner`; `recorded_at` (read as `recordedAtMs`, epoch milliseconds, by the database); and `kept_apart` (migration `0039`, BOOLEAN NOT NULL DEFAULT false: an owner's row the owner said is another split than a provider's near it, written by `priceSplitRepo.keepApart`).
- Code: `apps/server/src/db/schema.ts` (`priceSplits`), `packages/market-data/src/provider.ts` (`normalizeSplitRatio`, `parseSplits`, `MAX_SPLIT_PART`), `apps/server/src/db/repos-bars.ts` (`listForTicker`)
- Tests: `packages/market-data/test/splits.test.ts`, `apps/server/test/db-price-splits.test.ts`

## Stored prices follow the provider's splits
`price_history` holds the provider's split-adjusted figures and is adjusted for exactly the splits recorded with source `provider`: the record and the refreshed prices are written together. The ticker's stored candles dated before the split are adjusted in the same transaction, unless the ticker was started again on or after the split's day (see `docs/agentic_dev/shared/candles-store.md`). An owner's split changes no stored price and no candle; a run reads the closes through it. Mean-reversion and VR books are never adjusted for a split.
- Code: `apps/server/src/db/repos-bars.ts` (`priceSplitRepo.record`), `apps/server/src/db/price-bar-adjust.ts` (`adjustBarsBefore`)
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 4)

## Every price request hands its splits to the recorder first
Every request for prices also asks for the split events, and the splits an answer reports go to the one recorder `main.ts` builds before any price of that answer is stored or used: the last-close request of the morning, catch-up, evening and 04:30 jobs (`fetchCloseOutcome` in `apps/server/src/pipeline/close.ts`), the bar cache and the candle collector (`apps/server/src/market/price-bars.ts`, which also asks for the splits of an answer and of a gap). So a split may be recorded and announced by the 04:33 candle run, also for a paused run's ticker or a ticker only the owner listed. While a reported split cannot be recorded, the close counts as missing (`fetchClose` answers null), the bar cache throws `MarketDataError('http')` and the collector answers `split-pending`; the next price request tries again.
- Code: `apps/server/src/pipeline/close.ts` (`fetchCloseOutcome`), `apps/server/src/market/bars.ts` (`makeCachedBarReader`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/close-splits.test.ts`, `apps/server/test/bars-splits.test.ts`

## The recorder
`makeSplitRecorder` answers `{ recorded, pending }` for the splits one answer reported and never throws. It drops the splits dated after today and those recorded as the provider's already. A provider's recorded split is never amended: each report of its day with another ratio logs one `[splits]` line and changes nothing. Then, oldest first, for each split still due: when a stored price is dated before it, the ticker's bars are fetched again from its oldest stored day through the last finished day (the refresh), and every split that refresh answer lists that is not recorded as the provider's and not dated after today joins the reported one, recorded oldest first with the same bars and announced, whether or not the request reported it; when no stored price is dated before it, the split is recorded alone, with no bars. A refresh that fails counts the split as pending and the next due split is tried; when a member of a group cannot be written, it and the members after it in that pass stay unrecorded and count as pending, the reported split included when it comes after it. A stored day before the split that the refresh answer leaves out keeps its old-basis price, with one `[splits]` warning naming the count. When what is stored cannot be read at all, every due split is pending.
- Code: `apps/server/src/market/splits.ts` (`makeSplitRecorder`, `RecordSplits`)
- Tests: `apps/server/test/split-recorder.test.ts`, `apps/server/test/split-recorder-quiet.test.ts`, `apps/server/test/split-recorder-answer.test.ts`

## Writing a provider's record
`priceSplitRepo.record(split, bars, lastCloseRef)` is one transaction: a locking read of the ticker's row of that day; a provider's row there answers `exists` and writes nothing; an owner's row is turned into the provider's (ratio and source, `replaced-owner`); else the row is inserted (`recorded`). The same transaction adjusts the stored candles (`adjustBarsBefore`), upserts the refreshed bars 500 to a statement and rewrites a `last-close` reference price stored for the split day with the refreshed close of the day before it. A deadlock (two first writers of the same split) is retried, five attempts in all.
- Code: `apps/server/src/db/repos-bars.ts` (`getBarRepos`, `isDeadlock`, `deadlockBackoffMs`), `apps/server/src/market/splits.ts` (`recordWithBars`)
- Tests: `apps/server/test/db-price-splits.test.ts`

## What follows a record
`onRecorded(split, replacedOwner)` runs for a record that came with a refresh of stored prices or replaced an owner's split; a split recorded with no stored price before it (and not replacing an owner's) is not announced and nothing follows it, and an `exists` answer runs nothing. `main.ts` wires it with `inOrder` (each step in turn; a step that rejects is logged and the next one still runs): `makeIbSplitMerge` first, so that the notice no longer points at an owner's row that was merged; then `makeSplitNotice`; then `makeIbAfterSplit`. The first and last are Infinite Buying's (`docs/agentic_dev/strategies/ib/splits.md`, `docs/agentic_dev/strategies/ib/split-expected.md`).
- Code: `apps/server/src/main.ts` (`main`), `apps/server/src/wire/ib-after-split.ts` (`inOrder`, `makeIbAfterSplit`), `apps/server/src/wire/ib-split-merge.ts` (`makeIbSplitMerge`), `apps/server/src/wire/split-notice.ts` (`makeSplitNotice`)

## The split notice
One system notice per recorded split (kind `price-split`, no run, through `broadcastNotice`): its head says what the provider reported, or that it replaced the split entered by hand (`split-recorded-head-replaced`). It reads the corrections of every active or paused IB run on the ticker and lists the runs in three groups for the split day: no answer (the run assumes the split), an answer that stands (a `manual` or `none` correction, or a `split` correction with the recorded ratio), and a `split` answer with another ratio, listed with that ratio (the run that entered a split by hand which the provider's record then replaced); a run whose corrections cannot be read is listed as assuming. The active and paused mean-reversion and VR runs on the ticker get one line saying their books are not adjusted; with no run at all, `split-recorded-none`. When the run lists cannot be read, the head alone is sent.
- Code: `apps/server/src/wire/split-notice.ts` (`makeSplitNotice`, `ibGroups`), `packages/telegram/src/splits.ts` (`renderSplitRecorded`, `renderSplitRecordedHead`, `SplitRecordedView`), `apps/server/src/domain/ib/splits.ts` (`splitAnswerOn`, `differingRatio`)
- Tests: `apps/server/test/split-notice.test.ts`, `packages/telegram/test/splits.test.ts`

## The pointer to an owner's split nearby
When the provider's split did not replace an owner's and an owner's split of the ticker is recorded within five trading days before or after it, the notice ends by naming the nearest such day (the earlier on a tie): it may be the same split entered a day off, which then counts twice (`split-recorded-near-owner`). An owner's split of the same ratio within three trading days of the record is a pair that `makeIbSplitMerge`, wired before the notice, has merged (the owner's row is gone, so the notice does not point at it) or asked about already, so the pointer is meant for another ratio and for a day four or five trading days off. The pointer reads every owner's row of the ticker other than the split's own day: an owner's row of a pair that was asked about rather than merged, or one kept apart, is still named. A failed read of the splits gives no pointer.
- Code: `apps/server/src/wire/split-notice.ts` (`nearOwnerSplit`, `tradingDaysApart`)
- Tests: `apps/server/test/split-notice-near-owner.test.ts`

## "This split is not on the split calendar."
The notice ends with that line (`notOnCalendar` of `SplitRecordedView`, `split-recorded-not-on-calendar`) only when `makeSplitNotice` was given the calendar repository and the settings (`main.ts` gives both), the calendar was last read within two days (`calendarStale` against `deps.now` or the real clock), no entry of the ticker lies within three trading days of the split's day (`near`), and the split is dated not more than 120 calendar days before today (`CALENDAR_REACH_DAYS`: the calendar does not reach older splits, and the line would claim a fact about a list that cannot hold it). A gone or dismissed entry counts as an entry here, which departs on purpose from "a gone or dismissed entry is ignored by every rule": the line states a fact to the owner (the calendar listed this split) that it would otherwise falsify. With the calendar stale, never read, not given or unreadable, or the split older than that, the line is left out (no claim either way).
- Code: `apps/server/src/wire/split-notice.ts` (`notOnCalendar`, `CALENDAR_REACH_DAYS`), `apps/server/src/domain/split-calendar-read.ts` (`calendarStale`), `apps/server/src/domain/split-calendar.ts` (`near`)
- Tests: `apps/server/test/split-notice-calendar.test.ts`

## The owner's rows at the repository level
`priceSplitRepo.recordOwner(split, answer?)` writes an owner's row (`INSERT IGNORE`: `recorded` false when any row exists for that ticker and day) and, with an answer, in the same transaction deletes the answer it replaces, inserts the IB run's `split` correction and writes a closing; nothing is written when the row cannot be inserted. `mergeOwner(ticker, ownerOn, providerOn, moves, close?)` moves the given corrections to the provider's day and deletes the owner's row of a merged pair in one transaction (false when the owner's row is gone). `keepApart` marks an owner's row `kept_apart`, and `removeOwner` deletes an owner's row (with a closing, in one transaction). When the app calls them is Infinite Buying's: `docs/agentic_dev/strategies/ib/splits.md`.
- Code: `apps/server/src/db/repos-bars.ts` (`recordOwner`, `mergeOwner`, `keepApart`, `removeOwner`), `apps/server/src/domain/repo-types.ts` (`PriceSplitRepo`)
- Tests: `apps/server/test/db-price-splits-owner.test.ts`, `apps/server/test/price-split-fakes-owner.test.ts`

## Known splits at start
At start, `recordKnownSplits` gives every IB `split` correction from before splits were recorded its `price_splits` row: for each ticker with such a correction still without a row, it hands the provider's splits over the stored days to the recorder (the provider's row wins when the provider reports a split on that day) and records the owner's row with the correction's ratio for every correction still without a row; a ratio that cannot be recorded is logged. It covers runs of every status, logs each step with `[splits]`, never throws, is not awaited, and finds nothing to do on a later start.
- Code: `apps/server/src/market/known-splits.ts` (`recordKnownSplits`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/known-splits.test.ts`

## Removed or legacy
- `last-close` reference prices: no code writes one any more (a day's reference is the pre-market price or the 04:00 candle), so only a row stored before that change can be one; the recorder still rewrites it for its split day.

## Known limits
- `docs/superpowers/followups/2026-11-29-ib-splits-followups.md` and `docs/superpowers/followups/2026-12-05-ib-splits-followups.md`.
