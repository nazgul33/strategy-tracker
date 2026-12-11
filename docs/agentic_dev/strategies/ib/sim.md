# IB: Simulator
Scope: the Infinite Buying simulator (stage 2 of the IB sim design): the day-by-day computation on the real run's own functions, its figures, the `ib_sim_` tables, the routes under `/api/ib/sims`, and the pages `#/ib/sim` and `#/ib/sim/<id>` with the popup that gets a ticker ready.
Read with: [IB: Cycle view](cycle-view.md) (the cycle and day tables the result page shares, and `filledOf`), [IB: Assumed fills](assumed.md) (the judgement a sim day uses), [IB: Engine](engine.md) (the replay and the books walk), [IB: Reverse settings](reverse.md) (the sim's reverse values), [Shared: candle routes](../../shared/candles-ui.md) and [Shared: candle job](../../shared/candles-job.md) (getting a ticker's candles ready, and their removal).
Main code: `apps/server/src/sim/ib-sim*.ts`, `apps/server/src/db/repos-ib-sim.ts`, `apps/server/src/db/schema-ib-sim.ts`, `apps/server/src/http/routes/ib-sim.ts`, `apps/web/src/pages/IbSim.tsx`, `apps/web/src/pages/IbSimRun.tsx`, `apps/web/src/components/ib/sim/`

