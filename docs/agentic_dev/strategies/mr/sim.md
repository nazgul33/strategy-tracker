# MR: Simulator
Scope: the mean-reversion simulator: its inputs, the day-by-day replay on the planner's own functions, the daily-bar fill model, the forced exit at the end, drafts (apply, save, discard, the start-up sweep) and its tables.
Read with: [Engine](engine.md), [States](states.md), [Web pages](web.md), [Routes](api.md), [prices-and-closes.md](../../shared/prices-and-closes.md), [capture-and-bot.md](../../shared/capture-and-bot.md) (the start-up sweeps).
Main code: `apps/server/src/sim/mr-sim.ts`, `apps/server/src/sim/mr-sim-serialize.ts`, `apps/server/src/db/repos-mr-sim.ts`, `apps/server/src/http/routes/mr-sim.ts`.

## Inputs and checks
A simulation takes a ticker, `from` and `to` dates, `poolCents`, `costPpm`, `buyGapPpm`, `sellGapPpm`, `cutLossPpm` and `params` (`bucketCount`, `maxAgeDays`), the same shape as a live run. The routes check, in this order, answering 400 with the message: `invalid ticker` (`POST` only: a non-empty string), `invalid from` (a `YYYY-MM-DD` not before `1970-01-01`), `invalid to`, `invalid range` (`from` after `to`), `invalid poolCents` (a positive integer), `invalid costPpm` (as a run's, with the env default when absent), `invalid buyGapPpm`, `invalid sellGapPpm`, `invalid cutLossPpm` (as a run's), `invalid params` (not an object) and `invalid bucketCount` (an integer from 1 to 50). A `name` is accepted and ignored. Then `prepareSim` refuses a `params` key other than `bucketCount` and `maxAgeDays` with 422 `invalid-params` (`maxAgeDays` itself is not checked). The defaults are 10 buckets, a max age of 20 and 0 for every gap and the cut-loss.
- Code: `apps/server/src/http/routes/mr-sim.ts` (`validateConfig`, `validateCreate`), `apps/server/src/sim/mr-sim.ts` (`prepareSim`)
- Tests: `apps/server/test/mr-sim.test.ts`, `apps/server/test/mr-sim-run.test.ts`, `apps/server/test/http-mr-sim-drafts.test.ts`
- Spec: `docs/superpowers/specs/2026-11-10-strategy-tracker-design.md` (Simulation mode), `docs/superpowers/specs/2026-11-16-cut-loss-and-sim-drafts-design.md` (Design 2, 3)

## The replay
The daily bars of the range come from `fetchDailyBars`, the cached bar reader ([prices-and-closes.md](../../shared/prices-and-closes.md)), so the finished days of a repeated range ask the provider nothing; the trading days are the bars it returns. Fewer than two bars answer 422 `not-enough-bars` (a range the provider has no data for at all answers 502 `market-data:no-data`). The run starts with empty buckets and the pool as cash, and a synthetic run carries the settings, so the replay plans exactly what the live planner would: for each bar after the first, `advanceDay` with the max age (one day per bar: the bars are the provider's trading days, so this agrees with [the age rule](engine.md#ages-and-the-forced-exit) while they are the calendar's open days, and a range outside the calendar table, 2024 to 2028, ages the same), then `computeOrders` on the previous bar's close, then the day is resolved on that bar. Each day stores its plan, its events (fills and skips) and the state after it (its cash included). Nothing is written until the whole simulation is computed.
- Code: `apps/server/src/sim/mr-sim.ts` (`simulate`, `simulateDays`, `prepareSim`)
- Tests: `apps/server/test/mr-sim.test.ts`, `apps/server/test/mr-sim-run.test.ts`
- Spec: `docs/superpowers/specs/2026-11-10-strategy-tracker-design.md` (Simulation mode)

## The fill model
`resolveDay` fills a day's orders from its daily bar, kind by kind and within a kind by ascending bucket, every fee at the cost rate:
1. `market_sell`: at the bar's open (a limit-on-open order placed in the morning).
2. `stop_sell`: an open at or below the trigger gapped through it and fills at the open; else a low at or below the trigger fills at the trigger (no slippage); else nothing.
3. `sell_loc`: when the high reaches the limit, at the greater of the limit and the open. When a stop emptied the bucket earlier that day and the high reached the target too, the stop wins (a daily bar has no intraday path, so the loss is never hidden) and the day records a `skipped` event with the reason `stop-preempted`.
4. `buy_loc`: when the low reaches the limit, at the lesser of the limit and the open; a buy whose cost and fee would take the cash below 0 is skipped with the reason `insufficient-cash`.

