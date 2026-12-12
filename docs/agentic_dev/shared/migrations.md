# Shared: Database migrations
Scope: how a migration is made and applied, and, per migration that has one, what it changes, what was written by hand and which test pins it.
Read with: [runs-and-locks.md](runs-and-locks.md), [splits.md](splits.md), [capture-and-bot.md](capture-and-bot.md).
Main code: `apps/server/src/db/schema.ts`, `apps/server/drizzle.config.ts`, `apps/server/src/db/client.ts`, `apps/server/db/migrations/`, `apps/server/db/README.md`

## How a migration is made and applied
Edit `apps/server/src/db/schema.ts` or a table file it re-exports (`apps/server/src/db/schema-vr.ts`, `apps/server/src/db/schema-ib.ts`, `apps/server/src/db/schema-ib-sim.ts`, `apps/server/src/db/schema-price-bars.ts`, `apps/server/src/db/schema-split-calendar.ts`), then run `bun run --cwd apps/server db:generate` (`drizzle-kit generate`), which writes the SQL file and the `meta/` snapshot into `apps/server/db/migrations/` (the files run from `0000_fantastic_thunderbolts.sql` to `0039_ib_splits.sql`, with `apps/server/db/migrations/meta/_journal.json`). The migrations from `0027` on are generated with a name (`drizzle-kit generate --name <name>`), and an earlier migration file is never edited. They are applied automatically at server start: `applyMigrations` in `apps/server/src/db/client.ts` resolves the folder from `process.cwd()`, so every entry point runs from the repo root. `db:migrate` (`drizzle-kit migrate`) exists for a manual apply; `apps/server/drizzle.config.ts` points it at `TEST_DATABASE_URL`, else `DATABASE_URL`, else the local `st_test`. A statement written by hand into a generated file is dropped when the migration is generated again, so every such statement is pinned in a `migration-sql*` test (`apps/server/test/migration-sql.test.ts` and the `apps/server/test/migration-sql-*.test.ts` files). The journal's timestamps must strictly increase.
- Code: `apps/server/drizzle.config.ts`, `apps/server/src/db/client.ts` (`applyMigrations`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/migration-sql.test.ts`

## 0007 and 0010: hand-appended backfills
`0007_even_slayback.sql` ends with a hand-appended `UPDATE sim_runs SET draft = 0` (simulations stored before the draft flag are not drafts); `0010_eager_tyger_tiger.sql` adds `orders.reported_at` and ends with a hand-appended `UPDATE orders SET reported_at = NOW() WHERE status = 'stale'` (so the first digest after the deploy does not name every order that ever went stale), and replaces the sim days' single-column index by one on (`sim_run_id`, `trade_date`). Both backfills are pinned in `apps/server/test/migration-sql.test.ts`. The tables were later renamed `mr_*` by `0013`.
- Code: `apps/server/db/migrations/0007_even_slayback.sql`, `apps/server/db/migrations/0010_eager_tyger_tiger.sql`
- Tests: `apps/server/test/migration-sql.test.ts`, `apps/server/test/db-migration-0007.test.ts`, `apps/server/test/db-migration-0010.test.ts`

## 0013 to 0015: the `mr_` split, written by hand
Migrations `0013`–`0015` (the `mr_` split) are hand-written, created with `drizzle-kit generate --custom`, and pinned in `apps/server/test/migration-sql.test.ts`: `0013_mr_rename_tables.sql` renames ten tables to `mr_*` in one statement, then seven indexes; `0014_mr_runs.sql` creates `mr_runs` and copies the five moved columns of `strategy_runs` into it with an upsert; `0015_strategy_runs_trim.sql` drops those five columns in one statement; no file both copies into `mr_runs` and drops a column, so every statement is safe to run twice. The `0015` snapshot was aligned with `schema.ts` by hand. The deploy procedure of this change (the precondition of 13 recorded migrations, the dump, the rehearsal, the post-check of 16) is `apps/server/db/README.md`.
- Code: `apps/server/db/migrations/0013_mr_rename_tables.sql`, `apps/server/db/migrations/0014_mr_runs.sql`, `apps/server/db/migrations/0015_strategy_runs_trim.sql`
- Tests: `apps/server/test/migration-sql.test.ts`, `apps/server/test/db-mr-split.test.ts`

## 0016 to 0019: the VR and IB tables
Plain `drizzle-kit generate` output. `0016_vr_tables.sql` creates the `vr_` tables (four), defined in `apps/server/src/db/schema-vr.ts` and re-exported from `schema.ts`. `0017_vr_capture.sql` creates `vr_pending_fills` (in `schema-vr.ts`) and `capture_choices` (in `schema.ts`). `0018_vr_order_price.sql` adds a nullable `order_price` to `vr_fills` and `vr_pending_fills`. `0019_ib_tables.sql` creates the `ib_` tables (seven), defined in `apps/server/src/db/schema-ib.ts` and re-exported from `schema.ts`. Each is pinned in `apps/server/test/migration-sql.test.ts` as touching no other table.
- Code: `apps/server/db/migrations/0016_vr_tables.sql`, `apps/server/db/migrations/0017_vr_capture.sql`, `apps/server/db/migrations/0018_vr_order_price.sql`, `apps/server/db/migrations/0019_ib_tables.sql`
- Tests: `apps/server/test/migration-sql.test.ts`

## 0020 and 0021: the screenshot queue
`0020_capture_choices_trim.sql` drops the question columns of `capture_choices`, with a hand-prepended `DELETE FROM` `capture_choices` (the rows it held were open questions of the old shape, at most 24 hours old; a press on one afterwards is answered "expired"). `0021_capture_choices_queue.sql` adds `message_id`, `pinned_run_id` and `asked_at`. Both are `drizzle-kit generate` output, pinned in `apps/server/test/migration-sql.test.ts`.
- Code: `apps/server/db/migrations/0020_capture_choices_trim.sql`, `apps/server/db/migrations/0021_capture_choices_queue.sql`
- Tests: `apps/server/test/migration-sql.test.ts`

## 0022: `price_splits`
`0022_price_splits.sql` creates the shared `price_splits` table, defined in `schema.ts`; plain `drizzle-kit generate` output, pinned in `apps/server/test/migration-sql.test.ts`.
- Code: `apps/server/db/migrations/0022_price_splits.sql`
- Tests: `apps/server/test/migration-sql.test.ts`

## 0023: IB assumed fills, with a hand-appended `UPDATE`
`0023_ib_assumed_fills.sql` creates `ib_settled_days`, gives `ib_fills` the source `assumed` and the column `order_price`, and gives `ib_runs` the column `assume_from`. It is `drizzle-kit generate` output with a hand-appended `UPDATE` that sets `assume_from` on existing runs to New York's tomorrow (the UTC time minus four hours, plus one day: the database runs on UTC), pinned in `apps/server/test/migration-sql.test.ts` because regenerating the migration drops it.
- Code: `apps/server/db/migrations/0023_ib_assumed_fills.sql`
- Tests: `apps/server/test/migration-sql.test.ts`

## 0024: `ib_day_logs` as MEDIUMTEXT
`0024_ib_day_logs_mediumtext.sql` makes `state_json` and `explain_json` of `ib_day_logs` MEDIUMTEXT; plain generated output, pinned in `apps/server/test/migration-sql.test.ts`.
- Code: `apps/server/db/migrations/0024_ib_day_logs_mediumtext.sql`
- Tests: `apps/server/test/migration-sql.test.ts`

## 0025 and 0026: IB screenshot rows and their review records
`0025_ib_pending_fills.sql` creates `ib_pending_fills` (defined in `schema-ib.ts`) and adds `ib` to the answers of `capture_choices`; plain `drizzle-kit generate` output, pinned in `apps/server/test/migration-sql-ib-pending.test.ts`. `0026_ib_vision_reviews.sql` creates `ib_vision_reviews` (in `schema-ib.ts`) and adds six nullable columns to `ib_pending_fills`: `detected_side`, `detected_shares`, `detected_price`, `detected_fee`, `detected_filled_on`, `detected_at` (existing rows keep them null); plain output, pinned in `apps/server/test/migration-sql-ib-vision.test.ts`.
- Code: `apps/server/db/migrations/0025_ib_pending_fills.sql`, `apps/server/db/migrations/0026_ib_vision_reviews.sql`
- Tests: `apps/server/test/migration-sql-ib-pending.test.ts`, `apps/server/test/migration-sql-ib-vision.test.ts`

## 0027 to 0030: intraday candles and their holds
All plain output, each pinned whole in `apps/server/test/migration-sql-price-bars.test.ts`, and none edits an earlier one. `0027_price_bars.sql` (`drizzle-kit generate --name price_bars`) creates `price_bars` and `price_bar_tickers`, defined in `apps/server/src/db/schema-price-bars.ts` and re-exported from `schema.ts`. `0028_price_bar_holds.sql` (`drizzle-kit generate --name price_bar_holds`) adds `held_at`, a nullable timestamp, to `price_bar_tickers`; `0027` is not edited. `0029_price_bar_hold_evidence.sql` (`drizzle-kit generate --name price_bar_hold_evidence`) adds `held_compared` and `held_differed` (INT) and `held_factor_ppm` (BIGINT), all nullable (existing rows keep them null); `0028` is not edited. `0030_price_bar_hold_scope.sql` (`drizzle-kit generate --name price_bar_hold_scope`) adds `held_through` and `restarted_on`, nullable DATE (existing rows keep them null); `0029` is not edited.
- Code: `apps/server/db/migrations/0027_price_bars.sql`, `apps/server/db/migrations/0028_price_bar_holds.sql`, `apps/server/db/migrations/0029_price_bar_hold_evidence.sql`, `apps/server/db/migrations/0030_price_bar_hold_scope.sql`
- Tests: `apps/server/test/migration-sql-price-bars.test.ts`

## 0031: the split calendar
`0031_split_calendar.sql` (`drizzle-kit generate --name split_calendar`, plain) creates the shared `split_calendar` table, defined in `apps/server/src/db/schema-split-calendar.ts` and re-exported from `schema.ts`, and adds `asked_at`, a nullable timestamp, to `price_bar_tickers` (existing rows keep it null); pinned whole in `apps/server/test/migration-sql-split-calendar.test.ts`; `0030` is not edited.
- Code: `apps/server/db/migrations/0031_split_calendar.sql`
- Tests: `apps/server/test/migration-sql-split-calendar.test.ts`

## 0032 and 0033: a fill's place and IB day notices
`0032_ib_fill_place.sql` (`drizzle-kit generate --name ib_fill_place`, plain) adds `day_part`, ENUM `before-close`, `close`, `after-close`, NOT NULL DEFAULT `close`, to `ib_fills`, so every existing fill keeps `close`; pinned whole in `apps/server/test/migration-sql-ib-place.test.ts`. `0033_ib_day_notices.sql` (`drizzle-kit generate --name ib_day_notices`, plain) creates `ib_day_notices` (in `schema-ib.ts`, primary key `run_id`, `trade_date`, `kind`); pinned whole in `apps/server/test/migration-sql-ib-notices.test.ts`; `0032` is not edited.
- Code: `apps/server/db/migrations/0032_ib_fill_place.sql`, `apps/server/db/migrations/0033_ib_day_notices.sql`
- Tests: `apps/server/test/migration-sql-ib-place.test.ts`, `apps/server/test/migration-sql-ib-notices.test.ts`

## 0034: candles a simulation uses
`0034_price_bar_use.sql` (`drizzle-kit generate --name price_bar_use`, plain) adds `sim` to the `source` of `price_bar_tickers` and the nullable DATE columns `sim_used_on`, `used_on` and `removal_told_on` (existing rows keep them null); pinned whole in `apps/server/test/migration-sql-price-bars.test.ts`; `0033` is not edited.
- Code: `apps/server/db/migrations/0034_price_bar_use.sql`
- Tests: `apps/server/test/migration-sql-price-bars.test.ts`

## 0035: the IB simulator's tables
`0035_ib_sims.sql` (`drizzle-kit generate --name ib_sims`, plain) creates the three `ib_sim_` tables, `ib_sim_runs`, `ib_sim_cycles` and `ib_sim_days`, defined in `apps/server/src/db/schema-ib-sim.ts` and re-exported from `schema.ts`; pinned whole in `apps/server/test/migration-sql-ib-sim.test.ts`; `0034` is not edited.
- Code: `apps/server/db/migrations/0035_ib_sims.sql`
- Tests: `apps/server/test/migration-sql-ib-sim.test.ts`

## 0036 and 0037: the IB reverse settings
`0036_ib_reverse_threshold.sql` (`drizzle-kit generate --name ib_reverse_threshold`, plain) adds `reverse_above_tenths`, nullable INT, to `ib_runs` and `ib_cycles` and creates `ib_reverse_changes` (in `schema-ib.ts`); existing runs and cycles keep null, which is N − 1; pinned whole in `apps/server/test/migration-sql-ib-reverse.test.ts`; `0035` is not edited. `0037_ib_reverse_price.sql` (`drizzle-kit generate --name ib_reverse_price`, plain) adds `reverse_on_price`, BOOLEAN NOT NULL DEFAULT false, to `ib_runs`, `ib_cycles` and `ib_reverse_changes` (existing rows read false); pinned whole in `apps/server/test/migration-sql-ib-reverse-price.test.ts`; `0036` is not edited.
- Code: `apps/server/db/migrations/0036_ib_reverse_threshold.sql`, `apps/server/db/migrations/0037_ib_reverse_price.sql`
- Tests: `apps/server/test/migration-sql-ib-reverse.test.ts`, `apps/server/test/migration-sql-ib-reverse-price.test.ts`

## 0038: IB settle records, with a hand-prepended `UPDATE`
`0038_ib_settles.sql` creates `ib_settles` (in `schema-ib.ts`: `how` ENUM `assumed`, `manual`, `close`; `ended_cycle` BOOLEAN; `fill_high_id` and `correction_high_id` INT), adds `settle_id`, nullable INT, to `ib_fills` and `ib_settled_days` and `order_kind`, nullable VARCHAR(16), to `ib_pending_fills`, and takes `fill` and `capture` off `ib_settled_days.how`. It is `drizzle-kit generate --name ib_settles` output with a hand-prepended first statement, `UPDATE ib_settled_days SET how = 'manual' WHERE how IN ('fill','capture')`, pinned whole in `apps/server/test/migration-sql-ib-settles.test.ts` because regenerating the migration drops it; `0037` is not edited.
- Code: `apps/server/db/migrations/0038_ib_settles.sql`
- Tests: `apps/server/test/migration-sql-ib-settles.test.ts`

## 0039: IB split holds and kept-apart owner's splits
`0039_ib_splits.sql` (`drizzle-kit generate --name ib_splits`, plain) adds to `ib_holds` `split_trigger` (ENUM `closes`, `missing`, `premarket`) and `price_before` and `price_after` (BIGINT), all nullable; adds `split-fraction` to the enum of `ib_day_notices.kind`; and adds `kept_apart`, BOOLEAN NOT NULL DEFAULT false, to `price_splits`. Existing holds keep the evidence null and read their closes as stored now, and every existing owner's row reads `kept_apart` false. Pinned whole in `apps/server/test/migration-sql-ib-splits.test.ts`; `0038` is not edited. The journal's `when` of `0039` is the timestamp of the plan prototype's earlier apply to `st_test` (1796471388401), which is harmless and is not to be "fixed".
- Code: `apps/server/db/migrations/0039_ib_splits.sql`, `apps/server/db/migrations/meta/_journal.json`
- Tests: `apps/server/test/migration-sql-ib-splits.test.ts`

## 0040: pending provider splits
`0040_price_split_pending.sql` (`drizzle-kit generate --name price_split_pending`, plain, no hand edit) creates `price_split_pending` (in `schema.ts`, primary key `ticker`, `effective_on`; [what a row is](split-pending.md#price_split_pending-one-row-per-split-still-to-record)); it alters and deletes nothing, and no stored row reads differently. Pinned whole, with its trailing newline, in `apps/server/test/migration-sql-price-split-pending.test.ts`; `0039` is not edited. The journal's `when` is the generator's own.
- Code: `apps/server/db/migrations/0040_price_split_pending.sql`, `apps/server/db/migrations/meta/_journal.json`
- Tests: `apps/server/test/migration-sql-price-split-pending.test.ts`

## 0041: the delivery of an IB orders message
`0041_ib_day_log_delivery.sql` (`drizzle-kit generate --name ib_day_log_delivery`, plain, nothing edited by hand) is one `ALTER TABLE` adding `delivery`, nullable ENUM `pending`, `telegram`, `web`, `none`, to `ib_day_logs` ([what it means](../strategies/ib/day-log.md#row-kinds-and-sent_kinds)); every existing row keeps null and reads as delivered. Pinned whole in `apps/server/test/migration-sql-ib-delivery.test.ts`; `0040` is not edited. The journal's `when` is the generator's own.
- Code: `apps/server/db/migrations/0041_ib_day_log_delivery.sql`, `apps/server/db/migrations/meta/_journal.json`
- Tests: `apps/server/test/migration-sql-ib-delivery.test.ts`

## 0042: the day an IB run was closed
`0042_ib_closed_on.sql` (`drizzle-kit generate --name ib_closed_on`) adds `closed_on`, nullable DATE, to `ib_runs`, with a hand-appended second statement after the `--> statement-breakpoint`: an `UPDATE` that gives every closed IB run the greatest of its latest cycle's start, its last `morning` or `resend` log row and its last fill, an estimate that can be a trading day after the real close when the last orders were an evening resend ([what the date is](../strategies/ib/closed-run.md#a-closed-run-as-a-record)); active, paused and other strategies' rows keep null or are not touched. Pinned whole, with its trailing newline, in `apps/server/test/migration-sql-ib-closed.test.ts` because regenerating the migration drops the `UPDATE`; `apps/server/test/db-migration-0042.test.ts` runs it on a scratch database; `0041` is not edited. The journal's `when` is the generator's own.
- Code: `apps/server/db/migrations/0042_ib_closed_on.sql`, `apps/server/db/migrations/meta/_journal.json`
- Tests: `apps/server/test/migration-sql-ib-closed.test.ts`, `apps/server/test/db-migration-0042.test.ts`

## 0043: the candle tickers' health
`0043_price_bar_health.sql` (`drizzle-kit generate --name price_bar_health`, plain, no hand edit) is four `ADD`s on `price_bar_tickers`: `last_outcome` VARCHAR(16) and `last_outcome_at` TIMESTAMP, `fail_streak` INT NOT NULL DEFAULT 0 and `released_at` TIMESTAMP, see [what they hold](candles-store.md#the-price_bar_tickers-table). Nothing is filled in for old rows: they read as no outcome, a streak of 0 and no release. Pinned whole in `apps/server/test/migration-sql-price-bar-health.test.ts`.
- Code: `apps/server/db/migrations/0043_price_bar_health.sql`, `apps/server/db/migrations/meta/_journal.json`
- Tests: `apps/server/test/migration-sql-price-bar-health.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 4)

