# The T at which an Infinite Buying run enters reverse mode (the reverse threshold) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Infinite Buying run and a simulation take a setting "Reverse mode starts above T" (one decimal, N/2 ≤ value < N, empty = N − 1). On a running run a change applies from a day onward. When a change flips the order day's mode, the owner chooses "now and resend" or "from the next trading day".

**Architecture:** The engine reads, for each morning of the replay, the threshold that applies to it from a per-cycle schedule (`IbCycleParams.reverse`: the value the cycle opened with and its dated changes). T is compared with that value exactly, in tenths (`cmpTenths`). The schedule is stored as `ib_runs.reverse_above_tenths` (the run's current value), `ib_cycles.reverse_above_tenths` (the value the cycle opened with) and a new table `ib_reverse_changes` (one row per cycle and day). `loadIbParts` reads it and `bookedSliceOf` hands it to the replay. A logged plan records the value its morning used (`reverseAboveTenths`), and `checkLog` re-judges a row with that recorded value. The settings save writes the change row under the run lock, in the transaction of `updateSettings`, and deletes the cycle's later rows. A new read-only route (`POST /settings/check`) computes the order day's plan with the proposed save and says whether the mode flips. The settings modal asks the question only then. The simulator gets the value through the same settings parser.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, React + Tailwind (web), `bun:test` with happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-03-ib-reverse-threshold-design.md`. "The owner's decisions" and "Calls made after the builder check" are binding. The method: `docs/superpowers/specs/2026-11-28-ib-v4-method.md`; the run design: `docs/superpowers/specs/2026-11-28-ib-core-design.md`; the sim: `docs/superpowers/specs/2026-12-02-ib-sim-design.md`.

## Questions for the owner

None. Every open point is a builder's call below.

## Where the design and the code disagree, and how this plan resolves it

- The spec requires that "every existing test and the smoke pass unchanged with the default value", but several tests compare whole wire objects with `toEqual`. Examples: the runs list's summary in `http-ib-runs.test.ts`, `parseIbSettingsText` in `ibText.test.ts`, the modal's posted body in `IbSettingsModal.test.tsx`, and the explanation step in `ib-explain.test.ts`. So every new field is **optional, and is written to a wire object only when it is not the default**:
  - `IbSettings.reverseAboveTenths?: number | null`;
  - `IbCycleParams.reverse?` (only when the cycle opened with a value or has a change);
  - `IbMorning.reverseAboveTenths?` (always set by `ibReplay`; absent in hand-built test literals);
  - the run view's `settings.reverseAboveTenths` (only when not null);
  - the explanation's `above` param (only when not N − 1).

  One field is always written: the logged plan's `reverseAboveTenths`. Call 1 needs it on every new row, and no existing test compares a plan built by `planView` against a literal with `toEqual`.
- `explain.ts` prints `tMax: cycle.splits - 1` as a number, and `ib-explain.test.ts` pins `tMax: 39`. `tMax` stays a number when the threshold is whole (`tenths / 10`, an integer), and is the text `'17.5'` otherwise.
- The reverse reason wording: Telegram `ib-why-t` (", because T went above N − 1") and the web `ib.reason.t` ("T went above the number of splits − 1"). Both are wrong under a set value. Both keep their text for the default. Two new keys name the value when it is set: `ib-why-t-above` and `ib.reason.tAbove`.
- `updateIbSettings` and the settings route read every setting from the body (`parseIbSettings(body, null)`), while the modal is tested to post exactly the old body. Absent `reverseAboveTenths` in the settings route means "keep the run's value": no change row is written, and the value is still re-checked against the new splits (Call 2). `null` means empty. The web sends the key only when the field differs from the stored value.
- `IbSettingsModal` does not use `IbSettingsFields` and does not know the current cycle's splits, which Call 2 checks against. It gains an optional prop `cycleSplits` (default `run.settings.splits`), passed by `IbRun.tsx` from `detail.cycle.splits`, and a field of its own with the same test id.
- `repos-ib.ts` is 264 lines. The change rows' repository goes in a new `db/repos-ib-reverse.ts`. The write of a change sits inside `ibRunRepo.updateSettings` (one transaction with the run's value, Call 3), so `updateSettings` gains an optional `change` argument.
- The settings route lives in `http/routes/ib.ts`. It moves with the new check route into `http/routes/ib-settings.ts`.

## Builder's calls (each one line, for the owner to see)

- Names: column `reverse_above_tenths` on `ib_runs` and `ib_cycles`; table `ib_reverse_changes` (`id`, `run_id`, `cycle_id`, `effective_on`, `reverse_above_tenths`, `created_at`, unique `(cycle_id, effective_on)`, index `run_id`); TS field `reverseAboveTenths` everywhere; migration `0036_ib_reverse_threshold.sql`.
- The warning check is its own route, `POST /api/ib/runs/:id/settings/check`, with the save's body. It answers `{ flip: 'enters' | 'leaves' | null, date, t, reverseDay, aboveTenths }`. Like every read of a run, it may freeze the next cycle (`ensureCycle`); it writes nothing else.
- The save takes `reverseFrom: 'now' | 'next'`. Absent means from the order day with nothing sent (204, as today). `'next'` means from the trading day after the order day (204). `'now'` means from the order day, then `sendChangedOrders(..., { onlyReplace: true })`, and the answer is 200 `{ resent }`. Any other value is 400 `invalid reverseFrom`.
- A change row is written only when the body carries `reverseAboveTenths` and either the value that applies on the change day differs from it or the cycle has rows after that day. Values are compared resolved, so null equals N − 1. A save that does not carry the key never moves a pending "next day" change.
- (Owner's ruling, 2026-12-03: the design's version stands.) The modal calls the check before every save of an active run, with the whole proposed body, so a fee-rate change that tips the cash trigger is asked about too. The key `reverseAboveTenths` is still sent only when the field differs from the stored value. A paused or closed run saves in one request as today (the check would answer `flip: null`). Existing modal tests that pin one request for an active run may gain the check request in front; that is the only allowed change to an existing assertion, and each such change is listed in the task's report.
- `IB_ENGINE_VERSION` stays 4: with the default nothing a logged figure means changes, and the new state field is additive.
- The reason line ("because T went above …") names the threshold of the plan's morning, not of the morning reverse mode was entered on.
- The run page's summary does not show the threshold. The settings modal shows it, and the plan's explanation (the exit test) prints it.
- The sim's result page shows one line "Reverse mode starts above T = {value}." under its head line, only for a sim with a value set.
- Range error texts are static (they name the rule, not computed bounds), except the modal's cycle error, which names the current splits.

## Global Constraints

