# Shared: The candle job, its notice and the removal check
Scope: the 34 candle runs of a trading day, the ticker list, one run at a time and the takeover, the steps after the tickers (the daily notice, the decisions and the three Infinite Buying steps), a ticker's state and reason, a ticker's life, and the daily check that tells and removes unused candles.
Read with: [candles-collect.md](candles-collect.md), [candles-store.md](candles-store.md), [candles-ui.md](candles-ui.md).
Main code: `apps/server/src/pipeline/price-bars.ts`, `apps/server/src/wire/price-bars-notice.ts`, `apps/server/src/pipeline/bar-removal.ts`, `apps/server/src/domain/bar-use.ts`, `apps/server/src/pipeline/wire.ts`

## When the job runs
The candle job (`runPriceBars` in `apps/server/src/pipeline/price-bars.ts`; its dependencies are `makePriceBarsDeps` in `apps/server/src/wire/price-bars.ts`, wired in `apps/server/src/main.ts`) runs 34 times on a trading day, in New York time at minutes 3 and 33 (`apps/server/src/pipeline/wire.ts`): `33 4 * * 1-5`, `3,33 5-19 * * 1-5`, `3,33 20 * * 1-5` and `3 21 * * 1-5`, that is 04:33, then 05:03 through 20:33, then 21:03. On a day `dayInfo` says is closed it answers `closed` and requests nothing; a half day runs the whole window. Without `DayDeps.priceBars` it answers `off`; nothing runs at start-up. The cron logs each result (`price bars: N tickers, N stored, N held, N failed, N backfilled`).
- Code: `apps/server/src/pipeline/price-bars.ts` (`runPriceBars`), `apps/server/src/pipeline/wire.ts` (`priceBars`), `apps/server/src/wire/price-bars.ts` (`makePriceBarsDeps`)
- Tests: `apps/server/test/price-bars-job.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` (The job)

