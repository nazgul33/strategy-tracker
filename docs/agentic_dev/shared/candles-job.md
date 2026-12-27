# Shared: The candle job and the removal check
Scope: the 34 candle runs of a trading day, the ticker list, one run at a time and the takeover, the steps after the tickers (the daily notice, the decisions and the three Infinite Buying steps), a ticker's life, and the daily check that tells and removes unused candles. What the job stores of each run, a ticker's state and reason and the daily notice's lines are in [candles-health.md](candles-health.md).
Read with: [candles-health.md](candles-health.md), [candles-collect.md](candles-collect.md), [candles-backfill.md](candles-backfill.md), [candles-store.md](candles-store.md), [candles-ui.md](candles-ui.md).
Main code: `apps/server/src/pipeline/price-bars.ts`, `apps/server/src/wire/price-bars-notice.ts`, `apps/server/src/pipeline/bar-removal.ts`, `apps/server/src/domain/bar-use.ts`, `apps/server/src/pipeline/wire.ts`

## When the job runs
The candle job (`runPriceBars` in `apps/server/src/pipeline/price-bars.ts`; its dependencies are `makePriceBarsDeps` in `apps/server/src/wire/price-bars.ts`, wired in `apps/server/src/main.ts`) runs 34 times on a trading day, in New York time at minutes 3 and 33 (`apps/server/src/pipeline/wire.ts`): `33 4 * * 1-5`, `3,33 5-19 * * 1-5`, `3,33 20 * * 1-5` and `3 21 * * 1-5`, that is 04:33, then 05:03 through 20:33, then 21:03. On a day `dayInfo` says is closed it answers `closed` and requests nothing; a half day runs the whole window. Without `DayDeps.priceBars` it answers `off`; nothing runs at start-up. The cron logs each result (`price bars: N tickers, N stored, N held, N failed, N backfilled`).
- Code: `apps/server/src/pipeline/price-bars.ts` (`runPriceBars`), `apps/server/src/pipeline/wire.ts` (`priceBars`), `apps/server/src/wire/price-bars.ts` (`makePriceBarsDeps`)
- Tests: `apps/server/test/price-bars-job.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` (The job)

## The evening candles and the provider's cut
The provider cuts a past day at 00:00 UTC, which is 19:00 New York in winter. Measured at 01:30 New York, it still served the previous evening's 19:00 and 19:30 candles; only older days were cut. So a winter day's 19:00 and 19:30 candles are served that evening and for some hours after, and are gone once the day is no longer the newest; whether the 04:33 run of the next morning still finds them was not measured. A run of the evening stores them (the 19:00 candle from the 19:33 run on, the 19:30 candle from the 20:03 run on); the 20:33 and 21:03 runs read them again while the provider still serves them: a late print is picked up (today's candles are rewritten by every run) and a ticker whose earlier evening run failed gets them after all. No run is added for a failed evening (a 21:33 run would cost one request per ticker each trading day and cover only a failure of the 19:33 to 21:03 runs), so whether a day lost its two candles is measured by hand: a winter day collected live has 32 candles, 30 means its 19:00 and 19:30 were lost (an IB take-profit reached after the close then reads that day as `uncertain`).
```sql
SELECT trade_date, COUNT(*) AS candles FROM price_bars
WHERE bar_size = '30m' AND ticker = '<T>' AND trade_date >= '2026-11-02'
GROUP BY trade_date ORDER BY trade_date;
```
- Code: `apps/server/src/pipeline/wire.ts` (`priceBars`)
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 8)

