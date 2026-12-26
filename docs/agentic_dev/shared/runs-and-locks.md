# Shared: Runs and run locks
Scope: the `strategy_runs` row every run of every strategy has, run status and its transitions, the per-run lock and the multi-run lock.
Read with: [capture-and-bot.md](capture-and-bot.md), [dashboard.md](dashboard.md), [jobs.md](jobs.md).
Main code: `apps/server/src/db/schema.ts`, `apps/server/src/domain/run-lock.ts`, `apps/server/src/http/routes/mr-runs.ts`, `apps/server/src/http/routes/mr-runs-create.ts`, `apps/server/src/http/routes/mr-runs-status.ts`, `apps/server/src/db/repos-mr-runs.ts`, `apps/server/src/db/repos-vr.ts`

## A run is a `strategy_runs` row plus its strategy's row
Every run, of any strategy, has one row in the shared table `strategy_runs`: `id` (one id space for all three strategies), `strategy_key` (`mean-reversion`, `value-rebalancing` or `infinite-buying`), `ticker` (at most 16 characters), `name` (unique across every strategy), `cost_ppm`, `status` and `created_at`. The strategy's own settings and state live in a row keyed by `run_id` in `mr_runs`, `vr_runs` or `ib_runs`; the create of a run writes both in one transaction. A name that is taken answers 409 `name-taken` on the MR create route, 409 `vr-name-taken` on the VR create route and 409 `ib-name-taken` on the IB one (the unique index `strategy_runs_name_unique`).
An id under `/api/runs/` is a run of any strategy: the routes there (a run's split, split answers, broker and notices) are the shared ones. Each strategy's own run routes sit under its own base, `/api/mr/runs`, `/api/vr/runs` and `/api/ib/runs`.
The MR create route stores the ticker as the request sent it (the web form trims and upper-cases it first); the VR create trims and upper-cases it and the IB create writes it as `normTicker` does, and both refuse one over 16 characters. The price, split and candle repositories and the removal check compare and store tickers as `normTicker` writes them: trimmed, upper-case, cut to 16 characters.
- Code: `apps/server/src/db/schema.ts` (`strategyRuns`), `apps/server/src/db/repos-vr.ts` (`getVrRepos`), `apps/server/src/db/duplicate-key.ts` (`isDuplicateKey`), `apps/server/src/db/repos-ib.ts` (`IbNameTakenError`), `apps/server/src/db/repos-mr-runs.ts` (`MrNameTakenError`), `apps/server/src/http/routes/mr-runs-create.ts` (`mrRunsCreateRouter`), `apps/server/src/domain/vr/runs.ts` (`parseVrCreate`), `apps/server/src/domain/ib/runs.ts` (`parseIbCreate`), `apps/server/src/domain/ticker.ts` (`normTicker`)
- Spec: `docs/superpowers/specs/2026-11-24-mr-table-split-design.md`

## `runRepo` returns mean-reversion runs only
`runRepo` joins `mr_runs`, so it lists and reads mean-reversion runs only; its status writes (`updateStatus`, `updateStatusMany`) also touch only rows that have an `mr_runs` row. VR runs are read through `vrRunRepo`, IB runs through `ibRunRepo`. `sharedRunRepo.getMany(ids)` reads the shared columns of any run, whatever its strategy (the notices feed uses it).
- Code: `apps/server/src/db/repos-mr-runs.ts` (`getMrRunRepos`, `hasMrRow`), `apps/server/src/db/repos-vr.ts` (`sharedRunRepo`)

## Run status and its transitions
A run is `active`, `paused` or `closed`. `RUN_TRANSITIONS` is the one table every strategy's status route checks: `active` may become `paused` or `closed`, `paused` may become `active` or `closed`, and `closed` is final. A status outside the three is 400 `invalid status`; a transition the table does not allow is 409 `invalid transition` (`PATCH /api/mr/runs/:id`, `PATCH /api/vr/runs/:id`, `PATCH /api/ib/runs/:id`). Mean reversion also has `POST /api/mr/runs/bulk-status` (`{ ids, status }`, 1 to 500 positive ids, else 400 `invalid ids`), which moves in one guarded `UPDATE` only the runs whose status may move to the target and answers `{ updated }`. The VR and IB status changes run under the run lock; an IB pause or resume also writes or closes the run's hold and a resume of a run held for a split is 409 `ib-split-hold` (see [the split hold](../strategies/ib/split-holds.md#a-split-hold-and-what-raised-it)).

```mermaid
stateDiagram-v2
  [*] --> active: create
  active --> paused
  paused --> active
  active --> closed
  paused --> closed
  closed --> [*]
```

What reads the status: the capture route matches a strategy's screenshots against its `active` runs only ([capture-routing.md](capture-routing.md#scoped-by-strategy-each-ticker-to-one-active-run)); the dashboard and the close jobs count `active` and `paused` runs, and the close jobs also cover a closed IB run's close day ([dashboard.md](dashboard.md), [close-jobs.md](close-jobs.md#which-tickers-the-close-jobs-cover)).
- Code: `apps/server/src/http/routes/mr-runs-status.ts` (`mrRunsStatusRouter`), `apps/server/src/domain/run-transitions.ts` (`RUN_STATUSES_SERVER`, `RUN_TRANSITIONS`), `apps/server/src/domain/vr/runs.ts` (`setVrStatus`), `apps/server/src/domain/ib/runs.ts` (`setIbStatus`)
- Spec: `docs/superpowers/specs/2026-11-11-run-lifecycle-bulk-status-design.md`

## `withRunLock`: one in-process lock per run, not reentrant
`withRunLock(runId, fn)` chains `fn` after every earlier holder of the same run id (a promise chain per id), so the read-decide-write sections of one run never interleave: bookings, edits and deletes of fills, recalculation, the pipelines' planning, settles, confirms and corrections, the VR and IB status changes and settings saves, mean reversion's pool edit, its status `PATCH` and its `POST /api/mr/runs/bulk-status` (the runs' locks in ascending id) take it; mean reversion's `POST /api/mr/runs/:id/gaps` takes none. A rejection does not poison the chain: the next caller runs after it. The lock is in process only: a second app instance on the same database is not protected. It is not reentrant: calling `withRunLock` for a run from inside a section that holds that run's lock waits for itself and deadlocks, so a locked section never calls another locked function of the same run.
- Code: `apps/server/src/domain/run-lock.ts` (`withRunLock`), `apps/server/src/domain/mr/pool-edit.ts` (`setMrRunPool`), `apps/server/src/http/routes/mr-runs.ts` (`mrRunsRouter`)
- Tests: `apps/server/test/run-lock.test.ts`, `apps/server/test/mr-run-lock-writers.test.ts`

## A lock hold may wrap one transaction
A section that holds a run's lock may run its writes inside one `inTransaction` call (the MR press does): the lock is taken first and let go after the transaction has committed or rolled back, never the other way round, and the repositories `inTransaction` hands over never call `withRunLock` (a locked section never calls another locked function of its own run). A lock hold never spans two transactions of the same section, and nothing is sent to Telegram inside either: the notices follow the lock. A repository that retries deadlocks (`retryDeadlocks`: the bar, split and price repositories) must not run inside an outer transaction: InnoDB rolls the whole transaction back on a deadlock, and the retry would then run outside it.
- Code: `apps/server/src/domain/run-lock.ts` (`withRunLock`), `apps/server/src/db/transaction.ts` (`makeInTransaction`), `apps/server/src/db/retry-deadlocks.ts` (`retryDeadlocks`)
- Tests: `apps/server/test/db-mr-confirm-checked.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D-MR1)

## `withRunLocks`: several runs, ids ascending
`withRunLocks(ids, fn)` takes the unique ids sorted ascending and nests `withRunLock` in that order, so that two callers with crossing ids never wait on each other in a cycle; the locks are let go in reverse order when `fn` returns or throws, and an empty list runs `fn` at once. Every taker of more than one run lock takes them through it. Its callers are mean reversion's `POST /api/mr/runs/bulk-status` and the IB ticker lock, `withTickerLocks` (every IB run on a ticker, listed again inside, three tries in all, then `ib-try-again`; see `docs/agentic_dev/strategies/ib/splits.md`); inside either nothing may call `withRunLock` for a run held.
- Code: `apps/server/src/domain/run-lock.ts` (`withRunLocks`), `apps/server/src/http/routes/mr-runs-status.ts` (`mrRunsStatusRouter`), `apps/server/src/domain/ib/ticker-locks.ts` (`withTickerLocks`, `TICKER_LOCK_TRIES`)
- Tests: `apps/server/test/run-lock.test.ts`, `apps/server/test/ib-ticker-locks.test.ts`

## Send turns: one run's messages in row order
`takeSendTurn(scope, runId)` answers a turn `{ wait(), done() }`. A caller takes it inside the run lock right after it writes a row (the lock orders the rows, so the turns follow row order), lets the lock go, then `await turn.wait()`, sends, and calls `turn.done()` in a `finally`; nothing that holds a run lock calls a sender. The turns of one run form a promise chain kept per `scope`, the day-log repository: every IB sender passes `repos.ibDayLogRepo`, which a spread copy of the repositories object shares, so a copy is the same scope; a different object is another scope with its own chains. `wait()` resolves when the run's previous turn is done, or after `SEND_TURN_WAIT_MS` (2 minutes) with one log line starting `send turn:`, whichever comes first, and never rejects; its timer is cleared when it settles. A turn taken and never used (a throw between the lock and the send) therefore holds the next one at most 2 minutes; the turns queued behind it then time out on their own clocks, so their order among themselves is no longer guaranteed. `done()` is idempotent, and a turn taken after a done one waits for nothing. Turns of two runs, or of two scopes, never wait for each other. The chain is in process only, like the lock.
- Code: `apps/server/src/domain/send-turns.ts` (`takeSendTurn`, `SEND_TURN_WAIT_MS`)
- Tests: `apps/server/test/send-turns.test.ts`, `apps/server/test/ib-day-send-turn-scope.test.ts`
- Spec: `docs/superpowers/specs/2026-12-07-ib-messages-design.md`

## Reads that take no lock
The jobs and pages that only read take no run lock: the MR and VR blocks of Telegram `/status` and `/orders`, the close jobs, the candle job and its take-profit line (its pre-checks hand over to a locked read before anything is sent). An IB read that may freeze the run's next cycle (`readLocked`, which calls `ensureCycle`) is made inside the run lock by its callers; so is every IB read the owner sees (the cycle view, the log check, the waiting rows, `/status`, the early line of `/orders` and the dashboard): `openedParts` takes the run's lock itself, one run after the other. See `docs/agentic_dev/strategies/ib/engine.md` and [the cycle](../strategies/ib/states.md#cycle).
- Code: `apps/server/src/wire/vr-status.ts` (`vrStatusBlocks`), `apps/server/src/domain/ib/read-open.ts` (`openedParts`), `apps/server/src/domain/ib/runs.ts` (`readLocked`)

## Known limits
One server, one owner (principle P3 of `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`): the app runs as one server process for one owner. The run lock and the send turns are in process only, so a second app instance on the same database is not protected (no `SELECT ... FOR UPDATE` around a booking; the source is the header comment of `apps/server/src/domain/run-lock.ts`). A crash between two writes that are not one transaction, or a race between two writers measured in seconds, gets no further guard: the owner fixes what it leaves by hand (resume the run, answer the question again, press "Resend", or [Undo a settle](../strategies/ib/settles.md#undo-the-latest-settle) and settle again). When code with such a gap is changed anyway, one transaction under the lock is the tool (`makeInTransaction` in `apps/server/src/db/transaction.ts`, [above](#a-lock-hold-may-wrap-one-transaction)). The cases:
- An IB split hold: `pauseForJump` does not re-check the jump block under the lock and a hold's release is two writes ([split-holds.md](../strategies/ib/split-holds.md#known-limits)); the sent row and the day hold's removal share the lock but not one transaction, so a crash between them leaves a sent day held: [the G4 followups](../../superpowers/followups/2026-12-06-ib-split-mornings-followups.md#known-limits).
- The day-price writers read, then write, with no lock: two racing writers can miss one change report, the queued after-closes steps are lost on a restart, and a bar-cache write followed by a quote rewrite can send two replacements: [the G7 followups](../../superpowers/followups/2026-12-07-ib-assumptions-followups.md#known-limits).
- The `settle-waiting` and `split-fraction` marks are read, sent and put in separate steps, so two concurrent senders can both send: [the candles-in-use followups](../../superpowers/followups/2026-12-01-ib-candles-in-use-followups.md#known-limits).
- A 07:30 morning that stops before the close catch-up, or an active run whose morning failed before its fetch, is not re-checked that morning ([the closes' limits](prices-and-closes.md#known-limits)).
- Mean reversion's and VR's split answers: a take-back's writes, and `planMrAfterSplitAnswer`'s cancel and save, are not one transaction ([run-split-holds.md](run-split-holds.md#known-limits)).