## A run computed as if "Filled as assumed" were pressed every evening
The simulator (`apps/server/src/sim/ib-sim*.ts`) computes an IB run day by day on the real run's own functions as if "Filled as assumed" were pressed every evening. It takes no run lock, reads and writes no table of a real run and sends no message. Getting a ticker's candles ready for it (the ready and collect routes, the `sim` source, the removal of unused candles) is stage 1: [the routes a simulation uses](../../shared/candles-ui.md#the-routes-a-simulation-uses) and [the daily removal check](../../shared/candles-job.md#the-daily-removal-check); the result page's cycle table is stage 3's shared table ([cycle view](cycle-view.md#the-shared-cycle-and-day-tables)).
- Code: `apps/server/src/sim/ib-sim.ts` (`simulateIb`)
- Spec: `docs/superpowers/specs/2026-12-02-ib-sim-design.md` (Stage 2: the sim)

## simulateIb and the first day
`simulateIb(input, { daily, candles })` (`apps/server/src/sim/ib-sim.ts`) is pure: `daily` are the daily bars ascending with the 20-day lead, `candles` the stored candles of both sizes. It starts on the first trading day on or after `from` that has a daily bar, and throws `DomainError('not-enough-bars')` when no daily bar is dated in the range. It walks the trading days through `to`, each day from `apps/server/src/sim/ib-sim-day.ts`. It answers `firstDay`, `lastDay`, the day records, the cycles, the fills and `stop` (null, or `stop = { reason: 'no-funds', on }`).
- Code: `apps/server/src/sim/ib-sim.ts` (`simulateIb`), `apps/server/src/sim/ib-sim-types.ts` (`IbSimInput`, `IbSimPrices`, `IbSimResult`)
- Tests: `apps/server/test/ib-sim.test.ts`

## The parts a sim day stands on
Each day runs on an in-memory `IbParts` that `partsOf` (`apps/server/src/sim/ib-sim-parts.ts`) builds as `loadIbParts` does: a run row made from the settings (id 0, name `sim`, status active, `assumeFrom` its first day); the cycles; the fills booked so far; the day's one sent row and its candles (when it is judged); no correction, hold, recorded split or settled mark (the parts carry only the day's own sent row: `cycleOn` passes none and `simDay` passes only that day's, so no earlier day is an assumed day). The closes are those from 20 calendar days before the first cycle's start, as `loadIbParts` loads them for a real run. The morning of a day (`before`) holds the closes before it with the day as the order day; its evening (`on`) holds its close too with the next trading day as the order day. The first cycle opens on the first day with the settings' pool, splits, volatility, fee rate, no surplus and the settings' reverse values ([the simulator takes both values](reverse.md#the-simulator-takes-both-values)).
- Code: `apps/server/src/sim/ib-sim-parts.ts` (`partsOf`, `simRunRow`, `firstCycleRow`, `CLOSES_LEAD_DAYS`), `apps/server/src/domain/ib/load.ts` (`loadIbParts`)
- Tests: `apps/server/test/ib-sim.test.ts`

## A day, in this order
1. **The cycle** (`cycleOn`): `ibReplay` over `sliceOf` to the day; while the latest cycle has ended, `nextCycleAt` (the one composition `ensureCycle` uses too) opens the next one and the replay runs again. `no-funds` (the reserve cannot fund a cycle) stops the sim before the day, with `stop = { reason: 'no-funds', on }`. At most 50 cycles may open on one day, and a `waiting` answer throws: both are bugs and not stop reasons, since every day is settled.
2. **The reference price** of the day's candles (next section).
3. **The plan**: `planView` with that reference, no assumed split or day, no expected split, no split block or mismatch, nothing waiting; the day's log row (`logRow`, kind `morning`) is stamped with the moment the orders exist.
4. **The judgement**, only for a plan that is not blocked: the day's one sent row, then `assumption` over the day's close and candles (`judgeDay` for the take-profit, `ibAssumeDay` for the rest, the day's candles as `DayBar`s), the next trading day being the order day. The candles pass the same check as a real run's (`candlesAgree`, [the guard](assumed.md#candles-that-disagree-with-the-stored-prices-are-not-used)): a day whose candles disagree with its close is judged without them and logs the same line.
5. **The settle**: the day's fills pushed onto the books by `assumedFillsOf` (the real settle's own booking: kind, price, place and order of the rows, source `assumed`); a day the assumption flags books nothing.
6. **The record**: the light columns the lists show (mode, reverse day, T, reference price and its source, candle size, close, `filled` by `filledOf`, shares, average, cash, flag), `stateJson`, `ordersJson`, `explainJson`, the day's assumed rows and their explanation (`assumedDayViews`, `assumedExplain`, which a real run shows the next morning and the sim on the day itself; the stored day leaves out `book`, as a log row does; when nothing was judged, `assumedJson` is null and `assumedExplainJson` is `'[]'`) and the books at the end of the day (`bookedSliceOf` and `ibBooks`: the next morning's; the average is null with no shares).

The last cycle is left open at `to`, valued at the last close: nothing is sold at the end.
- Code: `apps/server/src/sim/ib-sim-day.ts` (`cycleOn`, `simDay`, `MAX_ROUNDS`), `apps/server/src/domain/ib/cycles.ts` (`nextCycleAt`, `ensureCycle`), `apps/server/src/domain/ib/view.ts` (`planView`), `apps/server/src/domain/ib/day-log.ts` (`logRow`), `apps/server/src/domain/ib/cycle-end.ts` (`assumedFillsOf`), `apps/server/src/domain/ib/settle.ts` (`assumedFillsOf`, re-exported), `apps/server/src/domain/ib/assumed-views.ts` (`assumedDayViews`, `assumedExplain`), `apps/server/src/domain/ib/day-filled.ts` (`filledOf`)
- Tests: `apps/server/test/ib-sim.test.ts`, `apps/server/test/ib-sim-cycle.test.ts`
- Spec: `docs/superpowers/specs/2026-12-09-ib-safe-candles-design.md` (decisions 1 to 3, 13)

## The reference price and the moment the orders exist
A day has its 30-minute candles when it has any, else its 1-hour candles, else none (`candleDays`; the day's `candles` column says `30m`, `1h` or `none`).
- A 30-minute day's reference is the close of its 04:00 `pre` candle, read by `candleClose` as `storeReference` reads it, and its orders exist from 04:30 New York (so its 04:00 candle is nobody's for the take-profit, as in a real run).
- A 1-hour day's reference is the open of its 04:00 `pre` candle, above 0, stored as `premarket` so that the engine and the logged plan stay a real run's, and its orders exist from 04:00 (so the whole 04:00 candle belongs to the day's orders).
- With neither, no reference is stored: the plan is provisional on the last close, as a real run's is (`provisional-close`, `provisional: true` in the logged state, no `ref-fallback` warning), with orders from 04:30 (04:00 on a 1-hour day, `sentMoment`). The light column `refSource` stays `last-close`, so that the result page's words do not change.
- Code: `apps/server/src/sim/ib-sim-prices.ts` (`candleDays`, `simReferencePrice`, `sentMoment`, `nyInstant`, `dayBarsOf`), `apps/server/src/domain/ib/reference-price.ts` (`candleClose`)
- Tests: `apps/server/test/ib-sim-prices.test.ts`, `apps/server/test/ib-sim.test.ts`

## A day with no daily bar, a flagged day
A trading day with sent orders and no daily bar is recorded with the flag `no-close` and books nothing, and the sim goes on (the next morning has no last close, so its plan is blocked with no orders; the day after trades again), where a real run would leave the day "not counted yet" and wait. A `misfit` flag books nothing either, where a real owner would book the day by hand.
- Code: `apps/server/src/sim/ib-sim-day.ts` (`simDay`)
- Tests: `apps/server/test/ib-sim.test.ts`

## Linear replay, and parity with a real run
`ibBooksStepper` ([the books walk](engine.md#the-books-walk-and-the-order-of-a-days-events)) keeps the replay linear, so that a 480-day cycle takes about 1.7 s where it took 61 s.

`apps/server/test/ib-sim-parity.test.ts` pins the rules: one price story (first and second half, reverse mode and back, an entry by the price trigger, a take-profit seen in a pre-market, a regular and an after-hours candle, a cycle end and the next cycle with compounding off and on, one day with no candle) is driven through a real run on the test fakes, settled by `settleAsAssumed` every evening, and through `simulateIb`; the fills, the books of every morning and the logged state and orders of every day must be equal. The story has a daily bar on every trading day, so a day with no daily bar and the 1-hour path (no real run has 1-hour days) are covered by unit tests only.
- Code: `packages/strategies/src/ib/books.ts` (`ibBooksStepper`, `ibBooks`)
- Tests: `apps/server/test/ib-sim-parity.test.ts`, `apps/server/test/ib-sim-scale.test.ts`, `packages/strategies/test/ib-books-stepper.test.ts`

## The figures
`simFigures` (`apps/server/src/sim/ib-sim-figures.ts`) works out:
- per cycle: its days, highest T (the days' `t` compared as thousandths; `'0'` for a cycle with no day), reverse days, fees, and result: an ended cycle's realized amount; the open one's cash plus its holding at the last close less its pool. A stopped sim's last cycle counts as ended, and so does a last cycle that sold out on `to` (its books hold no shares and have sold): its last day is its end and its realized amount its result. An ended cycle's end is its last day;
- for the sim: `endValueCents` (the last day's cash plus its cycle's surplus plus its shares at the newest close), `resultCents` (that less the starting pool), `cycles`, `cyclesEnded`, `days`, `deepestLossCents` and `deepestLossOn` (the lowest day value, each day valued at its own close and a day with no close skipped, less the starting pool; null when no day was under it), `reverseDays`, `feesCents` and `first30mDay` (the first day judged on 30-minute candles, null for none).
- Code: `apps/server/src/sim/ib-sim-figures.ts` (`simFigures`, `cycleRecord`)
- Tests: `apps/server/test/ib-sim-figures.test.ts`

## Storage: the ib_sim_ tables
`ib_sim_runs`, `ib_sim_cycles` and `ib_sim_days` are the Infinite Buying simulator's and share no row with a real run. A sim is stored whole in one transaction after it is computed (`ibSimRepo.insert` in `apps/server/src/db/repos-ib-sim.ts`: the sim, its cycles and its days, 100 days a statement; nothing is left when any of it fails). `ib_sim_runs` holds the ticker, the range, `first_day` and `last_day`, the settings as JSON beside `pool_cents`, the fee rate, the engine version, the figures and the stop reason (`no-funds`) with its day. `ib_sim_cycles` has one row per cycle with its figures (unique by sim and `seq`); `ib_sim_days` one row per day (unique by sim and trade date): the light columns, `filled_json`, and the heavy columns a day's detail reads (state and explanation as MEDIUMTEXT). A sim is never recomputed: it is read from those rows whatever becomes of the candles. `remove` deletes a sim's days, cycles and row in one transaction.
- Code: `apps/server/src/db/repos-ib-sim.ts` (`getIbSimRepos`, `DAY_CHUNK`), `apps/server/src/db/schema-ib-sim.ts` (`ibSimRuns`, `ibSimCycles`, `ibSimDays`), `apps/server/src/sim/ib-sim-types.ts` (`IbSimRepo`)
- Tests: `apps/server/test/db-ib-sim.test.ts`, `apps/server/test/migration-sql-ib-sim.test.ts`

## Routes: the body and the daily prices
The routes are in `apps/server/src/http/routes/ib-sim.ts`, mounted by `apps/server/src/http/routes/ib.ts`; every address needs the session. A sim route answers 404 `not-found`, where the older IB run routes say `not found`. Prices are decimal strings (`jsonBig`).

`POST /api/ib/sims/daily-prices` takes `{ ticker, from, to }`, reads the daily bars of the range, the 20-day lead included, through `HttpDeps.fetchDailyBars` (the bar cache, which stores them) and answers 200 `{ ok: true, count }`. It answers 400 `invalid <field>`, checked in this order: `ticker` for a ticker that is not one (`oneBarTicker`); `from` for a `from` that is not a real day or is before today less 730 calendar days; `to` for a `to` that is not a real day or is after the last finished trading day; `range` for `from` after `to` or a range with no trading day. 502 `market-data:<kind>` when the provider fails.
- Code: `apps/server/src/http/routes/ib-sim.ts` (`ibSimRouter`, `failed`, `STATUS_OF`), `apps/server/src/sim/ib-sim-run.ts` (`parseSimRange`, `readSimDaily`, `SIM_REACH_DAYS`, `SIM_LEAD_DAYS`), `apps/server/src/domain/bar-ready.ts` (`oneBarTicker`)
- Tests: `apps/server/test/http-ib-sims.test.ts`

## Routes: run a sim
`POST /api/ib/sims` runs one (`runIbSim` in `apps/server/src/sim/ib-sim-run.ts`) and answers 200 `{ id }`. In the order the code decides:
1. 400 as above, then `poolCents` (an int32) and the settings' own fields (`parseIbSettings` over `defaultIbSettings`, `invalid <field>`); the fee rate defaults to the default cost;
2. 409 `ticker-held`, then 409 `bars-not-ready` (`barReady`: a step needed), both before anything is written. The hold is checked first: a held ticker cannot be collected, so "not ready" would send the owner into a popup that fails;
3. the daily bars through the bar cache (502 `market-data:<kind>` when the provider fails), then 422 `not-enough-bars` when none is dated in the range;
4. `simBars` (`priceBarRepo.simBars(ticker, from, to)`: both sizes with the open, ascending start, a 30-minute candle before a 1-hour one of the same start, the filter on `bar_size IN ('30m','1h')` so that the index is used), the sim and its figures, its storing;
5. only then `tickers.useForSim(ticker, today)`; a failure to mark it is logged and the sim's answer stands.

So a stored sim restarts the ticker's 60 days of collection, and a sim that fails with 422 `not-enough-bars` or 502 writes nothing, `useForSim` included. The sim runs inside the request and blocks the server's other work for its duration.
- Code: `apps/server/src/sim/ib-sim-run.ts` (`runIbSim`, `parseIbSimBody`), `apps/server/src/domain/bar-ready.ts` (`barReady`), `apps/server/src/db/repos-price-bars.ts` (`simBars`)
- Tests: `apps/server/test/http-ib-sims.test.ts`, `apps/server/test/http-ib-sims-reverse.test.ts`

## Routes: read and delete
- `GET /api/ib/sims` lists newest first (`id`, `ticker`, `from`, `to`, `poolCents`, `resultCents`, `createdAt`).
- `GET /api/ib/sims/:id` answers the sim (its range, `firstDay`, `lastDay`, settings, fee rate, engine version, figures, `stopReason` and `stoppedOn`) with its cycles (ascending `seq`) and no day; 404 for an id that is not a whole number up to 2147483647 or has no sim.
- `GET /api/ib/sims/:id/cycles/:seq/days?offset=&limit=` answers `{ days, total }`, the light rows of a cycle's days ascending (no state, orders or explanation), `limit` 1 to 100 (default 10), `offset` from 0; 400 `invalid offset` or `invalid limit` (checked first), then 404 for a sim or a cycle that is not there.
- `GET /api/ib/sims/:id/days/:date` answers the light fields and the parsed `state`, `orders`, `explain`, `assumed` (null when nothing was judged) and `assumedExplain`; 404 for a date that is not a real day (before any read) or a day the sim has no row for.
- `DELETE /api/ib/sims/:id` answers 204, and 404 when there is no such sim.
- Code: `apps/server/src/http/routes/ib-sim.ts` (`ibSimRouter`, `idOf`), `apps/server/src/db/repos-ib-sim.ts` (`getIbSimRepos`)
- Tests: `apps/server/test/http-ib-sims-read.test.ts`, `apps/server/test/http-ib-sims.test.ts`

## The form page
`#/ib/sim` (`apps/web/src/pages/IbSim.tsx`) is the form and the stored sims. The form has the ticker (checked by the owner list's rule, `SIM_TICKER_RE`), the range (by default a year back to the last finished trading day; `simRangeError` applies the server's rules on New York's today: from 730 days back to the last finished trading day), the settings fields of a run's create form, shared as `IbSettingsFields`, and the fee rate. The list (#, ticker, range, pool, result, created) has a delete button on each sim that asks once.

Pressing "Run simulation" reads `ready` for the ticker: a held ticker is refused on the form; when both candle steps are done, the daily prices and the sim run behind the button's busy state, a failure is shown on the form and success opens the result page; otherwise the popup opens. "Run again with these settings" on a result page opens `#/ib/sim?again=<id>`: the form filled in from that sim (an `again` that is not a positive integer opens the plain form). `apps/web/src/routes.ts` parses `#/ib/sim` as `{ page: 'ibSim', again? }` ([the addresses](../../shared/web-shell.md#addresses)).
- Code: `apps/web/src/pages/IbSim.tsx` (`IbSimPage`), `apps/web/src/components/ib/sim/ibSimForm.ts` (`SIM_TICKER_RE`, `simRangeError`, `simDefaults`, `simToday`), `apps/web/src/components/ib/IbSettingsFields.tsx` (`IbSettingsFields`, `formStateOf`), `apps/web/src/routes.ts` (`ibSimRoute`)
- Tests: `apps/web/src/pages/IbSim.test.tsx`, `apps/web/src/pages/IbSimRuns.test.tsx`, `apps/web/src/pages/IbSimList.test.tsx`, `apps/web/src/components/ib/sim/ibSimForm.test.ts`

## The popup "Getting {ticker} ready"
`IbSimPrepare` runs four lines, one request each, in order: 30-minute candles (the collect route with `30m`, which fetches `60d`), 1-hour candles (`1h`, `730d`), daily prices (`POST /api/ib/sims/daily-prices`) and the simulation (`POST /api/ib/sims`, which then opens the result page). A step that is done already is shown as done ("already stored"), a candle step that ran shows the count stored, and a failed one shows its reason and "Try again", which resumes at that step (one run of the steps at a time). `ticker-held`, `unknown-symbol` and `no-candles` say their reason and offer only Close (`ibSimFailure`; a `market-data:` failure is worded as the provider not reached). A `ready` that says `held` starts no request at all: the popup's first line that would need one shows the `ticker-held` reason, with Close only.

The popup has Escape turned off (a stray key cannot cancel a long fetch). Cancel (Close once a line failed), the X and a click on the backdrop close it at once: no later step starts, the running request is not aborted, and the page reads its list again once it ends, so that a sim it stores shows.
- Code: `apps/web/src/components/ib/sim/IbSimPrepare.tsx` (`IbSimPrepare`, `initialLines`, `STEPS`), `apps/web/src/components/ib/sim/ibSimErrors.ts` (`ibSimFailure`, `NO_RETRY`)
- Tests: `apps/web/src/components/ib/sim/IbSimPrepare.test.tsx`

## The result page
`#/ib/sim/<id>` (`apps/web/src/pages/IbSimRun.tsx`; `apps/web/src/routes.ts` parses it as `{ page: 'ibSimRun', id }`) shows:
- the head line with the settings (`ib.sim.headLine`) and, from the settings, the reverse lines ([the simulator takes both values](reverse.md#the-simulator-takes-both-values));
- the figures: end value, result (money and percent of the pool), cycles with how many finished, deepest loss (percent and day, or "none"), days in reverse mode, fees;
- a note that the days before `first30mDay` are judged on 1-hour candles (`ib.sim.note1h`; left out when every day had 30-minute ones, and `ib.sim.noteNo30m` when no day had any);
- a line for a sim that stopped (`ib.sim.stoppedNoFunds`), and the link "Run again with these settings";
- the cycle table (`IbSimCycleTable`, the shared `IbCycleTable` with test ids `ibSim...`): the cycles oldest first, none open at first, the open one badged "open at the end" with "at the last close" after its result, no Sent column; a cycle opens into its days, [a page of `DAY_PAGE` at a time](cycle-view.md#the-shared-cycle-and-day-tables) (passed to the days route as `limit`), the Filled cell by `simFilledText`;
- a day opens into `IbSimDayDetail` (each date read once per table, a failed read asked again on retry): the state, shown by `IbLogState` as a run's day detail shows it, the orders by `IbAssumedDayTable` with an outcome each (a flagged or unjudged day shows the logged orders and the flag's text), the explanation by `IbExplain` (the plan's steps, then the assumed rows'), and the end-of-day books.

A 1-hour day whose reference is a stored 04:00 open is worded "04:00 open, 1-hour candle" (`simDayShown` turns the source into `premarket-1h`), and a 1-hour day that fell back to the last close stays "last close". A sim that is not there shows `ib.sim.notFound` with a link back to `#/ib/sim`.
- Code: `apps/web/src/pages/IbSimRun.tsx` (`IbSimRunPage`, `headLine`, `candleNote`), `apps/web/src/components/ib/sim/IbSimCycleTable.tsx` (`IbSimCycleTable`), `apps/web/src/components/ib/sim/IbSimDayDetail.tsx` (`IbSimDayDetail`), `apps/web/src/components/ib/sim/ibSimText.ts` (`simFilledText`, `simDayShown`)
- Tests: `apps/web/src/pages/IbSimRun.test.tsx`, `apps/web/src/components/ib/sim/IbSimCycleTable.test.tsx`, `apps/web/src/components/ib/sim/ibSimText.test.ts`

## The web files
`apps/web/src/components/ib/sim/` holds the simulator's result tables and the popup (`IbSimCycleTable`, `IbSimPrepare`, `ibSimForm` and `ibSimText` have colocated tests): `IbSimCycleTable` and `IbSimDayDetail` (the result page's cycle table and day detail), `IbSimPrepare` (the popup), `ibSimErrors` (a failed step or request, worded), `ibSimForm` (the form's checks and defaults) and `ibSimText` (a day's "what filled", the 1-hour reference, the percent). The client is `apps/web/src/api.ib.sim.ts` with its types in `apps/web/src/api.ib.sim.types.ts`; the pages are keyed by `again` and by id in `apps/web/src/App.tsx`.
- Code: `apps/web/src/api.ib.sim.ts` (`createIbSimApi`), `apps/web/src/App.tsx` (`IbSimPage`, `IbSimRunPage`)
- Tests: `apps/web/src/api.ib.sim.test.ts`

## Known limits
- A sim run on the very day a told ticker's removal comes due, at the 09:45 check, could have its candles removed between `barReady` and `simBars`: `docs/superpowers/followups/2026-12-04-ib-t-rework-followups.md`.
- The day detail of a day with no candle shows the provisional line, which promises Telegram messages and fits a simulation badly; left open: `docs/superpowers/followups/2026-12-05-ib-reference-price-followups.md`.
- About the last 60 trading days of a newly collected ticker have 30-minute candles, older days 1-hour ones: the same sim run later can give other figures, a stored sim does not change: `docs/superpowers/followups/2026-12-02-ib-sim-followups.md`.
- A sim across a split runs on adjusted prices and today's share counts (no recorded split is applied): `docs/superpowers/followups/2026-12-02-ib-sim-followups.md`.
- Fills are the assumed ones: a limit-on-close order fills in full at the close, a take-profit no stored price reached counts as not filled, nothing fills in part: `docs/superpowers/followups/2026-12-02-ib-sim-followups.md`.
