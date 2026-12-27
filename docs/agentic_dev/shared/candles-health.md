# Shared: Candle health: stored outcomes, states and the daily notice
Scope: what the job stores of each ticker's last run (the outcome and the streak of failed runs), a ticker's state and reason, a failing run list and the labels of the ticker list, and the daily candle notice.
Read with: [candles-job.md](candles-job.md), [candles-ui.md](candles-ui.md), [candles-store.md](candles-store.md).
Main code: `apps/server/src/wire/price-bars-notice.ts`, `apps/server/src/pipeline/bar-ticker-list.ts`

## The stored outcome and the streak
After each ticker of a run (a throw counts `failed`), `runPriceBars` calls `priceBarRepo.tickers.recordOutcome(ticker, outcome)` in a try of its own, only while the run is still current: a run that was taken over while the ticker hung records nothing when it resumes, so the new run's streak is not counted twice. A write that throws is logged (`[price-bars] outcome not stored:`, the ticker, the error) and changes no count of the run. The repository keeps the 30-minute outcome (`last_outcome`), its time and `fail_streak`: one more for `failed` and `no-data`, back to 0 for any other outcome ([the columns](candles-store.md#the-price_bar_tickers-table)). `status()` returns them as `lastOutcome`, `lastOutcomeAt` and `failStreak`, so the status route reads the outcome from the store and a restart of the server loses nothing; `lastPriceBarsResult` ([the memory](candles-job.md#the-counts-and-lastpricebarsresult)) is read by tests only. The daily notice still judges only the tickers of the run that calls it, from that run's `result.outcomes`, which is the value the run has just stored.
- Code: `apps/server/src/pipeline/price-bars.ts` (`runPriceBars`, `storeOutcome`), `apps/server/src/db/repos-price-bars.ts` (`recordOutcome`, `status`)
- Tests: `apps/server/test/price-bars-job-outcome.test.ts`, `apps/server/test/db-price-bars-outcome.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 1)

## The daily candle notice
`notifyPriceBars` (`apps/server/src/wire/price-bars-notice.ts`; texts in `packages/telegram/src/i18n-price-bars.ts`) is one message a New York day, after a run that got as far as the tickers, through `broadcastNotice` (kind `price-bars`: the allowed chats and the notices feed). It judges only the tickers of that run's outcomes, and is sent when one of them is `behind`, `failing`, `terms-changed` or `no-candles`, when one has been released from a hold and not yet told, when a decision of the split calendar about an entry is open (a `not-seen` or `ratios-differ` item of the board; only with `DayDeps.splitCalendar` wired), when the calendar is stale (`calendarRead`: last read more than two days ago, or never) or when [the calendar is refused](split-calendar-refusal.md#the-daily-lines) (a stored state). The stale, never-read and refusal lines, like the decision line, need `DayDeps.splitCalendar` wired: without it the read is null and they are never sent.

It has a line for each kind that applies, in this order, in one message:
1. `bars-behind`, for the tickers that are `behind`;
2. `bars-failing`, for the tickers that are `failing`: "Fetching price candles keeps failing for X (four runs or more in a row). The stored candles are kept and the app tries again every 30 minutes; the Settings page shows why.";
3. `bars-terms-changed`, for the held tickers nothing explains (`explanationOf` null): "Price candles for X are not being stored: the provider's prices changed and neither a reported split nor the split calendar explains it. Decide on the Settings page (\"Needs your decision\").";
4. `bars-terms-explained`, for the held tickers that have an explanation: "Price candles for X wait for a split to be recorded or for the provider's candles to follow it. Nothing to do.";
5. `bars-no-candles`: "No price candles have been fetched yet for X. The Settings page shows why; the app tries again every 30 minutes." (worded neutrally: the Settings row gives the reason, which may be an unknown symbol, failing requests or a catch-up);
6. `bars-decisions`: "Waiting for your decision on the Settings page (\"Needs your decision\"): X (calendar), Y (calendar)." (the tickers of the open entry items, sorted, each once; a hold nothing explains is named by its own line, not here);
7. `bars-released`: "Price candles are stored again for X: the provider's prices agree with the stored candles." ([the release line](#the-release-line-names-a-recovered-ticker-once));
8. While a refusal state exists, `bars-calendar-refused` ("The split calendar is refused since {date}: its list lacks {missing} of the {listed} upcoming splits it listed before. ...") or, after the owner chose Keep, `bars-calendar-kept`; they replace the next line, as the refusal is why the read is old. Otherwise `bars-calendar-stale` ("The split calendar could not be read since {date}.", the New York date of the last read) or `bars-calendar-never` ("The split calendar has not been read yet.").

A ticker of the source `sim` (one only a simulation keeps) is named on none of the `bars-behind`, `bars-failing` and `bars-no-candles` lines: the owner cannot take it off a list, and its candles are removed after 60 days unused. A ticker that is held is named every day while it lasts. What explains a hold and what the board's items are: `docs/agentic_dev/shared/split-decisions.md`.
- Code: `apps/server/src/wire/price-bars-notice.ts` (`notifyPriceBars`), `packages/telegram/src/i18n-price-bars.ts` (`PRICE_BARS_CATALOG`), `apps/server/src/domain/split-calendar-read.ts` (`calendarRead`)
- Tests: `apps/server/test/price-bars-notice.test.ts`, `apps/server/test/price-bars-notice-decisions.test.ts`, `apps/server/test/price-bars-notice-health.test.ts`, `apps/server/test/price-bars-notice-refusal.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` (The owner's list, and what the owner sees), `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decisions 2, 5 and 12)

