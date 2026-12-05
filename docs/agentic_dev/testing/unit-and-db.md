# Testing: Unit and DB suites
Scope: what `bun test` runs, how the DB-gated suites skip and which ones make scratch databases, the name groups of the server tests by area, and the shared fakes, fixtures and contract cases of the server and the web tests.
Read with: [README.md](README.md), [e2e-mr-vr.md](e2e-mr-vr.md), [tools.md](tools.md).
Main code: `apps/server/test/`, `apps/web/src/testing/`, `packages/core/test/`, `packages/strategies/test/`, `scripts/agentic-docs.test.ts`

## What `bun test` runs
`bun test` from the repo root runs every `*.test.ts` and `*.test.tsx` file it finds: the packages' suites (`packages/*/test`), the server's (`apps/server/test`), the web's tests colocated with their sources under `apps/web/src`, and the agent-docs checks (`scripts/agentic-docs.test.ts`, `scripts/agentic-docs-coverage.test.ts`). The smoke and the tools under `scripts/` are no test files and run only by hand. A web test that renders registers happy-dom itself (`GlobalRegistrator.register()`) and imports React and react-dom dynamically after it; the shared web fixtures load without a DOM. `scripts/tsconfig.json` makes the scripts part of `bun run typecheck` (the root `package.json` script runs `tsc -p scripts --noEmit` after the server and web checks).
- Code: `scripts/tsconfig.json`, `scripts/agentic-docs.test.ts`

