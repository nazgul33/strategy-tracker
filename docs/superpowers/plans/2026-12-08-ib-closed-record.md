# A closed run as a record (G10) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A closed IB run stores the New York date it closed (0042), is read as of that date (books, value, last close, T, mode, log state never move after it), lists splits dated after it as later splits instead of assuming them, refuses writes dated after it (422 `ib-run-closed-after`) and cash, settings and owner-split changes pressed from it (409 `ib-run-closed`), is checked by other runs' owner-split entry, removal and merge up to that date; later-split remarks skip denied splits and the cycle's own answers; paused runs appear in `/status` and `/orders` and get one 04:30 line on a day they have days to settle.

**Architecture:** One pure helper file `apps/server/src/domain/ib/closed.ts` (`closedOnOf`, `afterClose`, `asOfDay`, `refuseAfterClose`, `refuseClosed`, `countsOn`). The read cut lives where the read day enters: `loadIbParts` clamps `assumeBefore` to `asOfDay` and drops closes and candles after `closedOn`; `ensureCycle`, `readLocked` and `beginWrite` clamp their target; `nextCycleAt` opens no cycle after `closedOn`. `splitStates` leaves out unanswered splits after `closedOn` and `priceSplitsOf` marks them denied. The date gate is one check in `landing`. Every helper returns its input for a run that is not closed, so the replay of active and paused runs is unchanged (C5).

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, grammY, React (web), `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-08-ib-closed-record-design.md` (head 0fc4501; D1 to D5, R1 to R3 and C1 to C6 are binding; this plan never reopens them).

## Measured

Baseline (0fc4501, in a throw-away `git worktree add /tmp/opencode/g10-proto`, removed after; its diff kept at `/tmp/opencode/g10-proto.diff`, nothing committed): `bun run typecheck` clean; DB suite **8953 pass / 0 fail** (916 files); smoke **`e2e OK — 1528 assertions passed`**.

The prototype built Tasks 1 to 7's server side minimally (0042 with the backfill, the column, repo, fake and `setIbStatus`; `closed.ts`; `splitStates`/`priceSplitsOf`; the loader cut, `ensureCycle`, `readLocked`, `beginWrite`, `buildIbDetail`, `nextCycleAt`; `splitsAfter` with the filter, `until` and `afterClose`; the `landing` gate; `refuseClosed`; `countsOn`/`partsOn`; `/status` with paused runs). Not prototyped: the paused 04:30 line, the Telegram reply, the web.

1. **0042 generates cleanly**: `bun run --cwd apps/server db:generate --name ib_closed_on` wrote exactly `ALTER TABLE \`ib_runs\` ADD \`closed_on\` date;` and journal entry 42 `0042_ib_closed_on`. With the spec's `UPDATE` appended, on a scratch database: a closed run started 2026-11-02 with a fill 11-05, a `morning` 11-09, a `resend` 11-10, a `paused` 11-12 and cycle 2 from 11-06 got **2026-11-10**, the greatest of latest start, last `morning`/`resend` and last fill (the `paused` row ignored); a closed run with only its start got its start; an active and a paused run kept null; a VR run (no `ib_runs` row) was untouched. `updateStatus(id, 'closed', null, d)` twice kept the first date (`COALESCE`); `updateStatus(id, 'active', null, d)` wrote nothing. `st_test` holds **no** closed IB run today, so the migration test needs its own data.
2. **The as-of cut freezes a closed run** (prototype test on `assumedHttp`): closed at 10:00 on C = 2026-12-09; C's close stored and the clock at 17:05 on C; then a provider 2-for-1 dated 12-10 recorded with every stored close and high halved, closes stored for 12-10 and 12-11, the clock moved to 2026-12-14 10:00: the detail (`books`, `lastClose`, `plan.lastClose/prevCloses/t/mode/date/assumedDays/assumedSplits`, `pendingCount`, `cycle` without `laterSplits`), `GET /cycles` and the log list (without `laterSplits`) and the runs list **deep-equal**; the same story with the run paused instead **differs** (control). One gap found: the detail's top-level `lastClose` is the raw stored close (it read 1.50 after the split instead of 3.00); fixed by reading a closed run's newest close through `ibCloseAt` (Task 3; "Where the spec is wrong" 1). R3: a run that sold out on C (accepted end) and closed keeps one cycle row after reads at 12-14, a fill dated C answers 422 `ib-cycle-closed`, `plan.blocked` `paused`, `books.shares` 0.
3. **Non-closed runs unchanged**: with everything above in place, the DB suite failed **only** the assertions listed below; smoke **1528/1528** once the two smoke lines below were changed.

Assertions that changed under the prototype (each is authorised again in its task, old → new):

| Task | File : line | Test | Change |
| --- | --- | --- | --- |
| 1 | `apps/server/test/db-ib.test.ts` :49 | "create writes the run, its settings and cycle 1 in one go" | the sorted key list gains `'closedOn'` (between `'assumeFrom'` and `'compounding'`) |
| 1 | `apps/server/test/http-ib-runs.test.ts` :99 | the runs-list `toEqual` (not run in the prototype: `runView` was not changed there; certain from the code) | gains `closedOn: null` after `assumeFrom` |
| 2 (typecheck) | `ib-view.test.ts` :15, `ib-view-close.test.ts` :11, `ib-splits.test.ts` :15, `ib-reverse-load.test.ts` :85 :118, `ib-cycles.test.ts` :13, `ib-sim-cycle.test.ts` :15 | run fixtures | gain `closedOn: null` |
| 4 | `apps/server/test/ib-view.test.ts` :251 | "an ended cycle lists the splits recorded after its last fill …" | each entry gains `afterClose: false` |
| 4 | `apps/server/test/ib-split-merge-ended.test.ts` :8 | `LATER` | gains `afterClose: false` |
| 4 | `apps/server/test/http-ib-log.test.ts` :24 | `SPLIT` | gains `afterClose: false` |
| 4 (smoke) | `scripts/e2e-ib-splits.ts` :19, `scripts/e2e-ib-end.ts` :98 | `Later` type; the 3-for-2 later split | gain `afterClose: boolean` / `afterClose: false` (count stays 1528) |
| 6 | `apps/server/test/http-ib-corrections-rules.test.ts` :58–:62 | "a closed run whose latest cycle has no buy: accepted …" | `cashAdjustable` false; the POST answers `{ status: 409, body: { error: 'ib-run-closed' } }`; no correction stored; renamed "… refused: a closed run takes no cash" |
| 7 (typecheck) | `apps/server/test/ib-split-others.test.ts` :17 | `brokenBy(parts, halve, '2026-12-10')` | gains `DAY` as the 4th argument |
| 8 | `apps/server/test/wire-ib-status.test.ts` :140, :252 | "a paused run is left out …" (`/status`), "a paused run is left out" (`/orders`) | the paused run is listed (status line, and its orders when it has a row for the day); renamed |

The owner-split files of decision 6 (`updateStatus(x, 'closed', null)` at `http-ib-owner-split-assumed.test.ts` :28 :45, `http-ib-owner-split-ends.test.ts` :116, `http-ib-owner-split-guards.test.ts` :65, `http-ib-owner-split-locks.test.ts` :50, `http-ib-owner-split-remove.test.ts` :55, `http-ib-split-merge.test.ts` :122 :135, `ib-split-merge.test.ts` :59) pass unchanged as they are (a closed row with no date is not counted). With a 4th argument dated before the split (`'2026-12-07'` for `DAY` 12-08; `'2026-12-01'` for `SPLIT_DAY` 12-02; `'2026-12-02'` for `OWNER_ON` 12-03) all 59 tests of those files pass; dated on the split's day, 6 flip (`ib-split-merge.test.ts` automatic merge → `asked`; remove "refuses to remove a split another run's books need" → 422 `ib-split-in-use` naming the closed run; locks "a sibling that failed its books before …" → 422; guards "leaves a closed one alone" → refused; the two "hard refusal" cases → `ib-split-breaks-run` / `ib-split-in-use` naming it). Task 7 dates them before the split and puts the on-the-day cases in a new file.

