# IB on safe candles and a true calendar (G11a): followups

Spec: `docs/superpowers/specs/2026-12-09-ib-safe-candles-design.md`.
Plan: `docs/superpowers/plans/2026-12-09-ib-safe-candles.md`.
Agent docs: [assumed fills](../../agentic_dev/strategies/ib/assumed-candles.md#candles-that-disagree-with-the-stored-prices-are-not-used), [the simulator](../../agentic_dev/strategies/ib/sim.md), [the day log](../../agentic_dev/strategies/ib/day-log.md#a-sent-rows-moment-comes-from-the-apps-clock), [the morning job](../../agentic_dev/strategies/ib/market-closed.md#the-outside-calendar-between-steps-1-and-2), [the order day](../../agentic_dev/strategies/ib/morning-resend.md#the-order-day-and-the-new-york-clock), [waiting rows](../../agentic_dev/strategies/ib/pending.md), [the take-profit line](../../agentic_dev/strategies/ib/telegram-take-profit.md#the-take-profit-line), [the job schedule](../../agentic_dev/shared/jobs.md#the-calendar-cross-check), [the candle web](../../agentic_dev/shared/candles-ui.md), [the smoke](../../agentic_dev/testing/e2e-candles.md#ibsc-candles-in-other-terms-and-a-closed-morning), [the test index](../../agentic_dev/testing/README.md).

Issues (the closing list below has the evidence): #133 closes with this work (through the PR's keyword). #201 closes too if the controller agrees: the plan expected it to stay open, but every one of its items is built, recorded or won't-fix (see the note under #201). #202, #238 and #249 stay open with the items ticked below. #191, #196 and #189, #190, #194, #197 stay open: their other items are G11b and G11c. #224 (the Korean texts) is referenced, not closed.

## Deploy notes

- **No migration.** The server, the web app and the Telegram package change. `IB_ENGINE_VERSION` stays 5.
- **Prefer an evening deploy** (after the day's close, before 04:30 New York): a day dropped by the guard then shows up in the next 04:30 orders
  instead of a replacement message. A daytime deploy may send one replacement per affected run through the start-up check (decision 13).
- **After the deploy**: `docker logs <container> 2>&1 | grep '\[ib-candles\] dropped'` lists the dropped days (expected: none); a told take-profit
  of a dropped day is withdrawn by the next candle run.
- **The cross-check** is now asked at 04:30. On a day it says "closed", every IB run is left unsent and one message says so; press "Resend to
  Telegram" on each run if the market is open.
- **An announced closure** (a day of mourning): add it to `NYSE_YEARS` (`packages/calendar/src/nyse-data.ts`, a holiday with `en`/`ko` names)
  and redeploy before 04:30 of that day; the cross-check is the second line, not the first.
- The Korean of the four texts goes to the owner's review (#224).

Added by the build (owner's decision 5, given at the plan's review; the spec's text above is kept as written):

- **The cross-check is asked only while a run exists**: an active or paused run of any strategy (MR, VR or IB). With no run at all neither the IB passes nor the 07:30 morning ask it (the 07:30 morning asked it every trading day before). An IB pass with no IB run of its own still asks it when another strategy has a run, but holds nothing and sends no `ib-market-closed` (the 07:30 morning's `warn-conflict` tells the owner).
- **A restart on a closed day** can send `ib-market-closed` again (`noticeOnce` is in memory).
- **The keys of the Korean review (#224):** `ib-market-closed`, `december-nudge-missing`, `calendar-uncovered` (`packages/telegram/src/i18n.ts`) and `settings.bars.restartBody` (`apps/web/src/i18n/ko.json`). The `december-nudge` Telegram key is gone (the web's `digest.december-nudge` and the notice kind are separate and untouched).

## Where the build departs from the design

The plan's Review Focus 5 is reversed at the final review: a late "closed" answer (05:00) after the 04:30 orders went out holds the pass but sends no `ib-market-closed` (its text says no orders were sent); the 07:30 `warn-conflict` still tells the owner (`apps/server/test/cross-check-once.test.ts`).

The ten points of the plan's "Where the spec is wrong or silent":

1. **The simulator does call `judgeDay`** (spec decision 13 says it does not): through `assumption`. The guard applies to it too, so the sim and a real run still agree (`apps/server/test/ib-sim-parity.test.ts`); a sim day in other terms logs the same line under the sim's ticker and nothing more ([the simulator](../../agentic_dev/strategies/ib/sim.md)). The sim's fixtures were made consistent (`apps/server/test/ib-sim.test.ts`, `apps/server/test/ib-sim-story.ts`).
2. **The test helper is `nyNow(today, time)`**, in `apps/server/test/ny-now-fixture.ts`, not the spec's `nyAt(today, time)`: `nyAt(day, hhmm, offset)` of `apps/server/test/ib-candles-fixture.ts` already exists with another meaning (30 files).
3. **The smoke's Wednesday refetches Monday at 10x as well**, and Monday is an open day, so it logs a line of its own. The story asserts one line per day: Monday `(close)`, Tuesday `(high)`, Wednesday `(before)`, each exactly once (Monday has no stored high, so test A is skipped and test B fails first).
4. **`withdrawTakeProfits(deps, run, dates)` lost its `parts` argument**: only `notifyIbTakeProfit` passed it, and it now runs the inner `withdrawalsLocked`, which takes it.
5. **`DayJudged.candles` is required**, so one existing assertion gained `candles: 'none'` (`apps/server/test/ib-day-judgement.test.ts`, the unreadable-newest-row cases).
6. **The nudge's log line**: `runDecemberNudge` answers `{ failed, covered }` and the cron in `apps/server/src/pipeline/wire.ts` logs `december nudge: calendar covers {Y+1}` (the cron printed `december nudge sent` whatever happened).
7. **When the cross-check is asked** follows the owner's decision 5 (the deploy note above): `anyLiveRun(deps)` in `apps/server/src/pipeline/close-catchup.ts`. The IB pass's gate is `runs.length > 0 || anyLiveRun` (same answer as `anyLiveRun` alone, fewer reads); no existing test moved because of the gate.
8. **The Telegram keys stay in `packages/telegram/src/i18n.ts`** (287 lines), as the spec says; three one-line keys replace one.
9. **`docs/agentic_dev/strategies/ib/README.md`** (8,179 bytes, cap 8,192): the "Order day" line says "before its close" (not "the day's close") to stay under the cap (8,174 bytes after).
10. **`scripts/e2e.ts`** (302 lines): one import line and one call line (304 lines; the header comment was edited in place).

The Builder's calls:

- `candlesAgree` answers the first failing test as a `CandleDrop`, or `null` when the candles agree (no candle of the day: `null`). `candle-check.ts` has its own small `hhmmMinutes` (compares `etTime` with `sessionCloseOf` minus 30 minutes as minutes); `session-close.ts`'s `minutesOf` is not exported (a duplicate the review accepted).
- The log memory clears itself first when it already holds 1,000 keys (`DROP_LOG_LIMIT`).
- The IB pass's check lives in `apps/server/src/pipeline/ib-market-closed.ts` (`marketClosedToday`; `ib-day.ts` is 281 lines): a throw is logged (`ib morning cross-check failed:`) and counts as open.
- **Test files are new siblings**, not growth of full ones: `apps/server/test/ib-candle-check.test.ts`, `apps/server/test/ib-day-judgement-guard.test.ts`, `apps/server/test/ib-pending-confirm-place.test.ts`, `apps/server/test/ib-take-profit-notice-lock.test.ts`, `apps/server/test/ib-day-market-closed.test.ts`, `apps/server/test/cross-check-once.test.ts`, `apps/server/test/day-calendar-years.test.ts`, `apps/server/test/ib-resend-stamp.test.ts`, `apps/server/test/ib-order-day-early-close.test.ts`. **Decision 11's tests are in `apps/server/test/ib-order-day-early-close.test.ts`** (the spec named `ib-order-day.test.ts`, which stays as it was).
- **The smoke's story is four files**: `scripts/e2e-ib-safe-candles.ts` (`checkIbSafeCandles`, Monday and Tuesday), `scripts/e2e-ib-safe-candles-end.ts` (`checkSafeEnd`, Wednesday and Thursday), `scripts/e2e-ib-safe-candles-kit.ts` (`makeSafeKit`) and `scripts/e2e-ib-safe-candles-msg.ts` (the orders messages built whole from the story's ledger). `checkIbSafeCandles` takes a trailing pool (`db.$client`), as IBCN's clean-up needs `pool.query`.

The pre-flight rulings that changed the build (`.superpowers/sdd/2026-12-09-ib-safe-candles/preflight.md`; not committed):

- **N2** the drop-log tests use suite-unique tickers, assume no empty memory, and spy `console.log` with `mockImplementation` (bun runs the test files in one process, so the module memory is shared): `bun test 2>&1 | grep -c '\[ib-candles\] dropped'` answers 0.
- **N3** candle-check tests on an EDT date pass offset 4 to `nyAt` (test B finds the 15:30 candle by `etTime`).
- **N6** typecheck was the list of literals to convert: 80 `{ today, time }` literals in 46 test files became `nyNow(X, Y)` (the plan counted 79 in 45 before Tasks 1 and 2 added theirs); five helpers too.
- **N7** `withdrawalsLocked` keeps Task 1's `ticker` and `before` on its `judgeDay` call, so a withdrawal judges as the books do.
- **N8** `docs/agentic_dev/strategies/ib/telegram-days.md` gained a closing `## Known limits` section (it had none).
- **A morning with one IB run served and another not**: a late "closed" answer still sends `ib-market-closed`, whose "No Infinite Buying orders were sent" is then true only of the unserved runs (final review; rare).
- **N9** the "withdrawTakeProfits is called from no locked section" test asserts the exact set of caller files (`apps/server/src/wire/ib-after-closes.ts` alone, which holds no `withRunLock`): a new caller needs an update (intended).
- **N10** owner decision 5 governs over spec decision 8's "when there is a run to serve".
- **N12** `morning.md` and `jobs.md` document decision 5 and name `crossCheckOncePerDay`, `anyLiveRun` and `isCoveredYear`.
- **N13** the 2029 morning test answers a close dated `prevTradingDay('2029-01-02')`; the shared fake's close is dated 2026-11-05 and would end as `data-error`.
- **N14** Task 6 kept Task 3's `ibNowOf` clause in "The order day and the New York clock".
- **N15** one `toContain` for the dialog's new sentence was added (`apps/web/src/components/PriceBarRestartDialog.test.tsx`): the spec forbids only a new test.
- **N16** `checkIbSafeCandles` takes the pool (above). **N19** the plan's header still says "decisions 1 to 4, head ab9ddf5" (left stale; decision 5 is carried by Task 5). **N20** no doc was split; every cap held (below).

The controller's rulings and authorised changes while the plan ran (`.superpowers/sdd/2026-12-09-ib-safe-candles/progress.md` is the record):

- **Task 1, the 11:00 row** (201.13's test): the brief expected `uncertain` for a 10x day with a row sent at 11:00; the engine (`packages/strategies/src/ib/take-profit.ts`, rule 2) fills by `day-high` whatever the row's time on a day with no regular candle (the existing "(f) no candles ..." test pins it). The test asserts the real result and adds a stored-high-below-price case that is `uncertain`; the spec's two passages that said "sent before 09:30" were corrected to "any row time" (`20f0c06`) and a Left open line was added.
- **Task 1 changed assertions** (the brief's table; none weakened, each fixture made consistent with its intent): `apps/server/test/ib-candles-fixture.ts` `candle` gains `close` and `offset` parameters; `apps/server/test/ib-day-judgement.test.ts` (bar `close`, the provider's-split, owner's-split and rows-by-id highs moved above the candle's, the unreadable-newest-row cases gain `candles: 'none'`); `apps/server/test/ib-assumed-candles.test.ts`, `apps/server/test/ib-take-profit-notice.test.ts`, `apps/server/test/ib-take-profit-notice-settled.test.ts`, `apps/server/test/ib-pending-labels-candles.test.ts`, `apps/server/test/http-ib-settle-candles.test.ts` (closes added or moved to agree with their candles); `apps/server/test/ib-sim.test.ts` (the regular case and `SELL_OUT`: `{ high: 130_000n, close: 120_000n }` to `{ high: 200_000n, close: 190_000n }`); `apps/server/test/ib-sim-story.ts` (the daily bar of the regular spike day only); `apps/server/test/ib-day-sent-at.test.ts` (`ticker`, `before` on its `judgeDay` call).
- **Task 2 changed assertions**: `apps/server/test/ib-pending-days.test.ts` "no stored close: not checked" (expected gains `judgement`); `apps/server/test/ib-pending-labels-candles.test.ts` "a day with no stored close and a candle that reached the price ..." (`row` gains `place: 'before-close'`). The fixtures `assumedRun`, `assumedSetup` and `confirmSetup` take an optional `ticker` (and `confirmSetup` a `now`); defaults unchanged.
- **Task 3 changed one assertion** (authorised on a NEEDS_CONTEXT): `apps/server/test/wire-ib-actions-fills-orders.test.ts` "after a settle that ends a cycle, ...": `expect(s.clockReads()).toBe(2)` became `toBe(3)`: the third read is `logPlan`'s insert stamp, by design (the first press, the settle and its orders, the insert).
- **Task 3**: `apps/server/src/wire/ib-after-split.ts` is not changed (its `now` only feeds `orderDay` and `nyNowOf(deps).today`; it builds no `IbReadDeps`). Test 3 of `apps/server/test/ib-resend-stamp.test.ts` ("two concurrent resends") uses two concurrent `logIbPlan` calls with a falling clock, not `resendIfChanged` (an unchanged plan answers null the second time); same `logPlan` under the same lock. Typecheck listed 190 errors after `at` became required (the plan counted 436 per error). `docs/agentic_dev/shared/dashboard.md` names `nyNowOf` now (the dashboard's own `nyNow` is gone).
- **Task 4**: a review finding added per-line isolation of the told and withdrawn sends (`sendWithdrawn` logs `[ib-take-profit] withdrawn line failed:` and goes on) and a test for it; the Known limits line was widened to "a crash or a failed undo"; the race timer of the gate test is cleared in a `finally`. `docs/agentic_dev/strategies/ib/telegram.md` lost its Known limits line "The take-profit step reads without the run lock." (it is no longer true and the file shrank: the brief said it is not grown).
- **Task 5**: `crossCheckOncePerDay` shares a request still on its way (two passes at once cost one request; a test pins it). The check is a `###` subsection of `morning.md` ("The outside calendar (between steps 1 and 2)"), because the numbered steps are cited as 1 to 6 elsewhere. `isCoveredYear` uses `Object.hasOwn`. **Changed assertions** (authorised): `apps/server/test/day-notices.test.ts`: "reminder and December nudge carry on past a failing chat", "failed counts the chats that did not take the notice", "all delivered, or no reminder on a closed day: 0" gain `today: () => '2028-12-01'` (the last two: `{ failed: 1 }` and `{ failed: 0 }` gain `covered: null`); "December nudge": the text is the new `december-nudge-missing` en text naming 2029. A review ruling accepted that `calendar-uncovered` repeats on a manual morning re-run (the spec: each trading morning).
- **Task 6 changed assertions** (authorised; the 13:00 to 16:00 test on 2026-12-24 now sees the order day turned to 2026-12-28): `apps/server/test/ib-waiting-send.test.ts` (title and payload `orderDay: EVE` to `'2026-12-28'`); `apps/server/test/ib-early-close.test.ts` (the dismissal test: title, `toBe(EVE)` to `toBe('2026-12-28')`, payload; the record test: payload). The RED of its new test was the missing export `sessionCloseOf`, not a behaviour assert.
- **Task 7**: `scripts/e2e-price-bars-kit.ts` gained `IBSC: 9` in the fake provider's table of known symbols (an unknown symbol is a 404; IBCN is there the same way) and the story empties the simulation list as well as the owner's (SIMC from the simulator story was still inside its 60 days on 2027-10-18). The restart is sent at 08:10, so "the next run from 08:00" is the 08:33 one. The fills at Monday's close are three (main row and the ladder rows at 10.00 and 9.09), not the brief's two. Wednesday's changed plan sends the replacing orders (not the waiting message), after the withdrawn line. A review fix wrapped the story's cross-check in `crossCheckOncePerDay` and read the ladder rule from `defaultIbSettings` (a restated engine rule would otherwise drift); `ladderRows` still restates the engine's descent. The story does not close its run (the scratch database is dropped right after).
- **No file changed** in `packages/strategies`, the cron table or a migration.

## Known limits

The spec's "Left open" list, with what the build added:

- **A dropped day's mid-session row** (found at Task 1's review): a row sent during the session on a day whose candles are dropped is filled by the daily high even if that high came before the row was sent (the engine's rule for a day with no regular candle).
- **No owner-visible marker for a dropped day** (decision 3): the log only. A "candles disagree with the close" note on the Cycles and Pending tabs stays an idea.
- **A dropped sim day** logs the line under the sim's ticker and nothing more; the guard protects the books, and the sim reads the same rule through `assumption` ([the simulator](../../agentic_dev/strategies/ib/sim.md)).
- **An early day's 40% line** (decision 2): a rise of 40% or a fall of about 29% or more within a day (`differs`, either way) drops that day's early judgement until its close is stored.
- **More than 10 days of missing closes** (`apps/server/src/domain/ib/pending-days.ts`): the previous close is looked up at most 10 calendar days back, while `earlyDaysOf` reads it through `parts.closes` to the cycle start, so the two can read different previous closes. Changed by #251 (IB wave 1): `loadDaysExpected` reads the stored closes from the same first day as `loadIbParts` (`closesFromOf`), so a day's previous close is the one `earlyDaysOf` finds however many days back.
- **A ticker's first session** is judged by its candles with no check (no previous close).
- **The other marks** (`settle-waiting` in `apps/server/src/wire/ib-after-candles.ts`, `split-fraction` in `apps/server/src/wire/ib-split-fraction.ts`) are still written without the lock.
- **A crash between claiming a take-profit mark and sending its line** loses that line (decision 6); a failed undo leaves the claimed state ([the take-profit line](../../agentic_dev/strategies/ib/telegram-take-profit.md#known-limits)).
- **`skipped` and `paused` rows** keep the database's clock.
- **The day after an unscheduled closure the owner did not add**: the next day's orders wait (`no-data`) and late passes may pause for a suspected split; the message asks for the edit. `noticeOnce` is in memory, so a restart that day can send `ib-market-closed` again.
- **A closure the outside site learns of after 04:30** is missed by every strategy that day (decision 9).
- **Other hard-coded 16:00s** outside `orderDay` and `fillDay` are not audited (#238; [the morning job](../../agentic_dev/strategies/ib/morning.md#known-limits)).
- **G11b and G11c** (not touched here): the candle job's health, states and messages (191.1 to 191.5, 191.8, 196.14, 197.x, #236), the split calendar reader (196.3 to 196.11, the mass-miss latch), the collector's guards (189.2 to 189.9, 196.8, 196.9, 196.15, 196.16). The guard of decision 1 protects IB books from the store-side faults those leave (189.2, 189.4, 189.7r, 196.9), which lets G11c accept them as limits; it does not protect the simulators' own reads of the store.

What the plan, its reviews and the execution added:

- **The 07:30 morning with no run at all** no longer asks the cross-check (decision 5).
- **`calendar-uncovered` repeats on a manual morning re-run** the same morning (accepted; the spec says each trading morning).
- **Test A is one-sided and test B reads only the last half hour**: a regular day whose closing auction moved more than 2% from the 15:30 candle's last trade is judged without candles (logged); the cost is stated in the spec's decision 1.
- **The smoke's `ladderRows` restates the engine's ladder descent** (the cover and the row cap come from the defaults); a change of the descent in `packages/strategies/src/ib/orders.ts` needs the story's expected messages to change with it. Done: `ladderRows` now takes the rows from `ibReplay` and `ibPlan` (#251).

## Left open

- **The Korean of the four new texts**: #224 (the keys are in the deploy notes above).
- **[Changed on 2026-12-10: the owner's decision 4 of the G11c spec: the won't-fix marks were applied to #191, #196 and #201; see [the G11c followups](2026-12-10-collector-guards-followups.md).] The prepared issue edits could not be applied** (the token cannot edit issues): the owner's decision 3 won't-fix marks for #191, #196 and #201 were prepared as `/tmp/opencode/issue-191.new.md`, `/tmp/opencode/issue-196.new.md` and `/tmp/opencode/issue-201.new.md` (not committed; checked boxes and a "Won't fix (G11 triage)" reason on each of the twelve items below; 191.13 "Fixed by #198"). The owner (or a token that can edit) applies them.
- **For the owner, `README.md` (the owner's document) is stale in these places** (line numbers at a22dff4; the build did not edit it):
  - Lines 282 to 291 ("The take-profit during the day", the order of looking): no word of the guard. A day's candles that disagree with its stored close or daily high (or, before the close is stored, with the previous close) are not used: the day is judged as "A day with no stored candles", and case (2) (the daily high) then reads it for any row's time.
  - Lines 596 to 600 ("Start again"): the dialog now adds that, until the candles are fetched again (within half an hour on a trading day after 08:00 New York, else from 08:00 of the next trading day), Infinite Buying judges the open days of that ticker by the day's high and orders that change then are sent again.
  - Lines 857 to 861 ("Calendar caveat"): the table covers 2024 to 2028 (the README says 2025 to 2028; stale since before G11a); the December 1 nudge now names the missing year (and is sent only when next year is not covered), and a year the table lacks is also warned about every trading morning (`calendar-uncovered`).
  - Lines 863 to 867 (the cross-check): it is asked by the 04:30 Infinite Buying passes as well as the 07:30 morning, once a trading day in total, and only while an active or paused run of any strategy exists; on "closed" the IB passes send nothing and one `ib-market-closed` message says so (the owner adds the day to `nyse-data.ts` and redeploys before the next 04:30).
- **Hygiene**: none found (the old followups lines are marked below).
- **Lines of `docs/superpowers/followups/2026-12-01-ib-candles-in-use-followups.md` marked "changed by G11a"**: the clock line of the deferred follow-ups (201.10), the unreported-split line (201.13), the "Start again" line (201.14), the take-profit-screenshot line (202.5) and the lock-free read line (201.16). 202.6 (an optional `NyNow.at`) has no line in that file (it lives only in the issue), so none was written.

## Won't fix (the owner's decision 3)

Numbered as the triage and the recon (`/tmp/opencode/g11-recon.md`, not committed) number them; the issue bodies carry no numbers. Reasons are the recon's:

- **201.11**: the app's clock against the provider's candle start (a skew of seconds): moves a window boundary only for a row written within seconds of a half hour.
- **201.12**: `FROM_UNIXTIME` into a TIMESTAMP in the repeated hour of a daylight-saving zone: that hour is a Sunday night, never a trading time.
- **201.15**: a candle's high converted through a recorded split can differ from the provider's figure in the last digit: matters only for a high exactly at the target price after a split (four-decimal stored price against cent orders).
- **196.1**: a forward ETF split may not be on Nasdaq's list ahead of its day: the list's own gap; the provider's report still records the split.
- **196.2**: a symbol the list spells differently (a class suffix) is never matched, and the list reaches back about six months: matters only for class-suffix tickers, which the owner does not track.
- **196.12**: a gone entry of a ticker no longer tracked is not told gone: by design, the owner does not hold that ticker.
- **196.13**: the "not on the split calendar" line needs a read in the last two days: saying nothing when the read is stale is the correct behaviour.
- **191.6**: a ticker the provider has no data for is requested on every run: about 34 cheap requests a day; the owner removes the symbol.
- **191.9**: 1-hour candles are a one-time backfill, and the provider sends the last candle of a half day empty: by design, 1-hour candles serve the simulator only.
- **191.10**: after a gap of more than five trading days a ticker stores nothing until its `60d` gets a place: it heals itself at the next run from 08:00 New York (two tickers a run).
- **191.11**: a ticker added after years of trading has 30-minute history only from 60 trading days before its first fetch, and a suspended ticker is retried with `60d` once every five days: a provider limit.
- **191.12**: a run that never finished is taken over at the next run or the one after, and a taken-over run finishes its ticker first: the timing does not matter in practice.
- **Fixed by #198**: **191.13** (the regular-session high a cent or two below the daily high): the daily high is read even when candles are stored (`docs/agentic_dev/strategies/ib/assumed.md`, "A take-profit is judged by the candles").

## Measured

Baseline at ab9ddf5 (the plan's "Measured", before the build) and the head of this group (a22dff4, measured for this file with `export PATH=$HOME/.bun/bin:$PATH`):

| Run | Baseline (ab9ddf5) | G11a (a22dff4) |
| --- | --- | --- |
| `bun run typecheck` | clean | clean |
| `bun test` | 8720 pass, 0 fail | 8780 pass, 441 skip, 0 fail (9221 tests, 962 files) |
| DB suite (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`) | 9102 pass | 9162 pass, 0 fail (962 files) |
| Smoke (`scripts/e2e.ts`) | 1589 | 1620 (+31: the IBSC story; Tasks 1 to 6 left 1589 unchanged; measured by Task 7 and its fix, the controller did not re-run it at the end) |
| Demo seed | 195 checks (at `--at 2026-12-08T10:00:00-05:00`) | 195 of 195 (the controller at a22dff4, `st_demo_ib_g11a` absent first, web build ok, dropped after) |
| `bun test 2>&1 \| grep -c '\[ib-candles\] dropped'` | n/a | 0 (also 0 in the DB suite) |

The blast radius, as the plan measured it with a throw-away prototype: the guard dropped a day in 9 test files, each a fixture whose candle is above the stored daily high or whose candle close is far from the stored close (a run with a throwing guard listed 37 tests reaching a drop, 11 of them the sim HTTP tests through `simStory`; a full run with a trace found 57 drop lines). Each fixture was made consistent with no expectation changed, after which the unit suite, the DB suite and the smoke logged zero drops. Two tests passed while dropping (`uncertain` either way) and one drop was swallowed by the take-profit step's `try`; those were fixed too. The cross-check sharing changed no test and no smoke assertion (every kit answers `{ agree: true }`). The marks under the lock changed no test. `NyNow.at` required: replacing the literals with a helper changed no test outcome. The confirm's place moved two tests; the early close three. `st_test.__drizzle_migrations` before and after the prototype: 43 rows, md5 of the hashes `e6e3170d62d002590372d47fce671e7e`.

Doc sizes at the end of Task 9 (`wc -c`; caps 25,600 for a topic, 8,192 for an index): `docs/agentic_dev/strategies/ib/assumed.md` 25,240 and `docs/agentic_dev/strategies/ib/morning.md` 24,859 (the tightest), `docs/agentic_dev/strategies/ib/telegram-days.md` 23,724, `docs/agentic_dev/strategies/ib/history.md` 15,197, `docs/agentic_dev/strategies/ib/README.md` 8,174.

- **Final checks** (after the final review's fixes, `cad000d`): `bun run typecheck` clean; `bun test` 8781 pass / 441 skip / 0 fail; the DB suite 9163 pass / 0 fail; the smoke `e2e OK — 1620 assertions passed`; the demo seed 195 of 195 checks (scratch database `st_demo_ib_g11a` dropped).

## The PR's closing list, with evidence

Every item of #201, #202, #133, #238 and #249 was read with `gh issue view N --json body` and is mapped below. The issues number their items by position in the body (the triage's numbering; a heading's bullets continue the count).

### #201 closes (confirmed by the controller)

The brief expected #201 to stay open "for other groups"; the issue's 16 items are all covered, so the evidence is:

- **201.1 to 201.6** (orders not sent again by themselves; a replacement that can overtake): built by G6, `docs/superpowers/followups/2026-12-07-ib-messages-followups.md` (the line "G6 built: 201.1 ... 201.6"); **201.16** was recorded there "by design, as `/status`" and is now partly built (below).
- **201.7 to 201.9** (the reference price): built by G1, `docs/superpowers/followups/2026-12-05-ib-reference-price-followups.md` ("201.7, 201.8, 201.9 and 201.c are built").
- **201.10** (a `resend` row carries the request's clock): built. Decision 5, Task 3. `apps/server/test/ib-resend-stamp.test.ts` (the insert's moment, never before the day's newest row, two concurrent resends ascend with their ids, the HTTP route and `resendAfterCandles`).
- **201.11, 201.12** (the clock skew; the repeated DST hour): won't fix (owner's decision 3; the section above is the record).
- **201.13** (an unreported split followed by "Start again"): built. Decisions 1 to 3, Task 1. `apps/server/test/ib-candle-check.test.ts`, `apps/server/test/ib-day-judgement-guard.test.ts` (a 10x day is judged by the daily high or `uncertain`, `candles: 'dropped'`), `apps/server/test/ib-assumed-early.test.ts` and `apps/server/test/ib-assumed-early-no-close.test.ts` (an early sale dropped the same way); the smoke's IBSC Wednesday (`scripts/e2e-ib-safe-candles-end.ts`: the 10x refetch, Tuesday `uncertain`, one `(high)` and one `(before)` line, the withdrawn line and the replacing orders, each exactly once).
- **201.14** ("Start again" deletes the candles): built. Decision 4, Task 6. The dialog text `settings.bars.restartBody` (en/ko; `apps/web/src/components/PriceBarRestartDialog.test.tsx` reads its new sentence); the smoke's IBSC Wednesday drives the route.
- **201.15** (a converted high differs in the last digit): won't fix (decision 3).
- **201.16** (reads without the run lock): its first half (the step that tells the take-profit line) is built. Decision 6, Task 4. `apps/server/test/ib-take-profit-notice-lock.test.ts` (two steps together tell one line, a withdrawal and a step racing, a broadcast that records nothing, a locked section run during the send sees the mark, no locked caller). Its second half (the run page reads without the lock) is already resolved: the run page reads under the lock (`loadIbDetail` in `apps/server/src/domain/ib/runs.ts` takes `withRunLock`), checked by the controller.

### #202 stays open

- **202.5** (a take-profit screenshot row confirmed on a day not counted yet is stored before the close whatever the candle says): built. Decision 7, Task 2. `apps/server/test/ib-pending-confirm-place.test.ts` (after-close with a `post` candle, before-close with a `regular` one or none, a dropped day, a buy at the close, an earlier row's order); `apps/server/test/ib-pending-days.test.ts` and `apps/server/test/ib-pending-labels-candles.test.ts` for the labels.
- **202.6** (an optional `NyNow.at`): built. Decision 5, Task 3. `at` is required: `bun run typecheck` fails on a literal without it; `apps/server/test/ny-now-fixture.ts` (`nyNow`) builds the test literals; `apps/server/test/ib-resend-stamp.test.ts`.
- **202.1** is built by G1 (`docs/superpowers/followups/2026-12-05-ib-reference-price-followups.md`). **202.2 to 202.4 and 202.7 to 202.14** (the code leftovers, the test and smoke gaps, the documents, the sim reading the rule) are not G11a's and no record resolves them: #202 stays open with them.

### #133 closes

- **133.1** (no Telegram when closes are not stored), **133.2** (a missed session's close is never stored) and **133.4** (the standing note names 17:00 only): built by G9, recorded in `docs/superpowers/followups/2026-12-09-ib-closes-followups.md` ("### #133 stays open": 133.1, 133.2 and 133.4 built; 133.3 left, G11).
- **133.3** (outside the calendar's covered years every weekday counts as open): built as far as the owner decided. Decision 10, Task 5. `isCoveredYear` (`packages/calendar/test/calendar.test.ts`), the December nudge names the missing year or sends nothing and a year the table lacks is warned about every trading morning (`apps/server/test/day-calendar-years.test.ts`, `apps/server/test/day-notices.test.ts`). The degraded calendar itself (every weekday open outside `NYSE_YEARS`) stays by design: the owner adds the year, and the outside cross-check stops a day it knows is closed (G9's Known limits line is the same).

### #238 stays open

- **Early-close days between the close and 16:00** (`orderDay()`/`IB_SESSION_END` stay at 16:00): ticked. Decision 11, Task 6. `apps/server/test/ib-order-day-early-close.test.ts` (on 2026-11-27 the order day turns at 13:00; `fillDay` the reverse; 2026-11-25 unchanged), and the three tests whose old outcome changed (`apps/server/test/ib-waiting-send.test.ts`, `apps/server/test/ib-early-close.test.ts`). Its other items (a day the server never served, owner answers on a skipped morning, the sent row and the hold, the Settings list's `run` state, message order, the hygiene lines) are left. The "other hard-coded 16:00s" are a new Known limit of this group.

### #249 stays open

- **"133.3, the calendar's covered years, and an unscheduled closure the calendar does not know"** (the item "For G11"): ticked. Decisions 8, 9 and 10, Tasks 5 and 7. `apps/server/test/ib-day-market-closed.test.ts` (`market-closed`, no row, no provider request, one message, a second pass nothing more, an error or an agreeing answer runs the pass, a throw runs the pass, no run asks nothing, a final pass sends no `ib-unsent-final`), `apps/server/test/cross-check-once.test.ts` (one request a day, an error answer asked again, an in-flight request shared), `apps/server/test/day-calendar-years.test.ts`; the smoke's IBSC Thursday (`scripts/e2e-ib-safe-candles-end.ts`: `market-closed`, one `ib-market-closed` message whole with `2027-10-21`, no row, no last-close request, one cross-check request). Its other items ("Worth doing" and "Hygiene") are G9's and left.

### #191, #196, #189, #190, #194, #197 stay open

Their won't-fix items are listed above (the issue edits could not be applied). Every other item is G11b or G11c.

### #224

The four new texts (the three Telegram keys and `settings.bars.restartBody`) go to the Korean review (the deploy notes list them).
