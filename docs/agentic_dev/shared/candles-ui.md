# Shared: Candle settings, status and collect routes
Scope: the owner's list of extra tickers (`barTickers`), the status and restart routes, the Settings page's field and candle table, and the ready and collect routes a simulation uses.
Read with: [candles-job.md](candles-job.md), [candles-store.md](candles-store.md), [candles-collect.md](candles-collect.md).
Main code: `apps/server/src/domain/bar-tickers.ts`, `apps/server/src/http/routes/price-bars.ts`, `apps/server/src/http/routes/price-bars-collect.ts`, `apps/server/src/domain/bar-ready.ts`, `apps/web/src/components/PriceBarsStatus.tsx`, `apps/web/src/components/PriceBarHold.tsx`

## The owner's list: barTickers
The owner's list of extra tickers is the setting `barTickers`, stored as the list joined by a comma: at most 20, each 1 to 10 ASCII characters of letters, digits, `.` and `-`, separated by commas, spaces or line breaks in any mix, upper-cased, a duplicate dropped keeping the first (`parseBarTickers` in `apps/server/src/domain/bar-tickers.ts`; a character outside ASCII is refused before upper-casing; an empty or all-separator string is an empty list). `PUT /api/settings` checks it before anything is written ([the route's checks](settings.md#put-apisettings)), `GET /api/settings` answers it as an array, and the job reads it on every run (`ownerBarTickers`), so a change applies without a restart; a stored value that is not a list is logged and counts as none. A ticker removed from the list stops being fetched; its candles stay.
- Code: `apps/server/src/domain/bar-tickers.ts` (`parseBarTickers`, `ownerBarTickers`), `apps/server/src/http/routes/settings.ts` (`parseBarTickers`)
- Tests: `apps/server/test/bar-tickers.test.ts`, `apps/server/test/http-settings-bar-tickers.test.ts`, `apps/server/test/wire-price-bars.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` (The owner's list, and what the owner sees)

## GET /api/price-bars/status
`GET /api/price-bars/status` (`apps/server/src/http/routes/price-bars.ts`) answers `{ tickers }`, one per row of `price_bar_tickers`, ascending. Each row has `ticker`, `source` (`run`, `owner` or `sim`), `count30m`, `count1h`, `oldest30m` and `newest30m` (ISO instants, null for none), `state` (`ok`, `backfilling`, `behind`, `terms-changed`, `no-candles` or `not-collected`, by [`barState`](candles-job.md#barstate-a-tickers-state)), `why` (`unknown-symbol`, `request-failed`, `nothing-new`, `catching-up` or null, by [`barWhy`](candles-job.md#barwhy-why-a-ticker-is-behind-or-has-no-candles)), `explanation` (`calendar`, `lagging` or null: `explanationOf` in `apps/server/src/domain/split-decisions.ts`, what the hold waits for today; null for a ticker that is not held; see `docs/agentic_dev/shared/split-decisions.md`), `hold` (null for a ticker that is not held, else `{ since, compared, differed, factorPpm }`: `since` is the ISO instant of the first hold, the three figures are null for a hold made before they were kept) and `removeOn` ([the removal day](candles-job.md#barusestep-stamp-tell-remove-or-wait), `removeOn` in `apps/server/src/domain/bar-use.ts`).

`not-collected` is worked out at every request with the job's own list (`tickerList` in `apps/server/src/pipeline/price-bars.ts`: the tickers of the active and paused runs of the three strategies, then the owner's list read from the settings by `ownerBarTickers` in `apps/server/src/domain/bar-tickers.ts`, then the sim tickers by `simBarTickers`), so a ticker whose run closed, that was taken off the list or whose last simulation is 60 days old reads `not-collected` and keeps its row. `terms-changed` is the hold in the database, so it survives a restart with no run since. `no-candles` needs the newest run's outcome in memory (`lastPriceBarsResult`), and after a restart a ticker with no candle reads `backfilling` until a run has seen it, and its `why` is null until then.
- Code: `apps/server/src/http/routes/price-bars.ts` (`priceBarsRouter`), `apps/server/src/domain/split-decisions.ts` (`explanationOf`), `apps/server/src/domain/bar-use.ts` (`removeOn`)
- Tests: `apps/server/test/http-price-bars.test.ts`, `apps/server/test/http-price-bars-norows.test.ts`, `apps/server/test/price-bars-job-sim.test.ts`

## POST /api/price-bars/:ticker/restart
`POST /api/price-bars/:ticker/restart` (same file) trims and upper-cases the ticker and answers 409 `explained`, deleting nothing, for a held ticker whose hold has an explanation today (checked first), and otherwise what [`priceBarRepo.restart`](candles-store.md#restart-deletes-a-held-tickers-candles) does: 200 `{ ok: true }`, 404 `not-found` for a ticker with no row, 409 `not-held` for one that is not held. The web's "Start again" button and its dialog (`apps/web/src/components/PriceBarRestartDialog.tsx`) are in the "Needs your decision" list: `docs/agentic_dev/shared/split-decisions.md`. The dialog's body (`settings.bars.restartBody`) ends with a sentence that says Infinite Buying judges the ticker's open days by the day's high until the candles are fetched again, and that changed orders are sent again.
- Code: `apps/server/src/http/routes/price-bars.ts` (`priceBarsRouter`)
- Tests: `apps/server/test/http-price-bars-restart.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-candle-holds-design.md` ("Start again"), `docs/superpowers/specs/2026-12-09-ib-safe-candles-design.md` (decision 4)

## The Settings field and the candle table
The Settings page (`apps/web/src/pages/Settings.tsx`) has the field "Extra tickers for price candles" (a `<textarea>` of two rows, so that the line breaks of a paste are kept; it sends `barTickers` only when it changed, and a 400 `invalid barTickers` is worded `settings.barTickersInvalid`) and, under it, the table (`apps/web/src/components/PriceBarsStatus.tsx`; its times are New York time by `nyDateTime`) with a note that a ticker appears after the next run. Its columns are Ticker, Source, the two counts, Oldest, Newest and State; the source `sim` is worded "Simulation" (`settings.bars.source.sim`). The table is read with the split board ([the Settings page's one refresh counter](split-decisions.md#the-settings-page-reads-both-lists)) and does not reload by itself. The page's other fields and its save rule: [settings.md](settings.md).
- Code: `apps/web/src/pages/Settings.tsx` (`SettingsPage`), `apps/web/src/components/PriceBarsStatus.tsx` (`PriceBarsStatus`), `apps/web/src/api.pricebars.ts` (`priceBarsApi`), `apps/web/src/format.ts` (`nyDateTime`)
- Tests: `apps/web/src/pages/Settings.test.tsx`, `apps/web/src/components/PriceBarsStatus.test.tsx`, `apps/web/src/api.pricebars.test.ts`

## The state cell
The state cell (`apps/web/src/components/PriceBarHold.tsx`, `PriceBarStateCell`) shows the state's text (`settings.bars.state.<state>`). Under it, for a ticker that is `behind` or has `no-candles` and has a `why`, comes the reason line (`settings.bars.why.<why>`; `nothing-new` under `no-candles` is worded `nothing-usable`: "The provider answers but has no candles the app can store. Markets outside the US are not supported yet."). For a held ticker the state reads "Stopped: needs your decision" (no explanation), "Stopped: waiting for the provider to report a split the calendar lists" (`calendar`) or "Stopped: waiting for the provider's candles to follow a recorded split" (`lagging`), and under it comes the hold line, `Since {date}: {differed} of {compared} candles came back at ×{factor}.` (the date is the New York date in `YYYY-MM-DD` by `nyDate`, the factor has two decimals by `factorText`, `Since {date}.` when the figures are null). Under the state of a row that has `removeOn`, whatever the state, comes "Will be removed on {date}" (`settings.bars.removeOn`). The row has no button and no hint: "Start again" is in the "Needs your decision" list.
- Code: `apps/web/src/components/PriceBarHold.tsx` (`PriceBarStateCell`), `apps/web/src/pricebarhold.ts` (`factorText`), `apps/web/src/format.ts` (`nyDate`)
- Tests: `apps/web/src/components/PriceBarsStatusHold.test.tsx`, `apps/web/src/components/PriceBarsStatus.test.tsx`, `apps/web/src/pricebarhold.test.ts`

## The routes a simulation uses
Two routes of `apps/server/src/http/routes/price-bars-collect.ts` (mounted by `apps/server/src/http/app.ts` after the status router; every address needs the session like the rest of `/api`) fetch candles on demand for a simulation. A ticker is upper-cased and must be one ticker by the owner list's rule (`oneBarTicker` in `apps/server/src/domain/bar-ready.ts`; surrounding spaces are cut, a comma or inner space is refused), else 400 `invalid-ticker`. The simulator's popup that calls them: `docs/agentic_dev/strategies/ib/sim.md`.
- Code: `apps/server/src/http/routes/price-bars-collect.ts` (`priceBarsCollectRouter`), `apps/server/src/domain/bar-ready.ts` (`oneBarTicker`), `apps/server/src/http/app.ts` (`priceBarsCollectRouter`)
- Tests: `apps/server/test/http-price-bars-ready.test.ts`
- Spec: `docs/superpowers/specs/2026-12-02-ib-sim-design.md` (Stage 1: candles for sims)

## GET /api/price-bars/:ticker/ready
`GET /api/price-bars/:ticker/ready` answers `{ bars30m, bars1h, held }` (`barReady`). `bars30m` is `done` when the 30-minute backfill is marked and either the newest stored 30-minute candle is dated the last finished trading day or later or the mark was made on New York's today (a thin ticker fetched today is ready: the simulation judges a day with no candle on daily prices), else `needed`; `bars1h` is `done` once its backfill is marked, else `needed`; `held` is the hold. A ticker with no row is `needed` twice and not held.
- Code: `apps/server/src/domain/bar-ready.ts` (`barReady`, `BarReady`)
- Tests: `apps/server/test/bar-ready.test.ts`, `apps/server/test/http-price-bars-ready.test.ts`

## POST /api/price-bars/:ticker/collect
`POST /api/price-bars/:ticker/collect` takes `{ size: '30m' | '1h' }` (400 `invalid-body` for any other body) and answers, in the order the code decides:
1. 503 `off` when `HttpDeps.collectBars` is not wired;
2. 400 `invalid-ticker`, then 400 `invalid-body`;
3. 409 `bars-30m-first` for `1h` before the 30-minute backfill is marked (before anything is written);
4. then `tickers.useForSim(ticker, today)` (row made with the source `sim` when none, `sim_used_on` = today, `removal_told_on` cleared), a wait for a running pass of the 04:30 job (`HttpDeps.morningIdle`, `ibMorningIdle` when absent) and one collector call (`60d` for `30m`, `730d` for `1h`);
5. for `stored`, the backfill mark and 200 `{ ok: true, count }` (the ticker's stored candles of that size). A mark that finds no row (a removal took the row while the candles were fetched, and the candles may have gone with it) makes the row again (`useForSim`), writes no mark and answers 502 `try-again`, so that no `ready` is claimed for candles that are not there and the next collect fetches again and marks. A `30m` collect that stored and leaves the ticker with no 30-minute candle at all (a symbol the provider knows that has no candle in the range: a 200 whose result has no `timestamp`) answers 404 `no-candles`, writing no mark and deleting the row again when this call made it and it has no candle (`dropIfEmpty`). A `1h` collect that stores nothing is marked and answers 200 with count 0 (the simulation judges a day with no 1-hour candle on its 30-minute candles or on the daily prices);
6. 409 `ticker-held` for `terms-changed`;
7. 404 `unknown-symbol` for `no-data`, deleting the row again (`dropIfEmpty`) when this call made it and it has no candle;
8. 502 `try-again` for any other outcome (`failed`, `split-pending`, `splits-changed`, `gap`) and for a throw, which is logged.

A row this call made that ends `failed` or `terms-changed` stays as a `sim` row with no candle (only `no-data` removes it). The route is not held to 08:00 as the job's backfills are, and it never throws. The collector's guards, hold and split recording apply as for the job (a split it records is announced as always).
- Code: `apps/server/src/http/routes/price-bars-collect.ts` (`priceBarsCollectRouter`), `apps/server/src/db/repos-price-bars.ts` (`useForSim`, `dropIfEmpty`, `markBackfilled`), `apps/server/src/pipeline/ib-morning-state.ts` (`ibMorningIdle`)
- Tests: `apps/server/test/http-price-bars-collect.test.ts`
- Spec: `docs/superpowers/specs/2026-12-02-ib-sim-design.md` (Stage 1: candles for sims)

## Removed or legacy
- The "Looks like a split" hint of a held row (`holdHint`) no longer exists.

## Known limits
- The ready route's "marked today" reads the mark's time from the database clock, and a collect on a held ticker answers 409 `ticker-held` until the owner starts it again: `docs/superpowers/followups/2026-12-02-ib-sim-candles-followups.md`.
- The table on the Settings page does not reload by itself, and a symbol with no US session windows reads "Nothing fetched": `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`.
