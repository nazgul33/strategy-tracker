# The reverse-threshold follow-ups and the timings of the IB routes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close issues #213, #214, #216 and measure #215 and #209: the run page shows the reverse threshold of today and a pending change that can be taken back; a reopened cycle keeps the deleted cycle's threshold changes; the flip question names the threshold only when the threshold caused the flip; the settings check and the three cycle routes are timed at 730 days and brought under 500 ms; the nine minors of #216.

**Architecture:** Carry-over is one pure helper (`carryReverseChanges`) that both the fake repository and `landing`'s `after` use, mirrored by the real `ibCycleRepo.deleteById` inside its transaction. Take-back is a route of its own (`DELETE /api/ib/runs/:id/reverse-changes/:date`) over a domain function under the run lock and one repository call that deletes the row and writes the run's value in one transaction; the run detail gains a computed `reverse` view that the summary line renders. The #214 wording is web only: the modal reads the check's existing `deferrable`. A measurement script seeds one 730-day cycle from the simulator through the real repositories and times the routes in process; optimization is conditional on its numbers.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, React + Tailwind (web), `bun:test` with happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-03-ib-reverse-followups-design.md`. "The owner's decisions" and "After the builder check" are binding. The earlier design and plan: `docs/superpowers/specs/2026-12-03-ib-reverse-threshold-design.md`, `docs/superpowers/plans/2026-12-03-ib-reverse-threshold.md`.

## Questions for the owner

None. Every open point is a builder's call below.

## Where the design and the code disagree, and how this plan resolves it

- **#216.4 changes what `updateIbSettings` decides, and six existing assertions read its old answer.** Today the domain dates a `'next-day'` change unconditionally; only the route's `honours` callback falls back to the order day. Once the domain judges the choice itself, the `'next-day'` calls of `apps/server/test/ib-reverse-save.test.ts` (lines 73, 85, 91, 117, 132) run on a `setup()` run with no stored close, whose plan is `no-close` (blocked), and would be dated the order day. Resolution: `setup()` stores the closes of 2026-12-07 and 2026-12-08 (10.00 each) so its plan is not blocked at `AM` and at `PM`; that is a fixture change, no assertion of those tests changes. If any of them still changes outcome, stop and ask. The return value changes from `boolean` to `{ honoured, changeOn } | null`, so the assertions at lines 66, 109, 149, 164, 184 (`.toBe(true)`) and 204 (`.toBe(false)`) are rewritten to the exact new answer (Task 3 lists them).
- **`reverseChoiceApplies` and `blockedNow` cannot move as they are.** `reverseChoiceApplies(run, deps)` calls `readForPlan` from `runs.ts`, so any module holding it imports `runs.ts`, and `runs.ts` importing that module is the cycle #216.4 wants gone. Resolution: the new module `domain/ib/plan-blocked.ts` takes the read, not the run: `blockedNow(read)` and `reverseChoiceApplies(read)`; it imports `planView` from `view.ts` and only the *type* of the read from `runs.ts`. The callers call `readForPlan` themselves.
- **#214 has no server part any more** (the design's revision drops `cause`). The guidance's "#214 wording + #216 server minors" task is therefore server minors only; the wording is in the modal task (Task 5).
- **`repos-ib.ts` is 282 lines.** The move of the change rows goes in `db/repos-ib-reverse.ts` as a function `deleteById` calls inside its transaction; the take-back write lives there too.
- **`ib-fakes.ts` is 280 lines.** The fake's move and take-back go in `ib-fakes-reverse-repo.ts` (`makeIbReverseFake` gains the runs array); `ib-fakes.ts` changes only the line that calls `dropCycle`.
- **The run's settings modal and the summary are the only web readers of `reverse`.** `IbRunDetailDto.reverse` is optional on the web (an older server has none: no line), so no web fixture (`testing/ib.ts`) needs it.
- **The design's "notify helper" returns `BroadcastDeps<number>`,** which is what `sendChangedOrders` takes; `ib-log.ts` passes the same object to `sendIbOrders`, which takes the same type.
- **Commit types:** the repository's style has no `perf:`; an optimization commits as `refactor:`.

## Builder's calls (each one line, for the owner to see)

- The pure helper is `carryReverseChanges(changes, fromCycleId, toCycleId)` in `domain/ib/reverse-change.ts`; the real move is `moveReverseChangesOnDelete(tx, runId, cycleId)` in `db/repos-ib-reverse.ts`.
- The raw-value helper is `rawReverseOn(schedule, day)` beside `reverseScheduleOf`; the view is `reverseView` in a new `domain/ib/reverse-view.ts`.
- When the latest cycle ended with no funds, the line resolves the run's value with the run's own splits (the splits the next cycle opens with).
- Take-back is `takeBackReverseChange(run, date, deps)` in a new `domain/ib/reverse-take-back.ts`; the repository call is `ibReverseChangeRepo.takeBack(runId, cycleId, effectiveOn, runTenths)`.
- Every take-back refusal under the lock is a `DomainError` mapped to 409; "no row" is `IbNotFoundError` mapped to 404, as `ib-entries.ts` maps it.
- `updateIbSettings`'s `honoured` is false when no choice was given.
- The notify helper is `httpNotify(deps)` in `http/routes/ib-entries.ts`, beside `ibRunParam`.
- The web line is a component `IbReverseLine.tsx`; "Take back" is an inline link-style button between the comma and the closing parenthesis; the line is built from the keys with slots (no new layout key).
- The modal's splits message is checked before `parseIbSettingsText`, only when the form's splits differ from the stored ones, the field text equals `reverseInputText(stored)` and the stored value is set and does not fit the form's splits.
- The measurement script builds its own bars (it imports nothing from `apps/server/test/`), times with `process.hrtime.bigint()` and integer division, and is `scripts/measure-ib-routes.ts` (+ `scripts/measure-ib-routes-seed.ts` if it would pass about 300 lines).
- The smoke's added parts go in a new `scripts/e2e-ib-reverse-more.ts`.

## Global Constraints