## What a run collects
A run collects, one request at a time, the tickers of every active or paused run of the three strategies (source `run`), then the owner's list (source `owner`) and then the tickers a simulation used lately (source `sim`, `simBarTickers`), each ticker once, the first source winning, with the 30-minute candles of the last 5 days (`5d`; a backfill asks more: [backfill](candles-backfill.md#backfill)). Each ticker's row is made, or given that source, first (`tickers.ensure`). A strategy's run list that cannot be read does not drop its tickers: the stored `run` tickers the list lacks are served after it ([a failing run list](candles-health.md#a-failing-run-list-and-the-labels)). A ticker that throws or fails is logged and counted, its outcome is stored ([the stored outcome](candles-health.md#the-stored-outcome-and-the-streak)) and the others go on. The collector takes no run lock and itself changes no run, order or stored daily price; a split it reports goes to the split recorder, whose record refreshes the stored daily prices and starts [what follows a record](splits.md#what-follows-a-record).
- Code: `apps/server/src/pipeline/price-bars.ts` (`runPriceBars`, `serveTicker`)
- Tests: `apps/server/test/price-bars-job.test.ts`, `apps/server/test/price-bars-job-sim.test.ts`, `apps/server/test/price-bars-job-outcome.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decisions 1, 3)

## tickerList and its six callers and the question's examples
`tickerList(deps, ownerTickers, simTickers, label)` (`apps/server/src/pipeline/bar-ticker-list.ts`, re-exported by `apps/server/src/pipeline/price-bars.ts`) gives that list as `{ tickers, runsFailed }`. It takes the owner's list and the sim tickers as functions (a list that throws is logged under the label and counts as none; the live tickers come from `liveTickers`), and trims and upper-cases every ticker. It has six callers and a seventh use, each handing `simBarTickers` the clock it has and its own label: the job (`runPriceBars`, `price bars`), the status route (`apps/server/src/http/routes/price-bars.ts`, `price-bars status`), the split calendar's board route (`apps/server/src/http/routes/split-calendar.ts`, `split-calendar route`), the two notices (`notifySplitCalendar` in `apps/server/src/wire/split-calendar-notice.ts`, `split-calendar notice`, and `boardOf` in `apps/server/src/wire/split-decisions-notice.ts`, `split decisions`), the split sweep (`sweepSplits` in `apps/server/src/pipeline/split-sweep.ts`, `split sweep`) and, for the tracked-first order of the examples in the split calendar's refusal question, `questionOf` in `apps/server/src/pipeline/split-calendar-refusal.ts` (`split-calendar refusal`; [the question](split-calendar-refusal.md#the-question)), so that a sim ticker's candles are collected, its state is `not-collected` once the 60 days are over, and the calendar tracks it, with no rule of their own. What `runsFailed` and the label do: [a failing run list](candles-health.md#a-failing-run-list-and-the-labels).
- Code: `apps/server/src/pipeline/bar-ticker-list.ts` (`tickerList`), `apps/server/src/pipeline/price-bars.ts` (`tickerList`), `apps/server/src/pipeline/close-catchup.ts` (`liveTickers`), `apps/server/src/domain/bar-tickers.ts` (`simBarTickers`, `ownerBarTickers`), `apps/server/src/pipeline/split-calendar-refusal.ts` (`questionOf`)
- Tests: `apps/server/test/price-bars-job-sim.test.ts`, `apps/server/test/price-bars-job-runs-failed.test.ts`, `apps/server/test/split-calendar-mass-miss.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decisions 3, 10)

## One run at a time, and the takeover
A call while a run is going answers `busy` (the cron logs it), unless that run is more than 30 minutes old (`STUCK_AFTER_MS`; database calls have no time limit of their own). The call then logs one error line (`price bars: a run from <time> never finished; starting a new one`), takes the flag over with a new token and runs. The old run, if it ever resumes, checks its token before each ticker, before the notice and before each of the three steps after it, and stops without serving more, without replacing `lastPriceBarsResult` and without letting go of the new run's flag. A step after the tickers that is slow holds the job's flag too, with the same takeover.
- Code: `apps/server/src/pipeline/price-bars.ts` (`runPriceBars`, `STUCK_AFTER_MS`, `priceBarsRunning`)
- Tests: `apps/server/test/price-bars-job-stuck.test.ts`, `apps/server/test/price-bars-job.test.ts`

