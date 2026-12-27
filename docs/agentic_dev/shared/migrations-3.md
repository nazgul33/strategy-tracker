# Shared: Database migrations from 0060
Scope: the notes of each migration from 0060 on that has one: what it changes, what was written by hand and which test pins it. How a migration is made and applied, and the earlier notes, are in [migrations.md](migrations.md) and [migrations-2.md](migrations-2.md).
Read with: [migrations.md](migrations.md), [migrations-2.md](migrations-2.md).
Main code: `apps/server/src/db/schema.ts`, `apps/server/db/migrations/`

## 0060: how the reads of a broker account go
`0060_broker_account_reads.sql` (`drizzle-kit generate --name broker_account_reads`, plain, no hand edit) creates `broker_account_reads` ([the table](../platforms/tables.md#broker_account_reads-one-row-per-account)) with its cascading foreign key to `broker_accounts`; it alters and deletes nothing and has no backfill, so an account has no last good read until its first one after the deploy. Pinned whole in `apps/server/test/migration-sql-broker-reads.test.ts`.
- Code: `apps/server/db/migrations/0060_broker_account_reads.sql`, `apps/server/db/migrations/meta/_journal.json`, `apps/server/src/db/schema-broker.ts` (`brokerAccountReads`)
- Tests: `apps/server/test/migration-sql-broker-reads.test.ts`, `apps/server/test/db-broker-reads.test.ts`
- Spec: `docs/superpowers/specs/2026-12-27-broker-read-alerts-design.md`