- "No float; the threshold in tenths, compared exactly with T." (T is `IbFrac`; the compare is `t.num * 10` against `tenths * t.den`, in bigint.)
- "Range. N/2 ≤ value < N (for N = 20: 10.0 to 19.9). Default N − 1, so existing runs and sims behave exactly as today." In tenths: `5 × N ≤ v ≤ 10 × N − 1`.
- "One decimal place … stored in tenths."
- Anti-goals, verbatim: "A change must never rewrite the mode of a morning before the day it takes effect." "A closed cycle never changes." "Orders are never sent by themselves except when the owner chooses 'enter reverse mode now and resend'."
- Non-goals: no change to the cash trigger, to how reverse mode trades, or to the reverse-exit price test. No mid-run change inside a simulation.
- "Every existing test and the smoke pass unchanged with the default value; new tests for a non-default value, a mid-cycle change applied today, one applied tomorrow, the log check of rows on both sides of a change, the warning route, and the sim."
- Money in bigint myriadths (prices), integer cents, cost in integer ppm; no float anywhere, the web included.
- No source file over about 300 lines; `packages/*` never import `apps/*`; the domain never imports `apps/server/src/sim/`.
- All web copy in `apps/web/src/i18n/en.json` and `ko.json`; Telegram texts in `packages/telegram/src/i18n-ib.ts` (en and ko). English is fixed below; write Korean in the style of the neighbouring entries. No Chinese or Russian characters anywhere.
- Migration: edit `db/schema-ib.ts`, then `bun run --cwd apps/server db:generate --name ib_reverse_threshold` (plain `drizzle-kit generate --name ib_reverse_threshold` output, written by hand nowhere), pinned whole in a migration test; `0035` and every earlier migration are not edited.
- Commit style `feat|fix|docs|test|refactor|chore:`. `export PATH=$HOME/.bun/bin:$PATH`. Run `bun run typecheck` and `bun test` before each commit. Run the DB-gated tests with `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test`.
- No existing test assertion is edited; a test file may only gain cases. The one exception is the owner's ruling in Builder's calls: the two assertions of `IbSettingsModal.test.tsx` named in Task 7.

## Review Focus

1. **A change made "now" against one made "from the next trading day", on the same cycle.** Expected: with "now", the order day's morning takes the new value and every earlier morning keeps the mode it had. With "next", the order day keeps the old value and the next trading day takes the new one. Tests in Task 1 (`ibReplay` on both sides of a change) and Task 4 (`updateIbSettings` writes the row dated the order day or the next trading day).
2. **The log check of rows on both sides of a change.** Cases: the 04:30 row computed with the old value, the `resend` row after "now", and a row written before this change, which has no field. Expected: all three check `same: true`. Tests in Task 3 (`checkLog`) and in the smoke (Task 8).
3. **A splits change together with a threshold.** For example N 20 → 40 with 30.0, or N 20 → 40 with the run's 15.0 left as it is. Expected: 400 `invalid reverseAboveTenths`, nothing written, and the web shows the cycle error before posting. Tests in Task 4 and Task 7.
4. **A later change cancelled by a new one.** For example a "next day" change pending, then another value saved "now". Expected: the cycle's rows dated after the new row's day are gone, and the run's value is the new one. Rows of an ended cycle are never touched. Tests in Task 2 (repository, fake and DB) and Task 4.
5. **A paused run, or a blocked plan (split expected, waiting to be settled), with a change that would flip the mode.** Expected: the check answers `flip: null`, the save applies from the order day, and nothing is sent even with `reverseFrom: 'now'`. Tests in Task 5.

Every task also runs the whole suite unchanged. That is the guard that existing runs with null behave exactly as before, and the smoke checks it in Task 8.

---

### Task 1: The engine reads a threshold per morning

**Files:**
- Create: `packages/strategies/src/ib/reverse.ts`
- Modify: `packages/strategies/src/ib/types.ts` (`IbCycleParams.reverse?`, `IbMorning.reverseAboveTenths?`), `packages/strategies/src/ib/math.ts` (`cmpTenths`), `packages/strategies/src/ib/replay.ts:82-105`, `packages/strategies/src/ib/explain.ts:41-45`, `packages/strategies/src/infinite-buying.ts` (exports)
- Test: `packages/strategies/test/ib-reverse.test.ts`, `packages/strategies/test/ib-replay-reverse.test.ts`, `packages/strategies/test/ib-explain-reverse.test.ts`

**Interfaces:**
- Produces:

```ts
// types.ts
export interface IbCycleParams { startDate: ISODate; poolCents: number; surplusCents: number; splits: IbSplits; volatilityPpm: number
  /** Absent: N − 1 on every morning. */ reverse?: IbReverseSchedule }
// IbMorning gains
  /** The threshold, in tenths, that applied to this morning; ibReplay always sets it (absent only in hand-built values: (splits − 1) × 10). */
  reverseAboveTenths?: number

// reverse.ts
export interface IbReverseChange { from: ISODate; tenths: number | null }
/** `openTenths`: the value the cycle opened with; `changes`: ascending `from`, at most one per day. null = N − 1. */
export interface IbReverseSchedule { openTenths: number | null; changes: readonly IbReverseChange[] }
/** The tenths that apply to `morning`: the last change with from <= morning, else openTenths; null resolves to (splits − 1) × 10. */
export function reverseAboveOn(cycle: Pick<IbCycleParams, 'splits' | 'reverse'>, morning: ISODate): number
/** 5 × splits <= tenths <= 10 × splits − 1, and an integer. */
export function reverseFits(tenths: number, splits: IbSplits): boolean
/** 175 -> '17.5', 190 -> '19.0'. */
export function tenthsText(tenths: number): string
/** The schedule with `tenths` fixed for `morning`: the changes before it kept, those on or after it replaced by one change on it. */
export function scheduleFixedOn(s: IbReverseSchedule | undefined, morning: ISODate, tenths: number): IbReverseSchedule
// math.ts
export function cmpTenths(a: IbFrac, tenths: number): -1 | 0 | 1   // a against tenths / 10, exactly
```

Export `reverseAboveOn`, `reverseFits`, `tenthsText`, `scheduleFixedOn`, `cmpTenths` and the two types from `infinite-buying.ts`.

- [ ] **Step 1: Failing tests.** `ib-reverse.test.ts`:

```ts
test('reverseAboveOn: no schedule -> (N − 1) × 10; openTenths before the first change; the last change on or before the morning; null -> N − 1', ...)
// { splits: 20 } -> 190 on any day; { splits: 20, reverse: { openTenths: 170, changes: [{ from: '2026-12-09', tenths: null }] } } -> 170 on 12-08, 190 on 12-09 and 12-10
test('reverseFits: 20 splits takes 100..199, not 99, 200 or 17.5', ...)   // reverseFits(100, 20) true, (199, 20) true, (99, 20) false, (200, 20) false, (17.5, 20) false
test('tenthsText', ...)                  // 175 -> '17.5', 190 -> '19.0', 100 -> '10.0'
test('cmpTenths is exact', ...)          // cmpTenths({ num: 35n, den: 2n }, 175) === 0; ({ num: 35001n, den: 2000n }, 175) === 1; ({ num: 1749n, den: 100n }, 175) === -1
test('scheduleFixedOn keeps earlier changes and replaces the morning and later ones', ...)
```