## The counts and lastPriceBarsResult
A run that got as far as the tickers answers its counts (`PriceBarsCounts`): `tickers`, `stored`, `failed` (the outcomes `failed` and `no-data`), `held` (the outcomes `split-pending`, `splits-changed`, `terms-changed` and `gap`), `backfilled`, `outcomes` (the 30-minute outcome of each ticker, upper-case keys) and `gained` (below; absent when no ticker gained any); a run that throws answers its counts so far. `lastPriceBarsResult()` is the newest run that got as far as the tickers (its start and counts, with the 30-minute outcome of each ticker); it lives in memory only and only the tests read it. The status route reads each ticker's outcome, for `barState` and `barWhy`, and the hold from the database ([the stored outcome](candles-health.md#the-stored-outcome-and-the-streak)).
- Code: `apps/server/src/pipeline/price-bars.ts` (`PriceBarsCounts`, `lastPriceBarsResult`, `HELD`)
- Tests: `apps/server/test/price-bars-job.test.ts`, `apps/server/test/http-price-bars.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 1)

## After the tickers: messages and three Infinite Buying steps
After a run that got as far as the tickers, and only while it is current, the job sends the daily notice (`notifyPriceBars`, [its lines](candles-health.md#the-daily-candle-notice)) and then the decision messages (`notifySplitDecisions`, `docs/agentic_dev/shared/split-decisions.md`). Then three steps for Infinite Buying run in this order, each only while the run is current (each also gets `stillCurrent`):
1. The take-profit line: `DayDeps.priceBars.takeProfit`, `notifyIbTakeProfit` (`apps/server/src/wire/ib-take-profit-notice.ts`) by default. What it tells: [the take-profit line](../strategies/ib/telegram-take-profit.md#the-take-profit-line).
2. The day's reference price: `DayDeps.priceBars.reference`, `referenceAfterCandles` (`apps/server/src/wire/ib-premarket.ts`) by default, handed `PriceBarsCounts.outcomes`, the run's 30-minute outcome of each ticker, upper-case keys. What it stores and sends: [who stores the reference](../strategies/ib/reference.md#who-stores-the-reference-and-readings-that-never-store).
3. The orders sent again for past days that gained candles: `DayDeps.priceBars.afterCandles`, `resendAfterCandles` (`apps/server/src/wire/ib-after-candles.ts`) by default, handed `PriceBarsCounts.gained`: the dates before today that gained 30-minute candles in the run, by ticker, as the collector reported them through `onGained`; absent when none did. What it sends: [orders sent again](../strategies/ib/telegram-gained.md#orders-sent-again-after-a-past-day-gains-candles). The same step is also fed by changed daily prices (a close or high a write changed), outside the job run: [the same section](../strategies/ib/telegram-gained.md#orders-sent-again-after-a-past-day-gains-candles) says how.

None of the steps waits for a running pass of the 04:30 job (`ibMorningIdle`): the orders a step sends go out behind the pass's own message through the run's send turns ([the turns](runs-and-locks.md#send-turns-one-runs-messages-in-row-order)).

Each step is caught and logged under its own prefix (`[ib-take-profit]`, `[ib-reference]`, `[ib-after-candles]`), so a failing step changes neither the run's result nor `lastPriceBarsResult` (a test injects another to see that).
- Code: `apps/server/src/pipeline/price-bars.ts` (`runPriceBars`, `tellTakeProfits`, `storeReferences`, `sendAfterCandles`, `PriceBarsDeps`), `apps/server/src/wire/ib-take-profit-notice.ts` (`notifyIbTakeProfit`), `apps/server/src/wire/ib-premarket.ts` (`referenceAfterCandles`), `apps/server/src/wire/ib-after-candles.ts` (`resendAfterCandles`)
- Tests: `apps/server/test/price-bars-job-take-profit.test.ts`, `apps/server/test/price-bars-job-take-profit-order.test.ts`, `apps/server/test/price-bars-job-reference.test.ts`

## A ticker's life
Two machines run side by side on each row of `price_bar_tickers`: the state the status route shows (`barState`) and the use the daily removal check keeps (`barUseStep`). A sim ticker can be told while it is still collected (its last use 53 to 59 days ago).

```mermaid
stateDiagram-v2
    state "a row of price_bar_tickers" as row {
        state "backfilling" as backfilling
        state "ok" as ok
        state "behind" as behind
        state "terms-changed (held)" as held
        state "no-candles" as noCandles
        state "not-collected" as notCollected
        [*] --> backfilling: row made (ensure or useForSim)
        backfilling --> ok: the 30-minute backfill stored and marked
        backfilling --> noCandles: a run answered and no 30-minute candle is stored
        noCandles --> ok: a later run stores candles
        ok --> behind: newest candle before the last finished trading day
        behind --> ok: a run stores the missing days
        ok --> held: the calendar's factor or the line of 1.1 (terms-changed)
        behind --> held: the same
        held --> ok: an overlapping answer agrees (release)
        held --> backfilling: Start again (restart)
        ok --> notCollected: no live run, off the owner's list, last sim use 60 days old
        notCollected --> ok: collected again
        --
        state "in use or counting" as counting
        state "told" as told
        [*] --> counting: a check stamps used_on (in use, or never stamped)
        counting --> told: not in use, last use 53 days ago or more, the message recorded (removal_told_on)
        told --> counting: in use again (used_on, telling cleared) or useForSim (sim_used_on, telling cleared)
    }
    [*] --> row
    row --> [*]: removeOn reached, not in use, use dates unchanged (remove)
