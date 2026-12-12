# The candle collector's guards (G11c): followups

Spec: `docs/superpowers/specs/2026-12-10-collector-guards-design.md`.
Plan: `docs/superpowers/plans/2026-12-10-collector-guards.md`.
Agent docs: [the collector](../../agentic_dev/shared/candles-collect.md), [the store](../../agentic_dev/shared/candles-store.md), [the candle job](../../agentic_dev/shared/candles-job.md), [IB's candle check](../../agentic_dev/strategies/ib/assumed-candles.md#candles-that-disagree-with-the-stored-prices-are-not-used), [the smoke](../../agentic_dev/testing/e2e-candles.md), [unit and DB tests](../../agentic_dev/testing/unit-and-db.md).

Issues (checked against the issue bodies on 2026-12-10; the token cannot comment on or edit issues, so the PR body carries the closing list): **#189 and #196 close** with this work (the PR's keyword; decision C6: every item of each is built, closed earlier, won't fix or a known limit below). **#150 is a Ref**: its first item is built, its second stays open.

## Deploy notes

- No migration, no setting, no new text; `IB_ENGINE_VERSION` stays 5; nothing under `packages/` changed.
- After the deploy, watch the log for `[price-bars] terms changed, ticker held:` on tickers that were not held. The line of 1.1 now compares candles that are already stored: a ticker whose stored candles are in two sets of terms by a factor between 1.1 and 1.4 (a past 196.9) is held at its first overlapping answer. That is the guard finding a real fault; the owner sees it as any hold (the Settings page, the daily line) and decides it there.
- A hold made before the deploy keeps its figures and ends by the rules of the collector's doc (agreement, or the recorded split of decision 4, or "Start again").
- New log lines: `[price-bars] hold released, a recorded split adjusted the held days by the hold's factor:` (196.15) and `[price-bars] a split the calendar listed late asks for 60d:` (196.8).

## What was built, with the tests that prove it

- **Scratch databases for every DB session** (#150's first item; Task 0, `2d61647`): `bunfig.toml` names the preload `scripts/test-db-session.ts`, which with `TEST_DATABASE_URL` creates and migrates `st_t_<stamp>_<pid>`, points the session at it and drops it after (and drops sessions' leftovers older than 24 hours). Test: `apps/server/test/db-session-scratch.test.ts`. Two full DB runs left `st_test`'s `strategy_runs` count unchanged (39670 before and after) and no `st_t_*` database behind.
- **A change of terms is a majority up to any day, at the line of 1.1** (189.2, 189.9, 196.9, 196.16, the line of 1.4; Task 1, `715c120`): `shifted` (1.1 either way, cross-multiplied) and `MIN_DIFFERED` (3) in `apps/server/src/market/price-bar-terms.ts`; `compareTerms` carries a day when more than half of the compared candles up to it moved and at least three did; the figures are those of the newest carrying day; `termsMoved` recomputes from the five figures (`TermsComparison` keeps its shape). `differs` stays at 1.4 for IB's candle check. Tests: `apps/server/test/price-bar-terms-carry.test.ts` (189.2's worked example, 189.9's lone candle, two against three, the newest carrying day, the line either way, `differs` unchanged), `apps/server/test/price-bars-hold-through.test.ts` (196.16: a 1.25 block on the oldest held day keeps the hold; red at the base by the reviewer's check), `apps/server/test/price-bars-calendar-factor.test.ts` (an unlisted 5-for-4 is held).
- **The release's scoped re-check is a safety net** (`112af62`): the second `compareTerms` over the held days alone is implied by the first comparison (the compared candles up to a day are the same in both); it is kept and says so.
- **A hold whose days no answer compares ends when a recorded split adjusted them** (196.15; Task 2, `319c5e4`): `adjustedHoldSplit` (`apps/server/src/domain/hold-adjusted.ts`) and `releasedByRecordedSplit` in `apps/server/src/market/price-bars.ts`, for an answer wider than `5d` that compares nothing of the held days. Tests: `apps/server/test/hold-adjusted.test.ts` (every condition: owner row, inverse ratio, recorded before or in the hold's second, no recorded time, out of reach, restart on or after the day, no factor, no kept day) and `apps/server/test/price-bars-hold-adjusted.test.ts` (a `60d` releases and stores with the log line and `released_at`; a `5d`, an inverse ratio, a split recorded before the hold and no factor keep the hold).
- **A split listed late gets one `60d`** (196.8; Task 3, `b6ef844`): `listedLate` and `unmarkForLateEntry` (`apps/server/src/pipeline/price-bars-late.ts`), called by `serveTicker`; `CalendarFactor.firstSeenAtMs` from `calendarFactorsOf`. Tests: `apps/server/test/price-bars-job-late-entry.test.ts` (an entry listed late unmarks once and asks `60d`; an entry listed in time, an entry whose day was still in the `5d` window, a ticker with no stored candle, before 08:00, a throwing calendar, no `calendarFactors` do not), `apps/server/test/wire-price-bars.test.ts` (the first sight reaches the factor).
- **`store` asks for REPEATABLE READ and its retry is tested** (Task 4, `6e4b9a2`): `retryDeadlocks` moved to `apps/server/src/db/retry-deadlocks.ts`; `store`'s transaction passes `isolationLevel: 'repeatable read'`. Tests: `apps/server/test/retry-deadlocks.test.ts` (four deadlocks then success; five throws; a non-deadlock error at once; a deadlock wrapped as a cause; the back-off for attempts 1 to 4) and `apps/server/test/db-price-bars-isolation.test.ts` (a pool of one connection whose session default is READ COMMITTED: a split insert stays pending while `store` waits, so the gap lock is held; red without the option).
- **The smoke's CNDC step 13** (`scripts/e2e-price-bars-holds.ts`, Task 2): it asserted that the hold stays after a late split report; it now shows the release: the 08:03 `60d` releases CNDC and stores, the new log line, every candle in the provider's terms, and the next morning's single `bars-released` line.
- **Final-review fixes**: (1) `compareTerms` takes `through` and the figures from the newest carrying day whose own candles mostly moved, else the newest carrying day (a revised candle after the change had become `through`, which kept the hold past the split); tests: `apps/server/test/price-bar-terms-carry.test.ts` ("a revised candle after the change does not pull through past it", "when no carrying day mostly moved, the newest carrying day is through", "the factor is the median of the moved candles dated up to the chosen day only"), `apps/server/test/price-bars-hold-through.test.ts` ("a 5d answer holds with the day before the split; a later 60d with one candle after it revised keeps held_through there"); `price-bars-hold-majority.test.ts`'s "11 of 20" now expects the figures of 12-14. (2) Decision 4's release needs `finished.length > 0` and a hold day before `rangeStart(range, today)` (the range's own window, which is `60d`'s for the 30-minute ask), and sets `held = false`; tests in `apps/server/test/price-bars-hold-adjusted.test.ts` ("a 60d answer with no finished candle keeps the hold", "a 60d answer whose window still reaches the held days keeps the hold"; its held days moved to September and October so the window has left them). (3) The stale comments of `TermsComparison.through` and `held_through`. (4) The half rule is tested at 6 and 7 of 12, off `MIN_DIFFERED` (`price-bar-terms.test.ts`). (5) `db-price-bars-isolation.test.ts` settles its in-flight promises and ends the pool with `pool?.end()`.

## Tests changed in Task 1, and why

The line of 1.1 and the minimum of three change what the old figures meant, so 18 existing tests changed shape, each keeping what it tests (a one-line comment in each file; the full list is in the task report): `price-bar-terms.test.ts` (one of one is not moved; the line is 1.1, with boundary values), `price-bar-terms-scope.test.ts` (three days differ instead of two), `price-bars-guards.test.ts` (three candles come back changed instead of one: three tests), `price-bars-hold-majority.test.ts` (three overlapping candles; exactly half is 6 of 13 and 4 of 7), `price-bars-hold.test.ts` (three candles a day in the reviewer's sequence), `price-bars-calendar-factor.test.ts` (a 0.8 factor is now held by the line, not stored; exactly half; an entry before every compared candle), `price-bars-hold-agree.test.ts` (a block that still comes back at the factor is held by the first comparison; 7.5% away instead of 20%; one warning instead of two), `price-bars-collect-gained.test.ts` (one more stored candle). Two tests were added (196.16 and the unlisted 5-for-4).

## Known limits

Most are also lines of [the collector's doc](../../agentic_dev/shared/candles-collect.md#known-limits); the long reverse lag, the hold with no kept day or factor and the window test are recorded here only.

- **189.4, a first backfill made after the provider adjusted and before it reports the split** (owner's decision 2): an answer that overlaps nothing stored is stored with only the provider's reported splits to go by. G11a's guard keeps IB's books safe from it (a day whose candles disagree with its stored prices is judged without them); the simulators and the price chart may read a mis-adjusted stretch. No check against stored daily closes.
- **189.5, a wide answer that overlaps nothing** (a ticker back after more than 60 trading days; the same decision): stored with the same limit.
- **A split under 1.1** that the calendar does not list and the provider never reports passes every guard; a listed one is caught down to 3% by the calendar's factor, a reported one is recorded by guard 1. Measured for C1: Yahoo does not adjust intraday candles for dividends (59 ex-dividend days of six income ETFs), so only splits move a stored candle by this much.
- **A provider that changed its prices and never reports the split** (189.7's remainder): the ticker stays held until "Start again". A stays-a-decision item, not a code path.
- **The candles of a held stretch are lost as they leave the provider's window** (189.8): nothing is stored while a ticker is held, so a 30-minute candle that leaves the 60 trading days before the hold ends is gone. The reverse lag longer than ten trading days stays a decision.
- **A reverse lag longer than ten trading days** (189.1's remainder): the hold's explanation ends and it becomes a decision; a "Start again" then stores the provider's unadjusted candles beside the recorded split, and when the provider's candles follow later than five trading days after, nothing compares them (see [the split calendar followups](2026-12-01-split-calendar-followups.md)).
- **C7, a hold whose split row was recorded before it or in its second**: `price_splits.recorded_at` is set at insert only, so a provider report that replaces an owner's row recorded before the hold, or amends a provider row, adjusts the candles at a moment the row does not show; such a hold stays until "Start again".
- **A hold that kept no day or no factor** (made before the factor was kept) is never released by decision 4.
- **Decision 4's window test counts calendar days** (the final review's parked finding): `rangeStart('60d')` is 60 calendar days back while the provider's `60d` reaches about 60 trading days (about 84 calendar days), so a non-empty `60d` answer that compares none of held days 60 to about 84 calendar days old (a provider hole) can release the hold when a fitting split was recorded; the next overlapping answer holds the ticker again. Tracked in the G11c leftovers issue.

Closed earlier and recorded only: 189.6 (check (c) of the daily comparison: the daily judgement was removed), 189.7 (the 40% move and the hold with no regular candle: no daily price decides any more).

## Review minors left

Deferred findings of the task reviews, for the owner to see (none changes behaviour). The ones still open are tracked in the G11c leftovers issue:

- Task 1: the report wrongly said the 196.16 test passes at the base (it is red there). Corrected in the report (fix round 1).
- Task 1: `price-bar-terms.test.ts` "exactly half differing is not moved" used 2 of 4, also under `MIN_DIFFERED`. Fixed in the final fix wave (6 of 12 and 7 of 12).
- Task 1: `price-bars-hold.test.ts` de-duplicates the stored `tradeDate` list through a Set, so per-day counts are no longer pinned (assert 21 stored).
- Task 1: the carry tests asserted neither `first` nor a median over a mixed set. Fixed in the final fix wave (the mixed-set median test).
- Task 1: an awkward comment at `price-bar-terms.ts` `termsMoved`. Fixed in fix round 1.
- Task 2: `held` was not set false after the release of decision 4. Fixed in the final fix wave.
- Task 2: the reach logic (the 14-day cut and `tradingDaysBetween` 1 to 5) is duplicated between `hold-adjusted.ts` and `split-decisions.ts`; an exported `inReach` would share it.
- Task 2: the filter, sort and find chain in `hold-adjusted.ts` sits on one line of about 190 characters.
- Task 2: no collector-level test of `restartedOn`; no wiring unit test for `providerSplits` (the smoke covers it).
- Task 2: the smoke's CNDC release relies on `held_at` and `recorded_at` being at least one second apart (second precision): a latent flake on a very fast machine.
- Task 3: the `run` initialiser in `apps/server/src/pipeline/price-bars.ts` uses a `today: '' as ISODate` placeholder until the New York day is read.
- Task 3: `calendarFactors` is read per marked ticker with candles on every 30-minute run (two repository reads); the cost is undocumented.
- Task 3: no test of a failed unmark in the late-entry step, and no job-level test of an in-time entry on a later run after its day left the window.
- Task 4: the isolation test's `finally` releases the blocker but does not await `storing` and `splitting` on a failed assertion (a possible unhandled rejection), and `afterAll`'s `pool.end()` threw if `beforeAll` failed. Fixed in the final fix wave (`Promise.allSettled`, `pool?.end()`).
- Task 4: the retry test could pin the literal back-off sequence, and the `retry` alias beside a local closure named `retryDeadlocks` shadows the export.

## Left open

- **G15, the MR and VR split pause** (#158; the owner's decision 1): its own group and design after this one.
- **#192** is untouched.
- **#150's second item**: the console line of `apps/server/test/day-close-catchup.test.ts` stays open.
- **The Korean text review** (#224) is unchanged: no text was added.

## Marked in the older followups

"Changed by G11c" with a link here: in `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md` the lines of 189.2, 189.9, the line of 1.4, the provider that never reports, the REPEATABLE READ reliance and the deadlock retry; in `docs/superpowers/followups/2026-12-01-split-calendar-followups.md` the lines of the evening split under 1.4 (196.9), the held days that left the window (196.15), the entry after its day left the `5d` window (196.8), the partial small-factor block (196.16), the lowering of the line, and #189's closing items; in `docs/superpowers/followups/2026-12-10-candle-health-followups.md` "G11c (not touched here)". The G11a won't-fix marks were applied to #191, #196 and #201 on 2026-12-10 (the owner's decision 4), and the line of `docs/superpowers/followups/2026-12-09-ib-safe-candles-followups.md` that says they could not be applied is marked.

## Verification

Run from the repo root on 2026-12-10 at the head of this group, after the final-review fixes (the agent docs checker runs inside `bun test`):

| Run | Result |
| --- | --- |
| `bun test` | 8970 pass, 457 skip, 0 fail (9427 tests across 998 files) |
| `bun run typecheck` | clean |
| `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` | 9364 pass, 0 fail (9364 tests across 998 files) |
| `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` | e2e OK, 1664 assertions passed (G11b ended at 1662; step 13's two new checks) |

## The PR's closing list, with evidence

- **Closes #189**: closed earlier 189.1 ("Start again" during a reverse lag): while the hold has an explanation (a split recorded one to five trading days after the day the hold kept, with the hold's factor, makes it `lagging` through the tenth trading day after the split's day) `POST /api/price-bars/:ticker/restart` answers 409 `explained` ([the split calendar followups](2026-12-01-split-calendar-followups.md#for-the-controller-to-post), "Closed: Start again during a reverse lag"; [the decisions doc](../../agentic_dev/shared/split-decisions.md)); the remainder, a reverse lag longer than ten trading days, is a known limit below. Built 189.2 (the carry rule, `price-bar-terms-carry.test.ts`), 189.3 (the line of 1.1, `price-bars-calendar-factor.test.ts`), 189.9 (the minimum of three, `price-bar-terms-carry.test.ts`), `store`'s REPEATABLE READ and retry test (`db-price-bars-isolation.test.ts`, `retry-deadlocks.test.ts`), 189.8's held-days half (decision 4, `price-bars-hold-adjusted.test.ts`, smoke step 13), 189.c (G11b). Known limits: 189.4, 189.5, a provider that never reports, the candles lost while held. Closed earlier: 189.6, 189.7's 40% move and no-regular-candle cases.
- **Closes #196** (C6): built 196.8 (`price-bars-job-late-entry.test.ts`), 196.9 (a split of 1.1 or more is held by the line), 196.15 (`hold-adjusted.test.ts`, `price-bars-hold-adjusted.test.ts`, the smoke's CNDC step), 196.16 (`price-bars-hold-through.test.ts`), the line of 1.4 (`shifted`). Earlier: G11b's items (196.3 to 196.7, 196.10, 196.11, 196.14, the mass-miss latch) and G11a's won't-fix marks (196.1, 196.2, 196.12, 196.13), applied to the issue on 2026-12-10. Known limits as above.
- **Refs #150**: its first item (every DB test session runs in a scratch database) is built by Task 0; its second, the console line of `day-close-catchup.test.ts`, stays open.
- The won't-fix marks of G11a were applied to #191, #196 and #201 on 2026-12-10.