`ib-replay-reverse.test.ts` (its own small `cycle`, `buy` and `run` helpers, as those of `ib-replay.test.ts` are file-local: pool 200_000, N 20; 175 shares at 100_000n make T exactly 17.500, cash 250.00 keeps the cash trigger off):

```ts
test('no schedule: the replay is the default (toEqual a replay with openTenths null)', ...)
test('T 17.500 against 17.5 stays normal (not above); against 17.4 enters reverse by T on 12-08', ...)
// reverse: { openTenths: 175, changes: [] } -> kind 'second-half'; openTenths 174 -> { kind: 'reverse', reverseReason: 't', reverseDay: 1, reverseAboveTenths: 174 }
test('a change from 12-09: 12-08 keeps second-half, 12-09 enters reverse', ...)                       // Review Focus 1
// reverse: { openTenths: null, changes: [{ from: '2026-12-09', tenths: 170 }] }
test('the exit test uses the morning\'s value: byT() and exitCloses, a change to 19.5 from 12-10 exits on 12-10', ...)
// default: run(byT(), '2026-12-10', { closes: exitCloses }) is reverse day 3 (as ib-replay.test.ts pins); with reverse { openTenths: null, changes: [{ from: '2026-12-10', tenths: 195 }] } -> { kind: 'second-half', returned: true }
test('reverseAboveTenths is the value of the morning (190 with no schedule)', ...)
```

`ib-explain-reverse.test.ts`:

```ts
test('the exit test prints the morning\'s threshold: 17.5 as text, 17.0 as the number 17', ...)   // tMax '17.5' / 17
test('reverse-entered by T names the value as above only when it is not N − 1', ...)
// { reason: 't', above: '17.4' } for 174 with N 20; no `above` key for 190 (the existing toEqual in ib-explain.test.ts holds)
```

- [ ] **Step 2:** `bun test packages/strategies/test/ib-reverse.test.ts packages/strategies/test/ib-replay-reverse.test.ts packages/strategies/test/ib-explain-reverse.test.ts`; expected FAIL (no exports).
- [ ] **Step 3: Implement.** In `ibReplay` compute `const above = reverseAboveOn(cycle, d)` per morning. The entry test becomes `cmpTenths(t, above) > 0` and the exit test `cmpTenths(t, above) <= 0`. Add `reverseAboveTenths: above` to `out`. The half line `cmpFrac(t, n / 2)` is unchanged. In `ibExplain`, `const above = m.reverseAboveTenths ?? (cycle.splits - 1) * 10`; `tMax: above % 10 === 0 ? above / 10 : tenthsText(above)`. `reverse-entered` gains `above: tenthsText(above)` only when `m.reverseReason === 't'` and `above !== (cycle.splits - 1) * 10`. Run the three files and `bun test packages/strategies`; expected PASS, the existing files unchanged.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: the IB replay reads the reverse threshold of each morning, in tenths"`.

---

### Task 2: Storage: the columns, the change table, the repositories

**Files:**
- Create: `apps/server/src/db/repos-ib-reverse.ts`, `apps/server/db/migrations/0036_ib_reverse_threshold.sql` (+ `meta/`, generated), `apps/server/test/migration-sql-ib-reverse.test.ts`, `apps/server/test/db-ib-reverse.test.ts`, `apps/server/test/ib-reverse-repo-cases.ts`, `apps/server/test/ib-fakes-reverse.test.ts`
- Modify: `apps/server/src/db/schema-ib.ts` (two columns, the table), `apps/server/src/db/repos-ib.ts` (`ibRunColumns`, `create`, `updateSettings`, the returned repos), `apps/server/src/domain/ib/repo-types.ts`, `packages/strategies/src/ib/types.ts` (`IbSettings.reverseAboveTenths?`), `apps/server/test/ib-fakes.ts`

**Interfaces:**
- Consumes: nothing of Task 1.
- Produces:

```ts
// packages/strategies/src/ib/types.ts
export interface IbSettings extends IbShaping { splits: IbSplits; poolCents: number; volatilityPpm: number; compounding: boolean
  /** Tenths; null or absent: N − 1 of the cycle's own N. */ reverseAboveTenths?: number | null }
// domain/ib/repo-types.ts
// IbCycleRow gains:  /** The value the cycle opened with; null or absent: N − 1. */ reverseAboveTenths?: number | null
export interface IbReverseChangeRow { id: number; runId: number; cycleId: number; effectiveOn: ISODate; reverseAboveTenths: number | null; createdAt: string }
export type NewIbReverseChange = Pick<IbReverseChangeRow, 'runId' | 'cycleId' | 'effectiveOn' | 'reverseAboveTenths'>
export interface IbReverseChangeRepo {
  /** Every change row of the run, ascending cycle id, then effective day. */
  listForRun(runId: number): Promise<IbReverseChangeRow[]>
}
// IbRunRepo.updateSettings becomes
  /** One transaction: ib_runs (reverse_above_tenths only when s.reverseAboveTenths !== undefined), strategy_runs.cost_ppm, the latest cycle's cost_ppm,
   *  and with `change`: the change's cycle loses its rows dated after change.effectiveOn and gets the change (replacing a row of that day). */
  updateSettings(id: number, s: IbSettings, costPpm: number, change?: NewIbReverseChange): Promise<void>
// IbRepos gains ibReverseChangeRepo: IbReverseChangeRepo
// db/repos-ib-reverse.ts
export function getIbReverseRepo(db: Db): IbReverseChangeRepo
```

`create` writes `reverse_above_tenths` of `ib_runs` and of cycle 1 from `input.reverseAboveTenths ?? null`. `ibCycleRepo.open` stores the field when it is given. `ibRunColumns` reads `reverseAboveTenths: s.ibRuns.reverseAboveTenths`. The fake (`makeIbFakes`) keeps `ib.reverseChanges` and implements the same rules: `create` copies the value to cycle 1, `updateSettings` applies `change`, `listForRun` sorts. The fake writes `reverseAboveTenths` on a run or cycle row only when it is not null, so that existing `toEqual` checks of `f.ib.runs` and `f.ib.cycles` hold. The shared case list therefore compares the value as `row.reverseAboveTenths ?? null` (MariaDB reads `null`). If `ib-fakes.ts` (270 lines) would pass about 300 lines, the fake change repository goes in a new `apps/server/test/ib-fakes-reverse-repo.ts` that `makeIbFakes` uses.

