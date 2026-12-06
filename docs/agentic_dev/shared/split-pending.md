# Shared: Pending provider splits
Scope: the `price_split_pending` table, a provider's split the recorder has seen and not yet recorded, and its repository.
Read with: [splits.md](splits.md), [migrations.md](migrations.md).
Main code: `apps/server/src/db/repos-price-splits.ts`, `apps/server/src/domain/repo-types-splits.ts`, `apps/server/src/db/schema.ts`

## `price_split_pending`: one row per split still to record
A shared table (migration `0040`) keyed by (`ticker`, `effective_on`): the provider's ratio as two whole numbers (`numerator`, `denominator`), `quiet` (BOOLEAN NOT NULL, set by the writer; a later `put` keeps it), `first_seen_at` and `last_tried_at` (TIMESTAMP NOT NULL DEFAULT now; read as `firstSeenAtMs` and `lastTriedAtMs`, epoch milliseconds, by the database). `priceSplitPendingRepo` (`PriceSplitPendingRepo`, from `getPriceSplitRepos`) has five calls, all normalizing the ticker: `list(ticker)` (ascending day), `tickers()` (every ticker with a row, ascending), `put(rows)` (insert; on a duplicate key the ratio and `last_tried_at` take the new values and `first_seen_at` and `quiet` stay; no rows, no statement), `tried(ticker, days)` (`last_tried_at` = now) and `remove(ticker, days)`. `recordGroup` deletes the rows of every member's day in its own transaction, `exists` included ([the write](splits.md#writing-a-providers-record)). The recorder does not use the table yet.
- Code: `apps/server/src/db/schema.ts` (`priceSplitPending`), `apps/server/src/db/repos-price-splits.ts` (`getPriceSplitRepos`), `apps/server/src/domain/repo-types-splits.ts` (`PriceSplitPendingRepo`, `PendingSplitRow`, `NewPendingSplit`)
- Tests: `apps/server/test/db-price-split-pending.test.ts`, `apps/server/test/price-split-fakes-group.test.ts`, `apps/server/test/price-split-pending-cases.ts`
- Spec: `docs/superpowers/specs/2026-12-06-ib-split-recorder-design.md`
