# Testing: agent index

Scope: the detail behind the test matrix: the DB-gated suites and their scratch databases, the fixtures and fakes worth knowing, the e2e smoke stories, the demo seed and the measuring scripts.

The commands and the matrix (which suites need the test MariaDB) are in the "Commands" and "Test matrix" sections of `AGENTS.md`; this folder holds the detail behind them.

## Topics

| File | Covers | Main code |
| --- | --- | --- |
| [unit-and-db.md](unit-and-db.md) | What `bun test` runs, the DB-gated suites and the ones that make scratch databases, the server test-file name groups by area, server fakes, contract cases and fixtures, the web test fixtures. | `apps/server/test/`, `apps/web/src/testing/` |
| [e2e-order.md](e2e-order.md) | The twenty-one steps of `scripts/e2e.ts` in order: each step's script and the topic that describes it, and the one line that calls steps 16, 17 and 19. | `scripts/e2e.ts`, `scripts/e2e-last-steps.ts` |
| [e2e-mr-vr.md](e2e-mr-vr.md) | The smoke's shared context, bot handlers and photo helper; its steps before Infinite Buying (the mean-reversion opening, cut-loss, order types, sim drafts, screenshot retention, web upload, screenshot masking, moving fills, a closed run's refusals, the deterministic sim, VR, VR screenshots, the dashboard), and after it the closes story and the split hold stories. | `scripts/e2e.ts`, `scripts/e2e-ctx.ts` |
| [e2e-ib.md](e2e-ib.md) | The order of the fourteen Infinite Buying steps, the IB kit, and the IBTQ (orders, reverse mode, splits, cycles), IBAQ (assumed fills) and IBCP (screenshot intake) stories. | `scripts/e2e-ib-stories.ts`, `scripts/e2e-ib-kit.ts` |
| [e2e-ib-more.md](e2e-ib-more.md) | Infinite Buying steps 5 to 8: IBCN (the candles), IBRV (the reverse threshold), IBPT (the price trigger and the cash correction), IBFV (fills against assumed days). | `scripts/e2e-ib-candles.ts`, `scripts/e2e-ib-fills.ts` |
| [e2e-ib-mornings.md](e2e-ib-mornings.md) | Infinite Buying steps 9 to 11: IBSM (a split on its own morning), IBSA (a corrected split ratio), IBDL (an undelivered orders message). | `scripts/e2e-ib-split-morning.ts`, `scripts/e2e-ib-delivery.ts` |
| [e2e-ib-last.md](e2e-ib-last.md) | Infinite Buying steps 12 to 14: IBOS (a sell-out over assumed buys), IBFE (a fraction's cash at a cycle's end), IBCL (a closed run as a record). | `scripts/e2e-ib-oneshot.ts`, `scripts/e2e-ib-closed.ts` |
| [e2e-candles.md](e2e-candles.md) | The candle story's order, intraday candles (CNDA to CNDE, holds and "Start again"), the split recorder (SRA, SRB: older splits summed up, a pending split retried, the daily sweep, a corrected ratio), candles for simulations (SIMA, SIMB: collect, removal notice, removal) and IBSC (Infinite Buying on candles in other terms, a closed morning). | `scripts/e2e-price-bars.ts`, `scripts/e2e-bar-use.ts` |
| [e2e-calendar-and-sim.md](e2e-calendar-and-sim.md) | The split calendar's candle half (SPA to SPE) and Infinite Buying half (IBSX, IBSY, IBSZ), and the Infinite Buying simulator step (SIMC, SIMD, ZZNC). | `scripts/e2e-split-calendar.ts`, `scripts/e2e-ib-sim.ts` |
| [e2e-candles-health.md](e2e-candles-health.md) | Smoke steps 17 and 18 (G11b): CHLT (a ticker whose candle fetches fail, `failing`, held for changed terms, released and told once) and RFZ (the split calendar's refusal, the owner's Keep, a stale press, Accept, the entries turning gone). | `scripts/e2e-candle-health.ts`, `scripts/e2e-split-calendar-refusal.ts` |
| [e2e-confirm-checked.md](e2e-confirm-checked.md) | Smoke step 20: Confirm checked in VR (CCVR: 30 rungs on three screenshots, the `same` clear and the stamped order identity), MR (CCMR: a correction and a delete in one day, a refused day rolled back) and IB (CCIB: an assumed day settled by ticks, then undone); the press bodies come from the web's tick model. | `scripts/e2e-confirm-checked.ts`, `scripts/e2e-confirm-checked-kit.ts` |
| [e2e-broker.md](e2e-broker.md) | Smoke step 21, BRK: runs on a broker account at Manual: the account, the run link, no upload, the close sweeps, broker rows in Pending, the routing ask on Telegram, retiring an account, and the loopback check of the runtime WebSocket. | `scripts/e2e-broker.ts`, `scripts/e2e-broker-kit.ts` |
| [tools.md](tools.md) | Scripts outside the tests: the demo seed, the two measuring scripts, the IB log reader `ibRunLog`, the vision check of the sample screenshots and the pull of marked samples. | `scripts/demo-seed.ts`, `scripts/measure-ib-routes.ts`, `scripts/check-vision-samples.ts`, `scripts/pull-vision-samples.ts` |
| [demo-pending.md](demo-pending.md) | The pending demo for trying Confirm checked in a browser: the seed, its fake vision endpoint (answers by image hash, the samples split between strategies), the serve script and its six-key environment, the six upload pictures, the VR, IB and MR stories and their checks. | `scripts/demo-pending.ts`, `scripts/demo-pending-serve.ts`, `scripts/demo-pending-uploads.ts` |
| [staging-rehearsal.md](staging-rehearsal.md) | The staging split rehearsal: the `MARKET_FAKE_URL` redirect, the fake market, the seed and the compose override. | `apps/server/src/wire/market-fake.ts` |
| [design-record.md](design-record.md) | The specs, plans and followups behind this folder and the agent docs tree, with its checker | none |

## The operator smoke
`scripts/e2e.ts` is the operator smoke: one process, run from the repo root, that drives the real HTTP app, the capture pipeline and the jobs against a scratch database. It names the database `st_e2e_<time>` (checked against `^st_e2e_[a-z0-9]+$`), creates it on the server of `TEST_DATABASE_URL`, applies the migrations, sets up the shared context (`scripts/e2e-harness.ts`, `scripts/e2e-mr-opening.ts`; its type is in `scripts/e2e-ctx.ts`) and calls the step modules (`scripts/e2e-*.ts`) in order; the first mean-reversion steps share the opening's run, and the later stories keep to runs and tickers of their own, some also to a clock of their own. Every assertion goes through `ok`, which throws `E2E FAILED: <label>` on the first failure (exit code 1); a run that passes ends with the database dropped and checked gone and the line `e2e OK — <n> assertions passed`. On a failure the database is still dropped (`DROP DATABASE IF EXISTS`).

The order `scripts/e2e.ts` runs, with each step's script and doc: [e2e-order.md](e2e-order.md#the-step-order).

- Code: `scripts/e2e.ts` (`main`), `scripts/e2e-ctx.ts` (`ok`, `checksPassed`)

## Design record
The specs, plans and followups: [design-record.md](design-record.md).