- "Money and thresholds stay integers (bigint myriadths, tenths of T). No float anywhere, the measurement's arithmetic included."
- "Files stay under about 300 lines. `packages/*` never import `apps/*`."
- "Every user-facing string has an English and a Korean entry in `apps/web/src/i18n/en.json` and `ko.json`." English and Korean texts are the design's, copied verbatim. No Chinese or Russian characters anywhere.
- "No migration." Carry-over changes `cycle_id` of existing `ib_reverse_changes` rows; take-back deletes a row and writes `ib_runs.reverse_above_tenths`. No schema file and no file under `apps/server/db/migrations/` changes.
- "The fake repositories (`apps/server/test/ib-fakes-reverse-repo.ts`, `ib-fakes.ts`) do what the real ones do. Shared cases (`apps/server/test/ib-reverse-repo-cases.ts`) run against both."
- Anti-goals, verbatim: "Taking back a change never sends orders." "Taking back never touches a change that applies already (dated on or before the order day), an ended cycle or a closed run." "An optimization never changes an answer. Every route that is optimized answers byte for byte what it answers now, and tests pin that." "No existing test is skipped, loosened or weakened for speed." "Without asking the owner first: no result is cached between requests, and no computed day is stored in the database." "Moving change rows never rewrites the mode of a morning the reopened cycle had before the deleted cycle opened."
- Non-goals: no history list; no change to the threshold rule, the replay, the log row's fields or `IB_ENGINE_VERSION` (stays 4); no search in the cycle view; routes under the bar are not optimized; the measurement script is not part of the smoke.
- No existing test is skipped or weakened. Every edited existing assertion is listed by its task with its reason; a test file may otherwise only gain cases.
- Commit style `feat|fix|docs|test|refactor|chore:`. `export PATH=$HOME/.bun/bin:$PATH`. Run `bun run typecheck` and the full `bun test` before each commit. DB-gated tests: `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test`.

## Review Focus

1. **A reopened cycle that holds a stale "next" row dated after a moved row** (a waiting cycle got a next-day row, the next cycle opened, a change was saved there, then the fill that ended the cycle was deleted). Expected: the stale row is gone, the moved row applies from its day, the run's value equals what the reopened cycle's schedule gives on the order day. Tests in Task 1 (the shared repo case and the pure helper).
2. **A pending change that becomes the order day's change** (take back pressed after 16:00, when the order day has moved to the row's day). Expected: 409 `ib-reverse-change-applies`, nothing written. Test in Task 2.
3. **A latest cycle that waits to be settled against one that ended with no funds.** Expected: the waiting cycle's pending row is taken back (204); the ended one answers 409 `ib-cycle-closed`. Tests in Task 2.
4. **A take-back on a run that had no value of its own.** Expected: the run's value is stored null again and the line reads "(default)". Tests in Task 2 (domain and repository) and Task 4 (the line after the re-read).
5. **A closed run with a pending row left over.** Expected: the route answers 409 `ib-run-closed` before any other check and the line shows the pending change without "Take back". Tests in Task 2 and Task 4.

---

### Task 1: Carry-over: a reopened cycle keeps the deleted cycle's changes

**Files:**
- Modify: `apps/server/src/domain/ib/reverse-change.ts` (`carryReverseChanges`), `apps/server/src/domain/ib/entry.ts:66-75` (`landing`'s `after`, line 74), `apps/server/src/db/repos-ib-reverse.ts` (`moveReverseChangesOnDelete`), `apps/server/src/db/repos-ib.ts:111-116` (`ibCycleRepo.deleteById` calls it), `apps/server/src/domain/ib/repo-types.ts:52` (doc comment), `apps/server/test/ib-fakes-reverse-repo.ts` (`moveOnDelete` replaces `dropCycle`), `apps/server/test/ib-fakes.ts:143-146`, `apps/server/test/ib-reverse-repo-cases.ts` (the delete case rewritten)
- Test: `apps/server/test/ib-reverse-carry.test.ts` (new), `apps/server/test/ib-fakes-reverse.test.ts` and `db-ib-reverse.test.ts` (run the shared cases; unchanged)

**Interfaces:**
- Consumes: `IbReverseChangeRow`, `Tx` (`db/db-type.ts`), `canReopen`, `reverseScheduleOf`.
- Produces:

```ts
// domain/ib/reverse-change.ts
/** The change rows after cycle `fromCycleId` is deleted. Its rows move to `toCycleId` (ids, days, values, createdAt kept) after the rows of
 *  `toCycleId` dated on or after the oldest moved day are dropped; with `toCycleId` null they are dropped. Other rows as given.
 *  Ordered by cycle id, then day, then id (listForRun's order). */
export function carryReverseChanges(changes: readonly IbReverseChangeRow[], fromCycleId: number, toCycleId: number | null): IbReverseChangeRow[]
// db/repos-ib-reverse.ts — inside deleteById's transaction, before the cycle row is deleted:
/** The cycle (of `runId`) with the greatest seq below `cycleId`'s is the reopened one: its rows dated on or after the oldest row of `cycleId`
 *  are deleted, then `cycle_id` of `cycleId`'s rows is set to it. No earlier cycle: the rows are deleted. A cycle of another run: nothing. */
export async function moveReverseChangesOnDelete(tx: Tx, runId: number, cycleId: number): Promise<void>
// test/ib-fakes-reverse-repo.ts: makeIbReverseFake(...) returns moveOnDelete(runId, cycleId) in place of dropCycle (mirrors the real function's arguments)
```

`landing` sets `after` to `{ ...parts, cycles: cycles.slice(0, -1), ...(parts.reverseChanges === undefined ? {} : { reverseChanges: carryReverseChanges(parts.reverseChanges, latest.id, cycles.at(-2)!.id) }) }` when it reopens. `moveOnDelete(runId, cycleId)` finds the reopened cycle itself in the fake's own `cycles` array (same run, greatest seq below the deleted one's; null when none; nothing for a cycle of another run) and writes `carryReverseChanges` over the run's rows back into the array. The fake's `deleteById` in `ib-fakes.ts` calls it before it splices the cycle; that call is the only line of `ib-fakes.ts` (280 lines) that changes. The `deleteById` doc comment says: "One transaction: the cycle's reverse change rows move to the cycle before it (`moveReverseChangesOnDelete`), then the cycle row is deleted."

- [ ] **Step 1: Failing tests.** `ib-reverse-carry.test.ts`, pure helper (rows built by hand; c1 = 1, c2 = 2):

```ts
test('carry: no row of the deleted cycle -> the list as given', ...)
test('carry: rows move with ids, days and values; a same-day row of the reopened cycle is replaced; a later one is dropped; an earlier one stays', ...)
// c1: (01-10,120,id1) (02-05,125,id2) (02-10,128,id3); c2: (02-05,110,id4) (02-20,105,id5)
// -> [[1,'01-10',120,id1],[1,'02-05',110,id4],[1,'02-20',105,id5]]                                     // Review Focus 1
test('carry: toCycleId null drops the rows; rows of other cycles untouched', ...)
test('landing: a write that reopens hands its checks the carried rows; one that does not reopen leaves reverseChanges as it was', ...)
```

Domain case in the same file (on `makeFakes`, N 20, pool 200_000, cost 0; 175 shares bought at 10.00 on 2026-12-07 and sold on 2026-12-08, closes 10.00 stored for both days; the read at 2026-12-09 05:00 opens cycle 2):

