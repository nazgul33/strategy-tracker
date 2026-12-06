# Shared: Pending provider splits
Scope: the `price_split_pending` table, a provider's split the recorder has seen and not yet recorded, its repository, and how the recorder writes, retries and drops the rows.
Read with: [splits.md](splits.md), [migrations.md](migrations.md).
Main code: `apps/server/src/market/splits.ts`, `apps/server/src/market/split-group.ts`, `apps/server/src/db/repos-price-splits.ts`, `apps/server/src/domain/repo-types-splits.ts`, `apps/server/src/db/schema.ts`

## `price_split_pending`: one row per split still to record
A shared table (migration `0040`) keyed by (`ticker`, `effective_on`): the provider's ratio as two whole numbers (`numerator`, `denominator`), `quiet` (BOOLEAN NOT NULL, set by the writer; a later `put` keeps it), `first_seen_at` and `last_tried_at` (TIMESTAMP NOT NULL DEFAULT now; read as `firstSeenAtMs` and `lastTriedAtMs`, epoch milliseconds, by the database). `priceSplitPendingRepo` (`PriceSplitPendingRepo`, from `getPriceSplitRepos`) has five calls, all normalizing the ticker: `list(ticker)` (ascending day), `tickers()` (every ticker with a row, ascending), `put(rows)` (insert; on a duplicate key the ratio and `last_tried_at` take the new values and `first_seen_at` and `quiet` stay; no rows, no statement), `tried(ticker, days)` (`last_tried_at` = now) and `remove(ticker, days)`. `recordGroup` deletes the rows of every member's day in its own transaction, `exists` included ([the write](splits.md#writing-a-providers-record)).
- Code: `apps/server/src/db/schema.ts` (`priceSplitPending`), `apps/server/src/db/repos-price-splits.ts` (`getPriceSplitRepos`), `apps/server/src/domain/repo-types-splits.ts` (`PriceSplitPendingRepo`, `PendingSplitRow`, `NewPendingSplit`)
- Tests: `apps/server/test/db-price-split-pending.test.ts`, `apps/server/test/price-split-fakes-group.test.ts`, `apps/server/test/price-split-pending-cases.ts`
- Spec: `docs/superpowers/specs/2026-12-06-ib-split-recorder-design.md`

## Written for every split this call could not record
When a refresh fetch fails, the reported split's day is written; when a group write fails (rolled back whole), every member's day is. A member that already has a row (`stored`) only has its `last_tried_at` set (`tried`), so its ratio and `quiet` stay; any other is `put` with `quiet`: the call's `quiet` option for a split the request reported, true for one a refresh answer added (`origin` `joined`). A failing `put` or `tried` is logged (`[splits] the pending split could not be stored; the next request that reports it tries again:`) and the day still counts as pending. A day that fails in two refreshes of one call is stored and counted once. A failed read of the ticker's rows is logged (`[splits] pending splits could not be read:`) and counts as none; a failed check of the stored splits writes no row.
- Code: `apps/server/src/market/splits.ts` (`makeSplitRecorder`, `RecordSplitsOptions`), `apps/server/src/market/split-group.ts` (`SplitOrigin`, `DueSplit`)
- Tests: `apps/server/test/split-recorder-pending.test.ts`

## Read and retried at most once an hour
Every recorder call, also one that reports nothing, reads the ticker's rows first (`list`, one indexed read) and joins the due ones to the reported splits (`dueSplits`, oldest first, one entry a day). A day the request reports is tried at once with the request's ratio and takes the row's `quiet`, whatever `last_tried_at` says; a row the request does not report joins with its own ratio and `quiet` only when `retryAll` is set (the daily sweep) or its last try is at least an hour old (`PENDING_RETRY_MS`, 3,600,000 ms against the recorder's `now`). The limit keeps a provider that keeps failing from being asked for the ticker's whole stored history on every price request. A try that fails sets `last_tried_at` (`tried`; a new failure `put`s).
- Code: `apps/server/src/market/split-group.ts` (`dueSplits`, `PENDING_RETRY_MS`, `oldestDue`), `apps/server/src/market/splits.ts` (`makeSplitRecorder`)
- Tests: `apps/server/test/split-recorder-pending.test.ts`

## Removed when recorded or no longer reported
`recordGroup` deletes the row of every day it writes. A due row whose day the provider's recorded row has with the same ratio is removed and nothing is fetched. A refresh answer drops every row of the ticker, due or waiting, dated after the oldest stored day and not after the last finished day that the answer does not list and the request did not report: one `[splits] TICKER: the provider no longer reports the split of DATE; it is no longer retried` warning, the row removed, nothing recorded for it (when it was the call's head, the group is the answer's other unrecorded splits, or nothing). A split dated today is never dropped, the answer ending on the last finished day. A row whose day is only reported by a call, not covered by a refresh, is never dropped.
- Code: `apps/server/src/market/splits.ts` (`makeSplitRecorder`)
- Tests: `apps/server/test/split-recorder-pending.test.ts`

## While pending
A row not due for a retry is not tried (no provider request) but its day counts in `pending` (unless the call records it with a refresh or a refresh answer drops it), so every price request of the ticker answers pending as before: the close counts as missing, the bar cache throws `MarketDataError('http')` and the collector answers `split-pending`, until the split is recorded or dropped. A call with nothing reported and no row answers `{ 0, 0 }`; one that reports nothing and finds only waiting rows answers `{ 0, N }` with no fetch.
- Code: `apps/server/src/market/splits.ts` (`makeSplitRecorder`), `apps/server/src/pipeline/close.ts` (`fetchCloseOutcome`), `apps/server/src/market/bars.ts` (`makeCachedBarReader`), `apps/server/src/market/price-bars.ts` (`collectBars`)
- Tests: `apps/server/test/split-recorder-pending.test.ts`, `apps/server/test/close-splits.test.ts`, `apps/server/test/bars-splits.test.ts`, `apps/server/test/price-bars-pending.test.ts`
