# Shared: Split pause
Scope: the stored record of a split that stops a run (`run_split_events`), its repository and the writes that go with it, and the cause of a run's pause. The migration makes events of the questions already asked; no other code outside the repositories writes an event or a cause yet.
Read with: [run-split-holds.md](run-split-holds.md), [runs-and-locks.md](runs-and-locks.md), [the IB day plan](../strategies/ib/day-plan.md).
Main code: `apps/server/src/db/repos-split-events.ts`, `apps/server/src/domain/run-split-types.ts`, `apps/server/src/db/schema-run-splits.ts`

## What is stored
`run_split_events` has one row per run and split day (primary key `run_id`, `effective_on`): what was found (`found`: `missing`, `jump`, `due`, `pending`, `recorded` or `removed`), the ratio (null while unknown), the two prices of a jump (`seen_json`), the run's status when it was found (`was`), `opened_at`, `told_at`, `asked_at`, `voided_json` (MR order ids), `orders_wait`, `had_fills`, `closed_at` and `closed_by` (`answered`, `resumed` or `gone`). A row is open while `closed_at` is null. Moments are epoch seconds.
- Code: `apps/server/src/db/schema-run-splits.ts` (`runSplitEvents`), `apps/server/src/domain/run-split-types.ts` (`SplitEventRow`, `SplitSeen`, `SplitFound`, `SplitClosedBy`)
- Tests: `apps/server/test/split-events-repo-cases.ts`, `apps/server/test/db-split-events-migration.test.ts`
- Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (section 1)

## splitEventRepo
Each write is one transaction. `open` pauses an active run and writes the row. An open row takes the new finding and keeps the rest, but `asked_at` is cleared when a ratio is known that is not the stored one; a closed row opens again with nothing told, asked or voided. A finding without a ratio leaves the stored ratio. `movesFrom` moves the open row of another day; it replaces a row of the new day, and takes the voided ids of an open one, and its ratio and `asked_at` when the moved row has no ratio. `voidMrDay` cancels that day's `open` MR orders with the reason `split` and keeps their ids. `ibHold` opens an IB hold, or turns the open `split-suspected` hold into the owner's, and keeps `ib_runs.hold_reason` in step. `close` also rewrites a closed row, is false without a row, activates only a run whose cause is `split`, and can end the open IB holds. `put` stores a whole row once (false when the day has one) and can give a paused run its cause. `claimPauseLine` and `restorePauseLine` keep `strategy_runs.pause_line_on`, one claim per run and day. `listForRun` is ascending by day; `listOpen` by run, then day.
- Code: `apps/server/src/db/repos-split-events.ts` (`getSplitEventRepos`, `writeEventWith`, `closeEventWith`), `apps/server/src/domain/run-split-types.ts` (`SplitEventRepo`, `SplitEventWrite`, `SplitEventClose`)
- Tests: `apps/server/test/db-split-events.test.ts`, `apps/server/test/split-events-repo-fake.test.ts`, `apps/server/test/split-pause-fakes.ts`

## How a write locks
Every transaction that writes an event (`open`, `close`, `put`, an answer or a take-back that carries one, a cancel) locks the run's `strategy_runs` row before its own first plain read, so the writers of one run queue in one lock order. An event row is locked only after a plain read has seen it: a locking read of a missing row holds the gap, and the first events of two runs then deadlock. A row the plain read did not see is inserted, never written over.

Inside a caller's transaction that has already read, the caller must hold the run lock. Otherwise what was written since that read is unseen: `open` can fail with a duplicate key and `close` can answer false. On a server with `innodb_snapshot_isolation` on, a write (`put` too) that meets a row changed since fails and rolls the whole transaction back.
- Code: `apps/server/src/db/repos-split-events.ts` (`lockRun`, `writeEventWith`, `closeEventWith`), `apps/server/src/db/repos-ib-plan.ts` (`getIbPlanRepos`)
- Tests: `apps/server/test/db-split-events.test.ts`

## Writes that carry an event
An answer closes an event, and taking one back opens it, in the answer's transaction: `runSplitRepo.insert` and `insertWithState` take `AnswerWrites` (`replaces`: the answer deleted first; `closes`), `remove` takes a `SplitEventWrite`. `ibDayCancelRepo.cancel` takes one as `event`, written with the cancel in place of `pause`. `orderRepo.setStatus` leaves `cancel_reason` alone when no reason is given and clears it for null.
- Code: `apps/server/src/db/repos-run-splits.ts` (`getRunSplitRepos`), `apps/server/src/db/repos-ib-plan.ts` (`getIbPlanRepos`), `apps/server/src/db/repos.ts` (`setStatus`), `apps/server/src/domain/run-split-types.ts` (`AnswerWrites`)
- Tests: `apps/server/test/split-events-repo-cases.ts`, `apps/server/test/ib-day-plan-repo-cases.ts`, `apps/server/test/db-price-orders-fills.test.ts`

## The pause cause
`strategy_runs.pause_cause` says why the app paused a run: `split`, or null. A paused run without a cause was paused by the owner. A split event pauses only an active run, so a run the owner paused keeps no cause and `close` never activates it. Every status write clears the cause: `updateStatus` of the MR, VR and IB run repositories, `updateStatusMany`, and a cancel with a pause.
- Code: `apps/server/src/db/schema.ts` (`pauseCause`, `pauseLineOn`), `apps/server/src/domain/run-split-types.ts` (`RunPauseCause`), `apps/server/src/db/repos-mr-runs.ts` (`updateStatus`, `updateStatusMany`), `apps/server/src/db/repos-vr.ts` (`updateStatus`), `apps/server/src/db/repos-ib.ts` (`updateStatus`), `apps/server/src/db/repos-ib-plan.ts` (`getIbPlanRepos`)
- Tests: `apps/server/test/split-events-repo-cases.ts`
