# Testing: agent index

Scope: the detail behind the test matrix: the DB-gated suites and their scratch databases, the fixtures and fakes worth knowing, the e2e smoke stories, the demo seed and the measuring scripts.

The commands and the matrix (which suites need the test MariaDB) are in the "Commands" and "Test matrix" sections of `AGENTS.md`; this folder holds the detail behind them.

## Topics

| File | Covers | Main code |
| --- | --- | --- |
| [unit-and-db.md](unit-and-db.md) | What `bun test` runs, the DB-gated suites and the ones that make scratch databases, the server test-file name groups by area, server fakes, contract cases and fixtures, the web test fixtures. | `apps/server/test/`, `apps/web/src/testing/` |
| [e2e-mr-vr.md](e2e-mr-vr.md) | The smoke's shared context, bot handlers and photo helper; its steps before Infinite Buying: the mean-reversion opening, cut-loss, order types, sim drafts, screenshot retention, web upload, moving fills, the deterministic sim, VR, VR screenshots, the dashboard, the closes story, the split hold stories. | `scripts/e2e.ts`, `scripts/e2e-ctx.ts` |
| [e2e-ib.md](e2e-ib.md) | The order of the fourteen Infinite Buying steps, the IB kit, and the IBTQ (orders, reverse mode, splits, cycles), IBAQ (assumed fills), IBCP (screenshot intake), IBOS (a sell-out over assumed buys), IBFE (a fraction's cash at a cycle's end) and IBCL (a closed run as a record) stories. | `scripts/e2e-ib-stories.ts`, `scripts/e2e-ib-kit.ts` |
| [e2e-ib-more.md](e2e-ib-more.md) | Infinite Buying steps 5 to 11: IBCN (the candles), IBRV (the reverse threshold), IBPT (the price trigger and the cash correction), IBFV (fills against assumed days), IBSM (a split on its own morning), IBSA (a corrected split ratio), IBDL (an undelivered orders message). | `scripts/e2e-ib-candles.ts`, `scripts/e2e-ib-fills.ts` |
| [e2e-candles.md](e2e-candles.md) | The candle story's order, intraday candles (CNDA to CNDE, holds and "Start again"), the split recorder (SRA, SRB: older splits summed up, a pending split retried, the daily sweep, a corrected ratio), candles for simulations (SIMA, SIMB: collect, removal notice, removal) and IBSC (Infinite Buying on candles in other terms, a closed morning). | `scripts/e2e-price-bars.ts`, `scripts/e2e-bar-use.ts` |
| [e2e-calendar-and-sim.md](e2e-calendar-and-sim.md) | The split calendar's candle half (SPA to SPE) and Infinite Buying half (IBSX, IBSY, IBSZ), and the Infinite Buying simulator step (SIMC, SIMD, ZZNC). | `scripts/e2e-split-calendar.ts`, `scripts/e2e-ib-sim.ts` |
| [e2e-candles-health.md](e2e-candles-health.md) | Smoke steps 17 and 18 (G11b): CHLT (a ticker whose candle fetches fail, `failing`, held for changed terms, released and told once) and RFZ (the split calendar's refusal, the owner's Keep, a stale press, Accept, the entries turning gone). | `scripts/e2e-candle-health.ts`, `scripts/e2e-split-calendar-refusal.ts` |
| [tools.md](tools.md) | Scripts outside the tests: the demo seed, the two measuring scripts and the IB log reader `ibRunLog`. | `scripts/demo-seed.ts`, `scripts/measure-ib-routes.ts` |
| [design-record.md](design-record.md) | The specs, plans and followups behind this folder and the agent docs tree, with its checker and coverage tool | none |

## The operator smoke
`scripts/e2e.ts` is the operator smoke: one process, run from the repo root, that drives the real HTTP app, the capture pipeline and the jobs against a scratch database. It names the database `st_e2e_<time>` (checked against `^st_e2e_[a-z0-9]+$`), creates it on the server of `TEST_DATABASE_URL`, applies the migrations, sets up the shared context (`scripts/e2e-ctx.ts`) and calls the step modules (`scripts/e2e-*.ts`) in order; each step keeps to runs and tickers of its own, and the later stories also to a clock of their own. Every assertion goes through `ok`, which throws `E2E FAILED: <label>` on the first failure (exit code 1); a run that passes ends with the database dropped and checked gone and the line `e2e OK — <n> assertions passed`. On a failure the database is still dropped (`DROP DATABASE IF EXISTS`).

The order `scripts/e2e.ts` runs:

| # | What | Script | Doc |
| --- | --- | --- | --- |
| 1 | Login, a seeded mean-reversion run, a photo capture and its duplicate, the confirm, the morning digest | `scripts/e2e-mr-opening.ts` (`checkMrOpening`) | [e2e-mr-vr.md](e2e-mr-vr.md#the-mean-reversion-opening) |
| 2 | The planned cut-loss stops | `scripts/e2e-cutloss.ts` (`checkPlannedStops`) | [e2e-mr-vr.md](e2e-mr-vr.md#cut-loss) |
| 3 | The web view model and an operator cancel | `scripts/e2e-mr-opening.ts`, `scripts/e2e-order-cancel.ts` (`checkOrderCancel`) | [e2e-mr-vr.md](e2e-mr-vr.md#the-mean-reversion-opening) |
| 4 | A sell booked at a stop trigger | `scripts/e2e-cutloss.ts` (`checkStopBooking`) | [e2e-mr-vr.md](e2e-mr-vr.md#cut-loss) |
| 5 | Order-type attribution and a future-dated fill | `scripts/e2e-order-type.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#order-types-and-a-future-dated-fill) |
| 5a | Moving a sell to another bucket (orders untouched) and a manual buy into a chosen empty bucket | `scripts/e2e-move-fills.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#moving-fills-and-a-buy-into-a-chosen-bucket) |
| 5b | A closed run's refusals | `scripts/e2e-closed-run.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#a-closed-run-is-a-record) |
| 6 | Sim drafts | `scripts/e2e-sim-drafts.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#sim-drafts) |
| 7 | Screenshot retention and the Vision review list | `scripts/e2e-vision-review.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#screenshot-retention) |
| 8 | Web screenshot upload | `scripts/e2e-web-upload.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#web-screenshot-upload) |
| 9 | The deterministic sim | `scripts/e2e-sim.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#the-deterministic-sim) |
| 10 | Value Rebalancing | `scripts/e2e-vr.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#value-rebalancing) |
| 11 | VR screenshots | `scripts/e2e-vr-capture.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#vr-screenshots) |
| 12 | The dashboard | `scripts/e2e-dashboard.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#the-dashboard) |
| 13 | The fourteen Infinite Buying steps | `scripts/e2e-ib-stories.ts` | [e2e-ib.md](e2e-ib.md#the-fourteen-infinite-buying-steps-run-in-order) |
| 14 | The candle story: intraday candles, holds, the split calendar, the split recorder, candles for simulations, the simulator | `scripts/e2e-price-bars.ts` | [e2e-candles.md](e2e-candles.md#the-candle-story-runs-in-order) |
| 15 | The closes story: a gap backfilled, the paused-only re-check, a closed IB run's close day, the 19:00 and 07:30 lines, the final line | `scripts/e2e-closes.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#the-closes-story) |
| 16 | IBSC: candles that disagree with the stored prices are dropped, a take-profit withdrawn, and a closed morning sends no IB orders and one message | `scripts/e2e-ib-safe-candles.ts` | [e2e-candles.md](e2e-candles.md#ibsc-candles-in-other-terms-and-a-closed-morning) |
| 17 | CHLT: a ticker whose candle fetches fail (`failing` after four runs, one message), held for changed terms, released and told once | `scripts/e2e-candle-health.ts` | [e2e-candles-health.md](e2e-candles-health.md#chlt-a-failing-ticker-and-a-recovered-one) |
| 18 | RFZ: the split calendar's refusal of a list that lacks 8 of 13 upcoming rows, Keep, a stale press, Accept, the entries turning gone (called by step 17) | `scripts/e2e-split-calendar-refusal.ts` | [e2e-candles-health.md](e2e-candles-health.md#rfz-the-split-calendars-refusal) |
| 19 | SHMR, SHRT and SHVR (G15, #234): an MR run held for a listed 1-for-10 split, one held for a split with no readable ratio, and a VR run held for a recorded 4-for-1 split, answered on Telegram and on the web | `scripts/e2e-split-holds.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#the-split-hold-stories) |

`scripts/e2e.ts` calls steps 16, 17 and 19 as one line, through `scripts/e2e-last-steps.ts` (`checkLastSteps`).

Each story's fakes (the price provider, the chart endpoint, the split calendar's list) are described with the story.
- Code: `scripts/e2e.ts` (`main`), `scripts/e2e-ctx.ts` (`ok`, `checksPassed`)

## Design record
The specs, plans and followups: [design-record.md](design-record.md).