- [ ] **Step 1: Failing tests.** One case list (`ib-reverse-repo-cases.ts`, in the form of `ib-sim-repo-cases.ts`), run on the fake (`ib-fakes-reverse.test.ts`) and, gated by `TEST_DATABASE_URL`, on the database (`db-ib-reverse.test.ts`):

```ts
test('create stores the value on the run and on cycle 1; absent stores null on both', ...)
test('updateSettings with a change: the row is listed; a second change of the same day replaces it', ...)
test('a change deletes the cycle\'s rows dated after its day and keeps those before; rows of another cycle stay', ...)   // Review Focus 4
test('updateSettings with reverseAboveTenths undefined leaves the run\'s value; null clears it', ...)
test('ibCycleRepo.open stores reverseAboveTenths', ...)
```

`migration-sql-ib-reverse.test.ts`: `0036` is one file named `0036_ib_reverse_threshold.sql`. Its statements, split on `--> statement-breakpoint`, equal the generated text written out in full (the two `ALTER TABLE … ADD reverse_above_tenths int`, the `CREATE TABLE ib_reverse_changes`, its index and unique key). `journal.entries[36].tag` is `'0036_ib_reverse_threshold'`.

- [ ] **Step 2:** Run the fake file; expected FAIL.
- [ ] **Step 3: Implement** the schema, `bun run --cwd apps/server db:generate --name ib_reverse_threshold`, pin the output in the migration test, then the repositories and the fake. Run the three files (the DB one with `TEST_DATABASE_URL`) and `bun test apps/server/test/migration-sql*.test.ts`; expected PASS.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: storage of the IB reverse threshold: run, cycle and dated changes"`.

---

### Task 3: The run reads its schedule; the plan and the log record the value

**Files:**
- Create: `apps/server/src/domain/ib/reverse-change.ts`
- Modify: `apps/server/src/domain/ib/load.ts` (`IbParts.reverseChanges?`, `IbLoadRepos` Pick, `paramsOf`, `bookedSliceOf`), `apps/server/src/domain/ib/cycles.ts` (`nextCycle`), `apps/server/src/domain/ib/view.ts` (`IbPlanView.reverseAboveTenths`, `planView`, `runView`), `apps/server/src/domain/ib/log-check.ts`, `apps/server/src/domain/ib/day-log.ts` (`ordersViewOf`), `packages/telegram/src/ib.ts` (`IbOrdersView.reverseAbove?`, `modeLine`), `packages/telegram/src/i18n-ib.ts`
- Test: `apps/server/test/ib-reverse-load.test.ts`, `apps/server/test/ib-log-check-reverse.test.ts`, `packages/telegram/test/ib-reverse.test.ts`

**Interfaces:**
- Consumes: Task 1's `IbReverseSchedule`, `reverseAboveOn`, `scheduleFixedOn`; Task 2's rows and repo.
- Produces:

```ts
// load.ts
// IbParts gains:  /** The run's change rows (ibReverseChangeRepo.listForRun); absent: none. */ reverseChanges?: IbReverseChangeRow[]
// IbLoadRepos Pick gains 'ibReverseChangeRepo'
/** The cycle's params; `reverse` only when the cycle opened with a value or has a change row (so a default cycle's params are as before). */
export const paramsOf: (c: IbCycleRow, changes?: readonly IbReverseChangeRow[]) => IbCycleParams
// reverse-change.ts
/** Undefined when the cycle's reverseAboveTenths is null or absent and no row of `changes` is the cycle's. */
export function reverseScheduleOf(cycle: IbCycleRow, changes: readonly IbReverseChangeRow[] | undefined): IbReverseSchedule | undefined
// view.ts IbPlanView gains:  /** The threshold, in tenths, the plan's morning used (resolved: never null). Logged with the state. */ reverseAboveTenths: number
// telegram IbOrdersView gains:  /** Set only when the plan's threshold is not N − 1: the mode line names it. */ reverseAbove?: string
```

- `loadIbParts` reads `repos.ibReverseChangeRepo.listForRun(run.id)` with the other reads.
- `bookedSliceOf` passes `paramsOf(cycle, parts.reverseChanges)`; its `parts` Pick gains `'reverseChanges'` (optional, so the partial parts of `sim/ib-sim-figures.ts` and `sim/ib-sim-day.ts` still type-check).
- `nextCycle` adds `reverseAboveTenths: run.reverseAboveTenths` only when it is not null or absent, so a new cycle opens with the run's current value. Null and absent mean the same thing, and `ib-cycles.test.ts:43` compares the whole row with `toEqual`, so no key is written for them.
- `planView` sets `reverseAboveTenths: m.reverseAboveTenths ?? (cycle.splits - 1) * 10`.
- `runView` adds `reverseAboveTenths` to `settings` only when it is not null.
- `checkLog`: when the logged state's `reverseAboveTenths` is an integer, it replays with `{ ...slice, cycle: { ...slice.cycle, reverse: scheduleFixedOn(slice.cycle.reverse, row.tradeDate, logged) } }`. Any other row uses the stored schedule, as it does now.
- `ordersViewOf` sets `reverseAbove: tenthsText(plan.reverseAboveTenths)` only when it differs from `(cycle.splits - 1) * 10`.
- `modeLine` uses `ib-why-t-above` when `reverseReason === 't'` and `reverseAbove` is set.

Telegram copy: `'ib-why-t-above': { en: ', because T went above {above}', ko: ', T가 {above}을(를) 넘었기 때문' }`.

- [ ] **Step 1: Failing tests.** `ib-reverse-load.test.ts` (on `makeIbFakes`, the run made through `ibRunRepo.create`, fills seeded as `ib-cycles.test.ts` does; N 20, pool 200_000, 175 shares at 100_000n on 2026-12-07):

```ts
test('a run created with 174: ensureCycle\'s morning of 12-08 is reverse; the detail\'s plan has reverseAboveTenths 174 and settings.reverseAboveTenths 174', ...)
test('a run with null: the plan records 190 and settings has no reverseAboveTenths key', ...)
test('a change row of cycle 1 from 12-09 to 170: the morning of 12-08 is second-half, that of 12-09 reverse', ...)   // Review Focus 1
test('nextCycle opens with the run\'s current value; the ended cycle keeps its own rows and opening value', ...)       // "A closed cycle never changes"
test('a cycle with no value and no row: bookedSliceOf\'s cycle has no reverse key', ...)
```

`ib-log-check-reverse.test.ts`:

```ts
test('a 04:30 row logged with 190, then a change from that day to 174: the row checks same: true', ...)          // Review Focus 2
test('the resend row logged after the change (174) checks same: true', ...)
test('a row without the field (written before this change) is checked with the stored schedule: same: true for a default run', ...)
test('a row of the day after a "next day" change checks with its own logged value', ...)
```

