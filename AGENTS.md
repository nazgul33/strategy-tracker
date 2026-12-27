# strategy-tracker

## Important Directive for Agents.
- You must respond exclusively in English. Never use Chinese (Hanzi) or Russian (Cyrillic) characters under any circumstances, even for code comments or proper nouns.
- You can use English and/or Korean for UX string resources.
- You should default to subagent development with dedicated worktree unless instructed otherwise
- Never write any file or run destructive commands outside of git protected directories without asking.

### Model preferences
- If Anthropic/Claude is available, Opus 5.6 medium for overall design and plan, Sonnet 5.6 medium or high for implementation depending on size of the task. When UX building is the main theme of a task, plan and design using Fable 5.2 medium
- In case Anthropic/Claude is not available, and Qwen4, Qwen3.8, Glimmer 1.5 models can be used.

## Project overview

Self-hosted stock trade strategy tracker (Bun + TypeScript monorepo). Tracks mean-reversion, Value Rebalancing (VR) and Infinite Buying (IB) strategy runs, captures mean-reversion, VR and IB fills via screenshots (or reads them from a Meritz account for a run tied to one), and manages sell orders. One owner uses it through a web app and a private Telegram bot; the owner places every order at the broker, and the app plans the orders, books the fills and keeps the books. Mean reversion splits a run's pool into buckets and plans each trading morning a limit-on-close buy into a free bucket and, per held bucket, a target sell and an optional cut-loss stop, or a market sell once the bucket is aged past 20. Value Rebalancing keeps a target stock value V for one ticker over two-week cycles, each with a band around V and a ladder of limit orders, and computes its books from the fills and cash movements on every read. Infinite Buying (the V4.0 method) spends a cycle's pool on one ticker over N turns, sends the day's orders on Telegram at 04:30 New York, and replays shares, cash, T and mode from fills, corrections, holds, stored prices and recorded splits, assuming fills from the day's close and candles until the owner settles the day. Start at [`docs/agentic_dev/README.md`](docs/agentic_dev/README.md).

## Agent docs

The detail of every strategy and subsystem lives in the indexed tree under `docs/agentic_dev/`, not here.

| Index | Covers |
| --- | --- |
| [`docs/agentic_dev/README.md`](docs/agentic_dev/README.md) | The root index: the folders, how to read the tree, the fact format. |
| [`docs/agentic_dev/strategies/mr/README.md`](docs/agentic_dev/strategies/mr/README.md) | Mean reversion: runs, buckets, orders and fills, the engine, booking and edits, screenshot fills, the simulator, web, Telegram, routes. |
| [`docs/agentic_dev/strategies/vr/README.md`](docs/agentic_dev/strategies/vr/README.md) | Value Rebalancing: runs, cycles and the ladder, books, screenshot fills, web, Telegram, routes. |
| [`docs/agentic_dev/strategies/ib/README.md`](docs/agentic_dev/strategies/ib/README.md) | Infinite Buying: states, the engine, T and replay, reverse mode, the 04:30 job, assumed fills, writes and cycle ends, settles, splits, screenshot intake, the cycle view, the simulator, web, Telegram, routes, the feature history. |
| [`docs/agentic_dev/shared/README.md`](docs/agentic_dev/shared/README.md) | What every strategy uses: run status and locks, the bot and capture queue, vision review, notices, prices and closes, recorded splits, intraday candles, the split calendar, the dashboard, the job schedule, settings, the web shell, stored timestamps, the migrations. |
| [`docs/agentic_dev/platforms/README.md`](docs/agentic_dev/platforms/README.md) | The trading platforms: the platform layer and registry, the Meritz client and reads, accounts and secrets, the broker tables, account runs (run links, orders and fills, sweeps, the live connection and notice stream, Telegram), the routes, the web side and the check script. |
| [`docs/agentic_dev/testing/README.md`](docs/agentic_dev/testing/README.md) | The test detail: DB-gated suites and scratch databases, fixtures and fakes, the e2e smoke stories, the demo seed, the measuring scripts. |

