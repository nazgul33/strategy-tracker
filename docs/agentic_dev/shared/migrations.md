# Shared: Database migrations
Scope: how a migration is made and applied, and, per migration that has one, what it changes, what was written by hand and which test covers it.
Read with: [runs-and-locks.md](runs-and-locks.md), [splits.md](splits.md), [capture-and-bot.md](capture-and-bot.md).
Main code: `apps/server/src/db/schema.ts`, `apps/server/drizzle.config.ts`, `apps/server/src/db/client.ts`, `apps/server/db/migrations/`, `apps/server/db/README.md`

## How a migration is made and applied
Edit `apps/server/src/db/schema.ts` or a table file it re-exports (`apps/server/src/db/schema-vr.ts`, `apps/server/src/db/schema-ib.ts`, `apps/server/src/db/schema-ib-sim.ts`, `apps/server/src/db/schema-price-bars.ts`, `apps/server/src/db/schema-split-calendar.ts`, `apps/server/src/db/schema-run-splits.ts`, `apps/server/src/db/schema-vision.ts`, `apps/server/src/db/schema-broker.ts`, `apps/server/src/db/schema-broker-orders.ts`), then run `bun run --cwd apps/server db:generate` (`drizzle-kit generate`), which writes the SQL file and the `meta/` snapshot into `apps/server/db/migrations/` (the files run from `0000_fantastic_thunderbolts.sql` on, with `apps/server/db/migrations/meta/_journal.json`; `0040` and later are noted in [migrations-2.md](migrations-2.md) and [migrations-3.md](migrations-3.md)). The migrations from `0027` on are generated with a name (`drizzle-kit generate --name <name>`), and an earlier migration file is never edited. They are applied automatically at server start: `applyMigrations` in `apps/server/src/db/client.ts` resolves the folder from `process.cwd()`, so every entry point runs from the repo root. `db:migrate` (`drizzle-kit migrate`) exists for a manual apply; `apps/server/drizzle.config.ts` points it at `TEST_DATABASE_URL`, else `DATABASE_URL`, else the local `st_test`. A statement written by hand into a generated file is dropped when the migration is generated again; how long a test pins it is step 4 of the migration commands in [AGENTS.md](../../../AGENTS.md#commands). Production has run every migration up to `0055` (2026-12-27), so the pins of those migrations are removed and no note here names one. The journal's timestamps must strictly increase.
- Code: `apps/server/drizzle.config.ts`, `apps/server/src/db/client.ts` (`applyMigrations`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/migration-sql.test.ts`

## 0007 and 0010: hand-appended backfills
`0007_even_slayback.sql` ends with a hand-appended `UPDATE sim_runs SET draft = 0` (simulations stored before the draft flag are not drafts); `0010_eager_tyger_tiger.sql` adds `orders.reported_at` and ends with a hand-appended `UPDATE orders SET reported_at = NOW() WHERE status = 'stale'` (so the first digest after the deploy does not name every order that ever went stale), and replaces the sim days' single-column index by one on (`sim_run_id`, `trade_date`). The tables were later renamed `mr_*` by `0013`.
- Code: `apps/server/db/migrations/0007_even_slayback.sql`, `apps/server/db/migrations/0010_eager_tyger_tiger.sql`

## 0013 to 0015: the `mr_` split, written by hand
Migrations `0013`–`0015` (the `mr_` split) are hand-written, created with `drizzle-kit generate --custom`: `0013_mr_rename_tables.sql` renames ten tables to `mr_*` in one statement, then seven indexes; `0014_mr_runs.sql` creates `mr_runs` and copies the five moved columns of `strategy_runs` into it with an upsert; `0015_strategy_runs_trim.sql` drops those five columns in one statement; no file both copies into `mr_runs` and drops a column, so every statement is safe to run twice. The `0015` snapshot was aligned with `schema.ts` by hand. The deploy procedure of this change (the precondition of 13 recorded migrations, the dump, the rehearsal, the post-check of 16) is `apps/server/db/README.md`.
- Code: `apps/server/db/migrations/0013_mr_rename_tables.sql`, `apps/server/db/migrations/0014_mr_runs.sql`, `apps/server/db/migrations/0015_strategy_runs_trim.sql`
- Tests: `apps/server/test/db-mr-split.test.ts`

## 0016 to 0019: the VR and IB tables
Plain `drizzle-kit generate` output. `0016_vr_tables.sql` creates the `vr_` tables (four), defined in `apps/server/src/db/schema-vr.ts` and re-exported from `schema.ts`. `0017_vr_capture.sql` creates `vr_pending_fills` (in `schema-vr.ts`) and `capture_choices` (in `schema.ts`). `0018_vr_order_price.sql` adds a nullable `order_price` to `vr_fills` and `vr_pending_fills`. `0019_ib_tables.sql` creates the `ib_` tables (seven), defined in `apps/server/src/db/schema-ib.ts` and re-exported from `schema.ts`.
- Code: `apps/server/db/migrations/0016_vr_tables.sql`, `apps/server/db/migrations/0017_vr_capture.sql`, `apps/server/db/migrations/0018_vr_order_price.sql`, `apps/server/db/migrations/0019_ib_tables.sql`

## 0020 and 0021: the screenshot queue
`0020_capture_choices_trim.sql` drops the question columns of `capture_choices` and changes the values of `answer` to `mr`, `vr`, `cancel`, `pinned`, with a hand-prepended `DELETE FROM` `capture_choices` (the rows it held were open questions of the old shape, at most 24 hours old; a press on one afterwards is answered "expired"). `0021_capture_choices_queue.sql` adds `message_id`, `pinned_run_id` and `asked_at`. Both are `drizzle-kit generate` output.
- Code: `apps/server/db/migrations/0020_capture_choices_trim.sql`, `apps/server/db/migrations/0021_capture_choices_queue.sql`

## 0022: `price_splits`
`0022_price_splits.sql` creates the shared `price_splits` table, defined in `schema.ts`; plain `drizzle-kit generate` output.
- Code: `apps/server/db/migrations/0022_price_splits.sql`

## 0023: IB assumed fills, with a hand-appended `UPDATE`
`0023_ib_assumed_fills.sql` creates `ib_settled_days`, gives `ib_fills` the source `assumed` and the column `order_price`, and gives `ib_runs` the column `assume_from`. It is `drizzle-kit generate` output with a hand-appended `UPDATE` that sets `assume_from` on existing runs to New York's tomorrow (the UTC time minus four hours, plus one day: the database runs on UTC).
- Code: `apps/server/db/migrations/0023_ib_assumed_fills.sql`

## 0024: `ib_day_logs` as MEDIUMTEXT
`0024_ib_day_logs_mediumtext.sql` makes `state_json` and `explain_json` of `ib_day_logs` MEDIUMTEXT; plain generated output.
- Code: `apps/server/db/migrations/0024_ib_day_logs_mediumtext.sql`

## 0025 and 0026: IB screenshot rows and their review records
`0025_ib_pending_fills.sql` creates `ib_pending_fills` (defined in `schema-ib.ts`) and adds `ib` to the answers of `capture_choices`; plain `drizzle-kit generate` output. `0026_ib_vision_reviews.sql` creates `ib_vision_reviews` (in `schema-ib.ts`) and adds six nullable columns to `ib_pending_fills`: `detected_side`, `detected_shares`, `detected_price`, `detected_fee`, `detected_filled_on`, `detected_at` (existing rows keep them null); plain output. Both the table and the columns were dropped by 0055 ([migrations-2.md](migrations-2.md#0055-the-per-strategy-read-columns-and-review-tables-are-dropped)).
- Code: `apps/server/db/migrations/0025_ib_pending_fills.sql`, `apps/server/db/migrations/0026_ib_vision_reviews.sql`

## 0027 to 0030: intraday candles and their holds
All plain output, and none edits an earlier one. `0027_price_bars.sql` (`drizzle-kit generate --name price_bars`) creates `price_bars` and `price_bar_tickers`, defined in `apps/server/src/db/schema-price-bars.ts` and re-exported from `schema.ts`. `0028_price_bar_holds.sql` (`drizzle-kit generate --name price_bar_holds`) adds `held_at`, a nullable timestamp, to `price_bar_tickers`; `0027` is not edited. `0029_price_bar_hold_evidence.sql` (`drizzle-kit generate --name price_bar_hold_evidence`) adds `held_compared` and `held_differed` (INT) and `held_factor_ppm` (BIGINT), all nullable (existing rows keep them null); `0028` is not edited. `0030_price_bar_hold_scope.sql` (`drizzle-kit generate --name price_bar_hold_scope`) adds `held_through` and `restarted_on`, nullable DATE (existing rows keep them null); `0029` is not edited.
- Code: `apps/server/db/migrations/0027_price_bars.sql`, `apps/server/db/migrations/0028_price_bar_holds.sql`, `apps/server/db/migrations/0029_price_bar_hold_evidence.sql`, `apps/server/db/migrations/0030_price_bar_hold_scope.sql`

## 0031: the split calendar
`0031_split_calendar.sql` (`drizzle-kit generate --name split_calendar`, plain) creates the shared `split_calendar` table, defined in `apps/server/src/db/schema-split-calendar.ts` and re-exported from `schema.ts`, and adds `asked_at`, a nullable timestamp, to `price_bar_tickers` (existing rows keep it null); `0030` is not edited.
- Code: `apps/server/db/migrations/0031_split_calendar.sql`

## 0032 and 0033: a fill's place and IB day notices
`0032_ib_fill_place.sql` (`drizzle-kit generate --name ib_fill_place`, plain) adds `day_part`, ENUM `before-close`, `close`, `after-close`, NOT NULL DEFAULT `close`, to `ib_fills`, so every existing fill keeps `close`. `0033_ib_day_notices.sql` (`drizzle-kit generate --name ib_day_notices`, plain) creates `ib_day_notices` (in `schema-ib.ts`, primary key `run_id`, `trade_date`, `kind`); `0032` is not edited.
- Code: `apps/server/db/migrations/0032_ib_fill_place.sql`, `apps/server/db/migrations/0033_ib_day_notices.sql`

## 0034: candles a simulation uses
`0034_price_bar_use.sql` (`drizzle-kit generate --name price_bar_use`, plain) adds `sim` to the `source` of `price_bar_tickers` and the nullable DATE columns `sim_used_on`, `used_on` and `removal_told_on` (existing rows keep them null); `0033` is not edited.
- Code: `apps/server/db/migrations/0034_price_bar_use.sql`

## 0035: the IB simulator's tables
`0035_ib_sims.sql` (`drizzle-kit generate --name ib_sims`, plain) creates the three `ib_sim_` tables, `ib_sim_runs`, `ib_sim_cycles` and `ib_sim_days`, defined in `apps/server/src/db/schema-ib-sim.ts` and re-exported from `schema.ts`; `0034` is not edited.
- Code: `apps/server/db/migrations/0035_ib_sims.sql`

## 0036 and 0037: the IB reverse settings
`0036_ib_reverse_threshold.sql` (`drizzle-kit generate --name ib_reverse_threshold`, plain) adds `reverse_above_tenths`, nullable INT, to `ib_runs` and `ib_cycles` and creates `ib_reverse_changes` (in `schema-ib.ts`); existing runs and cycles keep null, which is N − 1; `0035` is not edited. `0037_ib_reverse_price.sql` (`drizzle-kit generate --name ib_reverse_price`, plain) adds `reverse_on_price`, BOOLEAN NOT NULL DEFAULT false, to `ib_runs`, `ib_cycles` and `ib_reverse_changes` (existing rows read false); `0036` is not edited.
- Code: `apps/server/db/migrations/0036_ib_reverse_threshold.sql`, `apps/server/db/migrations/0037_ib_reverse_price.sql`

## 0038: IB settle records, with a hand-prepended `UPDATE`
`0038_ib_settles.sql` creates `ib_settles` (in `schema-ib.ts`: `how` ENUM `assumed`, `manual`, `close`; `ended_cycle` BOOLEAN; `fill_high_id` and `correction_high_id` INT), adds `settle_id`, nullable INT, to `ib_fills` and `ib_settled_days` and `order_kind`, nullable VARCHAR(16), to `ib_pending_fills`, and takes `fill` and `capture` off `ib_settled_days.how`. It is `drizzle-kit generate --name ib_settles` output with a hand-prepended first statement, `UPDATE ib_settled_days SET how = 'manual' WHERE how IN ('fill','capture')`; `0037` is not edited.
- Code: `apps/server/db/migrations/0038_ib_settles.sql`

## 0039: IB split holds and kept-apart owner's splits
`0039_ib_splits.sql` (`drizzle-kit generate --name ib_splits`, plain) adds to `ib_holds` `split_trigger` (ENUM `closes`, `missing`, `premarket`) and `price_before` and `price_after` (BIGINT), all nullable; adds `split-fraction` to the enum of `ib_day_notices.kind`; and adds `kept_apart`, BOOLEAN NOT NULL DEFAULT false, to `price_splits`. Existing holds keep the evidence null and read their closes as stored now, and every existing owner's row reads `kept_apart` false. `0038` is not edited. The journal's `when` of `0039` is the timestamp of the plan prototype's earlier apply to `st_test` (1796471388401), which is harmless and is not to be "fixed".
- Code: `apps/server/db/migrations/0039_ib_splits.sql`, `apps/server/db/migrations/meta/_journal.json`

The notes of 0040 to 0059 are in [migrations-2.md](migrations-2.md), the later ones in [migrations-3.md](migrations-3.md).
