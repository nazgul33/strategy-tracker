# Candles for sims (IB sim, stage 1): followups

Spec: `docs/superpowers/specs/2026-12-02-ib-sim-design.md`. Plan: `docs/superpowers/plans/2026-12-02-ib-sim-candles.md`.

Stage 1 of the Infinite Buying simulator is built: a third candle source `sim`, the ready and collect routes, the daily check that removes candles nobody used for 60 days, the Settings table's two additions and the smoke step `scripts/e2e-bar-use.ts`. Stage 2 (the simulator itself) is not built, so nothing in the web app calls the two routes yet.

## Deploy notes

- Migration `0034_price_bar_use.sql` is applied at server start. It widens `price_bar_tickers.source` to `run`, `owner`, `sim` and adds three nullable dates (`sim_used_on`, `used_on`, `removal_told_on`); every existing row keeps them null. No setting or environment variable is new.
- The first run of the daily check after the deploy (a cron at 09:45 New York, every day) stamps `used_on` = that day on every stored ticker that is not in use, so no ticker is told before 53 days and none is removed before 60 days after the deploy. Before this stage candles were never removed: from now on the candles of a ticker no run, list or simulation uses are, after the message. Tickers in use (a live run, the owner's list, an IB run with days to settle or waiting rows) are stamped every day.
- The check logs one line a day (`bar removal: N in use, N told, N removed`) and one `[price-bars] removed <ticker>: unused since <day>` line for each removal. The message (kind `price-bars-removal`) goes to the allowed chats and the notices feed.
- Until stage 2 is built, a `sim` row appears only when something calls `POST /api/price-bars/:ticker/collect` by hand. The Settings table names such a row "Simulation".
- The collect route is not held to 08:00 New York as the job's backfills are, and it waits only for a running pass of the 04:30 job. A new ticker's two steps took at most 1.3 s against the real provider (see "Measured"), far under the HTTP server's 255-second idle limit.

## Where the build departs from the design

- The daily check runs at 09:45 New York (the design left the time to the builder): clear of the candle runs at minutes 3 and 33, the calendar reads at :15 and the jobs on the hour and at :30.
- Reading what is in use loads the IB runs list (`loadIbSummaries`, for `pendingCount` and `waitingCount`). Like the web's runs list, it may open a run's next cycle under that run's lock.
- A stored `barTickers` that is not a list makes the check fail for the day (nothing stamped, told or removed), where the design says "cannot be read": an unusable list is treated as an unread one, not as none, because none would make every listed ticker look idle.
- `removeOn` (the day shown in the status route and the Settings table) of a told row with no last use at all is the day of the telling + 7 (the design does not cover it; the job stamps a row before it can be told).
- A new row that a collect leaves behind after `failed` or `terms-changed` stays as a `sim` row with no candle; only `no-data` (an unknown symbol) removes it. It is collected for 60 days like any sim ticker, then removed by the daily check.
- `priceBarRepo.remove(ticker, expect?)` takes the three use dates the daily check read and deletes nothing when the row's dates differ now, and the check reads what is in use again before a removal. A collect that finds its row gone after `stored` (the check removed it while the candles were fetched, so they may be gone too) makes the row again, writes no mark and answers 502 `try-again`, where the plan's Review Focus said "makes the row again and marks it": a mark would say `ready` for candles that are not there, and the fresh mark would keep the job on `5d`, so it would never heal. The next collect fetches again and marks.
- `simBarTickers` asks for the tickers whose `sim_used_on` is on or after today less 59 days, which is the design's "less than 60 days before today".
- The smoke departs from the brief's wording in three places, each said in its header: the unknown symbol is ZZZY (the earlier step keeps ZZZX's row, so "no row is left" could not be told from it); the story's other tickers are put on the owner's list around each check so that SIMA alone is idle (the earlier steps' rows are in no run or list, and would be told and removed too); the fake provider has 200 trading days instead of 130 (the removal check needs the clock 113 calendar days after the first collect). What the fake answers for the days the earlier steps use is unchanged, and no existing assertion changed.

## Known limits

- Removing a ticker's candles loses what the provider no longer serves: its 30-minute candles older than about 60 trading days (the 1-hour ones go back about three years). A later collect fetches only what the provider still holds.
- A removal is silent: the telling is the only message. A telling counts once its row in the notices feed is written, even when every Telegram send failed (`wire/broadcast.ts`); it is tried again the next day only when no copy at all was recorded, and the ticker is never removed while no copy is recorded.
- The ready route's rule "marked today" reads the mark's time from the database clock, which the smoke's story clock cannot move; the smoke's `ready` answers rest on the newest-candle rule, and the other branch is covered by `bar-ready.test.ts`.
- The check loads every IB run's summary once a day, which replays each run's books.
- A collect on a held ticker answers 409 `ticker-held`: the owner starts it again from the Settings page first.

## What is left open

- `dropIfEmpty`'s candle probe is a plain read, so a `store` that runs at the same moment on a ticker with no recorded split can leave candles with no row. A locking read on the probe would not close it: the store would wait on the lock that probe takes on the ticker's candles and insert after the row is gone. A `store` that commits after a deleter leaves candles with no row, and that state heals by itself: the job's next run `ensure`s the row, and the collect route makes it again.
- `useForSim` is an `INSERT IGNORE` and then an `UPDATE`: the update is outside the deadlock retry, and the retry for a row that vanishes between the two has no test. `INSERT IGNORE` also swallows an error that is not a duplicate key (tickers are normalised and at most 16 characters, so nothing is truncated today).
- The daily check reads what is in use again before each removal and `remove` deletes only while the row's three use dates are the ones the check read, so a simulation (`useForSim`) or a run that starts after the first read does not lose its candles. What is left is a run or a list entry added in the milliseconds between that second read and the delete: its candles go, and a new backfill heals it.
- The ready route has no error handling of its own: a throwing `status()` is a bare 500.
- `apps/server/src/domain/repo-types.ts` is a little over 300 lines; the price-bar types could move to a file of their own.
- `scripts/measure-bar-backfill.ts` skips the recording of reported splits (a fresh database has none to record), and reads `today` after the fetch.
- Small test gaps: `price-bars-job-sim.test.ts` has two `useForSim` calls that do nothing in its list test.
- Fixed after the merge: `apps/server/test/db-ib-sent.test.ts` named its runs from the clock's millisecond alone, so two runs made in one millisecond collided now and then; it adds a counter.
- For the plan of stage 2, to decide before the web calls the collect route:
  - Decided after the merge (the owner, 2026-12-02) and built: a ticker of the source `sim` is named neither on the `bars-behind` line nor on the `bars-no-candles` line of the daily candle message (`notifyPriceBars`). Still to decide: what a collect that stored nothing should answer (today 200 with count 0, and `ready` then says done).
  - The collect route passes no `onGained` to the collector: when it fills a hole of a past day for a ticker with an active Infinite Buying run, the job's next run finds those candles stored and the "orders sent again" step does not fire for them.
  - Decided after the merge (the owner, 2026-12-02) and built: the removal message is one message a check listing the tickers, "The price candles of these unused tickers will be removed on {date}, 7 days from now: {tickers}. To keep a ticker's candles, start a run on it, add it to the list on the Settings page, or run a simulation on it." The last of the three ways needs stage 2.
  - "Will be removed on {date}" stays in the Settings table after the owner puts a told ticker on the list, until the next 09:45 check clears the telling.
  - `GET .../ready` and `POST .../collect` read `status()`, which aggregates every candle of every ticker; `tickers.get` has the marks and the hold. Fine today; the popup of stage 2 calls these per step.

## Measured

Date: 2026-12-02. Machine: a developer machine against the real price provider, MariaDB 11 in Docker with its data directory in memory, so a disk-backed production store will be slower. Script: `scripts/measure-bar-backfill.ts` (each run is a fresh scratch database, shared by its two steps; fetch is `fetchIntradayBars`, store is `priceBarRepo.store`, both in the collector's own order).

| Run | Ticker | Size | Range | Candles | Fetch ms | Store ms |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | SOXL | 30m | 60d | 1818 | 207 | 26 |
| 1 | SOXL | 1h | 730d | 12126 | 677 | 134 |
| 2 | SOXL | 30m | 60d | 1818 | 182 | 27 |
| 2 | SOXL | 1h | 730d | 12126 | 883 | 141 |
| 3 | SOXL | 30m | 60d | 1818 | 143 | 35 |
| 3 | SOXL | 1h | 730d | 12126 | 249 | 149 |
| 4 | TQQQ | 30m | 60d | 1810 | 246 | 30 |
| 4 | TQQQ | 1h | 730d | 12091 | 1116 | 145 |

The largest fetch + store of any step was 1261 ms (TQQQ, 1h, 730d: 1116 ms fetch, 145 ms store), far under the 60-second line, so the 730d step does not need splitting.
