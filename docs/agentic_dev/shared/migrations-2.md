# Shared: Database migrations from 0040
Scope: the notes of each migration from 0040 on that has one: what it changes, what was written by hand and which test pins it. How a migration is made and applied, and the earlier notes, are in [migrations.md](migrations.md).
Read with: [migrations.md](migrations.md), [runs-and-locks.md](runs-and-locks.md), [splits.md](splits.md), [capture-and-bot.md](capture-and-bot.md).
Main code: `apps/server/src/db/schema.ts`, `apps/server/db/migrations/`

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
`0046_ib_ref_source.sql` (`drizzle-kit generate --name ib_ref_source`, plain, no hand edit) is one `MODIFY COLUMN` on `ib_reference_prices`: `source` goes from `enum('premarket','last-close')` to `enum('premarket') NOT NULL`. No code has written `last-close` since G1 and the production table held no such row; on a database that does hold one, MariaDB's strict mode refuses the statement ("Data truncated") and the row stays, so the migration can never lose or rewrite a row (pinned on a scratch database). Before deploying, run `SELECT COUNT(*) FROM ib_reference_prices WHERE source = 'last-close';` (expected 0) and check `@@GLOBAL.sql_mode` includes `STRICT_TRANS_TABLES`; with a row, the server exits 1 at start-up and restarts into the same refusal. The simulator's own `ib_sim_days.ref_source` keeps `last-close`. Old `ib_day_logs` states still hold `ref.source` `last-close` and read as before ([the legacy list](../strategies/ib/reference.md#removed-or-legacy)). Pinned whole in `apps/server/test/migration-sql-ib-ref-source.test.ts`.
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
`0050_mr_identity.sql` (generated, then renamed with its journal tag; no hand edit) adds the nullable `detected_order_time` CHAR 8 to `mr_pending_fills`, `order_time` CHAR 8 to `mr_fills` and `proposed_shares` INT to `mr_fill_corrections`, and the index `capture_choices_chat_created_idx` on `capture_choices` (`chat_id`, `created_at`). No backfill: stored rows read null. `detected_order_time` was dropped by [0055](#0055-the-per-strategy-read-columns-and-review-tables-are-dropped). What the columns hold: [what a booked fill remembers](../strategies/mr/booking-orders.md#what-a-booked-fill-remembers).
- Code: `apps/server/db/migrations/0050_mr_identity.sql`, `apps/server/db/migrations/meta/_journal.json`, `apps/server/src/db/schema.ts` (`mrPendingFills`, `mrFills`, `mrFillCorrections`, `captureChoices`)
- Tests: `apps/server/test/db-price-orders-fills.test.ts`, `apps/server/test/db-mr-corrections.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-12-capture-bot-fixes.md` (rulings 11 and 12, R4)

## 0051: what a VR possible-duplicate mark cites
`0051_vr_mark_kinds.sql` (`drizzle-kit generate --name vr_mark_kinds`, plain, no hand edit) adds the nullable `dup_kind` VARCHAR 12, `dup_on` DATE, `dup_shares` INT and `dup_order_price` BIGINT to `vr_pending_fills`, next to `dup_price`, see [what a mark cites](../strategies/vr/capture-marks.md#where-a-mark-is-stored-and-listed). No backfill: a stored row with a `dup_price` and a null kind reads as before (the old badge text). Pinned whole in `apps/server/test/migration-sql-vr-mark-kinds.test.ts`.
- Code: `apps/server/db/migrations/0051_vr_mark_kinds.sql`, `apps/server/db/migrations/meta/_journal.json`, `apps/server/src/db/schema-vr.ts` (`vrPendingFills`)
- Tests: `apps/server/test/migration-sql-vr-mark-kinds.test.ts`, `apps/server/test/db-vr-pending.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-13-vr-leftovers.md` (ruling 9)

## 0052: shared vision calls, reads and decisions, with a hand-appended data move
`0052_shared_vision_records.sql` (`drizzle-kit generate --name shared_vision_records`, then hand-appended statements) creates `vision_calls`, `capture_reads` (unique `capture_reads_pending_unique` on `pending_strategy`, `pending_id`) and `vision_reviews`, and adds `vision_call_id`, `masked` and `sample_marked_at` to `captures`, see [the tables](vision-records.md). It ends with the hand-written move, pinned statement by statement in `apps/server/test/migration-sql-vision-records.test.ts` because regenerating the migration drops it: one `vision_calls` row per capture that has reads, inserted with the capture's id as the call's id (model and `prompt_version` `'unknown'`, `'legacy'` for VR; outcome `ok`, source `telegram`); `UPDATE captures` linking each capture to its call; the `capture_reads` rows of MR, IB and VR (`ROW_NUMBER()` for `position`); the `vision_reviews` rows of `mr_vision_reviews` and then `ib_vision_reviews`, joined to their reads. The move runs after the last generated statement and is not one transaction: the first DDL's implicit commit ended the migrator's transaction, so each statement of the move commits by itself. No old table or column is dropped (0055 does that). [What was moved and what was not](vision-records.md#what-migration-0052-moved).

Recovery: the migrator commits every DDL statement as it goes, so a run that dies after the first `CREATE TABLE` cannot simply be started again (the next start stops at `CREATE TABLE capture_reads`: already exists). Restore the backup taken before the deploy, or drop `vision_calls`, `capture_reads` and `vision_reviews` and the three new `captures` columns (`vision_call_id`, `masked`, `sample_marked_at`), delete the `__drizzle_migrations` row of 0052 if one was written, and start again.

Before the deploy that applies 0052 to 0055 (old schema, the server still on the old release) take the backup and run the count in [the 0055 section](#0055-the-per-strategy-read-columns-and-review-tables-are-dropped).
- Code: `apps/server/db/migrations/0052_shared_vision_records.sql`, `apps/server/db/migrations/meta/_journal.json`, `apps/server/src/db/schema-vision.ts` (`visionCalls`, `captureReads`, `visionReviews`), `apps/server/src/db/schema.ts` (`captures`)
- Tests: `apps/server/test/migration-sql-vision-records.test.ts`, `apps/server/test/db-migration-0052.test.ts`, `apps/server/test/db-vision-records.test.ts`
- Spec: `docs/superpowers/specs/2026-12-13-shared-vision-review-design.md` (section 1)

## 0053: the refused-row count of a vision call
`0053_vision_call_invalid.sql` (`drizzle-kit generate --name vision_call_invalid`, no hand edit) adds `invalid` INT NOT NULL DEFAULT 0 to `vision_calls`: how many rows the model returned that validation refused (`fills` counts the valid ones), see [a call](vision-records.md#a-call-vision_calls). No backfill: calls moved by 0052 and calls written before the read counted them read 0. Pinned whole in `apps/server/test/migration-sql-vision-call-invalid.test.ts`.
- Code: `apps/server/db/migrations/0053_vision_call_invalid.sql`, `apps/server/db/migrations/meta/_journal.json`, `apps/server/src/db/schema-vision.ts` (`visionCalls`)
- Tests: `apps/server/test/migration-sql-vision-call-invalid.test.ts`, `apps/server/test/db-intake-reads.test.ts`
- Spec: `docs/superpowers/specs/2026-12-13-shared-vision-review-design.md` (section 1)

## 0054: whether a parked photo arrived masked, and its original's hash
`0054_capture_choice_masked.sql` (`drizzle-kit generate`, no hand edit; renamed by hand from the generated name, with its journal tag) adds the nullable `masked` BOOLEAN and the nullable `image_hash` VARCHAR 128 to `capture_choices`: `image_hash` is the SHA-256 of the photo as it arrived, before it was masked, which the read call and the capture carry; `masked` is true when a band was applied to the photo before it was parked, false when the mask call found nothing to hide, null for a photo parked before masking existed (or with masking off), which the read of that photo masks itself, see [the mask job](capture-masking.md#a-telegram-photo-is-masked-on-the-chat-lane-before-it-is-parked). No backfill: a row parked before the deploy reads null. Pinned whole in `apps/server/test/migration-sql-capture-choice-masked.test.ts`.
- Code: `apps/server/db/migrations/0054_capture_choice_masked.sql`, `apps/server/db/migrations/meta/_journal.json`, `apps/server/src/db/schema.ts` (`captureChoices`)
- Tests: `apps/server/test/migration-sql-capture-choice-masked.test.ts`, `apps/server/test/db-capture-masked.test.ts`
- Spec: `docs/superpowers/specs/2026-12-13-shared-vision-review-design.md` (section 3)

## 0055: the per-strategy read columns and review tables are dropped
`0055_drop_old_vision_columns.sql` (`drizzle-kit generate`, no hand edit; renamed by hand from the generated name, with its journal tag) drops the tables `mr_vision_reviews` and `ib_vision_reviews` and the columns `mr_pending_fills.detected_side`, `detected_shares`, `detected_price`, `detected_filled_on`, `detected_fee`, `detected_order_type`, `detected_order_price`, `detected_ordered_shares`, `detected_order_time`, `detected_at` and `fee_override`, and `ib_pending_fills.detected_side`, `detected_shares`, `detected_price`, `detected_fee`, `detected_filled_on` and `detected_at`. Everything they held lives in `capture_reads` and `vision_reviews` ([what 0052 moved](vision-records.md#what-migration-0052-moved)); no code reads or writes the old ones any more. The data is gone for good: a waiting row from before reads were recorded (no `detected_at`) had no read to move and now has none at all, and a review of such a row that 0052 could not move is lost with its table.
Deploy: one release applies 0052 to 0055 in one start. Before it, with the server still on the old release and the old schema, take a backup and run this count (it mirrors 0052's joins; it reads only old tables and columns):
```sql
SELECT 'mr' AS t, COUNT(*) AS lost FROM mr_vision_reviews v
 WHERE NOT EXISTS (SELECT 1 FROM mr_pending_fills p JOIN captures c ON c.id = p.capture_id
                    WHERE p.id = v.pending_fill_id AND p.detected_at IS NOT NULL)
UNION ALL
SELECT 'ib', COUNT(*) FROM ib_vision_reviews v
 WHERE NOT EXISTS (SELECT 1 FROM ib_pending_fills p JOIN captures c ON c.id = p.capture_id
                    JOIN strategy_runs r ON r.id = p.run_id
                    WHERE p.id = v.pending_fill_id AND p.detected_at IS NOT NULL);
```
The result is the number of reviews 0055 loses for good: the outcome and final values of fills from before the read values existed, whose read side is already null. Expected: 0 or a few kept screenshots; if the owner wants them they stay in the backup. Optional check after the deploy: `SELECT COUNT(*) FROM vision_reviews` equals the pre-deploy `COUNT(*)` of both old review tables minus `lost`, plus the decisions taken since. Recovery after a failed run is the backup: the migrator commits every DDL statement as it goes, so a start that died half-way through the drops finds the next `DROP COLUMN` of a column that is already gone.
`apps/server/test/db-migration-0052.test.ts` checks the move before 0055, then applies 0055 over the moved data, and `apps/server/test/db-mr-split.test.ts` expects `mr_vision_reviews` to be absent from a fresh database. Pinned whole in `apps/server/test/migration-sql-drop-old-vision.test.ts`.
- Code: `apps/server/db/migrations/0055_drop_old_vision_columns.sql`, `apps/server/db/migrations/meta/_journal.json`, `apps/server/src/db/schema.ts` (`mrPendingFills`), `apps/server/src/db/schema-ib.ts` (`ibPendingFills`)
- Tests: `apps/server/test/migration-sql-drop-old-vision.test.ts`, `apps/server/test/db-migration-0052.test.ts`, `apps/server/test/db-mr-split.test.ts`
- Spec: `docs/superpowers/specs/2026-12-13-shared-vision-review-design.md` (section 1)

## 0056: broker accounts and symbols
`0056_broker_accounts.sql` (`drizzle-kit generate --name broker_accounts`, no hand edit) creates `broker_accounts` (with the unique index `broker_accounts_nickname_unique`) and `broker_symbols` (primary key `platform`, `ticker`); the columns are in [the tables](../platforms/tables.md). It touches no existing table and has no backfill. Pinned whole in `apps/server/test/migration-sql-broker-accounts.test.ts`, which also checks that the journal has one entry ending in `_broker_accounts` with a later `when` than the entry before it, and nothing about the last entry.
- Code: `apps/server/db/migrations/0056_broker_accounts.sql`, `apps/server/db/migrations/meta/_journal.json`, `apps/server/src/db/schema-broker.ts` (`brokerAccounts`, `brokerSymbols`)
- Tests: `apps/server/test/migration-sql-broker-accounts.test.ts`, `apps/server/test/db-broker-repos.test.ts`
- Spec: `docs/superpowers/specs/2026-12-20-trading-platforms-design.md`

## 0057: broker fill ids on pending rows and fills
`0057_broker_fill_source.sql` (`drizzle-kit generate --name broker_fill_source`, no hand edit) is the schema half of the broker fills of [the trading platforms design](../../superpowers/specs/2026-12-20-trading-platforms-design.md): it makes `vr_pending_fills.capture_id` and `ib_pending_fills.capture_id` nullable, widens the `source` enum of `mr_fills` (to `capture`, `manual`, `seed`, `broker`), `vr_fills` (`manual`, `capture`, `broker`) and `ib_fills` (`manual`, `capture`, `assumed`, `broker`), adds a nullable INT `broker_fill_id` to the three pending tables and the three fill tables, a unique index on each of the six (`<table>_broker_fill_unique`, so many rows may hold no id and one broker row books once), and one CHECK on each pending table, added after the table gains its column: `mr_pending_fills_one_source` (`capture_id IS NULL OR broker_fill_id IS NULL`: neither, one, never both) and `vr_pending_fills_one_source` and `ib_pending_fills_one_source` (`(capture_id IS NULL) <> (broker_fill_id IS NULL)`: exactly one). It adds no foreign key, the `broker_fills` table not existing yet ([0058](#0058-broker-orders-fills-and-run-links) adds them); no row is altered, so every stored row reads as before (a null `broker_fill_id` is read as no `brokerFillId` key on the MR, VR and IB pending rows and the three fill tables, `withoutNullBrokerFillId`). Pinned whole, with the order of each check after its column, in `apps/server/test/migration-sql-broker-fill-source.test.ts`.
- Code: `apps/server/db/migrations/*_broker_fill_source.sql`, `apps/server/db/migrations/meta/_journal.json`, `apps/server/src/db/schema.ts` (`mrPendingFills`, `mrFills`), `apps/server/src/db/schema-vr.ts` (`vrPendingFills`, `vrFills`), `apps/server/src/db/schema-ib.ts` (`ibPendingFills`, `ibFills`)
- Tests: `apps/server/test/migration-sql-broker-fill-source.test.ts`, `apps/server/test/db-broker-fill-source.test.ts`
- Spec: `docs/superpowers/specs/2026-12-20-trading-platforms-design.md` (The fills half)

## 0058: broker orders, fills and run links
`0058_broker_orders.sql` (`drizzle-kit generate --name broker_orders`, no hand edit) creates `broker_fills`, `broker_orders` (with its unique key and the CHECK `broker_orders_price_known`) and `run_brokers` (each with its foreign keys to the order, account, run or parent it names), adds the six foreign keys `<table>_broker_fill_fk` from the pending and fill tables of MR, VR and IB to `broker_fills` (after it is created; the schema import cycle did not trouble drizzle-kit), and gives `broker_accounts` the nullable `retired_at` and the stored generated column `live_nickname` (`IF(retired_at IS NULL, nickname, NULL)`), which takes over the unique index (`broker_accounts_nickname_unique` is dropped, `broker_accounts_live_nickname_unique` is created after the column). No row is altered. The foreign key makes the made-up ids of older DB tests real `broker_fills` rows (`insertBrokerFill`). Pinned whole, with the order of the keys and the generated column, in `apps/server/test/migration-sql-broker-orders.test.ts`.
- Code: `apps/server/db/migrations/0058_broker_orders.sql`, `apps/server/src/db/schema-broker-orders.ts` (`runBrokers`, `brokerOrders`, `brokerFills`)
- Tests: `apps/server/test/migration-sql-broker-orders.test.ts`, `apps/server/test/db-broker-orders.test.ts`
- Spec: `docs/superpowers/specs/2026-12-20-trading-platforms-design.md` (Data model)

## 0059: the price of a take-profit mark
`0059_ib_day_notice_price.sql` (`drizzle-kit generate --name ib_day_notice_price`, plain) adds nullable BIGINT `price` to `ib_day_notices` ([the marks](../strategies/ib/telegram.md#marks-in-ib_day_notices)); old rows read null.
- Code: `apps/server/db/migrations/0059_ib_day_notice_price.sql`, `apps/server/src/db/schema-ib.ts` (`ibDayNotices`)
- Tests: `apps/server/test/migration-sql-ib-notice-price.test.ts`