## DB-gated suites skip without a database
Every `apps/server/test/db*.test.ts` file and `apps/server/test/bars-db.test.ts` defines its suite with `describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip`: without `TEST_DATABASE_URL` their database tests skip and `bun test` needs no database; with it they run against that database (the test MariaDB's `st_test` in the matrix) and share its tables, so each test makes rows of its own (for example `freshBarTicker` gives a candle ticker no other test command uses at the same time). The `apps/server/test/migration-sql*.test.ts` files read the migration SQL files and need no database.
- Code: `apps/server/test/db.test.ts` (`describeIf`), `apps/server/test/bars-db.test.ts` (`describeIf`), `apps/server/test/price-bar-ticker.ts` (`freshBarTicker`)

## Suites that make a scratch database
Three DB suites run on a scratch database of their own, created on the server of `TEST_DATABASE_URL`, migrated, and dropped (`DROP DATABASE IF EXISTS`) when they end, because what they test deletes across the whole database or needs the schema before a migration. Each checks its generated name against a pattern before it creates anything:
- `apps/server/test/db-vision-janitor.test.ts`: `st_janitor_<time>_<pid>`, because `sweepOrphans` deletes globally;
- `apps/server/test/db-sim-list.test.ts`: `st_simlist_<time>_<pid>`, because `sweepDrafts` deletes every stale draft of the database;
- `apps/server/test/db-mr-split.test.ts` through `apps/server/test/mr-split-fixture.ts` (`withScratch`): `st_mrsplit_<tag>_<time>_<pid>`, migrated step by step with raw SQL to test the `mr_` table split on the tables before it.

The smoke's scratch database (`st_e2e_*`) is described in the [README](README.md#the-operator-smoke); the measuring scripts' (`st_measure_*`) and the demo seed's (`st_demo_*`) in [tools.md](tools.md).
- Code: `apps/server/test/db-vision-janitor.test.ts` (`SCRATCH`), `apps/server/test/db-sim-list.test.ts` (`SCRATCH`), `apps/server/test/mr-split-fixture.ts` (`withScratch`, `migrateThrough`)

## The server tests by area
`apps/server/test/` holds one or more `*.test.ts` files per area, named by prefix; a file search on the prefix finds them:
- by layer: `http-*` go through the real Hono app (`createApp`) over repository fakes, `db*` test the repositories against MariaDB (gated, above), `wire-*` the Telegram and capture wiring, `migration-sql*` pin the SQL of hand-edited and generated migrations, `repo-surface-types` checks at compile time that the fakes match the real repository surfaces (`type-assert.ts`);
- mean reversion: `booking*`, `rebooking*`, `retire-legs`, `sell-*`, `order-type`, `pending-flags`, `pool-edit`, `recalc`, `ppm`, `corrections`, `sim*` (the mean-reversion simulator) and `http-runs*`, `http-fill*`, `http-pending*`;
- screenshots and the bot: `capture*`, `wire-capture-*` (the photo queue and the strategy question), `vision-*`, `confirm-keep-order`, `refreeze-kept`, `boot-sweeps`;
- Value Rebalancing: `vr-*`, `http-vr-*`, `wire-vr-*`, `db-vr*`;
- Infinite Buying: `ib-*` (domain, engine wiring and the 04:30 job), with the groups `ib-day*` (the job), `ib-assumed*`, `ib-take-profit*`, `ib-after-*`, `ib-premarket*`, `ib-pending*`, `ib-split*`, `ib-reverse*`, `ib-settle*`, `ib-cycle*`, `ib-log*` and `ib-sim*`; `http-ib-*` its routes, `wire-ib-*` its Telegram wiring, `db-ib*` its repositories;
- prices, splits and candles: `bars*`, `price-*` (closes, highs and splits: `price-high`, `price-split*`), `price-bars-*` and `price-bar-*` (the collector, holds, the job and its notice), `bar-*` (tickers, use, readiness, removal), `split-recorder*`, `split-notice*`, `known-splits`, `close-splits`, `http-price-bars*`, `db-price*`;
- the split calendar: `split-calendar-*`, `split-decisions*`, `split-explanation`, `http-split-calendar`;
- jobs and start-up: `day*` (the morning pipeline), `evening-closes`, `pipeline-jobs`, `send`, `calendar-2028`, `main-boot-order`, `run-lock*`; and `dashboard*`.
- Tests: `apps/server/test/http-*.test.ts`, `apps/server/test/db*.test.ts`, `apps/server/test/ib-*.test.ts`, `apps/server/test/price-bars-*.test.ts`, `apps/server/test/wire-capture-*.test.ts`, `apps/server/test/migration-sql*.test.ts`

## Server fakes and fixtures
The files of `apps/server/test/` that are not tests are shared fakes and fixtures:
- repository fakes (`*-fakes.ts`, `fake-*.ts`): `booking-fakes.ts` (`fakeRepos`, the mean-reversion host), `day-fakes.ts` (`makeRepos` for the jobs, `makePriceSplitFake`), `http-fakes.ts` (`makeFakes`, `makeDeps`, `loginAs` for the route tests), `vr-fakes.ts` (`makeVrFakes`, run ids from 100000), `ib-fakes.ts` (`makeIbFakes`, run ids from 200000, above every id the other fakes hand out), `ib-fakes-settle.ts`, `ib-fakes-reverse-repo.ts`, `ib-pending-fakes.ts`, `ib-sim-fakes.ts`, `price-bar-fakes.ts` (`makePriceBarFakes`), `split-calendar-fakes.ts`, `vision-fakes.ts`, `capture-choice-fakes.ts`, `bars-fakes.ts`, `fake-corrections.ts` (`fakeCorrectionRepo`), `fake-sim.ts`, `wire-capture-fakes.ts`;
- contract cases (`*-cases.ts`): each exports the cases one repository must pass, and a fake test and a `db-*` test both run them, so that the fake answers as the real repository does: `ib-settle-repo-cases.ts` and `ib-settle-repo-cases-closing.ts` (`ib-fakes-settle` and `db-ib-settle`), `ib-reverse-repo-cases.ts` and `ib-reverse-repo-cases-price.ts` (`ib-fakes-reverse` and `db-ib-reverse`), `ib-sim-repo-cases.ts` (`ib-sim-fakes` and `db-ib-sim`), `price-bar-sim-cases.ts` (`price-bar-fakes-sim` and `db-price-bars-sim`), `ib-log-light-cases.ts` (`ib-fakes-log-light` and `db-ib-log-light`), `price-bar-use-cases.ts` (`price-bar-fakes-use` and `db-price-bars-use`), `split-calendar-cases.ts` (`split-calendar-fakes` and `db-split-calendar`);
- story fixtures (`*-fixture.ts`): one per area, a run and its clock set up for a group of tests, such as `ib-day-fixture.ts` (the 04:30 job), `ib-http-fixture.ts` (an IB run behind the app, its clock standing still until `setNow` moves it), `ib-split-merge-fixture.ts` (a pair of the same split on TQQQ, shared by `ib-split-merge*` and `http-ib-split-merge*`), `price-bars-seq-fixture.ts` (a scripted provider behind the real job and collector), and the simulator's `ib-sim-story.ts` and `ib-sim-real.ts` (`driveRealRun`: the real run of the parity test);
- `type-assert.ts`: `Expect`, `IsNever` and `ArityMismatches` for the compile-time checks.
- Code: `apps/server/test/booking-fakes.ts` (`fakeRepos`), `apps/server/test/http-fakes.ts` (`makeFakes`, `makeDeps`), `apps/server/test/ib-fakes.ts` (`makeIbFakes`, `IB_FAKE_RUN_ID_BASE`), `apps/server/test/vr-fakes.ts` (`VR_FAKE_RUN_ID_BASE`), `apps/server/test/ib-settle-repo-cases.ts` (`settleRepoCases`), `apps/server/test/split-calendar-cases.ts` (`splitCalendarCases`), `apps/server/test/ib-sim-real.ts` (`driveRealRun`), `apps/server/test/type-assert.ts` (`Expect`, `IsNever`, `ArityMismatches`)

## Web test fixtures
`apps/web/src/testing/*.ts` are the web tests' shared fixtures. None needs a DOM at import time: the data files are pure data, and the helpers that touch the DOM (`dom.ts`, `upload.ts`) need a registered DOM only when they are called. Wire-shaped data follows the API: cents are numbers, prices are myriadth strings, instants are ISO strings.
- fetch: `fetchStub.ts` (`installFetchStub` takes routes declaratively, records the calls that are not GETs; `restoreFetch`; pinned by `fetchStub.test.ts`, a plain `bun test` with no happy-dom), `holdFetch.ts` (`holdNext` holds one request until `release()`), `offline.ts` (`goOffline` makes requests fail as an unreachable server does), `ibApiRecorder.ts` (`recorder`: an IB API over a fetch that answers every call alike);
- DOM helpers: `dom.ts`, `scrollShim.ts` (`installScrollShim` for `scrollIntoView`), `upload.ts` (`pickFiles`, `dropFiles`, `pasteFiles`, `stubUploads`), `keepPrompt.ts` (`KEEP` and `DONT_KEEP`, the keep question's buttons read from the catalog);
- mean reversion: `fillDialog.ts`, `pendingRow.ts`, `pendingTable.ts`, `runDetail.ts`, `visionReview.ts`;
- Value Rebalancing: `vr.ts` (the VR story), `vrDialog.ts`, `vrPending.ts`;
- Infinite Buying: `ib.ts` (the shared story, the first-half case of the engine tests: SOXL, 20 splits, a pool of $10,000, a pre-market price of 60.00 on 2026-12-08), `ibAssumed.ts`, `ibCycleEnd.ts`, `ibCycles.ts`, `ibEarly.ts`, `ibEntries.ts`, `ibPending.ts` (one waiting row per label), `ibSettingsModal.ts` (the settings dialog's harness), `ibSim.ts`;
- the split calendar: `splitCalendar.ts`.
- Code: `apps/web/src/testing/fetchStub.ts` (`installFetchStub`, `restoreFetch`), `apps/web/src/testing/holdFetch.ts` (`holdNext`), `apps/web/src/testing/offline.ts` (`goOffline`), `apps/web/src/testing/scrollShim.ts` (`installScrollShim`), `apps/web/src/testing/ib.ts` (`IB_DETAIL`, `ibDetail`), `apps/web/src/testing/ibPending.ts` (`IB_PENDING_BY_LABEL`)
- Tests: `apps/web/src/testing/fetchStub.test.ts`
