# Shared: Database migrations
Scope: how a migration is made and applied, and the note of a migration production has not run yet.
Read with: [README.md](README.md), [timestamps.md](timestamps.md).
Main code: `apps/server/src/db/schema.ts`, `apps/server/drizzle.config.ts`, `apps/server/src/db/client.ts`, `apps/server/db/migrations/`, `apps/server/db/README.md`

## How a migration is made and applied
Edit `apps/server/src/db/schema.ts` or a table file it re-exports (`apps/server/src/db/schema-vr.ts`, `apps/server/src/db/schema-ib.ts`, `apps/server/src/db/schema-ib-sim.ts`, `apps/server/src/db/schema-price-bars.ts`, `apps/server/src/db/schema-split-calendar.ts`, `apps/server/src/db/schema-run-splits.ts`, `apps/server/src/db/schema-vision.ts`, `apps/server/src/db/schema-broker.ts`, `apps/server/src/db/schema-broker-orders.ts`), then run `bun run --cwd apps/server db:generate` (`drizzle-kit generate`), which writes the SQL file and the `meta/` snapshot into `apps/server/db/migrations/` (the files run from `0000_fantastic_thunderbolts.sql` on, with `apps/server/db/migrations/meta/_journal.json`). A migration is generated with a name (`drizzle-kit generate --name <name>`), and an earlier migration file is never edited. They are applied automatically at server start: `applyMigrations` in `apps/server/src/db/client.ts` resolves the folder from `process.cwd()`, so every entry point runs from the repo root. `db:migrate` (`drizzle-kit migrate`) exists for a manual apply; `apps/server/drizzle.config.ts` points it at `TEST_DATABASE_URL`, else `DATABASE_URL`, else the local `st_test`. The journal's timestamps must strictly increase.

A statement written by hand into a generated file is dropped when the migration is generated again. A new migration's note goes into this file, and its hand-edited statement is pinned in a `migration-sql*` test; when production has run the migration, the note and the pin are deleted, and a fact that still matters goes to its topic file.
- Code: `apps/server/drizzle.config.ts`, `apps/server/src/db/client.ts` (`applyMigrations`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/migration-sql.test.ts`

## 0061, not run in production yet
`0061_ib_day_plans` makes the tables `ib_day_plans` and `ib_day_cancels` ([the day plan](../strategies/ib/day-plan.md#the-two-tables)), appends enum values (`ib_day_logs.kind`: `changed`, `cancelled`; `ib_day_notices.kind`: `books-changed`, `market-open`; `ib_reference_prices.source`: `regular`) and adds two nullable columns (`ib_day_logs.parts`, `ib_reference_prices.priced_at`). Nothing is edited by hand, so there is no `migration-sql*` pin. The migration fills no row: the rows of days sent before it are to come from a start-up step that is not built yet.