The C3 filter (denied splits, the cycle's own answers) changed **no** existing assertion. No Korean twin, call count or smoke count changed elsewhere.

## Where the spec is wrong or silent, and how this plan resolves it

1. **The detail's `lastClose`** (decision 11's test lists it as frozen): `newestClose` gives the stored close raw, and after a later provider split it is on the new basis (measured 1.50 for 3.00). **Resolution:** `buildIbDetail` gives a run with `closedOnOf` its newest close as `{ date, close: ibCloseAt(newest, sliceOf(parts, cycle).priceSplits, i.morning.date) }`; every other run reads it as today.
2. **"The settings route already answers 409"**: `POST /api/ib/runs/:id/settings` (`apps/server/src/http/routes/ib-settings.ts`) catches only `IbBadInput`; a `DomainError` from `updateIbSettings` would answer 500. **Resolution:** the route answers `{ error: e.kind }` with 409 for a `DomainError` (Task 6).
3. **`db-migration-0042.test.ts` "on a scratch database as `db-migration-0010.test.ts` does"**: 0010 replays its backfill in a rolled-back transaction on `st_test`. The backfill is an unscoped `UPDATE`. **Resolution:** a real scratch database `st_mig42_<rand>_<rand>` created, migrated and dropped as `apps/server/test/db-sim-list.test.ts` does (name check, drop in `afterAll`).
4. **`splitStates` "gains `run`"**: `bookedSliceOf` passes its parts on, and the simulator's `cycleRecord` (`apps/server/src/sim/ib-sim-figures.ts`) calls it with no run. **Resolution:** both take `Pick<…> & { run: ClosedRun }` with `ClosedRun = Pick<IbRunRow, 'status' | 'closedOn'>`; the simulator passes `run: { status: 'active', closedOn: null }`.
5. **The D3 checks replay a closed run to the live order day** (`holds(p, target)`, `endsCycleAfter(…, horizonOf(target, …))`): the spec is silent. **Resolution:** `brokenBy` and `endedBy` judge each run at `asOfDay(p.run, target)` (equal to `target` for a run that is not closed).
6. **`logPaused` "unchanged"**: the paused line needs the open-day count that `logPaused` already computes under the lock. **Resolution:** `logPaused` answers `Promise<number>` (`openDays(assumption(parts, cycle))`); `pauseForSplit` ignores it. One read under the lock instead of two.
7. **The owner-split test files "each close on a date"**: measured above. **Resolution:** dated the day before the split (no assertion changes); the on-the-day cases go to `apps/server/test/http-ib-owner-split-closed.test.ts`.
8. **Smoke step 7** (an owner's 2-for-1 dated day 2 and a sale typed on day 2): a typed fill dated day 2 settles day 2 (step 2 then has no open day), and an owner's 2-for-1 near the provider's 2-for-1 of day 4 is a pair (the recorder's automatic merge runs). **Resolution:** the live run enters an owner's **3-for-2 dated day 3** at 09:00 on day 3, and the first run (paused, so day 3 is no assumed day) types its sale dated day 3 at 09:30, before the 10:00 close (Task 10).
9. **Smoke step 2 "the job sends one message for IBCL"**: the second, live run on IBCL gets its orders at the same pass. **Resolution:** exactly one message names the first run, and it is `ib-paused-day-one` whole.
10. **"Storing C's close moves it once"**: at 10:00 on C the order day is C; after 16:00 it is C + 1, which also counts C's assumed fills. **Resolution:** the frozen reading is taken with the clock past 16:00 on C (measured), as the smoke's step 4 does.

## Builder's calls

- New files: `apps/server/src/domain/ib/closed.ts`; tests named per task (new files beside full ones: `db-ib.test.ts` is 296 lines, `http-ib-runs.test.ts` 339, `ib-view.test.ts` 277, `wire-ib-status.test.ts` 268, `apps/server/test/ib-fakes.ts` 300 — Task 1 adds no line to it); `scripts/e2e-ib-closed.ts`.
- `closed.ts` imports nothing from `split-others.ts` (it checks `active`/`paused` itself) to keep the import graph acyclic (`load.ts` imports it).
- `IbClosedAfterError` lives in `write-errors.ts`; `removeIbSplitAnswer` lets it through its `ib-cycle-closed` rewrap.
- `setIbStatus` passes `now.today` only for `closed`.

## Global Constraints