Rules for the tree:
- **Read**: start at `docs/agentic_dev/README.md`, open the one strategy, shared, platforms or testing index your task belongs to, then only the topic file the task needs. Do not load a whole folder.
- **Write**: behavior, rules, routes, error codes, UX wording, Telegram texts and test stories go into the topic file that owns them, never into `AGENTS.md`. `AGENTS.md` changes only for project-wide rules, commands, the test matrix, the repo map and the pointer table above.
- **Same change**: a commit that changes behavior updates its topic file in the same commit; a new, renamed or removed symbol or file named in a `Code:` line is updated with it (the checker fails otherwise). A new topic gets a new file and a row in its folder's `README.md`; a new folder gets an index linked from `docs/agentic_dev/README.md` and from the table above.
- **One home per fact**: a fact is written once, in the topic file that owns it; elsewhere it is a relative link to that file's heading (from an IB topic, `[the candle job](../../shared/candles-job.md#...)`).
- **The fact format**: as [the root index](docs/agentic_dev/README.md#the-fact-format) gives it: a header (`# <Strategy, Shared, Platforms or Testing>: <Topic>`, `Scope:`, `Read with:`, `Main code:`), then one rule or one tight group of rules per `##` section, each followed by a `- Code:` line (a path, then its symbols in parentheses) and, where they exist, `- Tests:` and `- Spec:` lines. Present tense; history only in a closing `## Removed or legacy` list (a removed route or symbol an agent might search for, old stored rows that still read differently), known limits in `## Known limits`, one line each, linking the feature's followups file.
- **Paths**: every path is repo-root relative and in backticks (`apps/server/src/domain/ib/settle.ts`, never `domain/ib/settle.ts`), with no line numbers. A bare file name (`settle.ts`) is allowed only where its table or list names the file's folder; the checker checks that a file of that name exists. A Markdown link between two docs is relative to the linking file.
- **Size**: an index `README.md` at most 8 KB (8192 bytes), a topic file at most 25 KB (25600 bytes), `AGENTS.md` at most 32 KB (32768 bytes). Over the cap, split the file and update its index.
- **Design record**: specs, plans, followups and decisions stay in `docs/superpowers/`. When a feature is built, its as-built rules go into the topic files, and its spec, plan and followups file get one line in the folder's design record: `docs/agentic_dev/strategies/ib/history.md` for Infinite Buying, `design-record.md` of the MR, VR, shared, platforms or testing folder otherwise. Agent docs do not restate a spec's reasoning.
- **Truth order**: code, then agent docs, then specs. A doc found wrong is fixed in the same change as the work that found it.
- **The checker**: `bun test` runs `scripts/agentic-docs.test.ts` (its rules are in `scripts/agentic-docs-check.ts`, with `scripts/agentic-docs-md.ts` and `scripts/agentic-docs-repo.ts`): every backticked path under `apps/`, `packages/`, `scripts/`, `docs/` or `resources/` exists (one ending in `/` must be a folder); every backticked bare file name ending in `.ts`, `.tsx`, `.sql`, `.json`, `.md` or `.sh` is the name of a file at the root or under those folders or `prod_helpers/` (`node_modules` left out), except in a `## Removed or legacy` section; a path or a bare name may be a glob (`*`, `?` or `{`), which passes when it matches at least one file or folder (a bare name: at least one file name); every backticked span of a `Code:` line outside its parentheses is a repo-root path or a `<placeholder>`; every `Code:` symbol occurs as a whole word in its file, or in one of the files its glob or folder takes in (the word is the symbol cut at its first `(`, a trailing `.*` of a catalog family taken off, then cut at its last `.`; a hyphen counts as part of the word, and an occurrence in a comment counts); every topic is linked from its folder index, every folder index from the root index and every index from this file; every relative link and anchor resolves (a link starting with `/` from the repo root); paths and bare names inside a fenced block are checked like any other, but a fenced block's headings make no anchors, and its links, like a link inside backticks, are not checked; every file is under its cap; and no Hanzi or Cyrillic character appears. It must pass.

## Repo map

- Root: `package.json` (Bun workspaces `packages/*` and `apps/*`; `test` and `typecheck` scripts), `README.md` (the owner's document), `AGENTS.md`.
- `Dockerfile`, `docker-compose.yml`: the container image and its compose file; `staging-rehearsal.compose.yml`: the staging rehearsal's compose override; `prod_helpers/`: scripts that build and push the image and run the production and staging containers.
- `resources/trade_images/`: sample broker screenshots (`resources/trade_images/mpop/`; `resources/trade_images/mpop/stop/` holds stop-order samples; `resources/trade_images/samples/` holds the samples pulled from production; `resources/trade_images/expected.json` is the expected table of all of them).
- `docs/agentic_dev/`: the agent docs (see "Agent docs"). `docs/superpowers/`: the design record (`docs/superpowers/specs/`, `docs/superpowers/plans/`, `docs/superpowers/followups/`, `docs/superpowers/decisions/`).
- `packages/`: libraries that never import `apps/`; each has its source (`packages/*/src`), its tests (`packages/*/test`), a package.json and a tsconfig.json.
  - `packages/core/`: money in bigint myriadths, mean reversion's bucket, run state and order types and their fill arithmetic, `ISODate` and `DomainError`, which every strategy uses, and the shared pending pairing, split figures, vision time limit and capture limits.
  - `packages/calendar/`: the NYSE trading calendar (static data) and its online cross-check.
  - `packages/market-data/`: the price provider (daily bars, last close, pre-market price, intraday candles, split events, request limits) and the split calendar reader.
  - `packages/strategies/`: the strategy engines: mean reversion, Value Rebalancing, Infinite Buying (`packages/strategies/src/ib/`: books, replay, orders, assumption, take-profit, reverse schedule).
  - `packages/ingest/`: screenshot reading: the vision prompt, the extraction and validation of fills.
  - `packages/telegram/`: the grammY bot, the message renderers and the en/ko Telegram catalogs.
  - `packages/brokers/`: the platform types, the registry, the Meritz adapter (reads and the notice stream) and the fake platform.
- `apps/server/`: the server (Hono over MariaDB with Drizzle); `apps/server/src/main.ts` wires and starts everything.
  - `apps/server/src/db/`: the Drizzle schema files and the repositories.
  - `apps/server/src/domain/`: the rules over stored data (`apps/server/src/domain/mr/`, `apps/server/src/domain/vr/` and `apps/server/src/domain/ib/` per strategy, `apps/server/src/domain/broker/` for account runs).
  - `apps/server/src/http/`: the app, the session auth and the routes (`apps/server/src/http/routes/`).
  - `apps/server/src/pipeline/`: the scheduled jobs and their cron table (`apps/server/src/pipeline/wire.ts`).
  - `apps/server/src/wire/`: dependency wiring, Telegram messages and buttons, notices, the capture route and queue, start-up sweeps.
  - `apps/server/src/market/`: the bar cache, the candle collector and its terms checks, the split recorder.
  - `apps/server/src/sim/`: the mean-reversion and Infinite Buying simulators.
  - `apps/server/db/migrations/`: the SQL migrations and their snapshots (`apps/server/db/migrations/meta/`); `apps/server/test/`: the server tests.
- `apps/web/`: the web app (React, Vite, Tailwind).
  - `apps/web/src/`: `apps/web/src/App.tsx`, `apps/web/src/routes.ts` (hash addresses), the clients and wire types (`apps/web/src/api*.ts`), `apps/web/src/pages/`, `apps/web/src/components/` (shared ones, then a folder each for forms, MR, VR, IB, the pending review, settings and broker accounts: `apps/web/src/components/mr/`, `apps/web/src/components/broker`), `apps/web/src/i18n/` (the en/ko catalogs) and `apps/web/src/testing/` (test fixtures); tests sit next to their files.
- `scripts/`: the operator e2e smoke, the demo seed, the pending demo, the measuring scripts, the broker check, the vision sample tools, the DB test session preload, the staging rehearsal's fake market and seed, and the agent docs checker.

## Commands

- `bun install`
- `bun test`
- `bun run typecheck` (packages + apps/server incl. test/ via `tsc -b`; apps/web + scripts directly)
- `bun run dev` is a pointer, not a server — run `bun run --cwd apps/server dev` (or `bun run --cwd apps/web dev`)
- `docker compose up` (app listens on 127.0.0.1:8080 by default)
- E2E smoke (see Test matrix for the scratch DB): `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`
- Demo seed for looking at the IB pages in a browser (not a test), from the repo root: `bun scripts/demo-seed.ts [database] [--at <ISO instant>]`; what it builds, its refusals and how to serve it: [`docs/agentic_dev/testing/tools.md`](docs/agentic_dev/testing/tools.md#the-demo-seed).
- Pending demo seed, to try Confirm checked in a browser (not a test), from the repo root: `bun --no-env-file scripts/demo-pending.ts [database] [--at <ISO instant>]`; it drops and recreates a `st_demo_*` database (default `st_demo_pending`) and builds the stories; what it builds and its refusals: [`docs/agentic_dev/testing/demo-pending.md`](docs/agentic_dev/testing/demo-pending.md).
- Pending demo server, from the repo root: `bun --no-env-file scripts/demo-pending-serve.ts [database] [--port <n>]` builds the web app and serves that database beside a fake vision endpoint, with the upload pictures and the samples; the six-key environment and the days they land on: [`docs/agentic_dev/testing/demo-pending.md`](docs/agentic_dev/testing/demo-pending.md#the-serve-script-runs-the-demo-database-with-the-fake-endpoint-beside-it).
- Staging split rehearsal (staging only, never production), from the repo root: fake market `bun --no-env-file scripts/staging-market.ts serve`, seed `bun --no-env-file scripts/staging-seed.ts [--close-only]`; the owner's steps are the README section "Rehearsing a split in staging", the as-built rules are in [`docs/agentic_dev/testing/staging-rehearsal.md`](docs/agentic_dev/testing/staging-rehearsal.md).
- `BROKER_SECRET_KEY` (32 bytes, base64) turns on broker accounts; see [accounts and secrets](docs/agentic_dev/platforms/accounts-and-secrets.md).
- Broker check (the owner's own account, read-only, never in tests): `DATABASE_URL=... BROKER_SECRET_KEY=... bun --no-env-file scripts/broker-check.ts "<nickname>" [--ticker T]`; see [the check script](docs/agentic_dev/platforms/meritz.md#the-check-script).
- Drizzle migrations (every migration's notes, what was edited by hand and which test pins it: [`docs/agentic_dev/shared/migrations.md`](docs/agentic_dev/shared/migrations.md) up to 0039, [`docs/agentic_dev/shared/migrations-2.md`](docs/agentic_dev/shared/migrations-2.md) to 0059, [`docs/agentic_dev/shared/migrations-3.md`](docs/agentic_dev/shared/migrations-3.md) from 0060; new notes go into the last):
  1. Edit `apps/server/src/db/schema.ts` (or a file it re-exports, `apps/server/src/db/schema-*.ts`).
  2. Run `bun run --cwd apps/server db:generate`; it writes the SQL into `apps/server/db/migrations/` and the snapshots into `apps/server/db/migrations/meta/`.
  3. Migrations are applied at server start-up (`applyMigrations` in `apps/server/src/db/client.ts`, resolved from `process.cwd()`), so every entry point runs from the repo root.
  4. A statement edited by hand must be pinned in a `migration-sql*` test (`apps/server/test/migration-sql*.test.ts`), because regenerating a migration drops it.

## Test matrix

| What | Needs DB | Command |
| --- | --- | --- |
| Unit suites (`packages/*/test`, `apps/server/test/*` except `apps/server/test/db*.test.ts` and `apps/server/test/bars-db.test.ts`, `apps/web`, `scripts/*.test.ts`) | no | `bun test` — the DB-gated files (`apps/server/test/db*.test.ts`, `apps/server/test/bars-db.test.ts` and `scripts/demo-pending-mask.test.ts`) each self-skip without `TEST_DATABASE_URL` (their DB tests skip) |
| DB integration | yes | `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` |
| Operator E2E smoke | yes | `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` (run from repo root) |

With `TEST_DATABASE_URL` set, `bun test` first runs the preload `scripts/test-db-session.ts` (`bunfig.toml`): the whole DB suite runs in a fresh `st_t_*` database that the session creates, migrates and drops, so no test relies on rows a database already holds and `st_test` itself is not written.

`scripts/e2e.ts` never touches the `st_test` tables: it creates a fresh `st_e2e_*` scratch DB, runs migrations on it, drives the real HTTP app + capture pipeline against it (fake vision endpoint on 127.0.0.1), and always drops the scratch DB — including on failure. (The DB suite likewise creates and drops its own scratch databases: `st_janitor_*` in `apps/server/test/db-vision-janitor.test.ts`, `st_simlist_*` in `apps/server/test/db-mr-sim-list.test.ts`, `st_mrsplit_*` in `apps/server/test/db-mr-split.test.ts`, `st_mig42_*` in `apps/server/test/db-migration-0042.test.ts`, `st_mig46_*` in `apps/server/test/db-migration-0046.test.ts`, `st_mig52_*` in `apps/server/test/db-migration-0052.test.ts`, `st_mig60_*` in `apps/server/test/db-migration-0060.test.ts` and `st_calendar_*` in `apps/server/test/db-split-calendar.test.ts`.) Bars, closes, split events and the calendar cross-check are injected, so it works offline.

- Test DB: `docker run -d --name st-mariadb-test -e MARIADB_ROOT_PASSWORD=test -e MARIADB_DATABASE=st_test -p 127.0.0.1:3307:3306 mariadb:11`

## Calendar data maintenance

The NYSE calendar is committed static data (`NYSE_YEARS` in `packages/calendar/src/nyse-data.ts`, currently 2024–2028; add the next year as plain entries — holidays carry `en`/`ko` names, early closes carry ET times). Outside the covered years `dayInfo()` degrades to weekends-only, so every weekday looks open. There is no regen script; edit the table by hand and extend `packages/calendar/test/calendar.test.ts`. The app nudges allowed chats every Dec 1 (cron in `apps/server/src/pipeline/wire.ts`) and names the year the table lacks (nothing is sent when next year is covered); a missing year for today is warned about each trading morning (`calendar-uncovered`). The 04:30 IB passes and the 07:30 morning cross-check against `howmanytradingdays.com` (`packages/calendar/src/crosscheck.ts`) as a second line of defense, one answered request a trading day in total (a failed one is asked again), and only while some run is active or paused: the IB job stops on the outside calendar's "closed" (`ib-market-closed`). An unscheduled closure is a hand edit of the table plus a redeploy before the next 04:30.

## Conventions

- No source file > ~300 lines; split by responsibility; no flat god-modules.
- `packages/*` never import `apps/*`.
- Money via `@st/core/money` bigint myriadths — never float; cost in integer ppm.
- Strategy-specific tables carry a prefix (`mr_` mean reversion; `vr_` value rebalancing; `ib_` infinite buying). Shared tables: `strategy_runs`, `captures`, `capture_images`, `capture_choices`, `notifications`, `settings`, `price_history`, `price_splits`, `price_split_pending`, `price_bars`, `price_bar_tickers`, `split_calendar`, `vision_calls`, `capture_reads`, `vision_reviews`, `run_split_answers`, `run_split_asks`, `bar_coverage`, `broker_accounts`, `broker_account_reads`, `broker_symbols`, `run_brokers`, `broker_orders`, `broker_fills`.
- In `apps/`, strategy code says its strategy: a file in a strategy folder (`apps/server/src/domain/mr/`, `apps/server/src/domain/vr/`, `apps/server/src/domain/ib/`, `apps/web/src/components/mr/` and its neighbours) by the folder, with no prefix needed on its name; any other file by `mr`, `vr` or `ib` as a part of its name (`mr-booking-deps.ts`, `repos-ib.ts`, `api.vr.ts`; `Mr`, `Vr`, `Ib` in `apps/web/src/pages/`). A file with no strategy in its path is shared or mixed (the few kept exceptions: `docs/superpowers/followups/2026-12-26-mr-naming-followups.md`). Each strategy's routes are under `/api/mr`, `/api/vr` and `/api/ib`.
- All user-facing copy via en/ko catalogs.
- Stored timestamps are UTC: every DB session runs in UTC, and a plain `YYYY-MM-DD HH:MM:SS` on the wire is UTC ([`docs/agentic_dev/shared/timestamps.md`](docs/agentic_dev/shared/timestamps.md)).
- Schedules in `America/New_York`.
- `fetch` always injectable for tests.
- Commit style: `feat|fix|docs|test|refactor|chore:`.