## The evening candles and the provider's cut
The provider cuts a past day at 00:00 UTC, which is 19:00 New York in winter. Measured at 01:30 New York, it still served the previous evening's 19:00 and 19:30 candles; only older days were cut. So a winter day's 19:00 and 19:30 candles are served that evening and for some hours after, and are gone once the day is no longer the newest; whether the 04:33 run of the next morning still finds them was not measured. A run of the evening stores them (the 19:00 candle from the 19:33 run on, the 19:30 candle from the 20:03 run on); the 20:33 and 21:03 runs read them again while the provider still serves them: a late print is picked up (today's candles are rewritten by every run) and a ticker whose earlier evening run failed gets them after all.
- Code: `apps/server/src/pipeline/wire.ts` (`priceBars`)

## What a run collects
A run collects, one request at a time, the tickers of every active or paused run of the three strategies (source `run`), then the owner's list (source `owner`) and then the tickers a simulation used lately (source `sim`, `simBarTickers`), each ticker once, the first source winning, with the 30-minute candles of the last 5 days (`5d`; a backfill asks more: [backfill](candles-collect.md#backfill)). Each ticker's row is made, or given that source, first (`tickers.ensure`). A ticker that throws or fails is logged and counted and the others go on. The collector takes no run lock and changes no run, order or stored daily price.
- Code: `apps/server/src/pipeline/price-bars.ts` (`runPriceBars`, `serveTicker`)
- Tests: `apps/server/test/price-bars-job.test.ts`, `apps/server/test/price-bars-job-sim.test.ts`

## tickerList and its five callers
`tickerList(deps, ownerTickers, simTickers)` gives that list. It takes the owner's list and the sim tickers as functions (a list that throws is logged and counts as none; the live tickers come from `liveTickers`), and trims and upper-cases every ticker. It has five callers, each handing `simBarTickers` the clock it has: the job (`runPriceBars`), the status route (`apps/server/src/http/routes/price-bars.ts`), the split calendar's board route (`apps/server/src/http/routes/split-calendar.ts`) and the two notices (`notifySplitCalendar` in `apps/server/src/wire/split-calendar-notice.ts` and `boardOf` in `apps/server/src/wire/split-decisions-notice.ts`), so that a sim ticker's candles are collected, its state is `not-collected` once the 60 days are over, and the calendar tracks it, with no rule of their own.
- Code: `apps/server/src/pipeline/price-bars.ts` (`tickerList`), `apps/server/src/pipeline/close-catchup.ts` (`liveTickers`), `apps/server/src/domain/bar-tickers.ts` (`simBarTickers`, `ownerBarTickers`)
- Tests: `apps/server/test/price-bars-job-sim.test.ts`

## One run at a time, and the takeover
A call while a run is going answers `busy` (the cron logs it), unless that run is more than 30 minutes old (`STUCK_AFTER_MS`; database calls have no time limit of their own). The call then logs one error line (`price bars: a run from <time> never finished; starting a new one`), takes the flag over with a new token and runs. The old run, if it ever resumes, checks its token before each ticker, before the notice and before each of the three steps after it, and stops without serving more, without replacing `lastPriceBarsResult` and without letting go of the new run's flag. A step after the tickers that is slow holds the job's flag too, with the same takeover.
- Code: `apps/server/src/pipeline/price-bars.ts` (`runPriceBars`, `STUCK_AFTER_MS`, `priceBarsRunning`)
- Tests: `apps/server/test/price-bars-job-stuck.test.ts`, `apps/server/test/price-bars-job.test.ts`

## The counts and lastPriceBarsResult
A run that got as far as the tickers answers its counts (`PriceBarsCounts`): `tickers`, `stored`, `failed` (the outcomes `failed` and `no-data`), `held` (the outcomes `split-pending`, `splits-changed`, `terms-changed` and `gap`), `backfilled`, `outcomes` (the 30-minute outcome of each ticker, upper-case keys) and `gained` (below; absent when no ticker gained any); a run that throws answers its counts so far. `lastPriceBarsResult()` is the newest run that got as far as the tickers (its start and counts, with the 30-minute outcome of each ticker); it lives in memory only. The status route reads each ticker's outcome from it (for `barState` and `barWhy`), the hold from the database.
- Code: `apps/server/src/pipeline/price-bars.ts` (`PriceBarsCounts`, `lastPriceBarsResult`, `HELD`)
- Tests: `apps/server/test/price-bars-job.test.ts`, `apps/server/test/http-price-bars.test.ts`

## After the tickers: messages and three Infinite Buying steps
After a run that got as far as the tickers, and only while it is current, the job sends the daily notice (`notifyPriceBars`, below) and then the decision messages (`notifySplitDecisions`, `docs/agentic_dev/shared/split-decisions.md`). Then three steps for Infinite Buying run in this order, each only while the run is current (each also gets `stillCurrent`):
1. The take-profit line: `DayDeps.priceBars.takeProfit`, `notifyIbTakeProfit` (`apps/server/src/wire/ib-take-profit-notice.ts`) by default. What it tells: [the take-profit line](../strategies/ib/telegram-days.md#the-take-profit-line).
2. The day's reference price: `DayDeps.priceBars.reference`, `referenceAfterCandles` (`apps/server/src/wire/ib-premarket.ts`) by default, handed `PriceBarsCounts.outcomes`, the run's 30-minute outcome of each ticker, upper-case keys. What it stores and sends: [who stores the reference](../strategies/ib/reference.md#who-stores-the-reference-and-readings-that-never-store).
3. The orders sent again for past days that gained candles: `DayDeps.priceBars.afterCandles`, `resendAfterCandles` (`apps/server/src/wire/ib-after-candles.ts`) by default, handed `PriceBarsCounts.gained`: the dates before today that gained 30-minute candles in the run, by ticker, as the collector reported them through `onGained`; absent when none did. What it sends: [orders sent again](../strategies/ib/telegram.md#orders-sent-again-after-a-past-day-gains-candles). The same step is also fed by changed daily prices (a close or high a write changed), outside the job run: [the same section](../strategies/ib/telegram.md#orders-sent-again-after-a-past-day-gains-candles) says how.

None of the steps waits for a running pass of the 04:30 job (`ibMorningIdle`): the orders a step sends go out behind the pass's own message through the run's send turns ([the turns](runs-and-locks.md#send-turns-one-runs-messages-in-row-order)).

Each step is caught and logged under its own prefix (`[ib-take-profit]`, `[ib-reference]`, `[ib-after-candles]`), so a failing step changes neither the run's result nor `lastPriceBarsResult` (a test injects another to see that).
- Code: `apps/server/src/pipeline/price-bars.ts` (`runPriceBars`, `tellTakeProfits`, `storeReferences`, `sendAfterCandles`, `PriceBarsDeps`), `apps/server/src/wire/ib-take-profit-notice.ts` (`notifyIbTakeProfit`), `apps/server/src/wire/ib-premarket.ts` (`referenceAfterCandles`), `apps/server/src/wire/ib-after-candles.ts` (`resendAfterCandles`)
- Tests: `apps/server/test/price-bars-job-take-profit.test.ts`, `apps/server/test/price-bars-job-take-profit-order.test.ts`, `apps/server/test/price-bars-job-reference.test.ts`

## The daily candle notice
`notifyPriceBars` (`apps/server/src/wire/price-bars-notice.ts`; texts in `packages/telegram/src/i18n-price-bars.ts`) is one message a New York day, after a run that got as far as the tickers, through `broadcastNotice` (kind `price-bars`: the allowed chats and the notices feed). It judges only the tickers of that run's outcomes, and is sent when one of them is `behind`, `terms-changed` or `no-candles`, when a decision of the split calendar about an entry is open (a `not-seen` or `ratios-differ` item of the board; only with `DayDeps.splitCalendar` wired) or when the calendar is stale (`calendarRead`: last read more than two days ago, or never). The stale and the never-read lines, like the decision line, need `DayDeps.splitCalendar` wired: without it the read is null and they are never sent.

It has a line for each kind that applies, in this order, in one message:
1. `bars-behind`, for the tickers that are `behind`;
2. `bars-terms-changed`, for the held tickers nothing explains (`explanationOf` null): "Price candles for X are not being stored: the provider's prices changed and neither a reported split nor the split calendar explains it. Decide on the Settings page (\"Needs your decision\").";
3. `bars-terms-explained`, for the held tickers that have an explanation: "Price candles for X wait for a split to be recorded or for the provider's candles to follow it. Nothing to do.";
4. `bars-no-candles`;
5. `bars-decisions`: "Waiting for your decision on the Settings page (\"Needs your decision\"): X (calendar), Y (calendar)." (the tickers of the open entry items, sorted, each once; a hold nothing explains is named by its own line, not here);
6. `bars-calendar-stale` ("The split calendar could not be read since {date}.", the New York date of the last read) or `bars-calendar-never` ("The split calendar has not been read yet.").

A ticker of the source `sim` (one only a simulation keeps) is named neither on the `bars-behind` line nor on the `bars-no-candles` line: the owner cannot take it off a list, and its candles are removed after 60 days unused. A ticker that is held is named every day while it lasts. What explains a hold and what the board's items are: `docs/agentic_dev/shared/split-decisions.md`.
- Code: `apps/server/src/wire/price-bars-notice.ts` (`notifyPriceBars`), `packages/telegram/src/i18n-price-bars.ts` (`PRICE_BARS_CATALOG`), `apps/server/src/domain/split-calendar-read.ts` (`calendarRead`)
- Tests: `apps/server/test/price-bars-notice.test.ts`, `apps/server/test/price-bars-notice-decisions.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` (The owner's list, and what the owner sees)

## The notice's day is kept only when a copy was recorded
The day is kept in the setting `barNoticeDay` only when the broadcast recorded at least one copy (so a message that reached nobody is tried again by the next run), and when the settings cannot be read nothing is sent, so that the provider failing for a day never gives 34 messages. `notifyPriceBars` never throws.
- Code: `apps/server/src/wire/price-bars-notice.ts` (`notifyPriceBars`, `BAR_NOTICE_DAY`)
- Tests: `apps/server/test/price-bars-notice.test.ts`

## barState: a ticker's state
`barState(row, lastFinishedDay, outcome, collected)` has six states, tested in this order, the first that holds:
1. `not-collected`: the caller says the job does not collect the ticker now (the notice judges only the tickers of the run's outcomes, so it never sees one);
2. `terms-changed`: the ticker is held (`status().held`);
3. `no-candles`: no 30-minute candle at all and the newest run has any outcome for the ticker, `stored` included (a symbol the provider answers with no US session windows, or knows and has no candle in the range, has none and is reported);
4. `backfilling`: no candle at all and no outcome known, as after a restart of the server (a backfill mark may stand for a backfill that stored nothing, so the mark is not read);
5. `behind`: it has 30-minute candles and the newest one's `trade_date` is before the last finished trading day, `prevTradingDay(today)`, whatever its backfill mark;
6. `backfilling`: its 30-minute backfill is not marked;
7. otherwise `ok`.

A ticker that is `backfilling` or `not-collected` does not count for the notice.
- Code: `apps/server/src/wire/price-bars-notice.ts` (`barState`, `BarState`)
- Tests: `apps/server/test/price-bars-state.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-candle-holds-design.md` (Why a ticker is behind or has no candle)

## barWhy: why a ticker is behind or has no candles
`barWhy(state, outcome)` gives the reason of a ticker that is `behind` or has `no-candles`, from the newest run's outcome for it: `no-data` is `unknown-symbol`, `failed` is `request-failed`, `stored` is `nothing-new` (the provider answered and had nothing to store: also a symbol it knows with no candle in the range, an answer with a result and no rows) and `gap`, `split-pending`, `splits-changed` and `terms-changed` are `catching-up` (the app waits for a wider fetch or a split record and goes on by itself). It is null for any other state, with no outcome known and for an outcome it does not list.
- Code: `apps/server/src/wire/price-bars-notice.ts` (`barWhy`, `BarWhy`)
- Tests: `apps/server/test/price-bars-state.test.ts`, `apps/server/test/http-price-bars-norows.test.ts`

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
        ok --> held: the calendar's factor or the line of 1.4 (terms-changed)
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
The diagram simplifies the edges of the state; [`barState`](#barstate-a-tickers-state) is authoritative. Two moves it leaves out: after "Start again" the route reads `no-candles` (no candle left, while the last run's outcome for the ticker is in memory) until a run stores candles; and a ticker that a `5d` store left with candles but no 30-minute backfill mark (a run before 08:00, or no backfill place left that run) reads `backfilling`, unless it is `behind`, until the backfill is marked.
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
The message (`tellBarRemoval` in `apps/server/src/wire/bar-removal-notice.ts`, text `bars-removal`, kind `price-bars-removal` through `broadcastNotice`: the allowed chats and the notices feed; English and Korean) is one a check for the tickers told that day, sorted, joined by a comma (one message per removal day; the day is today + 7 in practice): "The price candles of these unused tickers will be removed on {date}, 7 days from now: {tickers}. To keep a ticker's candles, start a run on it, add it to the list on the Settings page, or run a simulation on it." with `{date}` the later of the last use + 60 days and today + 7 days. `removal_told_on` is written only when the broadcast recorded a copy, so that a message that reached nobody is tried again by the next check, and a second check the same day tells nothing.
- Code: `apps/server/src/wire/bar-removal-notice.ts` (`tellBarRemoval`), `apps/server/src/pipeline/bar-removal.ts` (`runBarRemoval`)
- Tests: `apps/server/test/bar-removal.test.ts`

## A removal
A removal is `priceBarRepo.remove` (both sizes' candles and the row, no message, one `[price-bars] removed {ticker}: unused since {lastUse}` log line, written only when `remove` answers true). Before it the check reads what is in use again (a ticker in use now is stamped instead and kept; a read that throws is logged and skips that removal until the next check) and passes `remove` the row's three use dates, so that a `useForSim` between the status read and the delete keeps the candles and the row ([`remove`](candles-store.md#remove-deletes-an-unused-tickers-candles-and-row)). Stored daily prices (`price_history`), recorded splits and calendar entries are never removed, nor is a ticker in use. A simulation or a collect of the ticker (`useForSim`) writes `sim_used_on` and clears the telling, so that the 60 days start again.
- Code: `apps/server/src/pipeline/bar-removal.ts` (`runBarRemoval`), `apps/server/src/db/repos-price-bars.ts` (`remove`, `useForSim`)
- Tests: `apps/server/test/bar-removal.test.ts`, `apps/server/test/db-price-bars-use.test.ts`

## Removed or legacy
- Rows stored before the use dates (migration `0034`) had none: the first check after the deploy stamped them `used_on`, so each got 60 days from then.

## Known limits
- A run that was taken over and resumes finishes its current ticker, and a failing run list drops a strategy's tickers from a run quietly: `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`.
- `no-candles` and `why` follow the newest run's outcome in memory, so they are lost on a restart until a run serves the ticker: `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`.
- A removal loses what the provider no longer serves, is silent, and a telling counts once its notices-feed row is written even when every Telegram send failed; the check replays every IB run's summary once a day: `docs/superpowers/followups/2026-12-02-ib-sim-candles-followups.md`.