## 0044: the answers to a run's split
`0044_run_split_answers.sql` (`drizzle-kit generate --name run_split_answers`, plain, no hand edit) creates `run_split_answers` and `run_split_asks` (both in `apps/server/src/db/schema-run-splits.ts`; [what a row is](run-split-holds.md#the-answers-and-asks-tables)); it alters and deletes nothing, and no stored row reads differently. Pinned whole in `apps/server/test/migration-sql-run-splits.test.ts`; `0043` is not edited. The journal's `when` is the generator's own.
- Code: `apps/server/db/migrations/0044_run_split_answers.sql`, `apps/server/db/migrations/meta/_journal.json`
- Tests: `apps/server/test/migration-sql-run-splits.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md` (decision 3)

## 0045: what a booked MR fill remembers of its order
`0045_mr_fill_order_type.sql` (`drizzle-kit generate --name mr_fill_order_type`, plain, no hand edit) is three nullable `ADD`s on `mr_fills`: `order_type` VARCHAR(16), `order_price` BIGINT and `ordered_shares` INT, see [what a booked fill remembers](../strategies/mr/booking-orders.md#what-a-booked-fill-remembers). No backfill: old rows read null, an unknown type. Pinned whole in `apps/server/test/migration-sql-mr-fill-order-type.test.ts`.
- Code: `apps/server/db/migrations/0045_mr_fill_order_type.sql`, `apps/server/db/migrations/meta/_journal.json`
- Tests: `apps/server/test/migration-sql-mr-fill-order-type.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (4, the follow-up #102)

## 0046: the reference source narrows to premarket
`0046_ib_ref_source.sql` (`drizzle-kit generate --name ib_ref_source`, plain, no hand edit) is one `MODIFY COLUMN` on `ib_reference_prices`: `source` goes from `enum('premarket','last-close')` to `enum('premarket') NOT NULL`. No code has written `last-close` since G1 and the production table held no such row; on a database that does hold one, MariaDB's strict mode refuses the statement ("Data truncated") and the row stays, so the migration can never lose or rewrite a row (pinned on a scratch database). Before deploying, run `SELECT COUNT(*) FROM ib_reference_prices WHERE source = 'last-close';` (expected 0) and check `@@GLOBAL.sql_mode` includes `STRICT_TRANS_TABLES`; with a row, the server exits 1 at start-up and restarts into the same refusal. The simulator's own `ib_sims.ref_source` keeps `last-close`. Old `ib_day_logs` states still hold `ref.source` `last-close` and read as before ([the legacy list](../strategies/ib/reference.md#removed-or-legacy)). Pinned whole in `apps/server/test/migration-sql-ib-ref-source.test.ts`.
- Code: `apps/server/db/migrations/0046_ib_ref_source.sql`, `apps/server/db/migrations/meta/_journal.json`, `apps/server/src/db/schema-ib.ts` (`ibReferencePrices`)
- Tests: `apps/server/test/migration-sql-ib-ref-source.test.ts`, `apps/server/test/db-migration-0046.test.ts`
- Spec: `docs/superpowers/specs/2026-12-11-code-cleanups-design.md` (G14b, B1)

## 0047: a nullable ratio on a run's split answer
`0047_run_split_answers_ratio_null.sql` (`drizzle-kit generate --name run_split_answers_ratio_null`, plain, no hand edit) is two `MODIFY COLUMN` statements that drop `NOT NULL` from `run_split_answers.numerator` and `denominator`, see [the answers table](run-split-holds.md#the-answers-and-asks-tables). No backfill: every stored row keeps its ratio; a null is written only for a `none` or `auto` answer of a hold whose ratio could not be read. Pinned whole in `apps/server/test/migration-sql-run-split-ratio-null.test.ts`; the round trip of a null is in `apps/server/test/db-run-splits.test.ts`.
- Code: `apps/server/db/migrations/0047_run_split_answers_ratio_null.sql`, `apps/server/db/migrations/meta/_journal.json`
- Tests: `apps/server/test/migration-sql-run-split-ratio-null.test.ts`, `apps/server/test/db-run-splits.test.ts`
- Spec: `docs/superpowers/specs/2026-12-12-seed-pool-and-split-ratio-design.md` (part B)

## 0048: VR cycle money as BIGINT, day notices and idempotency keys, with a hand-appended backfill
`0048_vr_fixes_foundation.sql` (`drizzle-kit generate --name vr_fixes_foundation`) creates `vr_day_notices` (primary key `run_id`, `day`, `kind`) and `vr_idempotency_keys` (primary key `run_id`, `idem_key`, index on `created_at`), both in `apps/server/src/db/schema-vr.ts` ([what they hold](../strategies/vr/states.md#a-day-notice)), and widens seven `vr_cycles` columns to BIGINT with `MODIFY COLUMN`: `v_cents`, `band_min_cents`, `band_max_cents`, `open_pool_cents`, `buy_budget_cents` (NOT NULL) and `eval_cents`, `pool_before_cents` (nullable), see [the size of a cycle's money](../strategies/vr/books.md#the-size-of-a-cycles-money). It ends with a hand-appended `INSERT IGNORE INTO vr_day_notices (run_id, day, kind) SELECT run_id, start_date, 'vr-cycle' FROM vr_cycles;` so no cycle that already opened is announced again (`IGNORE`: two cycles of a run with one start date make one row instead of failing the migration); pinned whole in `apps/server/test/migration-sql-vr-fixes.test.ts` because regenerating the migration drops it. Values keep their value; the journal's `when` is the generator's own; `0047` is not edited.
- Code: `apps/server/db/migrations/0048_vr_fixes_foundation.sql`, `apps/server/db/migrations/meta/_journal.json`, `apps/server/src/db/schema-vr.ts` (`vrCycles`, `vrDayNotices`, `vrIdempotencyKeys`)
- Tests: `apps/server/test/migration-sql-vr-fixes.test.ts`, `apps/server/test/db-vr.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-12-vr-fixes.md` (rulings 2 and 9, R8)

## 0049: VR fill identity, what a screenshot showed, and a case-sensitive idempotency key
`0049_vr_identity.sql` (`drizzle-kit generate --name vr_identity`, plus one hand-appended statement) adds the nullable `order_type` VARCHAR 32, `ordered_shares` INT and `order_time` CHAR 8 to `vr_fills` and `vr_pending_fills`, and creates `vr_capture_shown` (`id`, `capture_id`, `run_id`, `filled_on`, `side`, nullable `fill_id` and `pending_id`, `updates` default false, `created_at`; indexes on (`run_id`, `filled_on`, `side`) and on `capture_id`), see [a fill's identity](../strategies/vr/states.md#a-fills-identity-and-what-a-screenshot-showed). It ends with the hand-appended `ALTER TABLE vr_idempotency_keys MODIFY COLUMN idem_key varchar(64) COLLATE ascii_bin NOT NULL;`, which makes a key case-sensitive (the column's collation is not in the Drizzle schema, so regenerating the migration drops it); pinned whole in `apps/server/test/migration-sql-vr-identity.test.ts`. No backfill: stored rows read null identity.
- Code: `apps/server/db/migrations/0049_vr_identity.sql`, `apps/server/db/migrations/meta/_journal.json`, `apps/server/src/db/schema-vr.ts` (`vrFills`, `vrPendingFills`, `vrCaptureShown`)
- Tests: `apps/server/test/migration-sql-vr-identity.test.ts`, `apps/server/test/db-vr.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-12-vr-fixes.md` (addendum A, R16)

## 0050: MR order identity and a grown order's shares
`0050_mr_identity.sql` (generated, then renamed with its journal tag; no hand edit) adds the nullable `detected_order_time` CHAR 8 to `mr_pending_fills`, `order_time` CHAR 8 to `mr_fills` and `proposed_shares` INT to `mr_fill_corrections`, and the index `capture_choices_chat_created_idx` on `capture_choices` (`chat_id`, `created_at`). No backfill: stored rows read null. What the columns hold: [what a booked fill remembers](../strategies/mr/booking-orders.md#what-a-booked-fill-remembers).
- Code: `apps/server/db/migrations/0050_mr_identity.sql`, `apps/server/db/migrations/meta/_journal.json`, `apps/server/src/db/schema.ts` (`mrPendingFills`, `mrFills`, `mrFillCorrections`, `captureChoices`)
- Tests: `apps/server/test/db-price-orders-fills.test.ts`, `apps/server/test/db-capture.test.ts`, `apps/server/test/db-corrections.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-12-capture-bot-fixes.md` (rulings 11 and 12, R4)
