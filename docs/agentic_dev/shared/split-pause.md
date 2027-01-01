# Shared: Split pause
Scope: which split stops a run, the stored record of it (`run_split_events`), its repository and the writes that go with it, and the cause of a run's pause. The migration makes events of the questions already asked; outside the repositories only the MR and VR answers and their take-back write an event, and nothing pauses a run for a split found yet.
Read with: [run-split-holds.md](run-split-holds.md), [the answer and the take-back](run-split-holds-answer.md), [splits.md](splits.md), [runs-and-locks.md](runs-and-locks.md), [the IB day plan](../strategies/ib/day-plan.md).
Main code: `apps/server/src/domain/split-open.ts`, `apps/server/src/domain/split-open-find.ts`, `apps/server/src/db/repos-split-events.ts`, `apps/server/src/domain/run-split-types.ts`, `apps/server/src/db/schema-run-splits.ts`

## The split that stops a run
`openSplitFor(repos, run, today)` reads only and answers, for a run of any strategy, the oldest split of its ticker that applies to it and is not [closed for it](#when-it-is-closed-for-a-run) (`open`, null for a closed run), with the run's events, its answers and the ticker's recorded splits. `OpenSplit` is a `HeldSplit` with `found` and `seen`. The findings:
- a `price_splits` row of either source (`recorded`), a `price_split_pending` row (`pending`), or a calendar entry that is open and that no row answers (`due`), each on its trading day;
- a jump that `jumpOn` finds now in the stored closes and the day's stored price (`jump`, no ratio, source `prices`);
- the run's own open event found `jump`, `missing` or `removed`, which holds also when nothing else shows it;
- a split he removed (`removed`, source `owner`): a closed event found `recorded` and not closed as `gone`, with no `price_splits` row near its day, that the run had counted (IB: its latest cycle assumes the day, `cycleAssumes`; MR and VR: an answer near the day other than `none`).

The first three of the list (not the events, not a removal) count only when dated today or earlier, after the run's creation day, and on or after `splitHoldFrom` for MR and VR, `splitPauseFrom` for IB (`SPLIT_PAUSE_FROM`); without that setting they count for nothing. Findings within three trading days (`near`) of the first of a group are one split. The one that speaks for it: `recorded`, then `removed` (MR and VR, while an answer with figures stands), `pending`, `due`, `removed`, `jump`, `missing`; of two alike, the run's own event. `findOpenSplit` is the pure rule. `askedSplit` answers the oldest open split that has a question, which [the fill gate](run-split-holds-books.md#the-split-gate) takes. `openSplitDto` is what a screen shows: `{ effectiveOn, found, numerator, denominator, seen, question }`. `question` (`hasQuestion`) is false for `removed`; for `recorded` it is true on MR and VR unless an answer with figures stands, and on IB only after a "no split" on the recorded day; otherwise true. With no question, Resume is the action. `liveRuns` lists the active and paused runs of every strategy (of one ticker when given) and `pauseRunOf` the run of an id, each as a `SplitPauseRun`. `SplitPauseRepos` and `SplitPauseDeps` (`pauseDepsOf`) are what the pause reads and writes; `TellSplit` is the type of its message.
- Code: `apps/server/src/domain/split-open.ts` (`openSplitFor`, `askedSplit`, `openSplitDto`, `liveRuns`, `pauseRunOf`, `OpenSplitRepos`, `SplitPauseRun`), `apps/server/src/domain/split-open-find.ts` (`findOpenSplit`, `hasQuestion`, `OpenSplit`, `FindSplit`), `apps/server/src/domain/split-pause-types.ts` (`SplitPauseRepos`, `SplitPauseDeps`, `pauseDepsOf`, `TellSplit`, `TellWhat`), `apps/server/src/domain/split-jump.ts` (`jumpOn`)
- Tests: `apps/server/test/split-open.test.ts`, `apps/server/test/split-open-fixture.ts`, `apps/server/test/repo-surface-types.ts`
- Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (section 2)

## When it is closed for a run
Any one of these closes a split for the run:
- An event of it closed by `resumed`. A resume of the split does not close its removal, and a resume does not close a record that replaces a removed split or has another ratio than the event. The resume of a record he has since removed (one the run had counted) closes nothing, also not an entry or a pending row that still stands, before and after the run's new event is written.
- An answer with figures or an automatic one (MR, VR: a `run_split_answers` row near the day), or a `split` or `manual` correction dated on or after the day (IB). Never for a removal. Not for a record while an event of it is open, nor after a removal (MR and VR: only when the new ratio is not the answer's).
- A "no split" (a `none` answer near the day; IB: a `none` correction) while nothing is recorded. Once there is a record it counts only when a closed event of the split, not closed as `gone`, has `found` `recorded` (he gave or confirmed it after the record; on IB the correction must be on the record's day), or when it is dated before `splitPauseFrom`.

An event closed by `answered` or `gone` closes nothing by itself.
- Code: `apps/server/src/domain/split-open-find.ts` (`findOpenSplit`, `figuresAnswer`)
- Tests: `apps/server/test/split-open-closed.test.ts`
- Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (section 2)

## What is stored
`run_split_events` has one row per run and split day (primary key `run_id`, `effective_on`): what was found (`found`: `missing`, `jump`, `due`, `pending`, `recorded` or `removed`), the ratio (null while unknown), the two prices of a jump (`seen_json`), the run's status when it was found (`was`), `opened_at`, `told_at`, `asked_at`, `voided_json` (MR order ids), `orders_wait`, `had_fills`, `closed_at` and `closed_by` (`answered`, `resumed` or `gone`). A row is open while `closed_at` is null. Moments are epoch seconds.
- Code: `apps/server/src/db/schema-run-splits.ts` (`runSplitEvents`), `apps/server/src/domain/run-split-types.ts` (`SplitEventRow`, `SplitFound`, `SplitClosedBy`), `apps/server/src/domain/split-jump.ts` (`JumpSeen`)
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
An answer closes an event, and taking one back opens it, in the answer's transaction: `runSplitRepo.insert` and `insertWithState` take `AnswerWrites` (`replaces`: the answer deleted first; `closes`), `remove` takes a `SplitEventWrite` and a `RunRestore` (the state before the answer and the reversing ledger row). A close that knows the ratio stores it; one without leaves the stored ratio. `ibDayCancelRepo.cancel` takes one as `event`, written with the cancel in place of `pause`. `orderRepo.setStatus` leaves `cancel_reason` alone when no reason is given and clears it for null.
- Code: `apps/server/src/db/repos-run-splits.ts` (`getRunSplitRepos`), `apps/server/src/db/repos-ib-plan.ts` (`getIbPlanRepos`), `apps/server/src/db/repos.ts` (`setStatus`), `apps/server/src/domain/run-split-types.ts` (`AnswerWrites`, `RunRestore`, `SplitEventClose`)
- Tests: `apps/server/test/split-events-repo-cases.ts`, `apps/server/test/ib-day-plan-repo-cases.ts`, `apps/server/test/db-price-orders-fills.test.ts`

## The pause cause
`strategy_runs.pause_cause` says why the app paused a run: `split`, or null. A paused run without a cause was paused by the owner. A split event pauses only an active run, so a run the owner paused keeps no cause and `close` never activates it. Every status write clears the cause: `updateStatus` of the MR, VR and IB run repositories, `updateStatusMany`, and a cancel with a pause.
- Code: `apps/server/src/db/schema.ts` (`pauseCause`, `pauseLineOn`), `apps/server/src/domain/run-split-types.ts` (`RunPauseCause`), `apps/server/src/db/repos-mr-runs.ts` (`updateStatus`, `updateStatusMany`), `apps/server/src/db/repos-vr.ts` (`updateStatus`), `apps/server/src/db/repos-ib.ts` (`updateStatus`), `apps/server/src/db/repos-ib-plan.ts` (`getIbPlanRepos`)
- Tests: `apps/server/test/split-events-repo-cases.ts`