`packages/telegram/test/ib-reverse.test.ts`: a reverse view with `reverseReason: 't'` and `reverseAbove: '17.4'` contains `because T went above 17.4`. Without `reverseAbove`, the line is as `ib.test.ts` pins it.

- [ ] **Step 2:** Run the three files; expected FAIL.
- [ ] **Step 3: Implement** as above. Run them, then `bun test apps/server/test/ib-*.test.ts apps/server/test/http-ib-*.test.ts packages/telegram`; expected PASS, the existing files unchanged.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: an IB run reads its reverse threshold schedule; plans and log checks record the value"`.

---

### Task 4: Saving a threshold: validation, the change row, the effective day

**Files:**
- Modify: `apps/server/src/domain/ib/runs.ts` (`parseIbSettings`, `checkReverseFits`, `updateIbSettings`), `apps/server/src/domain/ib/reverse-change.ts` (`changeToWrite`, `withChange`)
- Test: `apps/server/test/ib-reverse-save.test.ts`

**Interfaces:**
- Consumes: Task 1's `reverseFits`, `reverseAboveOn`; Task 2's `updateSettings(…, change)`; Task 3's `reverseScheduleOf`, `IbParts.reverseChanges`.
- Produces:

```ts
// runs.ts
/** `reverseAboveTenths` of the body: absent -> defaults' (undefined with defaults null); null; or an integer that fits the body's splits
 *  (reverseFits), else IbBadInput('reverseAboveTenths'). The other settings as before. */
export function parseIbSettings(body: any, defaults: IbSettings | null): { settings: IbSettings; costPpm: number | undefined }
/** Throws IbBadInput('reverseAboveTenths') unless the value is null/undefined or fits every one of `splits`. */
export function checkReverseFits(tenths: number | null | undefined, splits: readonly IbSplits[]): void
export type IbReverseFrom = 'order-day' | 'next-day'
/** False when the run does not exist. Under the run lock: ensureCycle; the value (the body's, else the run's) checked against the latest
 *  cycle's splits and s.splits; when the body carried the key, the change dated orderDay(now) or the trading day after it (changeToWrite);
 *  then updateSettings(id, { ...s, reverseAboveTenths: resolved }, costPpm, change ?? undefined). */
export function updateIbSettings(runId: number, s: IbSettings, costPpm: number, deps: IbReadDeps, from?: IbReverseFrom): Promise<boolean>
// reverse-change.ts
/** The row to write so that `tenths` applies from `day` in `cycle`, or null when the resolved value on `day` is already `tenths`
 *  and the cycle has no row after `day`. */
export function changeToWrite(parts: IbParts, cycle: IbCycleRow, day: ISODate, tenths: number | null): NewIbReverseChange | null
/** The parts as they would be after `change` is written (the cycle's rows after its day dropped, its day's row replaced). */
export function withChange(parts: IbParts, change: NewIbReverseChange): IbParts
```

The day for `'next-day'` is `nextTradingDay(orderDay(now))` (`@st/calendar`). `parseIbCreate` passes through `parseIbSettings`, so a create checks the value against the body's splits only.

- [ ] **Step 1: Failing tests** (`ib-reverse-save.test.ts`, on `makeIbFakes` with a NyNow on a trading morning, 2026-12-08 05:00 New York, unless said):

```ts
test('parseIbSettings: 174 for 20 splits passes; 200, 99, 17.5, "174" -> IbBadInput reverseAboveTenths; absent with defaults -> defaults\'; null -> null', ...)
test('parseIbCreate: absent -> no value (the run stores null)', ...)
test('save 174 from the order day: one row (cycle 1, 2026-12-08, 174); the run\'s value 174', ...)          // Review Focus 1
test('save 174 from the next day: the row is dated 2026-12-09; the morning of 12-08 replays as before', ...) // Review Focus 1
test('after 16:00 the order day is the next trading day, and "next day" the one after it', ...)
test('a body without the key: no row, the run\'s value kept, a pending next-day row kept', ...)
test('N 20 -> 40 with 300 refused while cycle 1 has 20 splits (IbBadInput), nothing written', ...)         // Review Focus 3
test('N 20 -> 40 with the run\'s 150 left as it is: refused; with null: saved', ...)                         // Review Focus 3
test('a next-day row pending, then 180 saved from the order day: the pending row is gone', ...)             // Review Focus 4
test('saving the value that already applies with no later row writes no row', ...)
test('a closed cycle\'s rows are untouched by a save', ...)
```

- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3: Implement.** Run the file, then `bun test apps/server/test/ib-*.test.ts apps/server/test/http-ib-runs*.test.ts`; expected PASS.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: an IB settings save writes the reverse threshold change from the order day or the next trading day"`.

---

### Task 5: The check route and the save route

**Files:**
- Create: `apps/server/src/domain/ib/settings-check.ts`, `apps/server/src/http/routes/ib-settings.ts`
- Modify: `apps/server/src/http/routes/ib.ts` (the settings route moves out; mount `ibSettingsRouter`)
- Test: `apps/server/test/ib-settings-check.test.ts`, `apps/server/test/http-ib-settings-reverse.test.ts`

**Interfaces:**
- Consumes: `readForPlan`, `planView`, `ibReplay`, `sliceOf`, `orderDay`, `formatT`, Task 4's `checkReverseFits`, `withChange`, `updateIbSettings`, `sendChangedOrders` (`wire/ib-orders.ts`), `withRunLock`.
- Produces:

```ts
// domain/ib/settings-check.ts
export interface IbSettingsCheck {
  /** 'enters' / 'leaves': the order day's plan would be reverse / no longer reverse with the save; null when it would not change,
   *  and always null for a run that is not active or a plan that is blocked now. */
  flip: 'enters' | 'leaves' | null
  date: ISODate          // the order day
  t: string              // formatT of the proposed morning's T
  reverseDay: number     // of the proposed morning
  aboveTenths: number    // the value that would apply to the order day, resolved
}
/** Under the run lock, nothing written but the cycle ensureCycle may freeze. The proposal: the run with `s` and costPpm, the latest cycle
 *  with costPpm, and (when s carries the key) withChange dated the order day. IbBadInput as updateIbSettings throws it. */
export function checkIbSettings(run: IbRunRow, s: IbSettings, costPpm: number, deps: IbReadDeps): Promise<IbSettingsCheck>
```