- One migration, `0042_ib_closed_on`, generated with `bun run --cwd apps/server db:generate --name ib_closed_on`; the backfill `UPDATE` is appended by hand after a `--> statement-breakpoint` and pinned whole (trailing newline included) in `apps/server/test/migration-sql-ib-closed.test.ts`; `0041` is not edited; the journal's `when` is the generator's.
- `IB_ENGINE_VERSION` does not change; `packages/strategies` is not changed. Every new helper returns its input for a run whose `closedOnOf` is null.
- The run lock is not re-entrant: every new check reads the run `beginWrite`/`readLocked` already read under the lock.
- Every new or changed user-facing string in English and Korean, copied verbatim from the task text (the spec's Texts tables); log lines English only. No Chinese or Russian characters anywhere. No particle that depends on the last syllable follows a placeholder. New web keys go into `apps/web/src/i18n/en.json` and `ko.json` in `localeCompare` order.
- No source or test file over ~300 lines (`wc -l` every file you grow; new tests in new sibling files). `packages/*` never import `apps/*`. Money in bigint myriadths.
- No test is skipped, loosened or weakened. Every changed assertion is listed by its task (file, test, old → new). An existing assertion that fails and is not listed in your task: stop and ask.
- Every task ends with `export PATH=$HOME/.bun/bin:$PATH; bun run typecheck` clean and `bun test` passing (it runs the agent docs checker `scripts/agentic-docs.test.ts`). Tasks 1, 3, 5, 6, 7 and 8 also run the DB suite `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. Tasks 1, 3, 4, 5, 6, 7, 8 and 10 also run the smoke `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` from the repo root: `e2e OK — 1528 assertions passed` until Task 10, which adds IBCL (more than 1528). Any other change of the count is a stop-and-ask.
- Agent docs (`AGENTS.md` "Agent docs"): a behaviour change updates its topic file in the same commit; a new, renamed or removed symbol or file named in a `Code:` line is updated with it; paths repo-root relative in backticks; topic files ≤ 25,600 bytes, indexes ≤ 8,192. `wc -c` every doc you grow. Sizes at the start: `docs/agentic_dev/strategies/ib/README.md` 8,167 (no new row; Task 1 adds ", closed run" to the `states-more.md` row: about 8,180), `states.md` 24,925, `splits.md` 24,937, `writes.md` 24,991, `web-entries.md` 24,868 (not touched), `web.md` 23,887, `assumed.md` 22,306, `api.md` 21,955, `morning.md` 21,894, `day-log.md` 19,529, `telegram-days.md` 19,408, `cycle-view.md` 17,984, `states-more.md` 16,785, `telegram-buttons.md` 13,522, `split-pairs.md` 8,978, `docs/agentic_dev/shared/migrations.md` 15,480, `docs/agentic_dev/testing/e2e-ib.md` 20,431, `history.md` 13,484. The rules go into a new section **`## A closed run as a record`** of `states-more.md` (grown task by task); the near-cap files get one clause and a link each, and a file that would pass its cap trades the clause for a shorter one. If `states-more.md` would pass 25,600, the section becomes `docs/agentic_dev/strategies/ib/closed.md` with its index row (then shorten another README row by as much).
- Commit style `feat|fix|docs|test|refactor|chore:`.

## Review Focus

1. **A run closed on a Saturday or a holiday** (`closedOn` not a trading day). Expected: it reads as of `nextTradingDay(closedOn)`, exactly as one closed on the trading day before after that day's close; a fill dated the Monday after is refused `ib-run-closed-after`. Test in Task 3 (`ib-closed-as-of.test.ts`, "closed on a Saturday").
2. **Closing in the evening, after 16:00 on C.** Expected: the close itself moves no figure: the detail before and after the PATCH deep-equal apart from `run.status`, `run.closedOn` and `plan.blocked`. Test in Task 3.
3. **A waiting screenshot row dated after the close.** Expected: listed; its confirm answers 422 `{ error: 'ib-run-closed-after', closedOn }` and books nothing; its reject answers 204. Test in Task 5.
4. **The take-back of an answer stored after the close date before 0042** (Q2's rows). Expected: 422 `ib-run-closed-after` with `closedOn`, not `ib-cycle-closed`; nothing removed. Test in Task 5 (the answer seeded through the repository).
5. **A live run enters an owner's split dated on a closed run's `closedOn` that the closed run's books carry** (R1, the passing case). Expected: the entry is taken; the closed run now assumes it (its `plan.assumedSplits` lists it) and its answer dated `closedOn` is accepted (201). Test in Task 7.

---

### Task 1: The stored close date (decision 1; 0042)

**Files:**
- Modify: `apps/server/src/db/schema-ib.ts` (`ibRuns.closedOn: date('closed_on', { mode: 'string' })`, after `reverseOnPrice`), `apps/server/src/db/repos-ib.ts` (`ibRunColumns` gains `closedOn: s.ibRuns.closedOn` last; `updateStatus`), `apps/server/src/domain/ib/repo-types.ts` (`IbRunRow.closedOn`, `IbRunRepo.updateStatus`), `apps/server/test/ib-fakes.ts` (`create` row `closedOn: null`; `updateStatus`; no new line), `apps/server/src/sim/ib-sim-parts.ts` (`closedOn: null`), `apps/server/src/domain/ib/runs.ts` (`setIbStatus`), `apps/server/src/domain/ib/view.ts` (`IbRunView.closedOn`, `runView`), the typecheck fixtures of the Measured table's "2 (typecheck)" row, `apps/server/test/db-ib.test.ts` :49, `apps/server/test/http-ib-runs.test.ts` :99
- Create: `apps/server/db/migrations/0042_ib_closed_on.sql` and `meta/0042_snapshot.json` (generated, then the `UPDATE` appended), `apps/server/test/migration-sql-ib-closed.test.ts`, `apps/server/test/db-migration-0042.test.ts`, `apps/server/test/db-ib-closed-on.test.ts`, `apps/server/test/ib-fakes-closed-on.test.ts`, `apps/server/test/http-ib-close-date.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/states-more.md` (new `## A closed run as a record`: the stored date, set once in the write that closes, `COALESCE`, null for a closed row made without it (tests only; no cut-off, no gate, not counted by other runs), the backfill's estimate; `- Code:` `apps/server/src/db/schema-ib.ts` (`ibRuns`), `apps/server/src/db/repos-ib.ts` (`updateStatus`), `apps/server/src/domain/ib/runs.ts` (`setIbStatus`); `- Tests:`), `docs/agentic_dev/strategies/ib/README.md` (the `states-more.md` row adds ", closed run"), `docs/agentic_dev/strategies/ib/states.md` ("Run status": the `closed` sentence links to the new section; net size about equal), `docs/agentic_dev/shared/migrations.md` (new "0042" section: the column, the hand-appended `UPDATE`, `migration-sql-ib-closed.test.ts`, `db-migration-0042.test.ts`), `docs/agentic_dev/strategies/ib/api.md` (`closedOn` on the run of the detail and the list)

**Interfaces:**
- Produces:

```ts
// repo-types.ts
export interface IbRunRow extends SharedRunRow, IbSettings { holdReason: …; assumeFrom: ISODate | null; /** The New York date the run was closed, set once with the status; null otherwise. */ closedOn: ISODate | null }
updateStatus(id: number, status: RunStatus, holdReason: 'split-suspected' | null, closedOn?: ISODate): Promise<void>
// repos-ib.ts: for status 'closed' with closedOn given, ib_runs.closed_on = COALESCE(closed_on, :closedOn) in the same transaction (drizzle `sql\`COALESCE(${s.ibRuns.closedOn}, ${closedOn})\``); any other call leaves it.
// The fake: when status === 'closed' && closedOn !== undefined: r.closedOn ??= closedOn (on the existing line).
// view.ts
export interface IbRunView { …; closedOn: ISODate | null } // runView: closedOn: r.closedOn
// runs.ts setIbStatus: updateStatus(current.id, status, null, status === 'closed' ? now.today : undefined)
```

- The SQL file is the generated `ALTER TABLE \`ib_runs\` ADD \`closed_on\` date;`, then `--> statement-breakpoint`, then the spec's decision-1 `UPDATE` verbatim (seven lines from `UPDATE ib_runs i` to `WHERE i.closed_on IS NULL;`), ending with one newline.

**Changed assertions:** `db-ib.test.ts` :49 key list gains `'closedOn'`; `http-ib-runs.test.ts` :99 gains `closedOn: null`; the typecheck fixtures gain `closedOn: null` (intent: the row and the wire carry the date).

- [ ] **Step 1: Failing tests.**

```ts
// migration-sql-ib-closed.test.ts (as migration-sql-ib-delivery.test.ts)
test('0042 adds the nullable closed_on to ib_runs and backfills closed runs, and nothing else', …)
// files == ['0042_ib_closed_on.sql']; text === `ALTER TABLE \`ib_runs\` ADD \`closed_on\` date;\n--> statement-breakpoint\n${THE_UPDATE}\n` (THE_UPDATE the spec's seven lines);
// not /DROP|RENAME/i; journal.entries[42].tag === '0042_ib_closed_on' and its when > entries[41].when

// db-migration-0042.test.ts (DB; scratch database st_mig42_*, migrated, then data, then closed_on set NULL and the UPDATE run again)
test('the backfill: the greatest of the latest cycle start, the last morning or resend row and the last fill; paused rows ignored', …)
// run A closed: fill 2026-11-05, morning 2026-11-09, resend 2026-11-10, paused 2026-11-12, cycle 2 from 2026-11-06 -> '2026-11-10'
test('a closed run with nothing but its start gets its start; an active and a paused run keep null; a VR run is untouched', …)
// B closed, start 2026-11-02 -> '2026-11-02'; active, paused -> null; strategy_runs VR row: no ib_runs row, nothing written

// db-ib-closed-on.test.ts (DB)
test('updateStatus to closed writes the date once; a second close keeps it; another status never writes it', …)
// close with '2026-12-01' then '2026-12-05' -> '2026-12-01'; a paused run set active with '2026-12-05' -> null

// ib-fakes-closed-on.test.ts
test('the fake writes closedOn once, on close only', …) // same three facts as the DB test

// http-ib-close-date.test.ts (ibSetup at '2026-12-09T22:05:00Z', 17:05 New York)
test('PATCH closed stores the New York calendar date of the clock, also after 16:00', …) // closedOn '2026-12-09' on GET /api/ib/runs/:id run and on GET /api/ib/runs
test('PATCH paused stores none; a run never closed reads closedOn null', …)
```

- [ ] **Step 2:** `bun test apps/server/test/migration-sql-ib-closed.test.ts apps/server/test/ib-fakes-closed-on.test.ts apps/server/test/http-ib-close-date.test.ts`; expected FAIL (no 0042 file, no `closedOn`).
- [ ] **Step 3: Implement** the schema change, generate, append the `UPDATE`, the repo, fake, `setIbStatus`, `runView`, the listed assertion changes and the docs.
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke; expected PASS, smoke 1528.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB runs store the day they closed (0042, backfilled for runs closed before)"`

---

### Task 2: Later splits are not assumed (decision 2; D1, C2)

**Files:**
- Create: `apps/server/src/domain/ib/closed.ts`, `apps/server/test/ib-closed-helpers.test.ts`, `apps/server/test/ib-splits-closed.test.ts`
- Modify: `apps/server/src/domain/ib/write-errors.ts` (`IbClosedAfterError`, used from Task 5 on; added here because `closed.ts` throws it), `apps/server/src/domain/ib/splits.ts` (`splitStates`, `priceSplitsOf`), `apps/server/src/domain/ib/load.ts` (`bookedSliceOf`'s parts type and its `priceSplitsOf` call), `apps/server/src/domain/ib/assumed.ts`, `apps/server/src/domain/ib/cycle-days.ts`, `apps/server/src/domain/ib/pending-days.ts`, `apps/server/src/wire/ib-take-profit-notice.ts` (two calls), `apps/server/src/sim/ib-sim-figures.ts` (`cycleRecord` passes `run: { status: 'active', closedOn: null }`)
- Docs: `states-more.md` "A closed run as a record" (later splits: an unanswered split dated after `closedOn` is left out of `splitStates` and denied in `priceSplitsOf`; one dated on it still applies (C2); an answered one reads as today; `- Code:` adds `apps/server/src/domain/ib/closed.ts` (`closedOnOf`, `afterClose`), `apps/server/src/domain/ib/splits.ts` (`splitStates`, `priceSplitsOf`)), `docs/agentic_dev/strategies/ib/splits.md` (where `splitStates` is described: one clause "except a closed run's later splits" with the link)

**Interfaces:**
- Produces:

```ts
// closed.ts (pure)
export type ClosedRun = Pick<IbRunRow, 'status' | 'closedOn'>
export const closedOnOf = (run: ClosedRun): ISODate | null          // run.closedOn when status === 'closed', else null
export const afterClose = (run: ClosedRun, day: ISODate): boolean    // closedOnOf(run) !== null && day > closedOnOf(run)
export function asOfDay(run: ClosedRun, day: ISODate): ISODate       // day when closedOnOf is null; else the earlier of day and nextTradingDay(closedOn) (@st/calendar)
export function refuseAfterClose(run: ClosedRun, day: ISODate): void // throws new IbClosedAfterError(closedOn) when afterClose
export function refuseClosed(run: Pick<IbRunRow, 'status'>): void   // throws new DomainError('ib-run-closed') when status === 'closed'
export const countsOn = (run: ClosedRun, day: ISODate): boolean      // status active or paused, or (closedOnOf(run) !== null && day <= closedOnOf(run))
// write-errors.ts
export class IbClosedAfterError extends DomainError { constructor(readonly closedOn: ISODate) } // kind 'ib-run-closed-after'
// splits.ts
export function splitStates(parts: Pick<IbParts, 'cycles' | 'priceSplits'> & { run: ClosedRun }, corrections: readonly IbCorrectionRow[]): IbSplitState[]
// leaves out s when afterClose(parts.run, s.effectiveOn) && splitAnswerOn(corrections, s.effectiveOn) === null
export function priceSplitsOf(priceSplits: readonly PriceSplitRow[], corrections: readonly IbCorrectionRow[], closedOn: ISODate | null): IbPriceSplit[]
// denied: (closedOn !== null && s.effectiveOn > closedOn && answer === null) || answer?.kind === 'none'
// load.ts
export function bookedSliceOf(parts: Pick<IbParts, 'cycles' | 'fills' | 'corrections' | 'holds' | 'closes' | 'priceSplits' | 'reverseChanges'> & { run: ClosedRun }, cycle, corrections?): IbSlice
```

- Every caller of `priceSplitsOf` passes `closedOnOf(<the run of those parts>)` (`pending-days.ts`: `closedOnOf(run)`).

**Changed assertions:** none (the typecheck fixtures were done in Task 1).

- [ ] **Step 1: Failing tests.**

```ts
// ib-closed-helpers.test.ts
test('closedOnOf: the date of a closed run only; null for active, paused, and closed with no date', …)
test('afterClose: false on the close date, true the day after (C2)', …)
test('asOfDay: the day itself for a run not closed; for one closed on 2026-12-09 (Wed): 2026-12-08 -> 2026-12-08, 2026-12-14 -> 2026-12-10; closed on Sat 2026-12-12: 2026-12-21 -> 2026-12-14', …)
test('refuseAfterClose throws IbClosedAfterError with closedOn for the day after only; refuseClosed throws ib-run-closed for a closed run only', …)
test('countsOn: active and paused always; closed on C: C true, C+1 false; closed with no date: false', …)

// ib-splits-closed.test.ts (parts built as ib-splits.test.ts builds them; the run closed on C = '2026-12-09')
test('an unanswered provider split dated C+1: not in splitStates, denied in priceSplitsOf, no assumed correction', …)
test('the same split dated C: assumed as today (C2)', …)
test('an owner\'s split dated C+1: the same as the provider\'s', …)
test('an answered split dated C+1 (split, then none): splitStates and priceSplitsOf as today', …)
test('an active and a paused run with the same splits: splitStates and priceSplitsOf deep-equal the closedOn-null reading (C5)', …)
test('a closed run with closedOn null: unchanged from today', …)
```

- [ ] **Step 2:** `bun test apps/server/test/ib-closed-helpers.test.ts apps/server/test/ib-splits-closed.test.ts`; expected FAIL (`closed.ts` missing).
- [ ] **Step 3: Implement** the interfaces and the docs.
- [ ] **Step 4:** typecheck, `bun test`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: a closed IB run does not assume splits dated after its close"`

---

### Task 3: A closed run is read as of its close date (decision 11; D5, R3)

**Files:**
- Modify: `apps/server/src/domain/ib/load.ts` (`loadIbParts`), `apps/server/src/domain/ib/cycles.ts` (`ensureCycle`, `nextCycleAt`), `apps/server/src/domain/ib/runs.ts` (`readLocked`), `apps/server/src/domain/ib/entry.ts` (`beginWrite`), `apps/server/src/domain/ib/view.ts` (`buildIbDetail`)
- Create: `apps/server/test/ib-closed-as-of.test.ts`, `apps/server/test/ib-closed-no-next-cycle.test.ts`
- Docs: `states-more.md` "A closed run as a record" (read as of: `asOfDay`, the cut of closes and candles in `loadIbParts`, `ensureCycle`/`readLocked`/`beginWrite` clamp, the detail's own day judgements and `fillDate`, the last close converted, no cycle opened after `closedOn`, a close day whose close is never stored stays not counted; `- Code:` adds `asOfDay`, `apps/server/src/domain/ib/load.ts` (`loadIbParts`), `apps/server/src/domain/ib/cycles.ts` (`nextCycleAt`)), `docs/agentic_dev/strategies/ib/states.md` ("Cycle": "every read opens the cycle" gains "except one starting after a closed run's close date" with the link), `docs/agentic_dev/strategies/ib/assumed.md` and `docs/agentic_dev/strategies/ib/morning.md` (where they name the order day a read replays to: "a closed run's is `asOfDay`'s", with the link), `docs/agentic_dev/strategies/ib/web.md` (the value and last close of a closed run are as of its close date; the fill dialog's default date is at most `closedOn`)

**Interfaces:**
- Consumes: Task 2's `closedOnOf`, `asOfDay`.
- Produces (behaviour; signatures unchanged):
  - `loadIbParts(run, repos, readDay)`: `assumeBefore = asOfDay(run, readDay)`; with `closedOn = closedOnOf(run)` not null, `closes` keeps rows with `tradeDate <= closedOn` and the candle read is for `barDays.filter((d) => d <= closedOn)`.
  - `ensureCycle(run, repos, target)` replays to `asOfDay(run, target)` (reassign first; `loadIbParts` is called with it).
  - `nextCycleAt`: after the `endsOnAssumption` check, `closedOn !== null && morning > closedOn` → `{ waiting: false, next: null }`.
  - `readLocked` and `beginWrite`: `target = asOfDay(current, orderDay(now))`, returned as `target`.
  - `buildIbDetail`: `target = asOfDay(parts.run, orderDay(i.now))`; for a run with `closedOnOf`: `judged` = the earlier of `now.today` and `closedOn` for `warnDays` and `settledByFills`; `fillDate` = the earlier of `fillDay(now)` and `closedOn`; `lastClose` = `{ date, close: ibCloseAt(newest, sliceOf(parts, cycle).priceSplits, i.morning.date) }` ("Where the spec is wrong" 1). `today` and `nowTime` stay the clock's.

**Changed assertions:** none.

- [ ] **Step 1: Failing tests.** The scenario of the Measured section, on `assumedHttp(WED_AM)` (`apps/server/test/ib-assumed-http-fixture.ts`): `hold(100)`; closes with highs (close + 0.10) 2026-11-30 31.50, 12-01 31.50, 12-02 31.60, 12-03 31.20, 12-04 31.80, 12-07 32.00, 12-08 31.00; `sent` `DAY_ORDERS` on 12-07, 12-08 and 12-09; PATCH `closed` at 10:00 on 12-09.

```ts
// ib-closed-as-of.test.ts
test('closed at 10:00 on C with no close for C: the last close and the value are at C-1\'s close', …) // lastClose { date '2026-12-08', close 310000n }, books.evalCents 347200, books.shares 112
test('C\'s close stored, clock 17:05 on C: the reading moves once', …)
// close 12-09 30.00 (high 30.10); setNow('2026-12-09T22:05:00Z'): lastClose { '2026-12-09', 300000n }, plan.date '2026-12-10', plan.t '8.486',
// plan.prevCloses [312000n, 318000n, 320000n, 310000n, 300000n], books { shares 136, evalCents 408000, valueCents 983724 }
test('a later 2-for-1 provider split and later closes move nothing', …)
// priceSplitRepo.record({ ticker 'TQQQ', effectiveOn '2026-12-10', 2, 1 }, every stored TQQQ close and high halved); closes 12-10 1.70, 12-11 1.20;
// setNow('2026-12-14T15:00:00Z'): detail books, lastClose, plan.{lastClose, prevCloses, t, mode, date, assumedDays, assumedSplits}, pendingCount,
// cycle (laterSplits left out), GET /cycles and the log list (listIbLog, laterSplits left out) and GET /api/ib/runs deep-equal the 17:05 snapshot
test('the same story with the run paused instead: the detail differs (the control)', …)
test('closed in the evening (17:05 on C): the detail before and after the PATCH deep-equal apart from run.status, run.closedOn and plan.blocked', …) // Review Focus 2
test('closed on Saturday 2026-12-12 (the clock): reads as of Monday 2026-12-14, deep-equal to the run closed at 17:05 on Friday 12-11 once 12-11\'s close is stored; fillDate is 2026-12-12', …) // Review Focus 1
// (the refusal of a fill dated Monday 2026-12-14 for that run is in Task 5's http-ib-closed-writes.test.ts)
test('an active and a paused run on the same ticker read as before the other run closed (C5)', …)

// ib-closed-no-next-cycle.test.ts (closes 31.50 for 11-30 to 12-08)
test('a run that sold out on C and closed opens no next cycle on reads', …)
// typed sell 100 at 33.00 dated 12-09 with the 409's token -> 201; PATCH closed; close 12-09 33.00; setNow 2026-12-14:
// GET /cycles one row (seq 1, ended false, endDate null); f.ib.cycles.length 1; detail.books.shares 0, plan.blocked 'paused';
// a buy of 1 at 33.00 dated 12-09 -> 422 { error: 'ib-cycle-closed' }
test('the same sell-out only assumed (a moc sell row sent on C, filled by C\'s close) still waits, and "Filled as assumed" through C settles it', …)
```

- [ ] **Step 2:** `bun test apps/server/test/ib-closed-as-of.test.ts apps/server/test/ib-closed-no-next-cycle.test.ts`; expected FAIL (the reading moves; a cycle opens).
- [ ] **Step 3: Implement** the cut and the docs.
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke; expected PASS, smoke 1528.
- [ ] **Step 5: Commit.** `git commit -m "feat: a closed IB run is read as of its close date and opens no cycle after it"`

---

### Task 4: Later-split remarks: a closed run's, denied splits and the cycle's own answers (decisions 3 and 7; R3, C3; 153.2, 153.3, 161.29, #244)

**Files:**
- Modify: `apps/server/src/domain/ib/view-cycles.ts` (`IbLaterSplit`, `splitsAfter`, `cycleViewOf`), `apps/server/test/ib-view.test.ts` :251, `apps/server/test/ib-split-merge-ended.test.ts` :8, `apps/server/test/http-ib-log.test.ts` :24, `scripts/e2e-ib-splits.ts` :19, `scripts/e2e-ib-end.ts` :98
- Create: `apps/server/test/ib-view-later-splits.test.ts`, `apps/server/test/http-ib-log-closed.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/cycle-view.md` ("GET /api/ib/runs/:id/cycles": `laterSplits` and `afterClose`; the cycle that contains the close date, `until`, the denied and own-answer filter; `- Code:` `splitsAfter`), `docs/agentic_dev/strategies/ib/day-log.md` (the rows of a closed run's latest cycle carry them; one sentence)

**Interfaces:**
- Consumes: `closedOnOf` (Task 2), `correctionCycleOf` (`load.ts`), `splitAnswerOn` (`splits.ts`).
- Produces:

```ts
export interface IbLaterSplit { effectiveOn: ISODate; ratioNum: number; ratioDen: number; afterClose: boolean }
/** Splits dated after `from` and, when `until` is given, on or before it, oldest first, each with `afterClose`; skips a split the run denied
 *  (`splitAnswerOn(...)?.kind === 'none'`) and one whose `split`/`manual` answer row c has `correctionCycleOf(parts, parts.corrections, c).id === cycle.id`. */
export function splitsAfter(parts: IbParts, cycle: IbCycleRow, from: ISODate, until: ISODate | null = null, afterClose = false): IbLaterSplit[]
```

- `cycleViewOf` with C = `closedOnOf(parts.run)`: C null → as today (`ended ? splitsAfter(parts, c, lastFill) : []`). Otherwise: a cycle that starts after C → `[]`; a cycle that contains C (start ≤ C and (latest, or `lastFill >= C`)) → `splitsAfter(parts, c, C, null, true)`; an ended cycle before it → `splitsAfter(parts, c, lastFill, C)`. Its `endDate` and `ended` are as today.

**Changed assertions** (intent: every later split says whether it is after the run's close): `ib-view.test.ts` :251 each entry gains `afterClose: false`; `ib-split-merge-ended.test.ts` :8 `LATER` gains `afterClose: false`; `http-ib-log.test.ts` :24 `SPLIT` gains `afterClose: false`; smoke `scripts/e2e-ib-splits.ts` :19 `Later` gains `afterClose: boolean`, `scripts/e2e-ib-end.ts` :98 gains `afterClose: false` (count stays 1528).

- [ ] **Step 1: Failing tests.**

```ts
// ib-view-later-splits.test.ts (parts as ib-view.test.ts's twoCycles builds them)
test('a denied split after an ended cycle is not listed; one answered in the next cycle is', …)
test('the end-morning split a cycle\'s own answer ended it on is not a later split of that cycle (#244)', …)
test('a closed run (C = 2026-12-12): the latest cycle lists the splits after C with afterClose true; the ended cycle lists 2026-12-10 (between its last fill and C) with afterClose false and not 2026-12-15; each split is listed once', …)
test('a closed run whose latest cycle starts after C lists none there; closedOn null reads as today', …)

// http-ib-log-closed.test.ts (the secondCycle fixture of http-ib-log.test.ts)
test('a closed run\'s latest-cycle log rows carry its later split with afterClose true; none is checkable', …)
test('the end-morning split is not on the log rows of the cycle it ended', …)
```

- [ ] **Step 2:** expected FAIL (`afterClose` missing, the filters missing).
- [ ] **Step 3: Implement**, the listed changes, the docs.
- [ ] **Step 4:** typecheck, `bun test`, the smoke; expected PASS, smoke 1528.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB later-split remarks: after a run's close, and never a denied split or the cycle's own"`

---

### Task 5: Writes dated after the close date are refused (decision 4; D2, 139.6)

**Files:**
- Modify: `apps/server/src/domain/ib/entry.ts` (`landing`), `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`, `removeIbSplitAnswer`), `apps/server/src/domain/ib/settle.ts` (`settleAsAssumed`), `apps/server/src/http/routes/ib-entries.ts` (`ibFail`), `apps/server/src/http/routes/ib-pending.ts` (comment), `apps/server/src/wire/ib-actions.ts` (`answerSplit`, `settleFills`), `packages/telegram/src/i18n-ib-assumed.ts` (`ib-closed-after`)
- Create: `apps/server/test/http-ib-closed-writes.test.ts`, `apps/server/test/http-ib-closed-pending.test.ts`, `apps/server/test/wire-ib-actions-closed.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/writes.md` ("The lock: beginWrite and landing": the refusal list gains `ib-run-closed-after` after `ib-before-start`, with the link), `docs/agentic_dev/strategies/ib/telegram-buttons.md` (`ib:s:` and `ib:f:` reply `ib-closed-after` for a refused date), `docs/agentic_dev/strategies/ib/api.md` (422 `{ error: 'ib-run-closed-after', closedOn }`), `states-more.md` (the date gate: what stays allowed on or before the close date; `- Code:` `refuseAfterClose`, `IbClosedAfterError`)

**Interfaces:**
- Consumes: Task 2's `refuseAfterClose`, `IbClosedAfterError`.
- Produces:
  - `landing`: right after the `ib-before-start` check, `if (date !== null) refuseAfterClose(parts.run, date)`.
  - `addIbCorrection`: `refuseAfterClose(current, effectiveOn)` right after `effectiveOn` is worked out, before `splitStates` (every kind; the "no split" branch that skips `landing` is covered).
  - `removeIbSplitAnswer`: the rewrap is `e instanceof DomainError && !(e instanceof IbClosedAfterError) ? new DomainError('ib-cycle-closed') : e`.
  - `settleAsAssumed`: `landing(parts, settled.at(-1)!.date, null, ended)` (its newest settled day) in place of `null`.
  - `ibFail`: `if (e instanceof IbClosedAfterError) return c.json({ error: e.kind, closedOn: e.closedOn }, 422)` before the `DomainError` line.
  - `answerSplit` and `settleFills`: `e instanceof IbClosedAfterError && run` → `{ text: t('ib-closed-after', lang, { name: run.name, ticker: run.ticker, date: e.closedOn }) }` (`settled: null` for the settle).
  - Telegram key (verbatim): `'ib-closed-after': { en: '{name}  {ticker} was closed on {date}: nothing dated after that day can be booked.', ko: '{name}  {ticker} 런은 {date}에 종료되었습니다. 그 이후 날짜로는 기록할 수 없습니다.' }`

**Changed assertions:** none.

- [ ] **Step 1: Failing tests.** Fixture: `assumedHttp(WED_AM)`, `hold(100)`, closes to 12-08, `sent` `DAY_ORDERS` on 12-08 and 12-09, PATCH `closed` at 10:00 on C = 12-09, close of C stored, a provider 2-for-1 dated 12-10 recorded (closes halved), clock `2026-12-14T15:00:00Z`.

```ts
// http-ib-closed-writes.test.ts
test('a fill dated C answers 201; one dated 2026-12-10 answers 422 { error: "ib-run-closed-after", closedOn: "2026-12-09" } and stored() is unchanged', …)
test('an edit moving a fill to 2026-12-10 answers 422 with closedOn; a delete answers 204', …)
test('a run closed on Saturday 2026-12-12: a fill dated Monday 2026-12-14 answers 422 with closedOn 2026-12-12', …) // Review Focus 1
test('"Filled as assumed" through C and "Edit and book" of C answer as today; the Undo of that settle answers 204', …)
test('a split answer dated C answers 201 and its take-back 204; a split answer dated 2026-12-10 answers 422 with closedOn', …)
test('an answer dated after C stored before 0042 (seeded): its take-back answers 422 ib-run-closed-after, not ib-cycle-closed; nothing removed', …) // Review Focus 4

// http-ib-closed-pending.test.ts (waiting rows through the kit's pending())
test('a waiting row dated 2026-12-10: confirm answers 422 with closedOn and books nothing; reject answers 204', …) // Review Focus 3
test('Confirm all with rows dated C and 2026-12-10: the C row is booked (confirmed 1), the other is in refused with error ib-run-closed-after and stays pending', …)

// wire-ib-actions-closed.test.ts (makeIbActions as wire-ib-actions.test.ts)
test('ib:s: of the later split replies ib-closed-after whole (name, ticker, 2026-12-09) and writes nothing', …)
test('ib:f: of day C settles as before', …)
test('the ko reply names the run, the ticker and the date', …) // t('ib-closed-after', 'ko', { name, ticker, date: '2026-12-09' }) contains all three
```

- [ ] **Step 2:** expected FAIL (201 for C + 1).
- [ ] **Step 3: Implement**, the key, the docs.
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke; expected PASS, smoke 1528.
- [ ] **Step 5: Commit.** `git commit -m "feat: an IB run takes no write dated after its close date (ib-run-closed-after)"`

---

### Task 6: Cash, settings and owner's splits refused on a closed run (decision 5; D2, R2)

**Files:**
- Modify: `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`: `if (parsed.kind === 'cash') refuseClosed(current)` right after parsing), `apps/server/src/domain/ib/runs.ts` (`updateIbSettings`: `refuseClosed(run)` right after the 404), `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`), `apps/server/src/domain/ib/owner-split-remove.ts` (`removeIbOwnerSplit`), `apps/server/src/domain/ib/split-merge-run.ts` (`decideIbSplitMerge`, before the `apart` branch) — each `refuseClosed(current)` right after `beginWrite`; `apps/server/src/domain/ib/view.ts` (`cashAdjustable`: false for a closed run), `apps/server/src/http/routes/ib-entries.ts` (`CONFLICTS` gains `'ib-run-closed'`), `apps/server/src/http/routes/ib-settings.ts` (the save route answers 409 `{ error: e.kind }` for a `DomainError`), `apps/server/test/http-ib-corrections-rules.test.ts` :58–:62
- Create: `apps/server/test/http-ib-closed-refusals.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/writes.md` ("Cash corrections": the sentence that cash is accepted on a closed run goes, replaced by the link), `docs/agentic_dev/strategies/ib/api.md` (409 `ib-run-closed` on cash, settings, owner's split entry, removal and merge decisions), `states-more.md` (the status refusals; `- Code:` `refuseClosed`)

**Interfaces:** Consumes Task 2's `refuseClosed`. `reverse-take-back.ts` keeps its own check.

**Changed assertions:** `http-ib-corrections-rules.test.ts` "a closed run whose latest cycle has no buy: accepted and dated the cycle's start (the rule ignores the status)" :61 `cashAdjustable` `true` → `false`; :62 `{ status: 201, … }` → `{ status: 409, body: { error: 'ib-run-closed' } }` and `s.f.ib.corrections` stays empty; title → "a closed run takes no cash: cashAdjustable false and the POST is 409 ib-run-closed" (intent: D2 refuses cash on a closed run).

- [ ] **Step 1: Failing tests.**

```ts
// http-ib-closed-refusals.test.ts (a run closed through PATCH; a live sibling on the ticker for the split cases)
test('a cash correction answers 409 ib-run-closed and writes nothing', …)
test('a settings save answers 409 ib-run-closed and changes neither the run nor the cycle', …)
test('an owner\'s split entered from the closed run answers 409 ib-run-closed; nothing recorded', …)
test('removing an owner\'s split from the closed run answers 409 ib-run-closed; the split stays', …)
test('merge and apart pressed from the closed run answer 409 ib-run-closed; the pair stays', …)
test('the detail of a closed run has cashAdjustable false', …)
```

- [ ] **Step 2:** expected FAIL.
- [ ] **Step 3: Implement**, the listed change, the docs.
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke; expected PASS, smoke 1528.
- [ ] **Step 5: Commit.** `git commit -m "feat: a closed IB run takes no cash, settings or owner's split change"`

---

### Task 7: Other runs' owner-split changes check a closed run up to its close date (decision 6; D3, R1; 223.4, N4)

**Files:**
- Modify: `apps/server/src/domain/ib/split-others.ts` (`liveParts` → `partsOn`, `brokenBy`, `endedBy`), `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`), `apps/server/src/domain/ib/owner-split-remove.ts` (`removeIbOwnerSplit`), `apps/server/src/domain/ib/split-merge-run.ts` (`autoMergeSplit`'s clean check, `decideIbSplitMerge`'s `others`, `movesOntoEndMorning`), `apps/server/test/ib-split-others.test.ts` :17, and the 4th argument in `http-ib-owner-split-assumed.test.ts` :28 :45, `http-ib-owner-split-guards.test.ts` :65, `http-ib-owner-split-locks.test.ts` :50, `http-ib-owner-split-remove.test.ts` :55 (`'2026-12-07'`), `http-ib-owner-split-ends.test.ts` :116 (`'2026-12-01'`), `http-ib-split-merge.test.ts` :122 :135 and `ib-split-merge.test.ts` :59 (`'2026-12-02'`)
- Create: `apps/server/test/http-ib-owner-split-closed.test.ts`, `apps/server/test/ib-split-merge-closed.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/splits.md` (the other runs: "a closed run counts for a split dated on or before its close date"; `- Code:` `liveParts` → `partsOn`), `docs/agentic_dev/strategies/ib/split-pairs.md` ("A closed run's answer moves unchecked" replaced by the rule and the link; Known limits lose 223.4), `states-more.md` (the other runs' checks; `- Code:` `countsOn`)

**Interfaces:**
- Consumes: Task 2's `countsOn`, `asOfDay`.
- Produces:

```ts
export const partsOn = (runs: readonly IbRunRow[], repos: IbSplitDeps['repos'], target: ISODate, day: ISODate): Promise<IbParts[]> // runs with countsOn(r, day)
export function brokenBy(runs: readonly IbParts[], change: (p: IbParts) => IbParts, target: ISODate, day: ISODate): number[]
// filter countsOn(p.run, day); holds(…) judged at asOfDay(p.run, target)
export function endedBy(runs: readonly IbParts[], change: (p: IbParts) => IbParts, target: ISODate, day: ISODate, countsDay: ISODate = day): number[]
// filter countsOn(p.run, countsDay); the horizon from asOfDay(p.run, target)
```

- Callers: entry and removal pass the split's `effectiveOn`; the merge passes `earlierDay(pair)` as the counting day (`endedBy(…, target, laterDay(pair), earlier)`), and its `others`, the auto clean check and `movesOntoEndMorning` use `countsOn(p.parts.run, earlierDay(pair))` where they used `isLive`. A move of a counted closed run's answer onto a day after its `closedOn` (`p.moves` non-empty and `afterClose(p.parts.run, pair.providerOn)`): `decideIbSplitMerge` adds it to the `ib-split-in-use` runs; `autoMergeSplit` treats it as not clean (asks). `isLive` stays for its other users.

**Changed assertions:** `ib-split-others.test.ts` :17 gains `DAY` (mechanical); the nine `updateStatus(…, 'closed', null)` calls gain the dates above (measured: no assertion of those files changes; intent: the closed run closed before the split, so it is still left alone).

- [ ] **Step 1: Failing tests** (the on-the-day shapes measured above).

```ts
// http-ib-owner-split-closed.test.ts (ib-owner-split-fixture: DAY 2026-12-08, THU_AM)
test('removal by run A of a split that run B, closed on DAY with a sale that needs it, assumes: 422 ib-split-in-use runs [B]; the split stays', …)
test('the same with B closed on 2026-12-07: removed (B never counted it)', …)
test('entering a split dated on B\'s close date that B\'s books cannot carry: 422 ib-split-breaks-run runs [B] (R1)', …)
test('entering one B\'s books carry: taken; B\'s plan.assumedSplits lists it and B\'s answer dated its close date is 201', …) // Review Focus 5
test('the hard refusals name B before the settle-first of the entering and the removing run', …)
// ib-split-merge-closed.test.ts (ib-split-merge-fixture: OWNER_ON 12-03, PROVIDER_ON 12-04)
test('the automatic merge asks when a closed run (closed 12-03) whose books fail with it counts the pair', …)
test('a merge that would move B\'s answer from 12-03 to 12-04, B closed on 12-03: 422 ib-split-in-use with B; the automatic merge asks', …)
test('B closed on 12-02 (before the pair): merged as before', …)
```

- [ ] **Step 2:** expected FAIL.
- [ ] **Step 3: Implement**, the listed test edits, the docs (`grep -rn "liveParts" docs/ apps/ scripts/` empty after).
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke; expected PASS, smoke 1528.
- [ ] **Step 5: Commit.** `git commit -m "feat: owner-split changes from another IB run check a closed run up to its close date"`

---

### Task 8: Paused runs in the morning, `/status` and `/orders` (decisions 8 and 9; D4, C6; 167.4)

**Files:**
- Modify: `apps/server/src/pipeline/ib-day.ts` (`pausedDay(deps: DayDeps, id, today)`, its call in `planRun`), `apps/server/src/domain/ib/split-hold.ts` (`logPaused` answers `Promise<number>`), `apps/server/src/wire/ib-status.ts` (`activeBlocks` → `liveBlocks`: active and paused; `ibStatusBlocks` passes `paused`), `packages/telegram/src/ib.ts` (`IbStatusView.paused`, `renderIbStatus`, `renderIbPausedDay`), `packages/telegram/src/i18n-ib-assumed.ts` (four keys), `apps/server/test/wire-ib-status.test.ts` :140, :252
- Create: `apps/server/test/ib-day-paused-line.test.ts`, `packages/telegram/test/ib-paused.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/telegram-days.md` (a new `## The paused line` section: when, the text, not recorded in `ib_day_logs` (the `notifications` row only), never orders; "/status and /orders": paused runs listed with their line; `- Code:` `pausedDay`, `renderIbPausedDay`, `liveBlocks`)

**Interfaces:**
- Produces:

```ts
// packages/telegram/src/ib.ts
export interface IbStatusView { …; /** null: active. */ paused: 'owner' | 'split' | null }
// renderIbStatus: right after the run line, 'ib-status-paused' (paused 'owner') or 'ib-status-held' (paused 'split'); the rest as today
export function renderIbPausedDay(v: { name: string; ticker: string; days: number }, lang: Lang): string // days === 1 ? 'ib-paused-day-one' : 'ib-paused-day' { n }
// ib-status.ts: paused = run.status !== 'paused' ? null : run.holdReason === 'split-suspected' ? 'split' : 'owner'
// ib-day.ts pausedDay: under the lock, when it writes the day's paused row, n = await logPaused(...); after the lock, n > 0 ->
//   notifyDay(deps, id, renderIbPausedDay({ name, ticker, days: n }, deps.digestLang), 'ib-paused'). No row written -> nothing sent.
```

- Telegram keys (verbatim):

| Key | en | ko |
| --- | --- | --- |
| `ib-paused-day` | ⏸ {name}  {ticker} — paused, so no orders go out today. {n} days wait to be settled on the run page. | ⏸ {name}  {ticker} — 일시정지 중이라 오늘은 주문을 보내지 않습니다. 런 페이지에서 확정할 날이 {n}일 있습니다. |
| `ib-paused-day-one` | ⏸ {name}  {ticker} — paused, so no orders go out today. 1 day waits to be settled on the run page. | ⏸ {name}  {ticker} — 일시정지 중이라 오늘은 주문을 보내지 않습니다. 런 페이지에서 확정할 날이 1일 있습니다. |
| `ib-status-paused` | Paused: no orders go out. | 일시정지: 주문을 보내지 않습니다. |
| `ib-status-held` | Paused for a possible split: answer it on the run page. | 분할 가능성으로 일시정지: 런 페이지에서 답하세요. |

**Changed assertions** (intent: paused runs are listed): `wire-ib-status.test.ts` "a paused run is left out; runs come in ascending id" (:140): the paused run's block is listed with `ib-status-paused` after its run line, ascending id kept; title → "active and paused runs are listed in ascending id; a paused one says so". "a paused run is left out" (`/orders`, :252): a run paused after its orders row of the day lists them; one with no row adds no block; title → "a paused run lists the orders it was sent today, and nothing without a row".

- [ ] **Step 1: Failing tests.**

```ts
// ib-day-paused-line.test.ts (the ib-day.test.ts fixtures)
test('a paused run with two open days: the first pass sends one ib-paused-day with 2 and writes one paused row; the retry pass sends nothing', …)
test('a paused run with no open day: the paused row only, no message', …)
test('the next trading day, still two open days: one line again', …)
test('the morning a hold is raised: the hold message only', …)
test('the line sends no orders: no morning row, no send turn', …)
// packages/telegram/test/ib-paused.test.ts
test('renderIbPausedDay: one day and many, en and ko, whole', …)
test('renderIbStatus: ib-status-paused and ib-status-held follow the run line; an active run has neither', …)
// wire-ib-status (new cases in the existing file only if it stays under 300 lines, else in apps/server/test/wire-ib-status-paused.test.ts)
test('a held run is listed with ib-status-held; a closed run is not listed', …)
```

- [ ] **Step 2:** expected FAIL.
- [ ] **Step 3: Implement**, the listed changes, the docs; `scripts/e2e-ib-end.ts`'s day-15 "the job sends nothing for the paused run" must still hold (it has no open day): check it in the smoke.
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke; expected PASS, smoke 1528.
- [ ] **Step 5: Commit.** `git commit -m "feat: paused IB runs are listed by /status and /orders and get one 04:30 line on a day with days to settle"`

---

### Task 9: The web (decisions 3, 4 and 5's web)

**Files:**
- Modify: `apps/web/src/api.ib.types.ts` (`IbRunView.closedOn?: string | null`; `IbLaterSplitDto.afterClose?: boolean`), `apps/web/src/api.ib.log.types.ts` (if it declares its own later-split type), `apps/web/src/api.call.ts` (`ApiErrorCode` gains `'ib-run-closed-after'`), `apps/web/src/errortext.ts` (`errorText`: a body `closedOn` string is passed as `date: isoDate(closedOn)` with `code`), `apps/web/src/components/ib/ibEntryText.ts` (`laterSplitTexts`), `apps/web/src/pages/IbRun.tsx` (the closed line; `IbSplitMergeBanner` only when `run.status !== 'closed'`; `closed` to the panel and the split banner), `apps/web/src/components/ib/IbCorrectionsPanel.tsx` (`closed?: boolean` hides `ibCorrSplit`), `apps/web/src/components/ib/IbSplitBanner.tsx` (`closed?: boolean` hides the owner's split removal), `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`, `apps/web/src/testing/ib.ts` (`IB_RUN.closedOn: null`)
- Create: `apps/web/src/components/ib/ibEntryTextClosed.test.ts`, `apps/web/src/pages/IbRunClosed.test.tsx`, `apps/web/src/components/ib/IbCorrectionsPanelClosed.test.tsx`, `apps/web/src/errortextClosed.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/web.md` (the closed line, the hidden actions (cash, split entry, owner's split removal, merge banner), the later-split wording)

**Interfaces:**
- Web keys (verbatim, in `localeCompare` order):

| Key | en | ko |
| --- | --- | --- |
| `ib.closedRecord` | Closed on {date}. Nothing dated after that day can be booked, and splits after it do not change this run: they are listed on the Cycles tab. | {date}에 종료되었습니다. 그 이후 날짜로는 기록할 수 없으며, 그 이후의 분할은 이 런을 바꾸지 않고 사이클 탭에 표시됩니다. |
| `ib.laterSplitClosed` | The stock split {num}-for-{den} on {date}, after this run was closed. This run does not count it: its prices and share counts stay as they were. | 이 런이 종료된 뒤 {date}에 {num}대 {den} 주식 분할이 있었습니다. 이 런은 이를 반영하지 않으며 가격과 수량은 당시 기준 그대로입니다. |
| `ibErr.ib-run-closed-after` | This run was closed on {date}: nothing dated after that day can be booked or changed. | 이 런은 {date}에 종료되었습니다. 그 이후 날짜로는 기록하거나 바꿀 수 없습니다. |
| `ibErr.ib-run-closed` (reworded) | This run is closed: its settings, its cash and the owner's splits on it cannot be changed. | 이 런은 종료되어 설정, 현금, 직접 입력한 분할을 바꿀 수 없습니다. |

- `laterSplitTexts`: `s.afterClose === true` → `ib.laterSplitClosed`, else `ib.laterSplit` as today. The closed line: `run.status === 'closed' && run.closedOn` → `t('ib.closedRecord', { date: isoDate(run.closedOn) })` under the header (`data-testid="ibClosedRecord"`); a closed run with no date shows nothing new. `IbRun.tsx` is 273 lines: if it would pass ~300, the line goes into `apps/web/src/components/ib/IbClosedRecord.tsx`.

**Changed assertions:** `IbReverseLine.test.tsx` :156 asserts only the code path (check; if it compares the old `ibErr.ib-run-closed` text whole, it changes to the reworded text: list it in the commit body). None other expected.

- [ ] **Step 1: Failing tests.**

```ts
// ibEntryTextClosed.test.ts
test('an afterClose later split is worded ib.laterSplitClosed; others ib.laterSplit; a dto without afterClose reads as false', …)
// IbRunClosed.test.tsx (IbRunCyclesPanel and IbLogEntry render the same texts through laterSplitTexts)
test('a closed run with closedOn shows ib.closedRecord with the date; with closedOn null or absent, nothing', …)
test('a closed run shows no IbSplitMergeBanner and no owner\'s split removal on its split banner', …)
test('the Cycles tab and a log entry of a closed run word its later split ib.laterSplitClosed', …)
// IbCorrectionsPanelClosed.test.tsx
test('a closed run: no cash button (cashAdjustable false) and no split entry', …)
// errortextClosed.test.ts
test('a 422 ib-run-closed-after with closedOn is worded with the date', …) // 'This run was closed on <isoDate(2026-12-09)>: …'
```

- [ ] **Step 2:** expected FAIL.
- [ ] **Step 3: Implement**, the keys, the docs.
- [ ] **Step 4:** typecheck, `bun test` (includes `apps/web/src/catalog.test.ts`); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: the IB run page shows a closed run's record: its close date, later splits, no actions it refuses"`

---

### Task 10: The smoke: IBCL, a closed run as a record

**Files:**
- Create: `scripts/e2e-ib-closed.ts` (`checkIbClosed(c, dayDeps, http, sent)`, ticker IBCL)
- Modify: `scripts/e2e-ib-fraction-end.ts` (export `E`), `scripts/e2e-ib-stories.ts` (calls `checkIbClosed` after `checkFractionEnd`), `docs/agentic_dev/testing/e2e-ib.md` ("The thirteen" → "The fourteen" with its row; a new `## IBCL: a closed run as a record` with `- Files:`, `- Code:` and the step list; if the file would pass 25,600 the section goes to `docs/agentic_dev/testing/e2e-ib-more.md` (24,245: it will not fit) — then a new `docs/agentic_dev/testing/e2e-ib-closed.md` with its row in `docs/agentic_dev/testing/README.md`)

**Interfaces:** `makeIbKit(c, dayDeps, http, sent, { ticker: 'IBCL', name: 'E2E IB closed', closes, highs: {}, pre: {}, splits: { [L(4)]: { numerator: 2, denominator: 1 } } })`; days `L(1)`…`L(5)`: the five trading days after `E(2)` (`nextTradingDay` from `E(2)`); 20 splits, pool 2000.00, cost 0. Closes as traded: `prevTradingDay(L(1))` 10.00, `L(1)` 10.00, `L(2)` 9.80, `L(3)` 9.60, `L(4)` 4.70, `L(5)` 4.10 (the provider answers every close before `L(4)` halved from `L(4)` on). The second run "E2E IB closed 2" on IBCL (same settings) stays active all story. `/status` through `k.c.bot.onStatus('chat-1')` as `scripts/e2e-ib-capture-kit.ts` `followsRows` does. Expected order rows and books from the kit's helpers and the engine (`normalLines`, `ibBooks`), never literal share counts beyond those below.

Steps (the spec's, with "Where the spec is wrong" 8 and 9):
1. `L(1)` 04:00 both runs created; 04:30 job; the first run's buy is typed: 10 sh at 10.00 dated `L(1)`; evening stores `L(1)`.
2. `L(2)` 04:30 job sends both runs' orders; 10:00 PATCH the first run `paused`; evening stores `L(2)`: the first run's `L(2)` buys are assumed (one open day).
3. `L(3)` 04:30 job: exactly one message names the first run, `t('ib-paused-day-one', 'en', { name, ticker })` whole; one `paused` row for `L(3)`; the retry pass (`k.job(L(3), true)`) sends nothing for it; `/status` has the first run's block with `ib-status-paused` and `ib-status-assumed-one`.
4. `L(3)` 09:00 the second run enters an owner's **3-for-2 dated `L(3)`** (`POST /splits`) → 201; the first run assumes it. 09:30 the first run types a sell of 12 at 9.60 dated `L(3)` → 201 (it holds 10 booked shares before the split, 15 after: the books need the split).
5. `L(3)` 10:00 PATCH the first run `closed` → 200; `GET` has `status` `closed`, `closedOn` `L(3)`; `lastClose.date` `L(2)` and `books.evalCents` at `L(2)`'s close read through the split.
6. `L(3)` evening (17:05) stores `L(3)`: `lastClose.date` `L(3)`; snapshot of `books`, `lastClose`, `plan.lastClose`, `plan.prevCloses`, `plan.t`, `plan.mode`, `plan.date`, `GET /cycles` and the log list, both without `laterSplits`.
7. `L(4)` 04:30 `recordReported(L(4))`; evenings store `L(4)` and `L(5)`; clock `L(5)` 17:05: the snapshot deep-equals; `plan.assumedSplits` has no `L(4)` entry; `GET /cycles` latest cycle `laterSplits` `[{ effectiveOn: L(4), ratioNum: 2, ratioDen: 1, afterClose: true }]` and the log rows carry it; no cycle row added.
8. A fill dated `L(4)` → 422 `{ error: 'ib-run-closed-after', closedOn: L(3) }`; a split answer dated `L(4)` → the same; a cash correction and a settings save → 409 `ib-run-closed`; "Filled as assumed" through `L(2)` → as today (books it).
9. D3: the second run takes back its own answer of `L(3)` (204) and removes the owner's split dated `L(3)` → 422 `{ error: 'ib-split-in-use', runs: [<the first run>] }`; the split stays. The second run is closed at the end.

**Changed assertions:** none existing. Added: the story.

- [ ] **Step 1:** write the story; run the smoke; expected `e2e OK — N assertions passed`, N > 1528; record N for Task 12.
- [ ] **Step 2:** typecheck, `bun test` (docs checker); expected PASS.
- [ ] **Step 3: Commit.** `git commit -m "test: the smoke: a closed IB run as a record (IBCL)"`

---

### Task 11: The demo seed (the controller runs it)

**Files:** none changed.

- [ ] **Step 1:** `docker exec st-mariadb-test mariadb -uroot -ptest -N -e "SHOW DATABASES LIKE 'st_demo_ib_g10'"`; expected empty (otherwise stop and ask).
- [ ] **Step 2:** `bun run --cwd apps/web build`, then from the repo root `bun scripts/demo-seed.ts st_demo_ib_g10 --at 2026-11-30T10:00:00-05:00`; expected `195 checks passed` (story E is closed through the route and stores the seed clock's date; Friday, its assumed day, is on or before it). A failing check: stop and ask.
- [ ] **Step 3:** `docker exec st-mariadb-test mariadb -uroot -ptest -e 'DROP DATABASE IF EXISTS st_demo_ib_g10'`; expected `SHOW DATABASES LIKE 'st_demo_ib_g10'` empty.
- [ ] **Step 4:** nothing to commit; the result goes into Task 12.

---

### Task 12: The design record, the followups and the closing list

**Files:**
- Modify: `docs/agentic_dev/strategies/ib/history.md` (one row: "G10: a closed run as a record (153.1–153.3, 139.6, 161.29, 167.4, 223.4, N4)" | `docs/superpowers/specs/2026-12-08-ib-closed-record-design.md` | `docs/superpowers/plans/2026-12-08-ib-closed-record.md` | `docs/superpowers/followups/2026-12-08-ib-closed-record-followups.md` (read before a deploy: Q1 to Q3) | links: [states-more](states-more.md#a-closed-run-as-a-record), [telegram-days](telegram-days.md#the-paused-line))
- Create: `docs/superpowers/followups/2026-12-08-ib-closed-record-followups.md`

- [ ] **Step 1: The followups file** (sections as G8's):
  - **Deploy notes**: the spec's "Deploy notes" copied verbatim (one migration 0042; server, web, bot and Telegram package change; no `IB_ENGINE_VERSION` change; Q1, Q2 and Q3 with their SQL exactly as the spec gives them; the D3/R3 note; the after-deploy query `SELECT s.id FROM strategy_runs s JOIN ib_runs i ON i.run_id = s.id WHERE s.status = 'closed' AND i.closed_on IS NULL;` must return no row; old Telegram buttons; #224).
  - **Where the build departs from the design:** "Where the spec is wrong or silent" 1 to 10, one line each, and the Builder's calls.
  - **Known limits:** the spec's "Left open" items (a close day whose close is never stored; a backfilled date earlier than the real close; paused runs and the split calendar; paused runs and unpinned screenshots; a waiting row dated after the close has no mark; a pair only closed runs touch cannot be decided; Q2's answers mix two bases on the value line), plus: a closed run with no date (made by tests only) has no cut-off.
  - **Measured:** this plan's "Measured" section, the smoke's count (Task 10), the demo seed's 195/195 (Task 11).
  - **The PR's closing list, with evidence:** **#153 closes**: its three bullets are 153.1 to 153.3 (Task 2 `ib-splits-closed.test.ts`, Task 3 `ib-closed-as-of.test.ts`, Task 4 `ib-view-later-splits.test.ts`, `http-ib-log-closed.test.ts`, smoke IBCL). **#167 closes**: 167.4 was its last open item (167.1, 167.3 by G4; 167.2 by G6; 167.5 to 167.7 by G8): Task 8 `ib-day-paused-line.test.ts`, `wire-ib-status.test.ts`, smoke IBCL. **#139 stays open**: 139.6 done (Tasks 5 and 6: `http-ib-closed-writes.test.ts`, `http-ib-closed-refusals.test.ts`); 139.1 (a cash correction funding a cycle that could not be), 139.2 (a withdrawal dated an end morning) and 139.4 (typing fills out of order across a sell-out) have no recorded resolution in `docs/superpowers` (the controller confirms before the PR; close #139 only with evidence for each). **#161 stays open**: 161.29 checked off (Task 4 `ib-view-later-splits.test.ts`). **#244**: tick "223.4 and N4 (D4)" (Task 7 `http-ib-owner-split-closed.test.ts`, `ib-split-merge-closed.test.ts`, smoke IBCL step 9); in "The Cycles tab lists the end morning M under k+1 …" only the `laterSplits` part is done (Task 4): leave the item open with a note. **#224**: the new and changed keys (`ib-paused-day`, `ib-paused-day-one`, `ib-status-paused`, `ib-status-held`, `ib-closed-after`, `ib.closedRecord`, `ib.laterSplitClosed`, `ibErr.ib-run-closed-after`, `ibErr.ib-run-closed`) go to the Korean review.
- [ ] **Step 2:** typecheck, `bun test` (the docs checker); expected PASS; `wc -c docs/agentic_dev/strategies/ib/history.md` under 25,600.
- [ ] **Step 3: Commit.** `git commit -m "docs: the design record and followups of the IB closed run as a record (G10)"`

---

## Self-review

- **Spec coverage:** decision 1 (Task 1), 2 (Task 2), 3 (Task 4 server; Task 9 web), 4 (Task 5), 5 (Task 6; Task 9 hides), 6 and R1 (Task 7), 7 and C3 (Task 4), 8 and C6 (Task 8), 9 (Task 8), 10 (Tasks 1, 3, 5, 11), 11 and R3 (Task 3; listing in Task 4); Texts (Tasks 5, 8, 9); the smoke (Task 10); the agent docs list (each task's Docs line; `migrations.md` Task 1, `e2e-ib.md` Task 10, `history.md` Task 12); deploy notes and closing list (Task 12).
- **Type consistency:** `ClosedRun`, `closedOnOf`, `afterClose`, `asOfDay`, `refuseAfterClose`, `refuseClosed`, `countsOn`, `IbClosedAfterError(closedOn)` (2, 3, 5, 6, 7); `priceSplitsOf(…, closedOn)`, `splitStates(parts & { run })`, `bookedSliceOf(parts & { run })` (2); `IbLaterSplit.afterClose`, `splitsAfter(parts, cycle, from, until?, afterClose?)` (4, 9, 10); `partsOn`, `brokenBy(…, day)`, `endedBy(…, day, countsDay?)` (7); `IbStatusView.paused`, `renderIbPausedDay`, `logPaused: Promise<number>`, `pausedDay(deps, …)`, `liveBlocks` (8); `IbRunView.closedOn` (1 server, 9 web).
- **Proportion:** sketches only for the helper signatures and the cut; every other step is a signature, a rule, its tests and the spec's texts.