An order the core refuses (the bucket is empty, for example) does not fill. Every fill event carries its order kind.
- Code: `apps/server/src/sim/mr-sim.ts` (`resolveDay`)
- Tests: `apps/server/test/mr-sim.test.ts`, `apps/server/test/mr-sim-cut-loss.test.ts`
- Spec: `docs/superpowers/specs/2026-11-10-strategy-tracker-design.md` (Simulation mode), `docs/superpowers/specs/2026-11-16-cut-loss-and-sim-drafts-design.md` (Design 2)

## The forced exit at the end
After the last day every bucket still holding shares is sold at the last bar's open as a `market_sell`, with its fee; those fills are added to the last day, whose cash, held count and state are updated.
- Code: `apps/server/src/sim/mr-sim.ts` (`simulate`)
- Tests: `apps/server/test/mr-sim-cut-loss.test.ts`
- Spec: `docs/superpowers/specs/2026-11-16-cut-loss-and-sim-drafts-design.md` (Design 2)

## Drafts
A new simulation is a draft (`draft` true). The routes, under `/api/mr/sim`:
- `POST /` runs and stores a draft and answers `{ id, dayCount }`.
- `PUT /:id` (Apply) re-runs a draft in place with the same body minus the ticker, which comes from the stored row (the ticker is the draft's identity; a ticker in the body is ignored): everything is computed first, then the config and the day set are swapped in one transaction guarded by `draft = true`, so a failed re-run leaves the draft as it was and a draft saved or discarded meanwhile is never overwritten. It answers `{ id, dayCount }`.
- `POST /:id/save` makes it final once (204).
- `DELETE /:id` (Discard) deletes a draft and its days (204).
An unknown or malformed id answers 404 `not-found`; a `PUT`, a second save or a `DELETE` on a saved simulation answers 409 `sim-finalized`. A provider failure answers 502 `market-data:<kind>` and another domain refusal 422 with its code. A saved simulation is never changed or deleted by any code path. `GET /` lists every simulation, drafts too, newest first, each with `draft`; `GET /:id` answers the run row and its days with the stored JSON parsed.
- Code: `apps/server/src/http/routes/mr-sim.ts` (`mrSimRouter`), `apps/server/src/sim/mr-sim.ts` (`runMrSim`, `updateMrSimRun`), `apps/server/src/db/repos-mr-sim.ts` (`getMrSimRepo`)
- Tests: `apps/server/test/http-mr-sim-drafts.test.ts`, `apps/server/test/http-mr-sim.test.ts`, `apps/server/test/db-mr-sim-rewrite.test.ts`
- Spec: `docs/superpowers/specs/2026-11-16-cut-loss-and-sim-drafts-design.md` (Design 3)

## The draft sweep at start
The first of the start-up sweeps ([capture-and-bot.md](../../shared/capture-and-bot.md)) deletes the drafts created more than 7 days before the start (`SIM_DRAFT_MAX_AGE_DAYS`), with their days, in one transaction that never touches a saved simulation, and logs their ids.
- Code: `apps/server/src/wire/boot-sweeps.ts` (`runBootSweeps`, `SIM_DRAFT_MAX_AGE_DAYS`), `apps/server/src/db/repos-mr-sim.ts` (`getMrSimRepo`)
- Tests: `apps/server/test/boot-sweeps.test.ts`, `apps/server/test/db-mr-sim-list.test.ts`
- Spec: `docs/superpowers/specs/2026-11-16-cut-loss-and-sim-drafts-design.md` (Draft lifecycle)

## Its tables
`mr_sim_runs` holds one row per simulation: ticker, `from_date`, `to_date`, `pool_cents`, `cost_ppm`, the two gaps, `cut_loss_ppm`, `params_json` (the parameters with their defaults filled in), `draft` and `created_at`; no name is stored. `mr_sim_days` holds one row per day: `sim_run_id`, `trade_date` and three JSON texts with bigints as strings, `plan_json` (the orders, the always empty `skips` and the notices), `state_json` (the state after the day) and `events_json`. They share no row with a live run.
- Code: `apps/server/src/db/schema.ts` (`mrSimRuns`, `mrSimDays`), `apps/server/src/sim/mr-sim-serialize.ts` (`serializeDays`, `bigintReplacer`)
- Tests: `apps/server/test/mr-sim-run.test.ts`, `apps/server/test/db-mr-sim-list.test.ts`

## Removed or legacy
- Simulations stored before the sell cap was removed can hold `skips` with the notice `sell-capped`; the web catalog keeps `digest.sell-capped` to render them. No plan made now has a skip.