Routes (`http/routes/ib-settings.ts`, both 404 `{ error: 'not found' }` for no run, 400 `{ error: 'invalid <field>' }` for `IbBadInput`):
- `POST /api/ib/runs/:id/settings/check` takes the save's body and answers 200 `IbSettingsCheck`.
- `POST /api/ib/runs/:id/settings` takes the save's body plus `reverseFrom?: 'now' | 'next'`. Any other `reverseFrom` is 400 `{ error: 'invalid reverseFrom' }`, checked before anything is written.
  - absent: `from 'order-day'`, 204.
  - `'next'`: `'next-day'`, 204.
  - `'now'`: `'order-day'`, then `sendChangedOrders(run, deps.defaultSettings.digestLang, { repos, now, notify }, { onlyReplace: true })` as `ib-reference.ts` wires it, and 200 `{ resent }`.
  - Call 4 (pre-flight ruling F4): `reverseFrom` is honoured only for an active run whose order-day plan is not blocked (the predicate `checkIbSettings` uses for `flip: null`, exported from `settings-check.ts` and evaluated under the run lock of the save). For any other run or plan, `'next'` is read as `'order-day'` (204) and `'now'` as `'order-day'` with nothing sent (200 `{ resent: false }`).

"Blocked now" means: `planView` of `readForPlan`'s morning for the order day (no stored reference, no assumptions, `expectedSplit` and `waiting` as read) has `blocked !== null`. The mode compared is `morning.kind === 'reverse'`.

- [ ] **Step 1: Failing tests.** `ib-settings-check.test.ts` (fakes, 175 shares at 10.00 booked on 2026-12-07, N 20, close 10.00 stored; 2026-12-08 05:00 New York):

```ts
test('174 -> { flip: "enters", date: "2026-12-08", t: "17.500", reverseDay: 1, aboveTenths: 174 }; 175 -> flip null (T is not above 17.5)', ...)
test('a run in reverse at 174, the check with null -> flip "leaves" (dated the order day, the run never enters reverse that morning)', ...)
test('a paused run, a plan blocked by an expected split, a plan waiting to be settled: flip null', ...)          // Review Focus 5
test('a fee-rate change alone is checked too (the proposal carries costPpm into the latest cycle)', ...)
// Pre-flight ruling F10: this case must be able to fail. Build an assumed buy day (orders sent for 2026-12-07 whose close fills a LOC buy, not settled)
// with cash close enough to one split's worth that the proposed fee rate tips the cash trigger: flip "enters" with the new costPpm, null with the stored one.
test('nothing is written: change rows and the run row as before', ...)
```

`http-ib-settings-reverse.test.ts` (on `ibSetup` and `newIbRun` of `ib-http-fixture.ts`, orders sent at 04:30 by a `morning` row written with `logRow('morning', id, 1, plan)` from the domain plan (`loadIbDetail(...).plan`, an `IbPlanView`) or by running the 04:30 job. Not with the hand literal of `http-ib-reference.test.ts`: its `stateJson` is `{ cycleSeq: 1 }`, which cannot check `same: true`):

```ts
test('POST /settings/check answers the flip; 400 invalid reverseAboveTenths for 200; 404 for no run', ...)
test('save with reverseFrom "now": 200 { resent: true }, one resend row, one message with the replace line and "because T went above 17.4"', ...)
test('save with reverseFrom "now" and no orders sent today: 200 { resent: false }, no row, no message', ...)
test('save with reverseFrom "next": 204, nothing sent, the run page\'s plan is still second-half; the next morning\'s plan is reverse', ...)
test('a paused run saved with reverseFrom "now": 200 { resent: false }, nothing sent, the change dated the order day', ...)   // Review Focus 5
test('a paused run saved with reverseFrom "next": 204, the change dated the order day (Call 4)', ...)
test('reverseFrom "later" -> 400 invalid reverseFrom, nothing written', ...)
test('the 04:30 row and the resend row both check same: true through GET /log/:logId/check', ...)                            // Review Focus 2
```

The settings cases of `http-ib-runs*.test.ts` pass unchanged (the moved route still answers 204).

- [ ] **Step 2:** Run the two files; expected FAIL.
- [ ] **Step 3: Implement.** Run them and `bun test apps/server/test/http-ib-*.test.ts`; expected PASS.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: the IB settings check route and the save's reverseFrom: now and resend, or from the next trading day"`.

---

### Task 6: The simulator takes the value; parity with a non-default value

**Files:**
- Modify: `apps/server/src/sim/ib-sim-parts.ts` (`firstCycleRow`), `apps/server/test/ib-sim-story.ts` (an optional `reverseAboveTenths` for `simStory`; `simSettings(over: Partial<IbSettings>)` already takes the key, so `ib-sim-fixture.ts` needs no change), `apps/server/test/ib-sim-parity.test.ts` (a new `test`)
- Test: `apps/server/test/ib-sim-parity.test.ts`, `apps/server/test/http-ib-sims-reverse.test.ts`

**Interfaces:**
- Consumes: Task 2's `IbSettings.reverseAboveTenths`, Task 3's `nextCycle`, Task 4's `parseIbSettings` (the sim route already parses through it).
- Produces: `firstCycleRow` sets `reverseAboveTenths: input.settings.reverseAboveTenths ?? null`. `simStory(o: { compounding: boolean; reverseAboveTenths?: number })`.

- [ ] **Step 1: Failing tests.** In `ib-sim-parity.test.ts`, a new test with the same comparisons as the existing one. Pre-flight ruling F12: do not copy them. Move the comparison block of the existing test (fills, the real run's log rows, cycles, books) unchanged into a local helper `expectParity(story, sim, real)` that both tests call; the "story reaches what it must" block stays in the existing test, and the new test asserts its own reach (a reverse day before the default story's first one). The moved lines must be identical in the diff:

```ts
test('a non-default threshold: the real run and the sim agree, and reverse mode starts earlier than in the default story', ...)
// story = simStory({ compounding: false, reverseAboveTenths: X }) with X the tenths that make the first reverse day earlier than the default story's
// (pick X in the story's T range; assert sim.days.find(kind reverse).date < default story's first reverse day); then the existing fills / log / cycles / books comparisons
```

`http-ib-sims-reverse.test.ts`:

```ts
test('POST /api/ib/sims with reverseAboveTenths 300 for 20 splits -> 400 invalid reverseAboveTenths', ...)
test('a sim with 174 stores the settings with reverseAboveTenths 174 and GET /api/ib/sims/:id answers it; without it the settings have no key', ...)
```

- [ ] **Step 2:** Run; expected FAIL on the new cases.
- [ ] **Step 3: Implement.** Run `bun test apps/server/test/ib-sim*.test.ts apps/server/test/http-ib-sims*.test.ts`; expected PASS, the existing compounding cases unchanged.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: the IB simulator takes the reverse threshold; parity with a non-default value"`.

---

### Task 7: The web: the field, the modal's question, the explanation