```
The diagram simplifies the edges of the state; [`barState`](candles-health.md#barstate-a-tickers-state) is authoritative. Three moves it leaves out: after "Start again" the route reads `no-candles` (no candle left, while the stored outcome of the ticker's last run stands) until a run stores candles; a ticker with candles that is not behind reads `failing` after four runs in a row that ended `failed` or `no-data`, and `ok` again at the first run that ends otherwise; and a ticker that a `5d` store left with candles but no 30-minute backfill mark (a run before 08:00, or no backfill place left that run) reads `backfilling`, unless it is `behind`, until the backfill is marked.
- Code: `apps/server/src/wire/price-bars-notice.ts` (`barState`), `apps/server/src/domain/bar-use.ts` (`barUseStep`), `apps/server/src/db/repos-price-bars.ts` (`remove`, `restart`)

## The daily removal check
The daily check of the stored candles (`runBarRemoval` in `apps/server/src/pipeline/bar-removal.ts`) is a cron of its own, `45 9 * * *` New York, every day of the week (`apps/server/src/pipeline/wire.ts`), clear of the candle runs at minutes 3 and 33, the calendar reads at :15 and the jobs on the hour and at :30; nothing runs at start-up. For each row of `price_bar_tickers` it decides what the owner is told and what is removed. The result is `{ inUse, told, removed }`, logged by the cron as `bar removal: N in use, N told, N removed`; it answers `off` without `DayDeps.priceBars` and never throws.

When the run lists, the IB summaries or the settings cannot be read, nothing is stamped, told or removed that day and the check answers `failed`; a ticker that goes wrong is logged and the others go on.
- Code: `apps/server/src/pipeline/bar-removal.ts` (`runBarRemoval`, `BarRemovalResult`), `apps/server/src/pipeline/wire.ts` (`barRemoval`)
- Tests: `apps/server/test/bar-removal.test.ts`
- Spec: `docs/superpowers/specs/2026-12-02-ib-sim-design.md` (Stage 1: candles for sims)

## What is in use
A ticker is in use on a day (`tickersInUse` in `apps/server/src/domain/bar-use.ts`) when an active or paused run of any strategy is on it, it is on the owner's list (`barTickers`; a stored value that is not a list makes the check fail, not read as none) or an IB run on it, of any status, has open assumed days or waiting screenshot rows (`pendingCount` or `waitingCount` of `loadIbSummaries`, the runs list's own read, which may open a run's next cycle as the web's list does). A ticker a simulation used (`sim_used_on`) is not in use for that reason. The tickers are compared as `normTicker` writes them (trimmed and upper-case), so a run created with a stray space is in use. The owner's list is the one thing never removed: a ticker on it is in use every day.
- Code: `apps/server/src/domain/bar-use.ts` (`tickersInUse`), `apps/server/src/domain/ticker.ts` (`normTicker`)
- Tests: `apps/server/test/bar-removal.test.ts`

## barUseStep: stamp, tell, remove or wait
`barUseStep(row, inUse, today)` gives, in this order: a ticker in use is stamped (`used_on` = today, `removal_told_on` cleared); otherwise the last use is the later of `used_on` and `sim_used_on`, and a row with neither is stamped `used_on` = today (so a row with no use date has 60 days from the first check that sees it); a row already told (`removal_told_on` not null) is removed when `removeOn(row)` is today or past (the telling + 7 days and the last use + 60 days both reached) and otherwise waits; a row not told is told when the last use is 53 days ago or more (`TELL_AFTER_DAYS`; `TELL_AHEAD_DAYS` 7, `REMOVE_AFTER_DAYS` 60) and otherwise waits.

`removeOn(row)` is the later of the last use + 60 days and the day the owner was told + 7; null for a ticker the owner was not told about, and the day of the telling + 7 for a told row with no last use. The status route carries it ([candles-ui.md](candles-ui.md#get-apiprice-barsstatus)).
- Code: `apps/server/src/domain/bar-use.ts` (`barUseStep`, `removeOn`, `TELL_AFTER_DAYS`, `TELL_AHEAD_DAYS`, `REMOVE_AFTER_DAYS`)
- Tests: `apps/server/test/bar-use.test.ts`

## The removal message
The message (`tellBarRemoval` in `apps/server/src/wire/bar-removal-notice.ts`, text `bars-removal`, kind `price-bars-removal` through `broadcastNotice`: the allowed chats and the notices feed; English and Korean) is one a check for the tickers told that day, sorted, joined by a comma (one message per removal day; the day is today + 7 in practice): "The price candles of these unused tickers will be removed on {date}, 7 days from now: {tickers}. To keep a ticker's candles, start a run on it, add it to the list on the Settings page, or run a simulation on it." with `{date}` the later of the last use + 60 days and today + 7 days. `removal_told_on` is written only when the broadcast recorded a copy, so that a message of which no copy was recorded is tried again by the next check (one recorded but not sent is not), and a second check the same day tells nothing.
- Code: `apps/server/src/wire/bar-removal-notice.ts` (`tellBarRemoval`), `apps/server/src/pipeline/bar-removal.ts` (`runBarRemoval`)
- Tests: `apps/server/test/bar-removal.test.ts`

## A removal
A removal is `priceBarRepo.remove` (both sizes' candles and the row, no message, one `[price-bars] removed {ticker}: unused since {lastUse}` log line, written only when `remove` answers true). Before it the check reads what is in use again (a ticker in use now is stamped instead and kept; a read that throws is logged and skips that removal until the next check) and passes `remove` the row's three use dates, so that a `useForSim` between the status read and the delete keeps the candles and the row ([`remove`](candles-store.md#remove-deletes-an-unused-tickers-candles-and-row)). Stored daily prices (`price_history`), recorded splits and calendar entries are never removed, nor is a ticker in use. A simulation or a collect of the ticker (`useForSim`) writes `sim_used_on` and clears the telling, so that the 60 days start again.
- Code: `apps/server/src/pipeline/bar-removal.ts` (`runBarRemoval`), `apps/server/src/db/repos-price-bars.ts` (`remove`, `useForSim`)
- Tests: `apps/server/test/bar-removal.test.ts`, `apps/server/test/db-price-bars-use.test.ts`

## Removed or legacy
- Rows stored before the use dates (migration `0034`) had none: the first check after the deploy stamped them `used_on`, so each got 60 days from then.

## Known limits
- A run that was taken over and resumes finishes its current ticker (it records no outcome for it): `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`.
- A removal loses what the provider no longer serves, is silent, and a telling counts once its notices-feed row is written even when every Telegram send failed; the check replays every IB run's summary once a day: `docs/superpowers/followups/2026-12-02-ib-sim-candles-followups.md`.