## The release line names a recovered ticker once
A ticker of the run that is not held and whose `released_at` is set (the collector released its hold: [the columns](candles-store.md#the-price_bar_tickers-table)) is named on the `bars-released` line, tickers sorted, whatever its source (a `sim` ticker too: a recovery is never a list the owner should prune), and alone it makes the notice worth sending. `notifyPriceBars` remembers each named ticker with the stamp it read (`status().releasedAt`). Only after the broadcast recorded a copy and `barNoticeDay` is set does it call `tickers.clearReleased(ticker, stamp)` for each, which clears the stamp only while it still equals the one read, so a ticker held and released again in between keeps its new stamp and is told again. A clear that throws is logged (`[price-bars] notice failed:`) and the others go on. A message that recorded no copy (every insert failed) clears nothing, so the next run names the release again ([a known limit](#known-limits)); with no allowed chat the web-only copy counts as recorded.
- Code: `apps/server/src/wire/price-bars-notice.ts` (`notifyPriceBars`), `apps/server/src/db/repos-price-bars.ts` (`clearReleased`)
- Tests: `apps/server/test/price-bars-notice-health.test.ts`, `apps/server/test/db-price-bars-release.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 6)

## The notice's day is kept only when a copy was recorded
The day is kept in the setting `barNoticeDay` only when the broadcast recorded at least one copy (so a message of which no copy was recorded is tried again (a copy recorded but not sent is not) by the next run), and when the settings cannot be read nothing is sent, so that the provider failing for a day never gives 34 messages. `notifyPriceBars` never throws.
- Code: `apps/server/src/wire/price-bars-notice.ts` (`notifyPriceBars`, `BAR_NOTICE_DAY`)
- Tests: `apps/server/test/price-bars-notice.test.ts`

## barState: a ticker's state
`barState(row, lastFinishedDay, outcome, collected)` has seven states, tested in this order, the first that holds:
1. `not-collected`: the caller says the job does not collect the ticker now (the notice judges only the tickers of the run's outcomes, so it never sees one);
2. `terms-changed`: the ticker is held (`status().held`);
3. `no-candles`: no 30-minute candle at all and the ticker has an outcome (the stored `lastOutcome`; the notice's run outcome), `stored` included (a symbol the provider answers with no US session windows, or knows and has no candle in the range, has none and is reported);
4. `backfilling`: no candle at all and no outcome known (no run has served the ticker yet: a backfill mark may stand for a backfill that stored nothing, so the mark is not read);
5. `behind`: it has 30-minute candles and the newest one's `trade_date` is before the last finished trading day, `prevTradingDay(today)`, whatever its backfill mark;
6. `failing`: it has candles that are not behind and `row.failStreak` is `FAILING_AFTER_RUNS` (4) or more: its last four runs in a row ended `failed` or `no-data` (a row without `failStreak` reads 0);
7. `backfilling`: its 30-minute backfill is not marked;
8. otherwise `ok`.

`backfilling` is tested twice, so the list has eight steps for seven states. `not-collected`, `terms-changed` and `behind` win over `failing`, and a ticker with a streak and no candle is `no-candles`. A ticker that is `backfilling` or `not-collected` does not count for the notice; a `failing` one is named on [`bars-failing`](#the-daily-candle-notice).
- Code: `apps/server/src/wire/price-bars-notice.ts` (`barState`, `BarState`, `FAILING_AFTER_RUNS`)
- Tests: `apps/server/test/price-bars-state.test.ts`, `apps/server/test/price-bars-state-failing.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-candle-holds-design.md` (Why a ticker is behind or has no candle), `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 2)

## barWhy: why a ticker is behind or has no candles
`barWhy(state, outcome)` gives the reason of a ticker that is `behind`, `failing` or has `no-candles`, from the ticker's last outcome: `no-data` is `unknown-symbol`, `failed` is `request-failed`, `stored` is `nothing-new` (the provider answered and had nothing to store: also a symbol it knows with no candle in the range, an answer with a result and no rows) and `gap`, `split-pending`, `splits-changed` and `terms-changed` are `catching-up` (the app waits for a wider fetch or a split record and goes on by itself). It is null for any other state, with no outcome known and for an outcome it does not list.
- Code: `apps/server/src/wire/price-bars-notice.ts` (`barWhy`, `BarWhy`)
- Tests: `apps/server/test/price-bars-state.test.ts`, `apps/server/test/price-bars-state-failing.test.ts`, `apps/server/test/http-price-bars-norows.test.ts`

## A failing run list and the labels
`tickerList(deps, ownerTickers, simTickers, label)` ([the list](candles-job.md#tickerlist-and-its-six-callers-and-the-questions-examples)) answers `{ tickers, runsFailed }`: `runsFailed` is true when any of the three run lists threw (`coveredTickers` and `liveTickers` take an `onFailed` callback for it). The run list's own line stays `${label}: run list failed:` (the strategy, the error); the owner and sim lists log `${label}: owner list failed:` and `${label}: sim list failed:`. Each caller has its own label: the job `price bars`, the status route `price-bars status`, the board route `split-calendar route`, `notifySplitCalendar` `split-calendar notice`, `boardOf` `split decisions`, the sweep `split sweep` and the split calendar's refusal question `split-calendar refusal`.

Only the job and the status route do something with `runsFailed`: `withStoredRuns(list, stored, label)` appends the tickers the repository stores with the source `run` (`tickers.withSource('run')`) that the list lacks, after the list, with the source `run`, so a strategy whose list could not be read keeps its tickers served by the job and `collected` on the status route instead of dropping out for a run or a request. With every run list readable it returns the tickers as they are and reads nothing. A `stored` that throws is logged once (`${label}: stored run tickers could not be read:`) and the list is used as it is; the job never throws for it.
- Code: `apps/server/src/pipeline/bar-ticker-list.ts` (`tickerList`, `withStoredRuns`, `TickerList`), `apps/server/src/pipeline/close-tickers.ts` (`coveredTickers`), `apps/server/src/pipeline/close-catchup.ts` (`liveTickers`)
- Tests: `apps/server/test/price-bars-job-runs-failed.test.ts`, `apps/server/test/price-bars-job-sim.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 3)

## Known limits
- While a run list cannot be read, `withStoredRuns` serves every stored row of source `run`, so a closed run's ticker is fetched and reads `collected` until the removal check deletes its row (`docs/superpowers/specs/2026-12-10-candle-health-design.md`, decision 3); [followups](../../superpowers/followups/2026-12-10-candle-health-followups.md#known-limits).
- When every notification insert fails but the Telegram send succeeds, `barNoticeDay` stays unset and each 30-minute run of that day sends the message again, the release line included: the long-standing `barNoticeDay` rule (`docs/superpowers/specs/2026-12-10-candle-health-design.md`, decision 6); [followups](../../superpowers/followups/2026-12-10-candle-health-followups.md#known-limits).