**Files:**
- Create: `apps/web/src/components/ib/reverseText.ts` (+ `reverseText.test.ts`), `apps/web/src/components/ib/IbReverseChoice.tsx` (+ `IbReverseChoice.test.tsx`), `apps/web/src/components/ib/IbSettingsModalReverse.test.tsx`
- Modify: `apps/web/src/api.ib.types.ts` (`IbSettingsDto.reverseAboveTenths?`, plan and state `reverseAboveTenths?`, `IbSettingsCheckDto`), `apps/web/src/api.ib.ts` (`SETTING_KEYS`, `settingsBody`, `checkSettings`, `saveSettings`) (+ `api.ib.test.ts`), `apps/web/src/components/ib/ibText.ts` (`IbSettingsText.reverseAbove`, default `''`, `parseIbSettingsText`), `apps/web/src/components/ib/IbSettingsFields.tsx` (state, `formStateOf`, the field), `apps/web/src/components/ib/IbSettingsModal.tsx`, `apps/web/src/pages/IbRun.tsx` (`cycleSplits`), `apps/web/src/components/ib/explainText.ts`, `apps/web/src/pages/IbSimRun.tsx` (the sim's line) (+ `IbSimRun.test.tsx` case), `apps/web/src/i18n/en.json`, `ko.json`

**Interfaces:**
- Consumes: Task 5's routes, Task 6's sim settings.
- Produces:

```ts
// api.ib.types.ts
export interface IbSettingsCheckDto { flip: 'enters' | 'leaves' | null; date: string; t: string; reverseDay: number; aboveTenths: number }
// IbApi
checkSettings(id: number, s: IbSettingsDto & { costPpm: number }): Promise<IbSettingsCheckDto>;            // POST /settings/check
saveSettings(id: number, s: IbSettingsDto & { costPpm: number }, from?: 'now' | 'next'): Promise<{ resent: boolean } | undefined>;
// settingsBody: reverseAboveTenths only when !== undefined (null kept); reverseFrom only when given. A 204 resolves undefined (api.ib.test.ts pins
// "saveSettings resolves to undefined on a 204"; pre-flight ruling F5), a 200 resolves { resent }; the modal reads undefined as not resent.
// reverseText.ts
/** '' -> null; up to three digits with at most one decimal -> tenths ('17.5' -> 175, '17' -> 170); anything else -> 'invalid'. */
export function parseReverseText(text: string): number | null | 'invalid'
export function reverseInputText(tenths: number | null | undefined): string   // null/undefined -> '', 175 -> '17.5', 170 -> '17.0'
export function reverseFitsSplits(tenths: number, splits: IbSplits): boolean   // 5 × splits <= tenths <= 10 × splits − 1
// IbReverseChoice.tsx
export function IbReverseChoice(p: { check: IbSettingsCheckDto; busy: boolean; onNow: () => void; onNext: () => void; onCancel: () => void }): JSX.Element
// IbSettingsModal gains an optional prop  cycleSplits?: IbSplits   (default run.settings.splits)
```

- `parseIbSettingsText` adds `reverseAboveTenths` to `settings` only when the text is not empty. When the text is `'invalid'` or does not fit `s.splits`, it answers `{ errorKey: 'ib.invalidReverseAbove' }` (checked after the ladder rows).
- The field (test id `ibReverseAboveInput`, `inputMode="decimal"`, placeholder `tenthsText((splits − 1) × 10)`, for example `19.0`) sits after the splits select in `IbSettingsFields` (the create form and the sim form) and in the modal.
- The modal:
  - it parses as today; a value that does not fit `cycleSplits` gives `ib.invalidReverseAboveCycle`;
  - when the field's tenths equal the stored value (`run.settings.reverseAboveTenths ?? null`), the body has no key; otherwise it carries the key (null when emptied);
  - for an active run it calls `checkSettings` with that body first (whatever field changed: the owner's ruling) and saves at once without `reverseFrom` when `flip` is null; a check answer whose `flip` is neither `'enters'` nor `'leaves'` counts as null; a paused or closed run saves at once, one request, as today;
  - existing `IbSettingsModal.test.tsx` (pre-flight ruling F6): its setup stays as it is (its route `'/api/ib/runs/5/settings'` also matches the check URL by substring and answers `{ ok: true }`, read as no flip); only the assertions at lines 127 and 144-145 (one call; `calls[0]` the save) change, to expect the check call in front, and both are listed in the report;
  - when `flip` is set, it shows `IbReverseChoice` in place of the form: Now → `saveSettings(…, 'now')`, Next → `'next'`, Cancel → back to the form with nothing sent;
  - every button is off while a request runs.
- `explainText`: for `reverse-entered` with `reason: 't'` and a string `above`, the reason reads `t('ib.reason.tAbove', { above })`.
- `IbSimRun.tsx` shows `ib.sim.reverseAbove` when `settings.reverseAboveTenths` is a number.

English copy (Korean in `ko.json`):

| Key | English |
| --- | --- |
| `ib.reverseAboveLabel` | Reverse mode starts above T |
| `ib.reverseAboveHint` | One decimal, at least half the splits and below the splits. Empty: splits − 1. |
| `ib.invalidReverseAbove` | Reverse mode starts above T: a number with one decimal, at least half the splits and below the splits (for 20 splits: 10.0 to 19.9), or empty. |
| `ib.invalidReverseAboveCycle` | This value does not fit the current cycle's {splits} splits: leave it empty, or set it after the new cycle opens. |
| `ib.reverseChoice.enters` | With {value}, the plan for {date} enters reverse mode (T is {t}). |
| `ib.reverseChoice.leaves` | With {value}, the plan for {date} leaves reverse mode (T is {t}). |
| `ib.reverseChoice.nowEnter` | Enter reverse mode now and resend orders |
| `ib.reverseChoice.nowLeave` | Leave reverse mode now and resend orders |
| `ib.reverseChoice.next` | Start from the next trading day |
| `ib.settingsSavedResent` | Settings saved. The changed orders were sent to Telegram, replacing the earlier ones. |
| `ib.reason.tAbove` | T went above {above} |
| `ib.sim.reverseAbove` | Reverse mode starts above T = {value}. |

`{value}` is the proposed value as text (`reverseInputText(check.aboveTenths)`). `ib.settingsNote` is unchanged.

- [ ] **Step 1: Failing tests.** `reverseText.test.ts`: `parseReverseText('17.5') === 175`, `('17') === 170`, `('') === null`, `('17.55')`, `('-1')`, `('abc')` → `'invalid'`; `reverseFitsSplits(100, 20)` true, `(200, 20)` false. `api.ib.test.ts`: `checkSettings(5, {...SETTINGS, costPpm: 700})` POSTs `/api/ib/runs/5/settings/check`; `saveSettings(5, {...SETTINGS, reverseAboveTenths: null, costPpm: 700}, 'next')` posts a body with `reverseAboveTenths: null, reverseFrom: 'next'`; the existing rows are unchanged. `ibText.test.ts` gains `'17.4'` → `reverseAboveTenths: 174`, `'20'` with 20 splits → `ib.invalidReverseAbove`. `IbSettingsModalReverse.test.tsx`:

```ts
it('shows the stored value ("17.4") and an empty field for a run without one', ...)
it('an unchanged threshold field on an active run: check then save, neither body with the key', ...)
it('a fee-rate change alone on an active run whose check answers flip "enters": the question is shown', ...)
it('a paused run: one save request, no check', ...)
it('a changed field with flip null: check, then save without reverseFrom; the saved note', ...)
it('flip "enters": the question with the three buttons; "Enter reverse mode now and resend orders" saves with reverseFrom "now" and shows settingsSavedResent when resent', ...)
it('"Start from the next trading day" saves with reverseFrom "next"; Cancel returns to the form and sends nothing more', ...)
it('splits 20 -> 40 with 30.0 while the cycle has 20 splits: the cycle error, no request', ...)   // Review Focus 3
```

`IbReverseChoice.test.tsx`: the leave wording and `nowLeave` for `flip: 'leaves'`; the buttons are disabled while `busy`. `explainText` test: `{ reason: 't', above: '17.4' }` reads "T went above 17.4". `IbSimRun.test.tsx`: the line shows for 174 and is absent without a value. The create form and the sim form post `reverseAboveTenths: 174` for "17.4" and nothing for an empty field.

- [ ] **Step 2:** Run the new and changed web tests; expected FAIL.
- [ ] **Step 3: Implement.** Both catalogs. Run `bun test apps/web`; expected PASS, the existing files unchanged. Then `bun run typecheck`.
- [ ] **Step 4: Commit.** `git commit -m "feat(web): the reverse threshold on the IB create form, the settings modal with its question, and the sim form"`.

---

### Task 8: The smoke, the documents

**Files:**
- Create: `scripts/e2e-ib-reverse.ts`, `docs/superpowers/followups/2026-12-03-ib-reverse-threshold-followups.md`
- Modify: `scripts/e2e-ib-stories.ts` (call it last), `AGENTS.md`

**Interfaces:**
- Consumes: `makeIbKit` (`scripts/e2e-ib-kit.ts`), every route above.
- Produces: `export async function checkIbReverse(c: E2eCtx, dayDeps: DayDeps, httpDeps: HttpDeps, sent: readonly { text: string }[]): Promise<void>`.

- [ ] **Step 1: The step.** Setup:
  - Ticker IBRV, 20 splits, pool 2000.00, cost 0, every close 10.00.
  - The runs of the earlier steps are closed first, as `e2e-ib-capture.ts` does.
  - Four trading days, starting the trading day after the last day `e2e-ib-candles*.ts` uses. All four must be before 2027-02-02, the price-bars story's first day; if they are not, stop and report.
  - A day the story does not book is settled as nothing filled, the way `e2e-ib.ts` does. The messages each settle or pass sends are checked whole, as the other IB steps check theirs.

  Each line below is an assert.
  - **Day 1:** the run is created with no threshold (`settings` has no `reverseAboveTenths`). A buy of 175 shares at 10.00 is typed for day 1.
  - **Day 2, after the 04:30 pass:** the plan is `second-half` with T `17.500`.
    - `POST /settings/check` with 175 answers `flip: null`.
    - With 174 it answers `{ flip: 'enters', t: '17.500' }`.
    - The save with `reverseFrom: 'now'` answers `{ resent: true }`.
    - One message, with the replace line and "because T went above 17.4".
    - A `resend` row is written; the plan is `reverse` with `sent: 'same'`; the run's settings read 174.
    - `ib_reverse_changes` has (cycle 1, day 2, 174).
    - The `morning` row and the `resend` row both check `same: true`.
  - **Day 3, after the pass (reverse day 2):**
    - The check with null answers `flip: 'leaves'`.
    - The save with `reverseFrom: 'next'` answers 204 with no message and no new log row.
    - The plan is still `reverse`.
    - `ib_reverse_changes` has (day 4, null).
  - **Day 4, after the pass:**
    - The plan is normal with `returned: true`.
    - The rows of days 2 to 4 all check `same: true`.
    - A save of 180 with `reverseFrom: 'next'` writes (day 5, 180).
    - A save of 185 with no flip (T 17.5 is not above 18.5) saves at once. It deletes the day-5 row, replaces the day-4 row with 185, and sends nothing.
    - Splits 40 with 300 answers 400 `invalid reverseAboveTenths`.
    - The run is closed.
- [ ] **Step 2: Run the smoke** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. Expected: every earlier step passes with its assertions unchanged, and the new ones pass. Note the assertion counts before and after for the followups file.
- [ ] **Step 3: `AGENTS.md`.**
  - Overview: a sentence that the reverse threshold is built, naming the design, this plan and the followups file.
  - Repo map:
    - `ib/reverse.ts`;
    - `domain/ib/{reverse-change,settings-check}.ts`, `http/routes/ib-settings.ts`, `db/repos-ib-reverse.ts`;
    - migration `0036`;
    - the web files (`reverseText`, `IbReverseChoice`);
    - the new tests;
    - `scripts/e2e-ib-reverse.ts`, with a line describing the step in the scripts list.
  - Commands: `0036_ib_reverse_threshold.sql` is plain `drizzle-kit generate --name ib_reverse_threshold` output, pinned whole in `migration-sql-ib-reverse.test.ts`; `0035` is not edited.
  - Conventions:
    - Rewrite the bullet "An IB run's position, T and mode are never stored" to say that the threshold of each morning comes from the cycle's schedule.
    - A new bullet on the threshold: the range, null = N − 1, the three stores, a change row's rules (Calls 2 and 3, and the builder's call on when a row is written), the two routes with every answer, `reverseFrom`, who gets the question (Call 4), the log check with the recorded value (Call 1), and the sim.
    - `ib_reverse_changes` in the list of strategy tables.
- [ ] **Step 4: The followups file.**
  - Deploy notes: migration `0036` applies at start; existing runs and cycles read null (N − 1); no wiring changes.
  - Where the build departs from the design: this plan's two sections, as built.
  - Known limits:
    - With a "next day" change pending, saving the same value again cannot bring it to today; save another value first.
    - The reason line names the plan's morning's value, not the one on the entry morning.
    - The check may freeze the next cycle.
    - A value that does not fit the next splits is refused, not deferred.
    - A flip caused by the fee rate alone (no threshold in the save) still asks the question with the threshold's wording, and "Start from the next trading day" defers nothing then: the fee rate applies at once (spec Call 5).
  - What is left open.
  - The smoke's assertion counts.
- [ ] **Step 5: Commit.** `bun run typecheck && bun test`, then `git commit -m "test: the smoke changes a run's reverse threshold now and from the next trading day; docs"`.