```ts
test('deleting the sell that ended cycle 1 while cycle 2 holds a next-day change: cycle 1 holds the change and the morning of 12-10 replays with it; earlier mornings do not', ...)
// updateIbSettings(..., base({ reverseAboveTenths: 180 }), 0, deps, 'next-day') -> f.ib.reverseChanges = [[c2, '2026-12-10', 180]]
//   (the run is active and the plan of 12-09 is not blocked: the closes of 12-07 and 12-08 are stored, so the choice stays honoured after Task 3)
// deleteIbFill(run, sellId, deps) -> f.ib.cycles has c1 only; f.ib.reverseChanges = [[c1, '2026-12-10', 180]] (same id as before)
// (await ensureCycle(run, f.repos, '2026-12-10')).morning.reverseAboveTenths === 180; ... '2026-12-09' -> 190; ... '2026-12-08' -> 190 (anti-goal: a morning before the deleted cycle opened)
```

The run detail's `reverse` does not exist until Task 2; Task 2's `ib-reverse-view.test.ts` reads it after this reopen.

The shared case `'deleting a cycle deletes its change rows and no other'` in `ib-reverse-repo-cases.ts` is rewritten as `'deleting a cycle moves its change rows to the cycle before it'` (the one existing test the owner's decision changes; rewritten, not loosened; listed in the report):

```ts
// c1: (2027-01-10,120) (2027-02-05,125) (2027-02-10,128), c2 (seq 2): (2027-02-05,110) (2027-02-20,105); another run with (2027-01-12,130)
// ids of c2's rows read before the delete
await r.ibCycleRepo.deleteById(id, c2)
expect(shown(await r.ibReverseChangeRepo.listForRun(id))).toEqual([[c1, '2027-01-10', 120], [c1, '2027-02-05', 110], [c1, '2027-02-20', 105]])
// the two moved rows keep their ids; the other run's rows unchanged; a cycle named with another run's id: neither the cycle nor its rows change
// a third cycle: deleting seq 3 moves its rows to seq 2, not seq 1; deleting a cycle with no rows leaves the earlier cycle's rows as they were
```

- [ ] **Step 2:** `bun test apps/server/test/ib-reverse-carry.test.ts apps/server/test/ib-fakes-reverse.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** as above. Run the two files, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-ib-reverse.test.ts apps/server/test/db-ib.test.ts`, and `bun test apps/server/test/ib-*.test.ts apps/server/test/http-ib-*.test.ts`; expected PASS.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: a reopened IB cycle keeps the deleted cycle's reverse threshold changes"`.

---

### Task 2: Take back a pending change; the run detail's `reverse`

**Files:**
- Create: `apps/server/src/domain/ib/reverse-view.ts`, `apps/server/src/domain/ib/reverse-take-back.ts`
- Modify: `apps/server/src/domain/ib/reverse-change.ts` (`rawReverseOn`), `apps/server/src/domain/ib/view.ts` (`IbRunDetail.reverse`, `buildIbDetail`), `apps/server/src/domain/ib/repo-types.ts` (`IbReverseChangeRepo.takeBack`), `apps/server/src/db/repos-ib-reverse.ts`, `apps/server/test/ib-fakes-reverse-repo.ts` (+ the runs array), `apps/server/test/ib-fakes.ts` (pass the runs), `apps/server/src/http/routes/ib-settings.ts` (the route), `apps/server/test/ib-reverse-repo-cases.ts` (new cases)
- Test: `apps/server/test/ib-reverse-view.test.ts`, `apps/server/test/ib-reverse-take-back.test.ts`, `apps/server/test/http-ib-reverse-take-back.test.ts`

**Interfaces:**
- Consumes: `reverseScheduleOf`, `reverseAboveOn`, `readLocked`, `withRunLock`, `IbNotFoundError` (`domain/ib/entry.ts`), `realDay` (`sim/ib-sim-run.ts`), `ibRunParam`.
- Produces:

```ts
// reverse-change.ts
/** The raw value on `day`: the last change dated on or before it, else openTenths; null (N − 1) with no schedule. */
export function rawReverseOn(schedule: IbReverseSchedule | undefined, day: ISODate): number | null
// reverse-view.ts
export interface IbReverseView { aboveTenths: number; isDefault: boolean; pending: { from: ISODate; aboveTenths: number; isDefault: boolean } | null }
/** `ended`: the latest cycle ended with no funds for the next (cycle-ended and not waiting): the run's own value, resolved with the run's splits,
 *  and no pending. Otherwise the latest cycle's schedule on `target` and its row dated after `target`, resolved with the cycle's splits. */
export function reverseView(parts: IbParts, cycle: IbCycleRow, target: ISODate, ended: boolean): IbReverseView
// view.ts: IbRunDetail gains  reverse: IbReverseView ; buildIbDetail sets reverse: reverseView(parts, cycle, target, i.morning.kind === 'cycle-ended' && !i.waiting)
// repo-types.ts, IbReverseChangeRepo gains:
  /** One transaction: deletes the run's row of `cycleId` dated `effectiveOn` and, when one was deleted, writes ib_runs.reverse_above_tenths = runTenths.
   *  False (nothing written) when there was no such row. */
  takeBack(runId: number, cycleId: number, effectiveOn: ISODate, runTenths: number | null): Promise<boolean>
// reverse-take-back.ts
/** Under the run lock, in this order: a closed run (read under the lock) DomainError('ib-run-closed'); readLocked; a latest cycle that ended with
 *  no funds DomainError('ib-cycle-closed'); no row of the latest cycle dated `date` IbNotFoundError; a row dated on or before the order day
 *  DomainError('ib-reverse-change-applies'); else takeBack with rawReverseOn of the cycle's schedule without the row, on the order day.
 *  Sends nothing, writes no log row. */
export function takeBackReverseChange(run: IbRunRow, date: ISODate, deps: IbReadDeps): Promise<void>
```

Route `DELETE /api/ib/runs/:id/reverse-changes/:date` in `ib-settings.ts`: 404 `{ error: 'not found' }` for `ibRunParam` null or `!realDay(date)` (both before the lock); then `takeBackReverseChange`: `IbNotFoundError` → 404 `{ error: 'not found' }`, `DomainError` → 409 `{ error: e.kind }`, success → 204.

- [ ] **Step 1: Failing tests.** `ib-reverse-view.test.ts` (on `makeFakes`, the `ib-reverse-save` style setup with closes 10.00 on 2026-12-07 and 12-08; `buildIbDetail` read through `loadIbDetail` at 2026-12-08 05:00):

```ts
test('a default run: { aboveTenths: 190, isDefault: true, pending: null }', ...)
test('a run with 174: { aboveTenths: 174, isDefault: false, pending: null }', ...)
test('a next-day change to 180: pending { from: "2026-12-09", aboveTenths: 180, isDefault: false }; today still 190 (default)', ...)
test('a next-day change back to empty on a 174 run: pending { from: "2026-12-09", aboveTenths: 190, isDefault: true }', ...)
test('rawReverseOn: undefined -> null; openTenths before the first change; the change of the day itself', ...)
test('a latest cycle that ended with no funds: the run\'s own value and no pending', ...)          // the "no funds" fixture of ib-reverse-save.test.ts:176
test('after a reopen (Task 1\'s story: the sell that ended cycle 1 deleted), the moved row is pending: { from: "2026-12-10", aboveTenths: 180 }', ...)
```

Every test in this task that needs a pending row on a paused run makes it with a `'next-day'` save while the run is active and its plan is not blocked (closes stored), and pauses after. On a cycle that waits to be settled it pushes the row into `f.ib.reverseChanges`, as the existing tests do. A `'next-day'` save on a paused run or a blocked plan would be dated the order day once Task 3 lands, so it would break this task's tests. The HTTP tests `seedClose` the closes their `reverseFrom: 'next'` save needs: the route already judges the choice today.

`ib-reverse-take-back.test.ts` (same setup; every case asserts `f.ib.logs` and the notifications unchanged):

```ts
test('a pending 180 on a default run: taken back, no row left, the run\'s value null, the detail reads (default) and no pending', ...)   // Review Focus 4
test('a pending 180 on a 174 run (a row of the order day 174 too): the next-day row goes, the run\'s value is 174', ...)
test('no row that day -> IbNotFoundError; a row of an earlier cycle -> IbNotFoundError', ...)
test('a row dated the order day, or before it -> ib-reverse-change-applies, nothing written', ...)
test('after 16:00 a row dated the next trading day is the order day\'s -> ib-reverse-change-applies', ...)                             // Review Focus 2
test('a paused run: taken back', ...)
test('a closed run with a pending row -> ib-run-closed (checked before every other check)', ...)                                     // Review Focus 5
test('a latest cycle that ended with no funds -> ib-cycle-closed; one that waits to be settled: its row is taken back', ...)          // Review Focus 3
```

`ib-reverse-repo-cases.ts` gains (so the fake and the database agree):

```ts
test('takeBack deletes the one row and writes the run\'s value (a number, and null); other rows, cycles and runs untouched', ...)
test('takeBack of a day with no row answers false and leaves the run\'s value as it was', ...)
```

`http-ib-reverse-take-back.test.ts` (on `ibSetup` / `newIbRun` of `ib-http-fixture.ts`):

```ts
test('204 after a next-day save; GET /api/ib/runs/:id then has reverse.pending null; no message sent', ...)
test('404 { error: "not found" } for no run, an MR run id, "2026-02-30", and no row that day', ...)
test('409 { error: "ib-reverse-change-applies" } for the order day\'s row; 409 { error: "ib-run-closed" } after the run is closed', ...)
test('GET /api/ib/runs/:id carries reverse: { aboveTenths, isDefault, pending }', ...)
```

- [ ] **Step 2:** Run the four files (the repo cases through `ib-fakes-reverse.test.ts`); expected FAIL.
- [ ] **Step 3: Implement** as above. Run them, the DB file with `TEST_DATABASE_URL`, and `bun test apps/server/test/ib-*.test.ts apps/server/test/http-ib-*.test.ts`; expected PASS, the existing files unchanged.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: take back a pending IB reverse threshold change; the run detail carries the threshold"`.

---

### Task 3: The server minors of #216 (1 to 4)

**Files:**
- Create: `apps/server/src/domain/ib/plan-blocked.ts`
- Modify: `apps/server/src/domain/ib/view.ts:129` (comment), `apps/server/src/domain/ib/log-check.ts:66-71`, `apps/server/src/domain/ib/runs.ts` (`updateIbSettings`), `apps/server/src/domain/ib/settings-check.ts` (imports `blockedNow` from the new module), `apps/server/src/http/routes/ib-entries.ts` (`httpNotify`, `resendAfter`), `apps/server/src/http/routes/ib-settings.ts`, `apps/server/src/http/routes/ib-reference.ts`, `apps/server/src/http/routes/ib-log.ts`
- Test: `apps/server/test/ib-log-check-reverse.test.ts` (a case), `apps/server/test/ib-reverse-save.test.ts` (cases; the edits listed below), `apps/server/test/http-ib-notify.test.ts` (new)

**Interfaces:**
- Consumes: `readForPlan`, `planView`, `reverseFits` (`@st/strategies/infinite-buying`).
- Produces:

```ts
// domain/ib/plan-blocked.ts
export type IbPlanRead = Awaited<ReturnType<typeof readForPlan>>   // import type only
/** The order day's plan as the run stands is blocked (pause, hold, expected split, ended cycle, no close): planView with no stored reference and no assumptions. */
export function blockedNow(read: IbPlanRead): boolean
/** Whether the owner's "now / next trading day" choice means anything: the run is active and its order-day plan is not blocked. */
export function reverseChoiceApplies(read: IbPlanRead): boolean
// runs.ts
export interface IbSettingsSaved { /** The choice was given and judged to apply under the save's lock. */ honoured: boolean; /** The change row's day; null when none was written. */ changeOn: ISODate | null }
/** Null for no run. `choice` absent: from the order day, honoured false. Given: readForPlan under the lock (in place of ensureCycle), honoured =
 *  reverseChoiceApplies(read); a choice that is not honoured is read as 'order-day'. The rest as today. */
export function updateIbSettings(runId: number, s: IbSettings, costPpm: number, deps: IbReadDeps, choice?: IbReverseFrom): Promise<IbSettingsSaved | null>
// http/routes/ib-entries.ts
export function httpNotify(deps: HttpDeps): BroadcastDeps<number>   // { allowedChatIds, send, notificationRepo: deps.repos.notificationRepo }
```

- `view.ts`: above the `ibPlan(m, { cycle: paramsOf(cycle), … })` call, one comment line: "`ibPlan` reads the threshold from the morning (`m.reverseAboveTenths`), never from `cycle.reverse`: only the replay calls `reverseAboveOn`."
- `log-check.ts`: the recorded value is used only when `Number.isInteger(recorded) && reverseFits(recorded, cycle.splits)`; otherwise the row is replayed with the stored schedule.
- The settings route: `updateIbSettings(run.id, settings, costPpm!, read, reverseFrom === 'now' ? 'order-day' : reverseFrom === 'next' ? 'next-day' : undefined)`; null → 404; for `'now'`, `resent = saved.honoured && await sendChangedOrders(run, lang, { ...read, notify: httpNotify(deps) }, { onlyReplace: true })`. The four literals in `ib-settings.ts`, `ib-reference.ts`, `ib-entries.ts` (`resendAfter`) and `ib-log.ts` become `httpNotify(deps)`; routes outside IB, `wire/` and `pipeline/` keep theirs.

Existing assertions edited (listed in the report; reason: #216.4 changes the answer's type):
- `ib-reverse-save.test.ts:66` `.toBe(true)` → `.toEqual({ honoured: false, changeOn: '2026-12-08' })`; `:109` → `.toEqual({ honoured: false, changeOn: '2026-12-08' })` (that save writes the row (12-08, null) that line 112 asserts); `:149` → `.toEqual({ honoured: false, changeOn: '2026-12-07' })`; `:164` → `.toEqual({ honoured: false, changeOn: A_NEXT })`; `:184` → `.toEqual({ honoured: false, changeOn: null })`; `:204` `.toBe(false)` → `.toBeNull()`.
- Task 1's `ib-reverse-carry.test.ts` and Task 2's tests pass unchanged after this task. If one does not, stop and ask.
- Fixture: `setup()` in the same file stores closes of 10.00 for 2026-12-07 and 2026-12-08 (`f.repos.priceHistoryRepo.upsertClose`), so its plan is not blocked (see "Where the design and the code disagree"). If a `'next-day'` test then dates its row otherwise, stop and ask.

- [ ] **Step 1: Failing tests.**

```ts
// ib-log-check-reverse.test.ts
test('a row whose state records 300 under 20 splits is checked with the stored schedule', ...)
// 195 shares at 10.00 (T 19.5, reverse by default); the 04:30 row's state edited to reverseAboveTenths: 300 -> checkLog(...).same === true
// (before the fix the replay with 30.0 is not reverse: same false)
// ib-reverse-save.test.ts
test('a next-day choice on an active run with a final plan: { honoured: true, changeOn: "2026-12-09" }', ...)
test('a next-day choice on a paused run: { honoured: false, changeOn: "2026-12-08" }', ...)
test('no choice: honoured false; a body without the key: changeOn null', ...)
// http-ib-notify.test.ts
test('httpNotify hands the deps\' chats, send and notification repo', ...)  // toEqual({ allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo })
```

- [ ] **Step 2:** Run the three files; expected FAIL.
- [ ] **Step 3: Implement.** Run them and `bun test apps/server/test/http-ib-*.test.ts apps/server/test/ib-*.test.ts`; expected PASS (`http-ib-settings-reverse.test.ts` unchanged pins the route's answers).
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "refactor: the IB settings save judges the owner's choice itself; one notify helper for the IB routes; the log check ignores a threshold that does not fit"`.

---

### Task 4: The web: the threshold line and Take back

**Files:**
- Create: `apps/web/src/components/ib/IbReverseLine.tsx` (+ `IbReverseLine.test.tsx`), `apps/web/src/pages/IbRunReverse.test.tsx`
- Modify: `apps/web/src/api.ib.types.ts` (`IbReverseDto`, `IbRunDetailDto.reverse?`), `apps/web/src/api.ib.ts` (`takeBackReverseChange`) (+ `api.ib.test.ts` case), `apps/web/src/components/ib/IbSummary.tsx` (renders the line; optional `onChanged`), `apps/web/src/pages/IbRun.tsx:186` (passes `onChanged`), `apps/web/src/i18n/en.json`, `ko.json`

**Interfaces:**
- Consumes: Task 2's route and `reverse` view.
- Produces:

```ts
// api.ib.types.ts
export interface IbReverseDto { aboveTenths: number; isDefault: boolean; pending: { from: string; aboveTenths: number; isDefault: boolean } | null }
// IbRunDetailDto gains:  /** Absent from an older server: no line. */ reverse?: IbReverseDto
// IbApi
takeBackReverseChange(id: number, date: string): Promise<void>     // DELETE /api/ib/runs/:id/reverse-changes/:date
// IbReverseLine.tsx
export function IbReverseLine(p: { runId: number; reverse: IbReverseDto | undefined; closed: boolean; onChanged: () => void }): JSX.Element | null
// IbSummary gains an optional prop  onChanged?: () => void  (absent: no button)
```

Copy (English / Korean, from the design):

| Key | English | Korean |
| --- | --- | --- |
| `ib.summary.reverse` | Reverse mode above T {value} | 리버스 모드 시작: T {value} 초과 |
| `ib.summary.reverseDefault` | {value} (default) | {value} (기본값) |
| `ib.summary.reverseFrom` | from {date}: {value} | {date}부터 {value} |
| `ib.summary.reverseTakeBack` | Take back | 되돌리기 |
| `ib.summary.reverseGone` | This change is no longer pending. | 이 변경은 더 이상 대기 중이 아닙니다. |
| `ibErr.ib-reverse-change-applies` | This change already applies. To change the value, save another one in the settings. | 이 변경은 이미 적용되고 있습니다. 값을 바꾸려면 설정에서 다른 값을 저장하세요. |
| `ibErr.ib-run-closed` | This run is closed, so its settings cannot be changed. | 이 런은 종료되어 설정을 바꿀 수 없습니다. |

- The line (testid `ibReverseLine`) sits under the stats of `IbSummary`: `t('ib.summary.reverse', { value })` with `value` the tenths text (`reverseInputText`), wrapped in `ib.summary.reverseDefault` when `isDefault`; with a pending change, ` (` + `ib.summary.reverseFrom` (date by `isoDate`, value worded the same way) + `, ` + the button (testid `ibReverseTakeBack`, omitted when `closed`) + `)`.
- The button is off while its request runs. On 204: `onChanged()`. On `ApiError` 404: the note `ib.summary.reverseGone` (testid `ibReverseNote`) and `onChanged()`. On 409: `errorText(err, t, 'ibErr')` in the note and `onChanged()`. Any other failure: `errorText` in the note, no re-read. The note survives the re-read (the page keeps `data` while it reloads, so the line stays mounted).

- [ ] **Step 1: Failing tests.** `IbReverseLine.test.tsx` (`installFetchStub`):

```ts
it('no reverse: renders nothing', ...)
it('a default value: "Reverse mode above T 19.0 (default)"', ...)
it('a set value with a pending change: "Reverse mode above T 17.4 (from 2027-03-15: 18.0, Take back)"', ...)
it('a pending change back to default: "... (from 2027-03-15: 19.0 (default), Take back)"', ...)
it('closed: the pending change without the button', ...)                                  // Review Focus 5
it('Take back sends DELETE /api/ib/runs/5/reverse-changes/2027-03-15 and calls onChanged on a 204; the button is off while it runs', ...)  // holdNext('DELETE', '/reverse-changes/')
it('a 404 shows "This change is no longer pending." and calls onChanged', ...)
it('a 409 ib-reverse-change-applies is worded by ibErr and calls onChanged', ...)
it('a 500 is worded and does not call onChanged', ...)
```

`api.ib.test.ts`: `takeBackReverseChange(5, '2027-03-15')` sends `DELETE` to `/api/ib/runs/5/reverse-changes/2027-03-15` and resolves undefined on a 204. `IbRunReverse.test.tsx`: the page with a pending change; Take back → the DELETE, then a second `GET /api/ib/runs/5`, and the line reads "(default)" with no button (Review Focus 4).

- [ ] **Step 2:** `bun test apps/web/src/components/ib/IbReverseLine.test.tsx apps/web/src/pages/IbRunReverse.test.tsx apps/web/src/api.ib.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** with both catalogs. Run `bun test apps/web`; expected PASS, the existing files unchanged (`IbSummary` tests pass `detail` only).
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: the IB summary shows the reverse threshold and a pending change with Take back"`.

---

### Task 5: The web: the flip wording (#214), `ReverseAboveField`, the splits message, busy buttons

**Files:**
- Create: `apps/web/src/components/ib/ReverseAboveField.tsx` (+ `ReverseAboveField.test.tsx`)
- Modify: `apps/web/src/components/ib/IbReverseChoice.tsx`, `apps/web/src/components/ib/IbSettingsModal.tsx` (uses the field; the splits message), `apps/web/src/components/ib/IbSettingsFields.tsx` (uses the field), `apps/web/src/i18n/en.json`, `ko.json`
- Test: `apps/web/src/components/ib/IbReverseChoice.test.tsx` (cases), `apps/web/src/components/ib/IbSettingsModalReverse.test.tsx` (cases)

**Interfaces:**
- Consumes: `IbSettingsCheckDto.deferrable`, `reverseInputText`, `reverseFitsSplits`, `holdNext` (`testing/holdFetch.ts`).
- Produces:

```ts
// ReverseAboveField.tsx: the label ib.reverseAboveLabel, the hint ib.reverseAboveHint, the input (testid ibReverseAboveInput, inputMode decimal,
// placeholder reverseInputText((splits - 1) * 10))
export function ReverseAboveField(p: { value: string; onChange: (v: string) => void; splits: IbSplits }): JSX.Element
```

- `IbReverseChoice` words the question by `check.deferrable === true`: true → `ib.reverseChoice.enters` / `leaves` (as today); false or absent → `ib.reverseChoice.entersSettings` / `leavesSettings` with `{ date, t }`. The buttons do not change.
- The modal: when the form's splits differ from `run.settings.splits`, the field text equals `reverseInputText(s.reverseAboveTenths)`, the stored value is set and `!reverseFitsSplits(stored, splits)`, the error is `t('ib.invalidReverseAboveSplits', { value: reverseInputText(stored), splits })` and nothing is sent; checked before `parseIbSettingsText`.

| Key | English | Korean |
| --- | --- | --- |
| `ib.reverseChoice.entersSettings` | With the new settings, the plan for {date} enters reverse mode (T is {t}). | 새 설정으로는 {date}의 계획이 리버스 모드에 들어갑니다 (T는 {t}). |
| `ib.reverseChoice.leavesSettings` | With the new settings, the plan for {date} leaves reverse mode (T is {t}). | 새 설정으로는 {date}의 계획이 리버스 모드에서 나옵니다 (T는 {t}). |
| `ib.invalidReverseAboveSplits` | The reverse threshold {value} does not fit {splits} splits: change it or leave it empty. | 리버스 시작 기준 {value}은(는) {splits}분할에 맞지 않습니다. 값을 바꾸거나 비워 두세요. |

- [ ] **Step 1: Failing tests.** No existing assertion changes; the design says the cases that check the question's text use `deferrable: true` and the `false` / missing ones check buttons only (`IbReverseChoice.test.tsx` "without the next-day button…", `IbSettingsModalReverse.test.tsx` "a fee-rate change alone…"). If any existing case fails, stop and ask.

```ts
// IbReverseChoice.test.tsx
it('deferrable false, entering: "With the new settings, the plan for 2026-12-09 enters reverse mode (T is 17.500)."', ...)
it('deferrable false, leaving: "With the new settings, the plan for 2026-12-09 leaves reverse mode (T is 17.500)."', ...)
it('deferrable missing (an older server): the settings wording', ...)
it('deferrable true keeps the threshold wording for entering and leaving', ...)
// ReverseAboveField.test.tsx
it('label, hint, placeholder "19.0" for 20 splits and "39.0" for 40; typing calls onChange', ...)
// IbSettingsModalReverse.test.tsx
it('a fee-rate change alone whose check answers deferrable false: the question names the new settings, not a threshold', ...)
it('a 174 run, splits 20 -> 40, the field left as stored: "The reverse threshold 17.4 does not fit 40 splits: change it or leave it empty.", no request', ...)
it('while the save of "now" runs, Cancel, "Start from the next trading day" and "now" are all disabled until it answers', ...)
// check.json = ENTERS; open the question; holdNext('POST', '/api/ib/runs/5/settings') installed after the check answered; press now;
// every button of ibReverseChoice disabled; release(); flush(); the saved note shown
```

`IbSettingsModalReverse.test.tsx` is 254 lines. If the three cases take it past about 300, move its harness (mount, `type`, `choose`, `press`, the stubs) into `apps/web/src/testing/ibSettingsModal.ts`. Both files then import it and the new cases go into a new `IbSettingsModalReverseMore.test.tsx`. Nothing is copied, and no existing assertion changes.

- [ ] **Step 2:** `bun test apps/web/src/components/ib/IbReverseChoice.test.tsx apps/web/src/components/ib/ReverseAboveField.test.tsx apps/web/src/components/ib/IbSettingsModalReverse.test.tsx`; expected FAIL.
- [ ] **Step 3: Implement** with both catalogs. The create form, the sim form (through `IbSettingsFields`) and the modal render `ReverseAboveField`. Run `bun test apps/web`; expected PASS, the existing files unchanged.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: the flip question names the threshold only when it caused the flip; one reverse threshold field; the splits message"`.

---

### Task 6: The sim minors of #216 (8 and 9)

**Files:**
- Modify: `apps/server/test/ib-sim-parity.test.ts:72-84` (assertions added), `apps/server/test/ib-sim-story.ts:53` (the line split)

**Interfaces:** none new.

- [ ] **Step 1: The added assertions** in the test `'a non-default threshold: the real run and the sim agree…'` (an existing test gains assertions; listed in the report):

```ts
const cycle2 = sim.days.find((d) => d.cycleSeq === 2)!
expect(JSON.parse(cycle2.stateJson).reverseAboveTenths).toBe(174)
// the real run's morning row of the same trade date: JSON.parse(row.stateJson).reverseAboveTenths === 174 (read from `real` as expectParity reads its log rows)
```

- [ ] **Step 2:** Split `settings: simSettings({ … })` of `ib-sim-story.ts` over lines, nothing else changing (the diff touches that statement only).
- [ ] **Step 3:** `bun test apps/server/test/ib-sim-parity.test.ts apps/server/test/ib-sim*.test.ts`; expected PASS.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "test: the sim parity pins the threshold in cycle 2; ib-sim-story's long line split"`.

---

### Task 7: The measurement: the settings check and the cycle routes at 730 days

**Files:**
- Create: `scripts/measure-ib-routes.ts` (+ `scripts/measure-ib-routes-seed.ts` if needed), `docs/superpowers/followups/2026-12-03-ib-reverse-followups-followups.md` (its "Measured" section only)

**Interfaces:**
- Consumes: `simulateIb` (`apps/server/src/sim/ib-sim.ts`), `getDb`, `closeDb`, `applyMigrations`, `getRepos`, `createApp`, `HttpDeps`, `ibRunRepo.create`, `ibSettledDayRepo.settle`, `ibDayLogRepo.insert`, `priceHistoryRepo.upsertClose`, `priceBarRepo.store`.
- Produces: the numbers, nothing the app uses.

Script (header comment as `measure-bar-backfill.ts` has, with the run command `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/measure-ib-routes.ts`, run from the repo root):
- Scratch database `st_measure_<random>` checked against `^st_measure_[a-z0-9]+$`, migrations applied, dropped in `finally` (also on failure); no other database touched; not called by `scripts/e2e.ts`.
- The story: the shape of `ib-sim-scale.test.ts` (a close falling 0.2% a day with `roundDiv`, the 04:00 `pre` and regular candles), 731 trading days from 2024-01-02 (`nextTradingDay`), 1-hour candles on the older days and 30-minute ones on the last 60, the 20-day lead; `simulateIb` with the defaults, `poolCents: 100_000_000` and a fee rate, `to` = the last day D (the order day). Assert `r.cycles.length === 1`, `r.stop === null` and at least 730 days before D, else fail (the story is the builder's; adjust it until it holds).
- Written through the real repositories: the run (`ibRunRepo.create`, start = the first day, the same settings and fee rate); the sim's fills dated before D minus three trading days with their days (`ibSettledDayRepo.settle(runId, days.map((d) => ({ tradeDate: d, how: 'assumed' })), fills)`, the fills as the sim stored them: kind, order price, place, source `assumed`); the last three trading days before D are neither settled nor booked; one `morning` row per day through D (`ibDayLogRepo.insert({ runId, tradeDate, kind: 'morning', stateJson, ordersJson, explainJson, at })`, `at` the moment the sim's orders existed); the closes with highs before D (`upsertClose`); the candles before D and the 04:00 candle of D (`priceBarRepo.store`, converted to `IntradayBar`).
- The app: `createApp` with `HttpDeps` as `scripts/e2e.ts` builds them (no chat, `send` a no-op), `now` = D at 10:00 New York, logged in as the smoke does.
- Sanity check: `GET /api/ib/runs/:id` has `plan.kind`, `plan.t` and `plan.shares` equal to `JSON.parse(simDayOf(D).stateJson)`'s; else fail and use the design's fallback seed (approach B) before measuring.
- Timings: one warm-up, then 5 timed calls each, by `process.hrtime.bigint()`, printed in whole ms (`/ 1_000_000n`) as `route | min | max | over 500 ms`: the check with a threshold change that flips the order day (assert `flip !== null && deferrable === true`), the check with a fee-only change, `GET /cycles`, `GET /cycles/1/days?offset=0&limit=10`, `GET /cycles/1/days?offset=360&limit=10`, `GET /cycles/1/days/<the 365th day>`; for context, `GET /api/ib/runs/:id` and `POST /settings` with no key and no flip. Also printed: days, fills, log rows, candles of each size, `SELECT VERSION()`, `os.cpus()[0].model`, `Bun.version`.

- [ ] **Step 1: Write the script.** `bun run typecheck` (scripts are checked); expected PASS.
- [ ] **Step 2: Run it** with the command above. Expected: the sanity check passes, the table prints, the scratch database is gone (`SHOW DATABASES LIKE 'st_measure_%'` empty).
- [ ] **Step 3: Write the "Measured" section** of the followups file: the table (min and max per route, before any change), the sizes, the machine, Bun and MariaDB versions, and which routes are over the bar.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "chore: measure the IB settings check and cycle routes on a 730-day cycle"`.

---

### Task 8: Bring every route over the bar under 500 ms (only if Task 7 found one)

Skip this task, and say so in the followups file, when every route's maximum is at most 500 ms.

**Files:** per route over the bar, among `apps/server/src/domain/ib/settings-check.ts`, `apps/server/src/domain/ib/cycle-days.ts`, `apps/server/src/domain/ib/cycle-day-detail.ts`, `apps/server/src/http/routes/ib-cycles.ts`, `apps/server/src/db/repos-ib.ts` (`listLight`), the replay or books in `packages/strategies/src/ib/`; tests `apps/server/test/ib-cycle-days-reference.ts` (a verbatim copy of the current `cycleDays` and `cycleList`, made before any change), `apps/server/test/ib-settings-check-reference.ts` (likewise, of the current `checkIbSettings`, only when the check is over the bar), `apps/server/test/ib-cycle-days-same.test.ts`, `apps/server/test/ib-settings-check-same.test.ts`. Each reference file is headed with the commit it was copied from and says that it is a frozen test oracle (the design's "the current function kept as the reference"), not shared logic: reviewers do not treat it as duplication.

**Interfaces:**
- Produces (only those a lever needs):

```ts
// cycle-days.ts
/** The page `offset`..`offset + limit` of `cycleDays(...)` and its total, equal to slicing the whole list; built for the page's dates only. */
export function cycleDayPage(parts: IbParts, lights: readonly IbLogLight[], cycle: IbCycleRow, offset: number, limit: number): { days: IbRunDay[]; total: number }
// IbDayLogRepo.listLight(runId: number, from?: ISODate): rows with tradeDate >= from when given (the cycle's start less one trading day)
```

Order of the work (the owner's), each step measured again with the script:
1. **The listed levers, only those the route needs:** the settings check skips the second replay when the proposal writes no change row (`writes` false: `deferrable` is false without it; the `flip === null` short-circuit stays); it reuses one assumption for the proposal's replays when the proposed fee rate equals the stored one; the cycle routes build a page's days only (`cycleDayPage`: slice the dates first, step the books once to the page's newest day, read heads, closes and assumed views for those dates), the list counts days and reads heads without building days, the assumption is built only for the latest cycle and only when a requested day can be assumed, `listLight` takes `from`, `priceHistoryRepo.listForTicker` is read once per request.
2. **Still over:** profile the one route (`bun --cpu-prof scripts/measure-ib-routes.ts` when the installed Bun has the flag, else `process.hrtime.bigint()` sections around the replay, the assumption, the books and the day building) and rewrite the hot spots, as `ibBooksStepper` made the sim linear.
3. **Stop rule:** when profiling cannot bring a route under the bar, stop; write the numbers, the profile and what was tried in the followups file and leave the issue (#215 or #209) open.
- **Not without the owner's consent:** a cache between requests (in memory or elsewhere) and computed days or books stored in the database.

- [ ] **Step 1: The identical-answers tests, before any change.** They pass against the current code. `cycleDayPage` is first added as `{ days: cycleDays(...).slice(offset, offset + limit), total }`, so that its test is green before a lever replaces its body:

```ts
// ib-cycle-days-same.test.ts, on the multi-cycle fixtures of ib-cycle-days.test.ts, ib-cycles*.test.ts and http-ib-cycles.test.ts
test('every cycle, every page (offset 0, the middle, the last partial page, an offset past the end): cycleDayPage equals the reference sliced, by JSON.stringify of jsonBig', ...)
test('cycleList equals the reference for every fixture', ...)
// ib-settings-check-same.test.ts, on the cases of ib-settings-check.test.ts: a threshold flip, a fee-only flip, no flip
test('checkIbSettings answers exactly what the reference answers (toEqual)', ...)
```

- [ ] **Step 2:** Apply one lever (or one hot-spot rewrite); run the same-answer tests, the route's existing tests, `ib-sim-parity.test.ts` and the replay's and books' tests when they are touched; expected PASS, no existing test changed. Measure again.
- [ ] **Step 3: Commit each lever** (`bun run typecheck && bun test`): `git commit -m "refactor: <lever> (<route> at 730 days: <before> -> <after> ms)"`.
- [ ] **Step 4:** Add the "after" numbers (and for a route left over the bar, the profile and what was tried) to the followups file's "Measured" section; `git commit -m "docs: the IB route timings after the optimizations"`.

---

### Task 9: The smoke, AGENTS.md, the followups file

**Files:**
- Create: `scripts/e2e-ib-reverse-more.ts`, `scripts/e2e-ib-reverse-kit.ts`
- Modify: `scripts/e2e-ib-reverse.ts` (calls the new parts; its helpers move to the kit), `AGENTS.md`, `docs/superpowers/followups/2026-12-03-ib-reverse-followups-followups.md`

**Interfaces:**
- Consumes: the helpers of `e2e-ib-reverse.ts` (`saveBody`, `save`, `check`, `changes`, `mark`, the story's days `R`), moved unchanged into `scripts/e2e-ib-reverse-kit.ts` and imported by both files, so that the two do not import each other. `changes` gains an optional cycle seq (default 1). No assertion changes. Also `k.detail()`, `k.send` and `k.settle`.
- Produces: `takeBackOnDay4(k: IbKit): Promise<void>`, `carryOver(k: IbKit): Promise<void>`, `closedRefusal(k: IbKit): Promise<void>`.

- [ ] **Step 1: The smoke**, through the routes with no direct write; no existing assertion changes. Each line is an assert.
  - `takeBackOnDay4`, right after the assertion that the save of 180 with `reverseFrom: 'next'` writes (day 5, 180): the detail's `reverse` is `{ aboveTenths: 190, isDefault: true, pending: { from: R(5), aboveTenths: 180, isDefault: false } }`; `DELETE …/reverse-changes/R(5)` answers 204 with no message and no log row; the table holds (day 2, 174) and (day 4, null); the run's settings have no `reverseAboveTenths`; `pending` is null; a second `DELETE` of day 5 answers 404; `DELETE` of day 4 answers 409 `ib-reverse-change-applies`; the save of 180 with `reverseFrom: 'next'` is made again and the table is (day 2, 174), (day 4, null), (day 5, 180), so the existing assertions after it hold.
  - `carryOver`, after the existing day-4 assertions and `k.settle(R(4))`, before the close: a sell of every share the run holds, dated day 3 (`POST /fills`); the detail's `cycle.seq` is 2; a save of 180 with `reverseFrom: 'next'` writes (cycle 2, day 5, 180); `DELETE /fills/:id` of that sell; the detail's `cycle.seq` is 1, the table holds (cycle 1: day 2, 174; day 4, 185; day 5, 180) (read with the cycle's seq), and `reverse.pending` is (day 5, 180); `DELETE …/reverse-changes/R(5)` answers 204 and the run's value reads 185. If a write is refused (for example by the books check), drop this part, keep the domain and repository tests, and say so in the followups file.
  - `closedRefusal`, after the existing close assertion: `DELETE …/reverse-changes/R(5)` answers 409 `ib-run-closed`.
- [ ] **Step 2: Run the smoke** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. Expected: every earlier step passes unchanged and the new asserts pass. Note the assertion counts before (run it once before Step 1) and after.
- [ ] **Step 3: `AGENTS.md`.**
  - Overview, the reverse-threshold sentence gains: the summary line and Take back; carry-over on a reopen; the question worded by `deferrable`; the measurement script, its bar of 500 ms and the followups file (named with its path).
  - Conventions, the reverse-threshold bullet gains: `DELETE /api/ib/runs/:id/reverse-changes/:date` and its answers in order (404 `not found`, 409 `ib-run-closed`, 409 `ib-cycle-closed`, 404 `not found`, 409 `ib-reverse-change-applies`, 204; nothing sent, the run's raw value of the order day written); `IbRunDetail.reverse`; the move in `ibCycleRepo.deleteById` (`moveReverseChangesOnDelete`, `carryReverseChanges` in `landing`); the log check's `reverseFits`; `updateIbSettings`'s `{ honoured, changeOn } | null`; `httpNotify`; and each lever Task 8 applied (for example `listLight(runId, from?)`, `cycleDayPage`, the check's second replay skipped when the proposal writes no change row).
  - Repo map: `domain/ib/{reverse-view,reverse-take-back,plan-blocked}.ts`, `components/ib/{IbReverseLine,ReverseAboveField}`, the new tests, `scripts/e2e-ib-reverse-more.ts` and `scripts/e2e-ib-reverse-kit.ts`, and `scripts/measure-ib-routes.ts` beside `measure-bar-backfill.ts` as "not part of the smoke"; the smoke's `e2e-ib-reverse.ts` line gains the two parts.
- [ ] **Step 4: The followups file**, completing Task 7's: deploy notes (no migration; one more route; a reopen now moves existing change rows); where the build departs from the design (this plan's "Where the design and the code disagree", as built); known limits (the design's three: different splits in the two cycles, the opening value not moved, one pending row); what is left open; Measured (Tasks 7 and 8); the smoke's assertion counts before and after.
- [ ] **Step 5: Commit, in two commits.** `bun run typecheck && bun test` before each. First, after Step 2: `git commit -m "test: take-back and carry-over in the reverse-threshold smoke"` (the scripts). Then: `git commit -m "docs: the reverse-threshold follow-ups in AGENTS.md and the followups file"`.
