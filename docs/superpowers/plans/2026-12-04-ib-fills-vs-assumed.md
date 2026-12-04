# Typed and confirmed IB fills against assumed days (G5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lock every ended IB cycle, make every write that ends a cycle ask first (409 `ib-cycle-ends`, accepted by `acceptCycleEnd: true`) and book the cycle's open assumed days with it (ruling B), and close the G5 issues: a waiting fill's order kind, the take-profit and unsettle warnings, the early-sale refusal, "Confirm all" naming its failing fill and sending after an abort, bounded vision figures, the settle Undo and `seen` on every confirm.

**Architecture:** One migration adds `ib_settles` (a record per settle and per accepted cycle end) with `settle_id` on fills and marks and `order_kind` on waiting rows. The domain gets one lock (`landing`), one cycle-end test (`endsCycleAfter` in `cycles.ts`) that every write runs after `checkWrite`, and the store methods take an optional `IbClosing` written in the write's own transaction. The web wraps every ending call in one hook (`useCycleEndAccept`) and one dialog; Telegram answers the two presses with a Confirm / Cancel keyboard. The rest are local changes to the pending, settle, booking and ingest modules, then the smoke, the demo seed and the docs.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, React + Tailwind (web), `bun:test` with happy-dom, grammy (Telegram).

**Spec:** `docs/superpowers/specs/2026-12-04-ib-fills-vs-assumed-design.md` (every decision, ruling A, ruling B, decision 17 and the "Calls made" are binding; this plan never reopens them).

## How the blast radius was measured

A throw-away prototype (`git worktree add /tmp/opencode/ib-g5-proto` from `ff5d663`, removed with its branch; nothing committed) applied, stage by stage, the lock (decision 14), the cycle-end refusal with an env switch that accepted every end, ruling B's booking and its blocked refusal (decisions 15–17, with a per-path switch), `seen` required (13), the remap (6) and "Confirm all" leaving days settled by hand (12), and ran `bun test`, the DB suite, the smoke (with `ok` made non-throwing to see every failing label) and the demo seed. Baseline on `ff5d663`: `bun test` 7264 pass / 367 skip / 0 fail; DB 7587 pass; smoke `e2e OK — 1346 assertions passed`; demo seed 195 checks.

| Stage | Failing tests (server unit and DB) | Of them deleted (subject removed) |
| --- | --- | --- |
| A. The lock, no reopen | 21 tests in 9 files (+ 5 `carryReverseChanges` unit tests that stop compiling) | 20 (the spec's table), each replaced by a lock test |
| B. 409 `ib-cycle-ends` on every path | 47 more tests in 19 files: 26 on typed fills, corrections and owner splits; 20 on the two settles (3 of them the Telegram press, 4 the sim parity through `ib-sim-real.ts`); 1 on a pending confirm | 0 (each gains `acceptCycleEnd: true`) |
| C. Ruling B with every end accepted | 1 more (`http-ib-fills-assumed-code.test.ts`: a flagged day now blocks the end); ruling B booked a day in exactly one existing test (a mark, no fill) | 0 |
| D. `seen` required | 58 tests in 12 files | 0 |
| Decision 6 (remap) | 0 (confirmed by running) | – |
| Decision 12 (days settled by hand) | 1 (`ib-pending-loose.test.ts`) | – |
| DB suite on top of the above | 0 more | – |

The spec's "141 write calls" next to cycle ends resolve to **47 tests** that end a cycle through a route or a domain function. Smoke, measured: the typed sell-out of `e2e-ib-end.ts` day 10, the step-9 Telegram press and the step-12 `POST /assumed` of `e2e-ib-assumed-end.ts`, `carryOver` of `e2e-ib-reverse-more.ts` (3 failing labels), **and step 6 of `e2e-ib-assumed-days.ts`** (a take-profit typed at 10:00 that sells every share: decision 17 refuses it; 1 root and 4 cascading labels), the 5 confirms without `seen`, 5 exact "Confirm all" bodies and the day-6 refusal. The demo seed passed 195 of 195 under the prototype.

## Where the spec cannot be built as written, and how this plan resolves it

1. **`e2e-ib-assumed-days.ts` step 6 is a decision-17 case the spec's smoke list misses.** The take-profit typed at `A(4)` 10:00 sells every share before the close; it now answers 422 `ib-cycle-end-blocked` (`sale-before-close`). Task 14 asserts that refusal and types the same fill after `evening(k, A(4))`, where the day's assumed main buy keeps the cycle alive (201, no end); every later assertion of the step stands.
2. **`ib-booking-cycle-end.test.ts` "a same-day sell-out and buy still work".** Under ruling A the accepted same-day sell-out locks cycle 1 by its record, so a buy typed after it on the same day is `ib-cycle-closed`. Task 2 rewrites it with the buy typed first, then the sell (201 both, 1 share, one cycle); Task 3 adds the reverse order (the sell accepted, then the buy answering 422 `ib-cycle-closed`).
3. **The check order of decision 14 changes three refusal codes the spec does not list** (all measured): `http-ib-split-answers.test.ts` (a split dated before the run: `ib-no-recorded-split` → `ib-before-start`), `http-ib-owner-split.test.ts` (`ib-cycle-closed` → `ib-before-start` for a day before the first cycle) and the `bad` row of `http-ib-corrections.test.ts` (`ib-manual-not-split` → `ib-before-start`, undoing the T-rework's order). And `http-ib-corrections.test.ts` "ib-negative-shares: a manual correction below what a later sell needs" seeds a sell of all 10 shares, which now ends cycle 1 and locks it: its seed becomes a sell of 5 (Task 2).
4. **`http-ib-fills-assumed-code.test.ts` "a fill typed after a booked sell-out keeps its own code …"** is call 20 in action: the sell-out with the Friday flagged `no-close` is now 422 `ib-cycle-end-blocked`. Its "own code" intent (`ib-fill-after-cycle-end`) stays pinned by `ib-booking-cycle-end.test.ts` "a sell-out typed after a later buy is refused" (Task 3).
5. **Tests of `IbCycleRepo.deleteById` the spec's table misses:** `ib-fakes.test.ts` (two tests) — rewritten in Task 2 (below).
6. **The web cannot read a 409's payload today:** `ApiError` keeps only `status` and `code`. Task 5 adds `ApiError.body` (the parsed JSON, `{}` by default), which `useCycleEndAccept`, the early-loss step and the blocked text read.
7. **The Telegram keyboard:** decision 15 says two buttons (Confirm, Cancel); the "Telegram" table says "one-button keyboard". Two buttons in one row (`buildIbCycleEndKeyboard`).
8. **`api.ib.settle.types.ts`:** the settle wire types already live in `api.ib.assumed.types.ts` (not in `api.ib.types.ts`); they stay there. The new file holds only the new types (`IbLastSettleDto`, `IbCycleEndDto`, `IbCycleEndBlockedDto`, `IbAccept`), re-exported by `api.ib.types.ts`.
9. **Counts the spec under-measured:** `ZEROS` is in 6 server files (not 4); the smoke has 5 exact "Confirm all" bodies (not 2). Both listed in their tasks.
10. **`settle_id` on fills is not on `IbFillRow`** (the spec's repo-types table names `settleId` on `IbSettledDayRow` only): the real `ibFillRepo` selects every column but `settle_id`, the fake keeps it in a side map, so no fill-row expectation changes.

## Builder's calls

- Names: `endsCycleAfter` and `horizonOf` (`domain/ib/cycles.ts`); `latestEnded` (`domain/ib/entry.ts`); `IbCycleEndsError`, `IbCycleEndBlockedError`, `IbEarlyLostError` (new `domain/ib/write-errors.ts`, subclasses of `DomainError`); `IbWriteAccept` and `readAccept` (`domain/ib/write-errors.ts`); `IbClosing`, `IbSettleRecord`, `IbSettleRow`, `IbSettleRepo` (new `domain/ib/repo-types-settle.ts`, re-exported by `repo-types.ts`, which is at 255 lines); `writeSettle` (`db/repos-ib-settle.ts`); `keepSettled` (`entry.ts`); `checkIbFillsLocked` (`booking.ts`); `earlyLostDates` (`assumed-early.ts`); `settledByFills` (`assumed-views.ts`); `undoIbSettle`, `lastSettleView` (`settle-undo.ts`); `seenOf` (test fixture); `useCycleEndAccept`, `IbCycleEndDialog`, `cycleEndText.ts`, `IbEarlyLossStep`, `IbSettleUndo`, `useIbPendingActions`; smoke ticker `IBFV`, step `scripts/e2e-ib-fills.ts`.
- `price` in the 409 `book` and in `cycleEnds.book` is the fill price in myriadths as a decimal string (as every price on the IB wire: `jsonBig`); the web and Telegram format it as dollars.
- A flag in a body counts only when it is exactly `true` (`readAccept`); the web sends a flag only when it is true, so no existing body assertion changes.
- The fill ids of ruling B's fills come before the write's own fills (`settleByHand`: ruling B's, then the owner's in `limitFirst` order); across days the books apply by date, so the order changes no figure.
- The `ib:sc:` Confirm answers as the split press does today (`ib-split-confirmed`) and sends nothing, as today's split press sends nothing; the `ib:fc:` Confirm answers and sends as a settle does.
- `IbConfirmAllResult` gains all its new fields in Task 2 (`skippedSettledByHand: 0`, `skippedClosedCycle`, `cycleEnds: null`, `cycleEndBlocked: null`), so `ZEROS` and the smoke's exact bodies change once. Key order: `confirmed, refused, skippedDuplicates, skippedUndated, skippedLabel, skippedSettledByHand, skippedClosedCycle, cycleEnds, cycleEndBlocked` (the route appends `resent`).
- File splits: `db/repos-ib.ts` (277) → `db/repos-ib-settle.ts`; `test/ib-fakes.ts` (284) → `test/ib-fakes-settle.ts`; `IbPendingRows.tsx` (275) → `useIbPendingActions.ts`; `IbFillDialog.tsx` (249) → `IbEarlyLossStep.tsx` and the warnings in `ibFillWarning.ts`.

## Global Constraints

- "No float anywhere: money stays bigint myriadths and cents; the vision bounds are checked on the strings and the bigints."
- "No test is skipped, loosened or weakened." Every changed assertion is listed by its task (file, test, old → new, intent kept). A test is deleted only when ruling A removes its subject, each named with the lock test that replaces it. An existing assertion that fails and is not listed: stop and ask.
- "The invariant stays: the booked entries pass the books check and the cycle-end check on their own after every write, the Undo included."
- "'Confirm all' books a day whole or not at all."
- "Orders are never sent by themselves except by the paths that send them today (a settle, a confirm, 'Confirm all', a resend); the Undo sends as a settle does."
- "No write ever ends a cycle without the owner's acceptance in the same request (ruling A); no write ever changes an ended cycle."
- The order of a write's checks (decision 14): run (404), body and date, `ib-before-start`, the lock (`ib-cycle-closed`), the write's own rules, `checkWrite`, the cycle end (422 `ib-cycle-end-blocked`, else 409 `ib-cycle-ends` unless accepted), the early sale (409 `ib-early-sale-lost` unless accepted), the store.
- One migration, `0038_ib_settles.sql`, `drizzle-kit generate --name ib_settles` output with one hand-prepended `UPDATE`, pinned whole; `0037` and earlier not edited.
- Files under about 300 lines (`wc -l` every file you grow, tests included; put new tests in siblings); `packages/*` never import `apps/*`.
- Every user-facing string in English and Korean, copied verbatim from the spec (`apps/web/src/i18n/en.json` / `ko.json`, `packages/telegram/src/i18n-ib-assumed.ts`). English only elsewhere; no Chinese or Russian characters.
- "The fakes do what the repositories do; a shared case file runs the settle record and the undo against both."
- Every task ends with `export PATH=$HOME/.bun/bin:$PATH; bun run typecheck` clean and `bun test` passing; tasks that touch repositories or migrations also run `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. A task that changes a shared type or a route's contract fixes every caller and test in the same task.
- The smoke (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`, from the repo root) is first broken by Task 2 (`carryOver` reopens a cycle) and is not required green until Task 14.
- Commit style `feat|fix|docs|test|refactor|chore:`.

## Review Focus

1. **A same-day sell-out accepted at 11:00, then another write the same day** (a corrected price on the sell, or a forgotten buy). Expected: 422 `ib-cycle-closed` (the `close` record locks cycle 1 until the next order day), the run page still shows cycle 1 with `lastSettle.blockedBy: 'ended-cycle'`, and the next order day's read opens cycle 2. Test in Task 3 (`http-ib-cycle-end.test.ts`) and Task 11 (the view: a `close` record shows `blockedBy: 'ended-cycle'`).
2. **The Telegram Confirm pressed twice, or after the owner settled on the web.** Expected: the second press books nothing and answers `ib-settled-nothing`; no second cycle opens. Test in Task 4.
3. **"Confirm all" with `acceptCycleEnd` when the first day that would end the cycle is blocked.** Expected: the blocked day is refused (`ib-cycle-end-blocked`, `cycleEndBlocked` set), the flag is not used up by it, and a later day that ends the cycle is booked with it. Test in Task 4.
4. **Undo from a page read before a typed fill.** Expected: 409 `ib-settle-has-later`, nothing deleted; after that fill is deleted, the same Undo answers 200. Test in Task 11.
5. **"Split as assumed" on Telegram whose answer would end the cycle while an earlier day is flagged.** Expected: the blocked reply with that day, no correction stored, no Confirm button. Test in Task 4.

---

### Task 1: Settle records, the two mark values and the waiting row's kind column (migration 0038)

**Files:**
- Modify: `apps/server/src/db/schema-ib.ts` (`ibSettles` table; `settleId: int('settle_id')` on `ibFills` and `ibSettledDays`; `how` of `ibSettledDays` → `['assumed', 'manual']`; `orderKind: varchar('order_kind', { length: 16 })` on `ibPendingFills`)
- Create: `apps/server/db/migrations/0038_ib_settles.sql` (+ `meta/`) by `bun run --cwd apps/server db:generate --name ib_settles`, then the `UPDATE` prepended by hand; `apps/server/test/migration-sql-ib-settles.test.ts`
- Create: `apps/server/src/domain/ib/repo-types-settle.ts` (re-exported by `repo-types.ts`; the settled-day types move here), `apps/server/src/db/repos-ib-settle.ts` (`ibSettledDayRepo` moved out of `repos-ib.ts`, `ibSettleRepo`, `writeSettle`), `apps/server/test/ib-fakes-settle.ts`, `apps/server/test/ib-settle-repo-cases.ts`, `apps/server/test/ib-fakes-settle.test.ts`, `apps/server/test/db-ib-settle.test.ts`
- Modify: `apps/server/src/domain/ib/repo-types.ts` (`IbRepos.ibSettleRepo`; `IbPendingRow.orderKind`; `NewIbPending` omits `orderKind`), `apps/server/src/domain/ib/load.ts` (`IbLoadRepos` picks `ibSettleRepo`), `apps/server/src/db/repos-ib.ts` (`ibFillRepo` selects every column but `settle_id`), `apps/server/test/ib-fakes.ts`, `apps/server/test/ib-pending-fakes.ts` (`orderKind: null` on insert), `apps/server/src/domain/ib/pending-list.ts` (`IbPendingView` omits `orderKind` until Task 8), `apps/server/src/domain/ib/settle.ts` (new `settle` signature), `scripts/measure-ib-routes-seed.ts:103`

**Interfaces:**
- Produces:

```ts
// domain/ib/repo-types-settle.ts
export type IbSettledHow = 'assumed' | 'manual'
export interface IbSettledDayRow { runId: number; tradeDate: ISODate; how: IbSettledHow; /** The settle or cycle end that wrote the mark; null for a mark written before 0038 or by `mark`. */ settleId: number | null; createdAt: string }
export type IbSettleHow = 'assumed' | 'manual' | 'close'
/** What a settle (or an accepted cycle end) records about itself. */
export interface IbSettleRecord { cycleId: number; how: IbSettleHow; endedCycle: boolean }
/** `at`: created_at in epoch ms (read by the database, as `status()` reads its instants). `fillCount`: the fills that carry its id now. */
export interface IbSettleRow { id: number; runId: number; cycleId: number; how: IbSettleHow; endedCycle: boolean; fillHighId: number; correctionHighId: number; at: number; fillCount: number }
/** What an accepted cycle end writes with a write that is no settle (decision 16): a record `{ how: 'close', endedCycle: true }`, ruling B's fills and an `assumed` mark for each day. */
export interface IbClosing { cycleId: number; days: ISODate[]; fills: NewIbFill[] }
export interface IbSettledDayRepo {
  listForRun(runId: number): Promise<IbSettledDayRow[]>
  mark(runId: number, tradeDate: ISODate, how: IbSettledHow): Promise<void>
  /**
   * One transaction: the record, the fills (each with its `settle_id`), a mark per day with its `settle_id` (an existing mark is kept as it is),
   * then the record's `fill_high_id` and `correction_high_id` (the run's greatest ids, 0 for none). Nothing at all, `{ settleId: null, fillIds: [] }`,
   * when `days` and `fills` are both empty. A fill of another run throws before anything is written.
   */
  settle(runId: number, record: IbSettleRecord, days: { tradeDate: ISODate; how: IbSettledHow }[], fills: NewIbFill[]): Promise<{ settleId: number | null; fillIds: number[] }>
}
export interface IbSettleRepo {
  /** The newest record (greatest id) of the run's cycle; null for none. */
  latestForCycle(runId: number, cycleId: number): Promise<IbSettleRow | null>
  /** Null for no record of that run. */
  get(runId: number, id: number): Promise<IbSettleRow | null>
  /** One transaction: the fills and the marks that carry the record's id, then the record. False, nothing deleted, for no record of the run. */
  undo(runId: number, id: number): Promise<boolean>
}
// db/repos-ib-settle.ts
export function writeSettle(tx: Tx, runId: number, record: IbSettleRecord, days: { tradeDate: ISODate; how: IbSettledHow }[], fills: NewIbFill[]): Promise<{ settleId: number | null; fillIds: number[] }>
export function getIbSettleRepos(db: Db): { ibSettledDayRepo: IbSettledDayRepo; ibSettleRepo: IbSettleRepo }
// test/ib-fakes-settle.ts: the same two repositories over the fake's `fills` and `settled` arrays; the fill → settle id link is a side map
export function makeIbSettleFake(store: { fills: IbFillRow[]; settled: IbSettledDayRow[]; corrections: IbCorrectionRow[]; nextFillId: () => number }):
  { ibSettledDayRepo: IbSettledDayRepo; ibSettleRepo: IbSettleRepo; settles: IbSettleRow[]; fillSettle: Map<number, number>; writeSettle: (runId: number, record: IbSettleRecord, days: { tradeDate: ISODate; how: IbSettledHow }[], fills: NewIbFill[]) => { settleId: number | null; fillIds: number[] } }
// makeIbFakes() returns also `settles` and `fillSettle`; repos gain ibSettleRepo
// settle.ts: settleAsAssumed passes { cycleId: cycle.id, how: 'assumed', endedCycle: false } and reads .fillIds; settleByHand { …, how: 'manual', endedCycle: false } and answers .fillIds
```

Migration: generate, then put this first, followed by `--> statement-breakpoint`, and pin the whole file text and the journal tag `0038_ib_settles` in `migration-sql-ib-settles.test.ts` (as `migration-sql-ib-reverse-price.test.ts` pins 0037; regenerating drops the `UPDATE`, which the pin catches):

```sql
UPDATE `ib_settled_days` SET `how` = 'manual' WHERE `how` IN ('fill','capture');--> statement-breakpoint
```

The generated rest holds `CREATE TABLE ib_settles` (`id`, `run_id`, `cycle_id`, `how enum('assumed','manual','close') NOT NULL`, `ended_cycle boolean NOT NULL`, `fill_high_id int NOT NULL`, `correction_high_id int NOT NULL`, `created_at`), `CREATE INDEX ib_settles_run_idx`, `ib_fills ADD settle_id int`, `ib_pending_fills ADD order_kind varchar(16)`, `ib_settled_days MODIFY how enum('assumed','manual') NOT NULL` and `ADD settle_id int`. The test also asserts: the first statement is that `UPDATE`, no `DROP`, `RENAME` or `DELETE`, one `UPDATE` only.

**Changed assertions:**
- `db-ib-settled.test.ts` 'mark keeps an earlier mark': `mark(a, …, 'fill')` → `'manual'` (twice), expected `['fill']` → `['manual']`, keys `['createdAt','how','runId','tradeDate']` → `['createdAt','how','runId','settleId','tradeDate']` (intent: any second mark keeps the first). 'a mark with a value the column does not know…': `'later' as 'fill'` → `'later' as 'manual'`. 'settle writes the fills and the marks…': the call gains `{ cycleId: 1, how: 'assumed', endedCycle: false }` and `ids` is `(await …).fillIds`; expectations unchanged. 'settle with no fills writes only the marks': first call `toEqual([])` → `toMatchObject({ fillIds: [] })` with `settleId` a number; `settle(a, [], [])` → `toEqual({ settleId: null, fillIds: [] })`. The two refusal tests: the call gains the record; expectations unchanged.
- `ib-fakes-settled.test.ts`: the same four changes (`'fill'` → `'manual'` three lines; the settle calls and their answers as above).
- `ib-load.test.ts:156`: `mark(other, '2026-12-03', 'fill')` → `'manual'`.
- `repo-surface-types.test.ts:120-124`: the type-level calls follow the new signature (`settle(1, { cycleId: 1, how: 'assumed', endedCycle: false }, [], [])` answering `{ settleId: number | null; fillIds: number[] }`; the `'late'` mark stays a type error).
- `wire-ib-actions-fills.test.ts:179,181` and `db-ib-fill-place.test.ts:52` and `http-ib-settle.test.ts:183`, `http-ib-settle-late-failure.test.ts:18`: replaced `settle` functions and direct calls take the record and answer `{ settleId, fillIds }`; expectations unchanged.
- `db-ib-pending.test.ts` (not run): the whole-row expectation of the inserted row gains `orderKind: null`; the keys list gains `'orderKind'`.

- [ ] **Step 1: Failing tests.** `ib-settle-repo-cases.ts` (`settleRepoCases(name, make)`, run by `ib-fakes-settle.test.ts` and, behind `TEST_DATABASE_URL`, `db-ib-settle.test.ts`):

```ts
test('settle writes the record, the fills and the marks with its id, and the high ids after its fills', ...)
// run with fill id 4 and correction id 2 stored: settle(r, { cycleId: c, how: 'assumed', endedCycle: false }, [d1, d2 assumed], [f1, f2])
// -> settleId n; latestForCycle(r, c) toMatchObject { id: n, how: 'assumed', endedCycle: false, fillHighId: fillIds[1], correctionHighId: 2, fillCount: 2 }
// marks of d1 and d2 carry settleId n; a mark existing before keeps settleId null
test('a settle with only marks writes a record with fillCount 0; one with nothing writes none', ...)
test('latestForCycle answers the greatest id of that cycle only; get is run-scoped', ...)
test('undo deletes exactly the fills and marks with the id, and the record; another run\'s undo deletes nothing (false)', ...)
test('a fill of the settle edited or deleted before the undo: the undo removes what is left', ...)
test('a fill of another run throws before anything is written: no record', ...)
// migration-sql-ib-settles.test.ts
test('0038 starts with the UPDATE of fill and capture marks, then the generated statements, pinned whole', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/ib-fakes-settle.test.ts apps/server/test/migration-sql-ib-settles.test.ts`; expected FAIL.
- [ ] **Step 3: Implement.** Generate the migration (no hand edit but the prepended line). `wc -l` of `repos-ib.ts`, `ib-fakes.ts`, `repo-types.ts` must not grow.
- [ ] **Step 4:** `bun test` and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`; expected PASS with only the listed changes.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB settle records, two settle-mark values and a waiting row's order kind column (migration 0038)"`.

---

### Task 2: The lock: no write changes an ended cycle, and no cycle is reopened (decision 14)

**Files:**
- Modify: `apps/server/src/domain/ib/entry.ts` (`beginWrite` answers `ended`; `landing` is the lock; `canReopen` deleted; `latestEnded`), `booking.ts` (`reopenEarlier`, `removeLatest`, every `if (reopen)` deleted), `corrections.ts` (lock before the split rules; the take-back refuses an answer an ended cycle stands on), `owner-split.ts` (the lock), `reverse-change.ts` (`carryReverseChanges` deleted), `repo-types.ts` (`IbCycleRepo.deleteById` deleted), `db/repos-ib.ts`, `db/repos-ib-reverse.ts` (`moveReverseChangesOnDelete` deleted), `test/ib-fakes.ts`, `test/ib-fakes-reverse-repo.ts` (`moveOnDelete` deleted), `pending-list.ts` (`cycleClosed`), `pending-all.ts` (result shape, `skippedClosedCycle`)
- Delete: `apps/server/test/ib-reverse-carry.test.ts`
- Create: `apps/server/test/ib-cycle-lock.test.ts`, `apps/server/src/domain/ib/write-errors.ts` (the two interfaces `IbCycleEndBookDay` and `IbCycleEndBlockedDay` of Task 3's block, which the result shape names)
- Test: the files under "Changed assertions"

**Interfaces:**
- Consumes: Task 1's `IbSettleRepo.latestForCycle`.
- Produces:

```ts
// entry.ts
/** Decision 14, pure (no cycle is opened): `ibReplay({ ...sliceOf(parts, latest), target: parts.assumeBefore })` is `cycle-ended` and `!endsOnAssumption(parts, latest, morning.date)`, or `record?.endedCycle === true`. Every cycle before the latest has ended by definition. beginWrite's `ended` is the same test. */
export function latestEnded(parts: IbParts, record: IbSettleRow | null): boolean
export async function beginWrite(run: IbRunRow, deps: IbReadDeps): Promise<{ run: IbRunRow; parts: IbParts; target: ISODate; morning: IbMorning; waiting: boolean; ended: boolean }>
//   ended = (morning.kind === 'cycle-ended' && !waiting) || (await deps.repos.ibSettleRepo.latestForCycle(run.id, latest.id))?.endedCycle === true
/** The lock. `date`: the date the entry will carry; `belongs`: the cycle of a fill that is edited or deleted. Throws ib-before-start (date before the first cycle), then ib-cycle-closed (belongs is not the latest, date before the latest's start, or ended). Answers the latest cycle. */
export function landing(parts: IbParts, date: ISODate | null, belongs: IbCycleRow | null, ended: boolean): IbCycleRow
// pending-list.ts IbPendingView gains: cycleClosed: boolean   // filledOn < latest cycle's startDate, or latestEnded(parts, record) (parts loaded for orderDay(deps.now))
// pending-all.ts
export interface IbConfirmAllResult {
  confirmed: number; refused: { id: number; error: string; by?: number }[]
  skippedDuplicates: number; skippedUndated: number; skippedLabel: number
  skippedSettledByHand: number; skippedClosedCycle: number
  cycleEnds: { date: ISODate; endsOn: ISODate; seq: number; book: IbCycleEndBookDay[] } | null
  cycleEndBlocked: { date: ISODate; days: IbCycleEndBlockedDay[] } | null
}
// (IbCycleEndBookDay and IbCycleEndBlockedDay: write-errors.ts, as Task 3's Interfaces give them; skippedSettledByHand stays 0 and the two cycle fields null until Tasks 8 and 4)
```

Rules: `addIbCorrection` runs, for every kind but `cash` and a `none` that answers no recorded split, `landing(parts, effectiveOn, null, ended)` right after the date (a `cash` correction's `cashLanding` answers `ib-cash-after-buy` first, then the lock). `removeIbSplitAnswer`: `cycleEndedBySplit(parts, answered.effectiveOn) !== null` or `landing(…, answered.effectiveOn, null, ended)` throwing → `ib-cycle-closed`. `enterIbSplit` calls `landing(parts, effectiveOn, null, ended)` right after `parseOwnerSplit` (before `ib-split-recorded`). "Confirm all" classifies a row first as `skippedClosedCycle` when `view.cycleClosed`.

**Deleted (subject removed), each replaced:**
- `ib-reverse-carry.test.ts` whole (5 `carryReverseChanges` cases, 3 "a reopened cycle" cases) → `ib-cycle-lock.test.ts` 'deleting the sale that ended cycle 1 answers ib-cycle-closed; the change rows of both cycles are as they were'.
- `ib-reverse-repo-cases.ts`: 'deleting the third cycle moves its rows to the second …', 'deleting the first cycle deletes its change rows', and the `deleteById` lines of the other-run case (its other assertions stay); `ib-reverse-repo-cases-price.ts`: 'deleting a cycle moves its rows with both values'; `db-ib.test.ts` 'cycles: …': the three `deleteById` lines (`:145–148`) → none beyond the lock (the method is gone).
- `ib-reverse-view.test.ts` 'after a reopen (the sell that ended cycle 1 deleted), the moved row is pending …' → the lock test above asserts cycle 2's `reverse` view unchanged after the refused delete.
- `ib-booking-cycles.test.ts`: 'editing the sell to fewer shares while cycle 2 is empty removes cycle 2 …', 'deleting the sell while cycle 2 is empty removes cycle 2', 'a fill dated inside cycle 1 while cycle 2 is empty goes into cycle 1 …', 'a fill of cycle 1 edited while cycle 2 is empty freezes cycle 2 again …', 'a "no split" answer dated inside cycle 2 is not content …', 'a fill that fits only with the split is taken …', 'a write the split would break is refused and cycle 2 stays' → in the same file 'while cycle 2 is empty, an edit, a delete and a fill dated in cycle 1 each answer ib-cycle-closed and change nothing (cycle 2 stays, empty)'.
- `ib-pending-confirm-refusals.test.ts` 'a row that was waiting books and reopens the previous cycle, as a typed fill does' (and its `reopenable` setup) → 'a row dated in cycle 1 while cycle 2 is empty is refused with ib-cycle-closed, stays waiting, and the list shows it cycleClosed'.
- `http-ib-split-cycle-end.test.ts`: 'taking back the answer that ended a cycle reopens it …', 'after the reopen, no split leaves …', 'after the reopen, the same answer ends the cycle again' → 'taking back the answer that ended a cycle answers ib-cycle-closed, with cycle 2 empty or not'.

**Changed assertions** (all measured):
- `ib-booking-cycles.test.ts` 'a refused write while cycle 2 is empty leaves cycle 2 in place': `{ error: 'ib-negative-shares' }` → `{ error: 'ib-cycle-closed' }` (intent: a refused write leaves cycle 2). 'a cycle with only a correction cannot be removed, so a cycle-1 edit is closed' → renamed 'any cycle-1 edit is closed once cycle 2 exists', assertions unchanged.
- `ib-booking-cycle-end.test.ts` 'a same-day sell-out and buy still work' → 'a same-day buy and sell-out typed buy first keep the cycle open': `post(buy 1 @ 100, 12-08)` then `post(sell 4 @ 120, 12-08)`, both 201, `books.shares` 1, cycles 1 (the reverse order is pinned in Task 3).
- `http-ib-split-answers.test.ts` 'refuses a split for a split recorded before the latest cycle or for another ticker': the 2026-11-30 line `refused('ib-no-recorded-split')` → `refused('ib-before-start')`; the SOXL line unchanged.
- `http-ib-owner-split.test.ts` 'refuses a day before the latest cycle': `refused('ib-cycle-closed')` → `refused('ib-before-start')` (one cycle: the day is before the run); `ib-cycle-lock.test.ts` adds the case of a day inside an ended cycle (`ib-cycle-closed`).
- `http-ib-corrections.test.ts` the `bad` row `ib-manual-not-split {manual, 2026-11-30}` → `ib-before-start` (decision 14's order); 'ib-negative-shares: a manual correction below what a later sell needs': `seedIbFill(s, id, 'sell', 10, …)` → `'sell', 5` (10 sold out and locked cycle 1; the expected code stays).
- `ib-fakes.test.ts` 'open rejects a duplicate (runId, seq); reads order by seq; deleteById is run-scoped' → '…; reads order by seq': the four `deleteById` lines go. 'a cycle opened after the newest one was removed gets a higher id': `deleteById(id, second)` → `f.cycles.splice(f.cycles.findIndex((c) => c.id === second), 1)` (the subject, the id counter, stays).
- `ib-pending-confirm-all.test.ts`, `ib-pending-confirm-booked.test.ts`, `ib-pending-confirm-day.test.ts`, `ib-pending-confirm-marks.test.ts`, `ib-pending-loose.test.ts` (`ZEROS`), `http-ib-pending-confirm-all.test.ts` (`ZEROS` and the keys list at `:53`): gain `skippedSettledByHand: 0, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null`; the keys list gains `'cycleEndBlocked', 'cycleEnds', 'skippedClosedCycle', 'skippedSettledByHand'`.
- `http-ib-pending.test.ts` (keys list and the whole row) and `ib-pending.test.ts` (whole row): gain `cycleClosed: false`.

- [ ] **Step 1: Failing tests** in `ib-cycle-lock.test.ts` (fixtures of `ib-booking-cycles.test.ts`'s `endedRun`/`withCycleTwo` copied or exported; and a no-funds run as `http-ib-corrections-rules.test.ts` builds one):

```ts
test('a later cycle exists: a typed fill, an edit, a delete and a move into cycle 1 answer ib-cycle-closed and write nothing', ...)
test('the latest cycle ended with no funds: a typed fill dated in it answers ib-cycle-closed; a cash correction still answers ib-cash-after-buy', ...)
test('a correction dated in an ended cycle answers ib-cycle-closed before any split code (ib-no-recorded-split, ib-split-answered)', ...)
test('an owner\'s split dated in an ended cycle answers ib-cycle-closed and records no split', ...)
test('taking back the answer an ended cycle stands on answers ib-cycle-closed', ...)
test('a "no split" marker that answers no recorded split is not locked', ...)
test('a record with endedCycle locks the latest cycle: a fill dated in it answers ib-cycle-closed', ...)   // a record written through ibSettledDayRepo.settle({ …, endedCycle: true })
test('deleting the sale that ended cycle 1 answers ib-cycle-closed; the change rows of both cycles are as they were', ...)
test('a waiting row dated in an ended cycle is listed cycleClosed: true; "Confirm all" leaves it in skippedClosedCycle', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/ib-cycle-lock.test.ts`; expected FAIL.
- [ ] **Step 3: Implement**, then delete `ib-reverse-carry.test.ts` and the listed cases. `IbCycleRepo.deleteById`, `canReopen`, `reopenEarlier`, `removeLatest`, `carryReverseChanges`, `moveReverseChangesOnDelete` and `moveOnDelete` are gone (`grep` finds none).
- [ ] **Step 4:** `bun test` and the DB suite; expected PASS with only the listed changes. The smoke now fails in `carryOver` (Task 14).
- [ ] **Step 5: Commit.** `git commit -m "feat: an ended IB cycle is locked; no write reopens a cycle, and the reverse-change carry-over goes"`.

---

### Task 3: The cycle end of typed fills, corrections and owner splits (decisions 15–17)

**Files:**
- Modify: `apps/server/src/domain/ib/write-errors.ts` (the rest of the block below), `apps/server/src/domain/ib/cycles.ts` (`endsCycleAfter`, `horizonOf`; `heldBefore` used by it), `booking.ts` (add, edit, delete and the two `*Locked` helpers), `corrections.ts` (`addIbCorrection`), `owner-split.ts` (`enterIbSplit`, `insertAnswer` takes the closing), `repo-types.ts` (the `closing?` parameters), `db/repos-ib.ts` (fill insert, update, delete and correction insert in one transaction with `writeSettle` when given a closing), `db/repos-ib-pending.ts` (`confirm`'s `extra.closing`, `confirmMany`'s `closing`), `test/ib-fakes.ts`, `test/ib-pending-fakes.ts`, `http/routes/ib-entries.ts` (`readAccept`; `ibFail` payloads)
- Create: `apps/server/test/ib-cycle-end.test.ts`, `apps/server/test/http-ib-cycle-end.test.ts`, `apps/server/test/ib-settle-repo-cases-closing.ts` (closing cases, run against the fake and MariaDB by the two Task-1 runners)
- Test: the files under "Changed assertions"

**Interfaces:**
- Consumes: Task 1 (`writeSettle`, `IbClosing`), Task 2 (`landing`, `latestEnded`, `beginWrite().ended`).
- Produces:

```ts
// write-errors.ts
export interface IbCycleEndBookDay { date: ISODate; fills: { side: 'buy' | 'sell'; kind: string; shares: number; price: bigint }[] }
export type IbCycleEndWhy = 'flagged' | 'wait-close' | 'sale-before-close'
export interface IbCycleEndBlockedDay { date: ISODate; why: IbCycleEndWhy; flag?: IbAssumedFlag }
/** `book`: the days the accepted write books as assumed, with their fills: ruling B's days; for "Filled as assumed" its own days before M (Task 4). */
export class IbCycleEndsError extends DomainError { constructor(readonly endsOn: ISODate, readonly seq: number, readonly book: IbCycleEndBookDay[]) }   // kind 'ib-cycle-ends'
export class IbCycleEndBlockedError extends DomainError { constructor(readonly endsOn: ISODate, readonly seq: number, readonly days: IbCycleEndBlockedDay[]) }   // kind 'ib-cycle-end-blocked'
export class IbEarlyLostError extends DomainError { constructor(readonly dates: ISODate[]) }   // kind 'ib-early-sale-lost' (thrown from Task 10)
export interface IbWriteAccept { acceptCycleEnd?: boolean; acceptEarlyLoss?: boolean }
/** Each flag counts only when it is exactly `true`; a body that is not an object accepts nothing. */
export function readAccept(body: unknown): IbWriteAccept
// cycles.ts
/** The later of `target` and the trading day after the newest date written (decision 15). */
export function horizonOf(target: ISODate, written: readonly ISODate[]): ISODate
export type IbCycleEnd =
  | { blocked: { endsOn: ISODate; seq: number; days: IbCycleEndBlockedDay[] } }
  | { ends: { endsOn: ISODate; seq: number; book: IbAssumedDay[] } }
/** `saleDay`: the write's own day when the write is a take-profit sale (it settles nothing), else null. */
export function endsCycleAfter(then: IbParts, cycle: IbCycleRow, horizon: ISODate, saleDay: ISODate | null): IbCycleEnd | null
export const bookDays = (days: readonly IbAssumedDay[]): IbCycleEndBookDay[]   // assumedFillOrders of each: { side, kind: order.kind, shares, price: fill.price }
/** The repository writes of an accepted end: { cycleId: cycle.id, days: book dates, fills: assumedFillsOf(runId, book) }. */
export const closingOf = (runId: number, cycle: IbCycleRow, book: readonly IbAssumedDay[]): IbClosing
// repo-types.ts (closing absent: as today; given: the write and writeSettle(…, { cycleId, how: 'close', endedCycle: true }, days as 'assumed', fills) in one transaction)
IbFillRepo.insert(f: NewIbFill, closing?: IbClosing): Promise<number>
IbFillRepo.update(runId: number, id: number, patch: IbFillPatch, closing?: IbClosing): Promise<void>
IbFillRepo.deleteById(runId: number, id: number, closing?: IbClosing): Promise<void>
IbCorrectionRepo.insert(c: NewIbCorrection, closing?: IbClosing): Promise<number>
IbPendingRepo.confirm(runId, id, fill, extra: { review: NewIbVisionReview; keep: boolean; closing?: IbClosing }): Promise<number | null>
IbPendingRepo.confirmMany(runId, items, closing?: IbClosing): Promise<number[] | null>
// booking.ts
export function addIbFill(run: IbRunRow, body: unknown, deps: IbReadDeps, accept?: IbWriteAccept): Promise<number>
export function editIbFill(run: IbRunRow, fillId: number, body: unknown, deps: IbReadDeps, accept?: IbWriteAccept): Promise<void>
export function deleteIbFill(run: IbRunRow, fillId: number, deps: IbReadDeps, accept?: IbWriteAccept): Promise<void>
// FillOrigin gains: acceptCycleEnd?: boolean; store?: (fill: NewIbFill, closing: IbClosing | undefined) => Promise<number | null>
// bookIbFillsLocked's origin gains: acceptCycleEnd?: boolean; store: (fills: NewIbFill[], closing: IbClosing | undefined) => Promise<number[] | null>
export function addIbCorrection(run: IbRunRow, body: unknown, deps: IbReadDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<number>
export function enterIbSplit(run: IbRunRow, body: unknown, deps: IbSplitDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<{ id: number; applied: boolean }>
// ib-entries.ts ibFail: IbCycleEndsError → 409 { error, endsOn, seq, book } ; IbCycleEndBlockedError → 422 { error, endsOn, seq, days } ;
//   IbEarlyLostError → 409 { error, dates } ; 409 list gains 'ib-cycle-ends', 'ib-early-sale-lost' (and Task 11's two codes). The bodies go through jsonBig.
//   POST and PUT /fills read readAccept(body); DELETE /fills reads readAccept(await readBody(c)) (no body: {}); POST /corrections and POST /splits the same.
```

`endsCycleAfter` (the algorithm the signature leaves open; spec decisions 15–17):

```ts
// 1. M = cycleEndMorning(booked = bookedSliceOf(then, cycle), booked.fills, booked.corrections, horizon); null → null
// 2. shown = sliceOf(then, cycle); cycleEndMorning(shown, …, horizon) !== M → null   (an assumed buy keeps the cycle alive; an assumed sell-out alone is no end)
// 3. unanswered = splitStates(then, then.corrections).filter(answer === null):
//    some effectiveOn < M → null; some effectiveOn === M && heldBefore(then, cycle, M) → null      (the write is taken and the cycle waits)
// 4. a = assumption(then, cycle); blocked, one entry per date, ascending:
//    every a.days d with d.date < M and d.flag !== null → { date, why: 'flagged', flag }
//    saleDay !== null && saleDay < M && no stored close of saleDay → { date: saleDay, why: 'sale-before-close' }
//    a.notCountedYet !== null && < M (not listed yet) → 'wait-close'
//    od = then.assumeBefore: od < M, sent orders for od, no stored close of od, !isSettled(then, od) (not listed yet) → 'wait-close'
// 5. blocked.length > 0 → { blocked: { endsOn: M, seq: cycle.seq, days } }
//    else → { ends: { endsOn: M, seq: cycle.seq, book: a.days.filter(d => d.date < M) } }   (all unflagged; settled days are not in a.days)
```

Each write, after `checkWrite`: `e = endsCycleAfter(then, cycle, horizonOf(target, written), saleDay)`; `blocked` → throw `IbCycleEndBlockedError` (whatever the flag); `ends` without `acceptCycleEnd` → throw `IbCycleEndsError(e.ends.endsOn, e.ends.seq, bookDays(e.ends.book))`; with it → the store with `closingOf(run.id, cycle, e.ends.book)`; then `endWrite`. `written`: a typed fill its date; an edit both dates; a delete the deleted fill's date; a correction its `effectiveOn`; an owner's split its day (checked before `recordOwner`, only when the run takes the split as its answer: `answeredBy === null`). `saleDay`: the fill's date when it is a `sell` with kind `take-profit` (for "Confirm all": the day when every row books as take-profit).

**Changed assertions:** in each test below, the write that ends the cycle gains `acceptCycleEnd: true` (its intent, the cycle end, kept); no expected value changes unless stated. Where the helper holds the write, the helper changes: `ib-booking-cycles.test.ts` `endedRun()` (the sell of 9 on 12-08); `http-ib-split-cycle-end.test.ts` `endedByAnswer()` (the split answer).
- `ib-booking-cycles.test.ts` (11): 'a sell-out opens cycle 2 on the next order day …', 'a sell-out booked after the close opens cycle 2 in the same write' (its own sell), the eight 'once a buy is booked in cycle 2 > …' tests, 'any cycle-1 edit is closed once cycle 2 exists'; the file gains 'a sell-out without the flag answers 409 ib-cycle-ends with endsOn 2026-12-09, seq 1, book [] and writes nothing'.
- `ib-booking-cycle-end.test.ts` (4): 'a sell-out typed after a later buy is refused; …' (the second sell), 'a sell-out followed after the freeze by a buy dated the next day …', 'a sell-out on an assumed split > the sell can still be edited, and the answer opens cycle 2 …' (the split answer: the sell-out on an assumed split stays no end, decision 15 condition 3), 'a correction dated on the end morning …'; plus Task 2's rewritten same-day test gains 'typed sell first: 409; accepted, then the buy of the same day answers 422 ib-cycle-closed'.
- `http-ib-split-cycle-end.test.ts` (2): 'refuses the take-back once the new cycle has a fill', '… another correction' (through `endedByAnswer`).
- `http-ib-corrections.test.ts` (1): 'a hold from the first day of cycle 2 is answered without touching cycle 2' (the sell of 9 on 12-08).
- `http-ib-corrections-rules.test.ts` (1): 'a cycle that ended with funds whose next cycle has a buy: ib-cash-after-buy' (the sell of 9).
- `http-ib-fills.test.ts` (1): 'a sell above the holding answers ib-negative-shares and changes nothing' (`sell(3)`).
- `http-ib-fills-assumed-cycle.test.ts` (1): 'typing the fills of an assumed sell-out opens the next cycle' (the second fill, `sell 3 @ 34.6`).
- `http-ib-settle-by-hand.test.ts` (1): 'refuses the day that is not counted yet and a day of an earlier cycle' (the typed `sell 10` dated `A_DAY`).
- `ib-cycles.test.ts` (2): 'a 1-for-20 reverse split that floors 10 shares to 0 after a sell is waiting, not ended', 'answering the split lets the next cycle open …' (the split answer); `ib-cycles-assumed.test.ts` (1): 'booking the fills alone leaves the cycle waiting on the assumed split'; `ib-day-retry.test.ts` (1): 'a waiting run is retried without a row or a message' (the answer).
- `http-ib-fills-assumed-code.test.ts` 'a fill typed after a booked sell-out keeps its own code …' → 'a sell-out typed while an earlier day is flagged is refused with ib-cycle-end-blocked, with or without the flag': the `sell 10` dated `A_DAY` answers `{ status: 422, body: { error: 'ib-cycle-end-blocked', endsOn: A_NEXT, seq: 1, days: [{ date: FRI, why: 'flagged', flag: 'no-close' }] } }` with and without `acceptCycleEnd`, `s.stored()` unchanged (call 20; the own-code intent stays in `ib-booking-cycle-end.test.ts`).

- [ ] **Step 1: Failing tests.**

```ts
// ib-cycle-end.test.ts (endsCycleAfter, on the assumed fixtures)
test('ends: a booked sell-out with no assumed fill after it; book lists the open days before M', ...)
test('no end: an assumed buy dated before M keeps the cycle alive in the shown replay', ...)
test('no end: an assumed sell-out that no booked fill carries', ...)
test('no end: an unanswered split dated before M, or on M while shares were held; the answer is then the end', ...)
test('the horizon: a sell-out typed during its own day (target = its day) ends on the next trading day', ...)
test('blocked: a flagged day before M (flagged, with the flag), the day not counted yet and the order day with its orders out (wait-close)', ...)
test('blocked: a take-profit sell-out before its day\'s close is sale-before-close; a quarter sell-out the same morning is an end', ...)   // decision 17
// http-ib-cycle-end.test.ts (routes)
test('POST /fills that ends the cycle: 409 { error: "ib-cycle-ends", endsOn, seq: 1, book: [{ date, fills: [{ side, kind, shares, price }] }, { date, fills: [] }] } and nothing written', ...)
test('the same request with acceptCycleEnd: 201; the two days\' assumed fills booked (source assumed, kind, price, place, fee), all three days marked assumed, one close record with endedCycle', ...)   // ruling B
test('PUT and DELETE /fills that end the cycle answer 409; with the flag 204 (DELETE reads the flag from its body)', ...)
test('POST /corrections (a split answer) and POST /splits that end the cycle answer 409; no split row is recorded by the refused POST /splits', ...)
test('a flagged day before M: 422 ib-cycle-end-blocked with why flagged, with and without the flag; after "Edit and book" of that day, the end goes through', ...)
test('a take-profit sell-out at 11:00 on its day: 422 sale-before-close with and without the flag, the books show the early take-profit; after the close is stored: 409, then 201 with the flag', ...)
test('an accepted same-day sell-out locks cycle 1 until the next order day: a fill of that day answers 422 ib-cycle-closed; the next order day opens cycle 2 on books with the days booked', ...)   // Review Focus 1
test('the next cycle\'s pool equals the books with the ruling-B days booked', ...)
// ib-settle-repo-cases-closing.ts (fake and MariaDB)
test('insert, update, delete and correction insert with a closing write the record (how close, endedCycle), the fills and marks with its id, in one transaction', ...)
test('a closing whose fill write fails leaves nothing: neither the write nor the record', ...)
test('confirm and confirmMany with a closing write it in the decision\'s transaction', ...)
```

- [ ] **Step 2:** Run the three new files; expected FAIL.
- [ ] **Step 3: Implement.** `cycles.ts` stays under 300 lines (else `endsCycleAfter` and `bookDays` go to a sibling `cycle-end.ts`).
- [ ] **Step 4:** Apply the changed assertions; `bun test` and the DB suite; expected PASS with exactly the listed changes.
- [ ] **Step 5: Commit.** `git commit -m "feat: a typed fill, a correction or an owner's split that ends an IB cycle asks first and books the open assumed days"`.

---

### Task 4: The cycle end of the two settles, a confirm and "Confirm all", and the Telegram second press

**Files:**
- Modify: `apps/server/src/domain/ib/settle.ts`, `pending.ts` (`confirmIbPending`), `pending-all.ts` (`confirmDay`, `confirmAllIbPending`), `http/routes/ib-entries.ts` (`POST /assumed`, `PUT /assumed/:date` read the flag), `http/routes/ib-pending.ts` (confirm and confirm-all read it), `apps/server/test/ib-sim-real.ts`
- Modify (Telegram): `apps/server/src/wire/ib-actions.ts`, `packages/telegram/src/bot.ts` (`buildIbCycleEndKeyboard`), `packages/telegram/src/i18n-ib-assumed.ts` (the keys below), `packages/telegram/src/ib.ts` (re-export)
- Create: `apps/server/test/http-ib-settle-ends.test.ts`, `apps/server/test/ib-pending-confirm-ends.test.ts`, `packages/telegram/src/ib-cycle-end.ts`, `packages/telegram/test/ib-cycle-end.test.ts`, `apps/server/test/wire-ib-actions-ends.test.ts`
- Test: the files under "Changed assertions"

**Interfaces:**
- Consumes: Task 3 (`endsCycleAfter`, `horizonOf`, `bookDays`, the errors, `IbClosing`, `FillOrigin.acceptCycleEnd`, the `closing` store arguments), Task 1 (`settle(runId, record, …)`).
- Produces:

```ts
export function settleAsAssumed(run: IbRunRow, through: unknown, deps: IbReadDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<IbSettleResult>
export function settleByHand(run: IbRunRow, day: string, body: unknown, deps: IbReadDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<number[]>
export async function confirmIbPending(run: IbRunRow, id: number, deps: IbPendingDeps, seen?: IbSeen, keepImage?: boolean, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<number>
export async function confirmAllIbPending(run: IbRunRow, deps: IbPendingDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<IbConfirmAllResult>
```

Rules:
- `settleAsAssumed`: as today up to the `ib-settle-flagged-first` check, then `endsCycleAfter(then, cycle, horizonOf(target, dates), null)`; `blocked` → throw (call 20: a flagged day before M now refuses the whole press); `ends` without the flag → `IbCycleEndsError`; with it the settle's own record is `{ cycleId, how: 'assumed', endedCycle: true }`. Ruling B adds no day here (every unflagged day before M is among `dates`), so the 409's `book` lists the days the press itself books that are dated before M, with their assumed fills in the assumption's order (`bookDays` of those days): the warning names what "Filled as assumed" is about to book (the smoke's "days 8 and 9"). No end: `endedCycle: false`.
- `settleByHand`: `then` = `settledParts(parts, [day], 'manual', fills)`; on `ends` with the flag the call is `settle(runId, { cycleId, how: 'manual', endedCycle: true }, [day manual, …book days assumed], [...assumedFillsOf(run.id, book), ...fills])`.
- `confirmIbPending`: `bookIbFillLocked` with `acceptCycleEnd`; the store passes the closing to `ibPendingRepo.confirm`. A refused end leaves the row waiting.
- `confirmDay` and the press (call 17): before the day, `accepting = accept.acceptCycleEnd === true && !used`. `IbCycleEndsError` without `accepting` → `result.cycleEnds = { date: day, endsOn, seq, book }`, the press stops (this day and later days not counted, their rows wait); with it the day is booked with the closing and `used = true`. `IbCycleEndBlockedError` → every row chosen for the day `{ id, error: 'ib-cycle-end-blocked' }` (no `by`), `result.cycleEndBlocked ??= { date: day, days }`, the press goes on (a blocked day does not use the flag).
- `ib-sim-real.ts`: the evening `settleAsAssumed(run, day, deps)` gains `{ acceptCycleEnd: true }` (the simulator ends cycles by itself).

**Changed assertions:** the ending settle or confirm gains `acceptCycleEnd: true` (`s.settle(day)` and `s.settleByHand(day, fills)` helpers of `ib-assumed-http-fixture.ts` take an optional `{ acceptCycleEnd: true }` that they put in the body); intent and expected values unchanged:
- `http-ib-settle.test.ts` 'settling an assumed sell-out opens the next cycle'; `http-ib-settle-cycle-end.test.ts` its three tests (the second, 'a press through the day of the sell-out gives the same cycle', also asserts once that the same press without the flag answers `{ status: 409, body: { error: 'ib-cycle-ends', endsOn: A_NEXT, seq: 1, book: [{ date: A_DAY, fills: [{ side: 'sell', kind: 'take-profit', shares: 7, price: '340000' }, { side: 'sell', kind: 'quarter', shares: 3, price: '345000' }] }] } }` and stores nothing); `http-ib-settle-resend.test.ts` its four tests; `http-ib-settle-by-hand.test.ts` 'a sell-out booked by hand opens the next cycle, …' (the second `settleByHand(FRI, …)`); `http-ib-expected-split.test.ts` its two "after a settle" tests; `http-ib-corrections-rules.test.ts` 'a cycle that waits to be settled: refused; once "Filled as assumed" opens the next cycle, accepted' (`s.settle(FRI)`); `ib-day-skip-race.test.ts` 'a press queued behind the plan settles first …' (the queued `settleAsAssumed`); `ib-pending-confirm.test.ts` 'a confirm that ends a waiting cycle opens the next one'.
- `ib-sim-parity.test.ts` (4 tests) pass through `ib-sim-real.ts` with no change of their own.
- `wire-ib-actions-fills-orders.test.ts` (3 tests, see "Telegram" below).

**Telegram.**
- Produces:

```ts
// packages/telegram/src/ib-cycle-end.ts
export interface IbCycleEndView { name: string; ticker: string; seq: number; endsOn: string; book: { date: string; fills: { side: 'buy' | 'sell'; kind: string; shares: number; price: bigint }[] }[] }
/** ib-cycle-ends-head; when book is not empty ib-cycle-ends-books and one ib-cycle-ends-day / -day-none line per day (fills ib-cycle-ends-fill joined by ', ', kind by word('ib-kind'), side ib-side-*, price px); then ib-cycle-ends-ask. Joined by '\n'. */
export function renderIbCycleEnds(v: IbCycleEndView, lang: Lang): string
export interface IbCycleEndBlockedView { name: string; ticker: string; seq: number; days: { date: string; why: 'flagged' | 'wait-close' | 'sale-before-close' }[] }
/** ib-cycle-end-blocked then one ib-cycle-end-why-* line per day. */
export function renderIbCycleEndBlocked(v: IbCycleEndBlockedView, lang: Lang): string
// bot.ts
/** One row: Confirm (`confirmData`: ib:fc:<runId>:<date> or ib:sc:<runId>:<date>) and Cancel (ib:x:<runId>). */
export function buildIbCycleEndKeyboard(runId: number, confirmData: string, labels: { confirm: string; cancel: string }): { inline_keyboard: { text: string; callback_data: string }[][] }
// wire/ib-actions.ts: regexes FILLS_CONFIRM /^ib:fc:(\d+):(\d{4}-\d{2}-\d{2})$/, SPLIT_CONFIRM /^ib:sc:…$/, CANCEL /^ib:x:(\d+)$/
```

Rules: `ib:f:` → `settleAsAssumed` without the flag; `IbCycleEndsError` → one message `renderIbCycleEnds` with `{ reply_markup: buildIbCycleEndKeyboard(runId, 'ib:fc:<runId>:<through>', labels) }` and nothing booked or sent; `IbCycleEndBlockedError` → `renderIbCycleEndBlocked`, no keyboard. `ib:fc:` → the settle with `{ acceptCycleEnd: true }`, then exactly what `onFills` does today (reply `settledText`, `sendChangedOrders` when days were settled); a repeated press finds nothing and answers `ib-settled-nothing`. `ib:s:` and `ib:sc:` the same around `addIbCorrection` (`ib:sc:` replies `ib-split-confirmed` as `ib:s:` does). `ib:x:<runId>` → `ib-cycle-end-cancelled`. The buttons stay under their message.

Texts, English / Korean verbatim from the spec's decision 16 Telegram list and decision 17: `ib-cycle-ends-head`, `ib-cycle-ends-books`, `ib-cycle-ends-day`, `ib-cycle-ends-day-none`, `ib-cycle-ends-fill`, `ib-cycle-ends-ask`, `ib-cycle-end-confirm`, `ib-cycle-end-cancel`, `ib-cycle-end-cancelled`, `ib-cycle-end-blocked`, `ib-cycle-end-why-flagged`, `ib-cycle-end-why-wait-close`, `ib-cycle-end-why-sale-before-close`.

**Changed assertions (Telegram):** `wire-ib-actions-fills-orders.test.ts` 'after a settle that ends a cycle, the new cycle\'s orders are sent …', 'before 04:30 (no reference price stored for the order day) no orders are sent', 'orders that replace the ones sent earlier today say so; …': the press of `ib:f:<run>:<day>` becomes two presses: the first is asserted to send exactly one message, `renderIbCycleEnds(...)` for that run (its `book` as the test's assumed days give it) with the Confirm and Cancel keyboard, and to book nothing; the second, `ib:fc:<run>:<day>`, is followed by every assertion the test had (the `sends` indices move by one).

- [ ] **Step 1: Failing tests.**

```ts
// http-ib-settle-ends.test.ts
test('"Filled as assumed" through the sell-out: 409 whose book is the press\'s own days before M; with the flag the record has endedCycle and the days from M on are left old-cycle', ...)
test('"Filled as assumed" with a flagged day before M: 422 ib-cycle-end-blocked; nothing booked (where today the others were booked)', ...)   // call 20
test('"Edit and book" of the sell-out day with an open assumed day before it: 409 lists that day\'s fills; with the flag both days are booked in one record', ...)
test('a settle that does not end the cycle writes a record with endedCycle false', ...)
// ib-pending-confirm-ends.test.ts
test('a confirm that ends the cycle: 409 and the row waits; with the flag the closing is written with the confirm', ...)
test('"Confirm all" stops before the day that would end the cycle: cycleEnds { date, endsOn, seq, book }, that day\'s and later rows wait and are not counted', ...)
test('"Confirm all" with the flag books that day with ruling B\'s days and goes on; a later day that would end the new cycle stops it again', ...)
test('"Confirm all" with the flag: a blocked day is refused (ib-cycle-end-blocked, no by), cycleEndBlocked is set, the flag still books a later end', ...)   // Review Focus 3
test('a take-profit sell-out confirmed from a screenshot before the close: 422 sale-before-close; the row waits', ...)
```

```ts
// packages/telegram/test/ib-cycle-end.test.ts
test('renderIbCycleEnds: head, the books line and one line per day (a day with nothing filled says so), then the ask; en and ko', ...)
test('renderIbCycleEnds with an empty book has no books line', ...)
test('renderIbCycleEndBlocked: one reason line per day, sale-before-close included', ...)
test('buildIbCycleEndKeyboard: one row, Confirm with its data and Cancel ib:x:<runId>', ...)
// wire-ib-actions-ends.test.ts
test('ib:f: that would end the cycle: the warning with its days and two buttons; nothing booked', ...)
test('ib:fc: books with the flag, answers as a settle and sends the changed orders; a second ib:fc: answers ib-settled-nothing', ...)   // Review Focus 2
test('ib:x: answers ib-cycle-end-cancelled and writes nothing', ...)
test('ib:s: whose answer ends the cycle asks; ib:sc: books the answer and replies ib-split-confirmed', ...)
test('a blocked end (a flagged day) answers the blocked reply with that day and no keyboard, for ib:f: and ib:s:', ...)   // Review Focus 5
```

- [ ] **Step 2:** Run the five new files; expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Apply the changed assertions; `bun test`; expected PASS with exactly the listed changes.
- [ ] **Step 5: Commit.** `git commit -m "feat: the IB settles, a confirm and Confirm all ask before they end a cycle; on Telegram a second press"`.

---

### Task 5: The web asks before a cycle ends: the hook, the dialog, the fill, settle, correction and split callers

**Files:**
- Modify: `apps/web/src/api.call.ts` (`ApiError.body`; `call` passes the parsed body; `ApiErrorCode` gains the five new codes), `apps/web/src/api.ib.ts` (accept options), `apps/web/src/api.ib.types.ts` (re-export the new file)
- Create: `apps/web/src/api.ib.settle.types.ts`, `apps/web/src/components/ib/useCycleEndAccept.tsx`, `apps/web/src/components/ib/IbCycleEndDialog.tsx`, `apps/web/src/components/ib/cycleEndText.ts` (+ colocated tests)
- Modify: `IbFillDialog.tsx` (save and delete), `IbPendingPanel.tsx` ("Filled as assumed"), `IbAssumedDialog.tsx` ("Edit and book"), `IbSplitDialog.tsx`, `IbManualDialog.tsx`, `IbSplitBanner.tsx`, `IbHoldBanner.tsx`, `IbExpectedSplitBanner.tsx`, `IbCorrectionsPanel.tsx`, `apps/web/src/i18n/en.json`, `ko.json`

**Interfaces:**
- Consumes: the server contracts of Tasks 3–4.
- Produces:

```ts
// api.call.ts
export class ApiError extends Error { constructor(readonly status: number, readonly code: ApiErrorCode, readonly body: Record<string, unknown> = {}) }
// ApiErrorCode gains 'ib-cycle-ends' | 'ib-cycle-end-blocked' | 'ib-early-sale-lost' | 'ib-settle-not-latest' | 'ib-settle-has-later' | 'ib-confirm-day-held'
// api.ib.settle.types.ts
export interface IbAccept { acceptCycleEnd?: boolean; acceptEarlyLoss?: boolean }
export interface IbCycleEndBookDto { date: string; fills: { side: IbSide; kind: IbOrderKind; shares: number; price: string }[] }
export interface IbCycleEndDto { endsOn: string; seq: number; book: IbCycleEndBookDto[] }
export interface IbCycleEndBlockedDto { endsOn: string; seq: number; days: { date: string; why: 'flagged' | 'wait-close' | 'sale-before-close'; flag?: string }[] }
export interface IbLastSettleDto { id: number; how: 'assumed' | 'manual' | 'close'; days: string[]; fills: number; at: string; undoable: boolean; blockedBy: 'ended-cycle' | 'later-entry' | null }   // used from Task 12
// api.ib.ts: each flag goes into the body only when true
addFill(id, f, accept?: IbAccept); updateFill(id, fillId, f, accept?: IbAccept); deleteFill(id, fillId, accept?: IbAccept)   // DELETE sends { acceptCycleEnd: true } etc. as its body
addCorrection(id, c, accept?: IbAccept); enterSplit(id, s, accept?: IbAccept)
settleAsAssumed(id, through, accept?: IbAccept); settleByHand(id, date, fills, accept?: IbAccept)
confirmPending(id, row, keepImage?, accept?: IbAccept); confirmAllPending(id, accept?: IbAccept)
// useCycleEndAccept.tsx
export function useCycleEndAccept(): {
  /** Runs call(false); on ApiError 409 'ib-cycle-ends' opens IbCycleEndDialog with its body and, on Accept, resolves call(true); on Cancel resolves null. Any other error rejects. */
  withAccept<T>(call: (acceptCycleEnd: boolean) => Promise<T>): Promise<T | null>
  dialog: ReactNode
}
// IbCycleEndDialog.tsx
export function IbCycleEndDialog(p: { end: IbCycleEndDto; onAccept: () => void; onCancel: () => void; busy?: boolean }): JSX.Element
//   title ib.cycleEnd.title {seq}; body ib.cycleEnd.body {seq} {date: endsOn}; when book is not empty ib.cycleEnd.booksHead and one line per day
//   (ib.cycleEnd.bookDay with fills ib.cycleEnd.fill joined by ', ', kind by rowKindText, price as dollars; ib.cycleEnd.bookDayNone); buttons ib.cycleEnd.accept and cancel
// cycleEndText.ts
/** For an ApiError 'ib-cycle-end-blocked': ibErr.ib-cycle-end-blocked, then one line per day (ib.cycleEnd.why.flagged | waitClose | saleBeforeClose). Null for any other error. */
export function cycleEndBlockedText(err: unknown, t: Translate): string | null
```

Every caller wraps its request in `withAccept` and renders `dialog`; a blocked refusal is shown in the caller's error place through `cycleEndBlockedText` (else `errorText` as today). `IbFillDialog` keeps its accepted flags across retries (`acceptCycleEnd` once accepted is sent again with a later `acceptEarlyLoss`, decision 8; the early-loss step itself is Task 13).

Catalog keys, English / Korean verbatim from the spec: `ib.cycleEnd.title`, `ib.cycleEnd.body`, `ib.cycleEnd.booksHead`, `ib.cycleEnd.bookDay`, `ib.cycleEnd.bookDayNone`, `ib.cycleEnd.fill`, `ib.cycleEnd.accept`, `ib.cycleEnd.why.flagged`, `ib.cycleEnd.why.waitClose`, `ib.cycleEnd.why.saleBeforeClose`, `ibErr.ib-cycle-ends`, `ibErr.ib-cycle-end-blocked`, `ibErr.ib-cycle-closed` (reworded).

**Changed assertions:** none of the web tests ends a cycle through a mock that would now answer 409 (spec, "Web, ruling A"); a test whose literal is the old `ibErr.ib-cycle-closed` English text: the literal follows the new text (the implementer lists any such hit in the commit message; `grep` for "closed cycle" in `apps/web/src` finds the candidates).

- [ ] **Step 1: Failing tests.**

```ts
// api.ib.test.ts (cases)
it('the accept flags go into the body only when true; DELETE /fills sends them as its body', ...)
it('an ApiError keeps the body of a 409 (endsOn, seq, book)', ...)
// useCycleEndAccept.test.tsx
it('a 409 ib-cycle-ends opens the dialog with the days; Accept repeats the same call with acceptCycleEnd true; Cancel resolves null with one call made', ...)
it('any other error rejects without a dialog', ...)
// IbCycleEndDialog.test.tsx
it('lists each day with its fills, "nothing filled" for an empty day, and no list for an empty book', ...)
// cycleEndText.test.ts
it('words a blocked refusal with one line per day', ...)
// one case per caller (IbFillDialog save and delete, IbPendingPanel settle, IbAssumedDialog, IbSplitDialog, IbManualDialog, IbSplitBanner, IbHoldBanner, IbExpectedSplitBanner, IbCorrectionsPanel)
it('<caller>: a 409 ib-cycle-ends shows the dialog and Accept sends the request again with acceptCycleEnd', ...)
it('<caller>: a 422 ib-cycle-end-blocked is worded with its days', ...)   // for the fill dialog and the two settles
```

- [ ] **Step 2:** `bun test apps/web`; expected FAIL on the new cases.
- [ ] **Step 3: Implement.** `wc -l IbFillDialog.tsx IbAssumedDialog.tsx IbPendingPanel.tsx` under 300.
- [ ] **Step 4:** `bun test apps/web`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: the IB web asks before a write ends a cycle"`.

---

### Task 6: The Pending tab under the lock and the cycle end

**Files:**
- Create: `apps/web/src/components/ib/useIbPendingActions.ts` (the split of `IbPendingRows.tsx`: `exclusive`, `decide`, `confirmAll`, `settle` and the notes state)
- Modify: `IbPendingRows.tsx`, `IbPendingRowTable.tsx` (no Confirm on a `cycleClosed` row, its line), `ibPendingRowText.ts` (`leftByConfirmAllWhy`), `IbConfirmAllSummary.tsx`, `api.ib.pending.types.ts` (`cycleClosed`; the result fields), `apps/web/src/testing/ibPending.ts` (`cycleClosed: false`; result fixtures), `en.json`, `ko.json`
- Test: `IbPendingConfirmAll.test.tsx`, `IbPendingRows*.test.tsx` (cases)

**Interfaces:**
- Consumes: Task 5 (`useCycleEndAccept`, `cycleEndBlockedText`, `IbCycleEndDto`), Task 2/4's result shape.
- Produces:

```ts
// api.ib.pending.types.ts
// IbPendingDto gains: cycleClosed: boolean
// IbConfirmAllResult: refused: { id: number; error: string; by?: number }[]; skippedSettledByHand: number; skippedClosedCycle: number;
//   cycleEnds: ({ date: string } & IbCycleEndDto) | null; cycleEndBlocked: { date: string; days: IbCycleEndBlockedDto['days'] } | null; resent: boolean
// ibPendingRowText.ts
export type IbLeftWhy = 'closed-cycle' | 'settled-by-hand' | 'kind' | 'other'
/** Why "Confirm all" leaves a row, the strongest reason first (call 11); null when it books it. */
export function leftByConfirmAllWhy(row: Pick<IbPendingDto, 'label' | 'dupPrice' | 'dateRead' | 'cycleClosed'> & Partial<Pick<IbPendingDto, 'settledByHand' | 'orderKind' | 'order'>>): IbLeftWhy | null
export const leftByConfirmAll = (row: …): boolean   // leftByConfirmAllWhy(row) !== null
```

Rules: a `cycleClosed` row has no Confirm button, keeps Edit and Reject, and says `ib.pendingRows.cycleClosed` under it. Confirm all: a 200 with `cycleEnds` set opens the same `IbCycleEndDialog`; Accept presses again with `{ acceptCycleEnd: true }`. The summary adds `ib.confirmAll.cycleEnds` (with `cycleEnds`), `ib.confirmAll.cycleEndBlocked` (with `cycleEndBlocked`), `ib.confirmAll.leftClosedCycle` (with `skippedClosedCycle > 0`). A single confirm goes through `withAccept`.

Catalog keys verbatim: `ib.pendingRows.cycleClosed`, `ib.confirmAll.cycleEnds`, `ib.confirmAll.cycleEndBlocked`, `ib.confirmAll.leftClosedCycle`.

**Changed assertions:** `testing/ibPending.ts` fixtures and `IbPendingConfirmAll.test.tsx`'s result literals gain `skippedSettledByHand: 0, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null` (type); `api.ib.pending.test.ts:55`'s result literal the same; no text assertion changes.

- [ ] **Step 1: Failing tests.**

```ts
it('a cycleClosed row has Edit and Reject, no Confirm, and the closed-cycle line', ...)
it('a confirm that answers 409 ib-cycle-ends opens the dialog; Accept confirms again with acceptCycleEnd and the same seen', ...)
it('Confirm all answering cycleEnds opens the dialog; Accept presses again with acceptCycleEnd; Cancel leaves the stop line', ...)
it('the summary words cycleEndBlocked and skippedClosedCycle', ...)
it('leftByConfirmAllWhy: closed cycle before every other reason', ...)
```

- [ ] **Step 2:** `bun test apps/web`; expected FAIL on the new cases.
- [ ] **Step 3: Implement**; `IbPendingRows.tsx` under 300 lines after the split.
- [ ] **Step 4:** `bun test apps/web`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: the IB Pending tab leaves rows of an ended cycle and asks before Confirm all ends one"`.

---

### Task 7: Every confirm carries `seen` (decision 13)

**Files:**
- Modify: `apps/server/src/domain/ib/pending.ts` (`parseSeen`: absent → `invalid-body`; `confirmIbPending(run, id, deps, seen: IbSeen, keepImage = false, accept = {})`), `http/routes/ib-pending.ts` (comment), `apps/server/test/ib-pending-confirm-fixture.ts` (`seenOf`), `apps/server/test/ib-http-fixture.ts` or the pending HTTP fixture (`seenBody`)
- Test: the 58 tests below

**Interfaces:**
- Produces:

```ts
// test/ib-pending-confirm-fixture.ts
/** The seen of the row as listed now: what a page would send. */
export async function seenOf(t: { run: IbRunRow; deps: IbPendingDeps }, id: number): Promise<IbSeen>
// the HTTP side: a helper that GETs /pending and builds { label, kind: order?.kind ?? null, marked: dupPrice !== null } for the row
```

**Changed assertions** (measured: 58 tests in 12 files; each call that confirmed without `seen` passes `await seenOf(t, id)` or the HTTP `seen`; intent "confirm what the list shows"; expected values unchanged unless stated): `ib-pending-confirm.test.ts` 11, `ib-pending-keep.test.ts` 11, `http-ib-pending-confirm.test.ts` 9, `ib-pending-confirm-refusals.test.ts` 7, `http-ib-pending-keep.test.ts` 4, `ib-pending-unchecked.test.ts` 4, `http-ib-settle-place.test.ts` 3, `ib-pending-confirm-seen.test.ts` 3, `ib-pending-confirm-booked.test.ts` 2, `ib-pending-confirm-marks.test.ts` 2, `http-ib-pending-place.test.ts` 1, `ib-pending.test.ts` 1. Rewritten, not only given `seen`:
- `ib-pending-confirm-seen.test.ts` 'books the row when it reads as the page showed it, and when no `seen` is given' → '… as the page showed it; without `seen` the route answers 422 invalid-body and books nothing' (the no-seen half moves to the route test below). 'parseSeen > undefined without a seen; the shape is read' → 'parseSeen > invalid-body without a seen; the shape is read': `parseSeen({})` and `parseSeen(null)` throw `DomainError('invalid-body')` (were `undefined`).
- `http-ib-pending-keep.test.ts` "'yes', 1, false, null and a missing body all mean do not keep …": "a missing body" → "a body without keepImage" (`{ seen }`); every expectation unchanged.
- `http-ib-pending-confirm.test.ts` gains 'a confirm without seen answers 422 invalid-body, the row waits and nothing is sent'.

- [ ] **Step 1:** Write the new route case and the `parseSeen` rewrite; run them; expected FAIL.
- [ ] **Step 2: Implement** `parseSeen` and the required parameter; the type check names every domain caller.
- [ ] **Step 3:** Pass `seen` in the 58 tests; `bun test`; expected PASS with only the listed changes.
- [ ] **Step 4: Commit.** `git commit -m "feat: every confirm of a waiting IB fill says what the page showed (seen required)"`.

---

### Task 8: A waiting fill's order kind and days settled by hand (decisions 1 and 12)

**Files:**
- Modify: `apps/server/src/domain/ib/repo-types.ts` (`IbPendingPatch.orderKind`), `db/repos-ib-pending.ts` (`update` writes `order_kind`), `test/ib-pending-fakes.ts`, `domain/ib/pending.ts` (`editIbPending` reads `orderKind`; the confirm books `bookKind`), `domain/ib/booking.ts` (export `ORDER_KINDS`), `domain/ib/pending-list.ts` (view fields), `domain/ib/pending-all.ts` (classification)
- Create: `apps/server/test/ib-pending-kind.test.ts`, `apps/server/test/ib-pending-settled-by-hand.test.ts`
- Test: `http-ib-pending.test.ts`, `ib-pending.test.ts`, `ib-pending-loose.test.ts`

**Interfaces:**
- Consumes: Task 7 (`seen` required, compared now with `bookKind`).
- Produces:

```ts
export const ORDER_KINDS: readonly IbOrderKind[]   // booking.ts, now exported
// IbPendingPatch: Pick<IbPendingRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'orderKind'>
// IbPendingView gains: orderKind: string | null (the saved one); bookKind: string | null (orderKind ?? order?.kind ?? null); settledByHand: boolean (a 'manual' mark on its day)
// PUT /pending/:pid reads body.orderKind: absent or null stores null; one of ORDER_KINDS stores it; anything else 422 invalid-order-kind
```

Rules: the confirm (single and "Confirm all") books `bookKind` (`confirmBody(row, bookKind ?? undefined)`); the place is `judged` only when `bookKind === view.order?.kind`, else `placeOfFill` without `judged`; `seen.kind` is compared with `bookKind`. Labels and marks do not read the saved kind; editing the kind does not make the row `edited` and is not in the review record. "Confirm all" order of reasons (call 11): `cycleClosed` → `skippedClosedCycle`; `settledByHand` → `skippedSettledByHand` (every row of the day, none booked); marked → `skippedDuplicates`; undated → `skippedUndated`; not as expected **or** `orderKind !== null && orderKind !== order?.kind` → `skippedLabel`.

**Changed assertions:**
- `http-ib-pending.test.ts` (keys list and the whole row) and `ib-pending.test.ts` (the whole row): gain `orderKind: null, bookKind: 'main', settledByHand: false` (the row matches the main order).
- `ib-pending-loose.test.ts` 'the same total booked as one line of 24 by "Edit and book" is the same': the "Confirm all" answer `skippedDuplicates: 2` → `skippedSettledByHand: 2, skippedDuplicates: 0` (measured; intent: "Confirm all" books neither row).

- [ ] **Step 1: Failing tests.**

```ts
// ib-pending-kind.test.ts
test('PUT stores and clears a kind; an unknown kind answers 422 invalid-order-kind; the row is not edited', ...)
test('a "not expected" row with a saved kind is booked with it and its day\'s other assumed fills still count', ...)   // #175.1
test('a saved kind beats the matched one; the place is then the typed rule\'s', ...)
test('seen.kind is bookKind: a seen with the matched kind after a kind was saved answers ib-pending-changed', ...)
test('"Confirm all" leaves a row whose saved kind differs from its matched order\'s (skippedLabel); an equal saved kind changes nothing', ...)
// ib-pending-settled-by-hand.test.ts
test('rows of a day settled with "Edit and book" are listed settledByHand and left by "Confirm all" (skippedSettledByHand); a confirm by hand books one', ...)
test('a day with an assumed mark is booked by "Confirm all" as today', ...)
```

- [ ] **Step 2:** Run them; expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `bun test` and the DB suite; expected PASS with only the listed changes.
- [ ] **Step 5: Commit.** `git commit -m "feat: a waiting IB fill can carry the order it answers; Confirm all leaves days settled by hand"`.

---

### Task 9: "Confirm all" names the fill a day failed on, and sends after an abort (decisions 7 and 3)

**Files:**
- Modify: `apps/server/src/domain/ib/booking.ts` (`checkIbFillsLocked`), `domain/ib/pending-all.ts` (`IbConfirmAllAborted`, the naming), `http/routes/ib-pending.ts`
- Create: `apps/server/test/ib-pending-confirm-named.test.ts`, `apps/server/test/http-ib-pending-confirm-abort.test.ts`
- Test: `ib-pending-confirm-day.test.ts`

**Interfaces:**
- Produces:

```ts
// booking.ts: what bookIbFillsLocked checks (parse, landing, checkWrite), with no cycle-end check and no store; the caller holds the lock and has called beginWrite
export function checkIbFillsLocked(run: IbRunRow, read: Awaited<ReturnType<typeof beginWrite>>, fills: { body: unknown; orderPrice: bigint | null; judged?: IbDayPlace | null }[], deps: IbReadDeps): void
// pending-all.ts
export class IbConfirmAllAborted extends Error { constructor(readonly result: IbConfirmAllResult, readonly cause: unknown) }
```

The naming, in `confirmDay` when `bookIbFillsLocked` throws a `DomainError` that is not a cycle-end error (decision 7):

```ts
// 1. own = attempt rows whose confirmBody fails parseIbFill on its own (today = deps.now.today); each named { id, error: its own code }
// 2. own empty: for k = 1..n over attempt in storing order (rankOf, then id): checkIbFillsLocked(prefix of k); the first k that throws
//    names attempt[k-1] with that code
// 3. none refused: every row { id, error: the day's code } (fallback)
// every row not named: { id, error: 'ib-confirm-day-held', by: <id of the first named row> }; listed in storing order
```

`confirmAllIbPending` catches an error that is not a `DomainError` and throws `IbConfirmAllAborted(result so far, cause)`; the route catches it, `await resendAfter(run, rd.now)` when `result.confirmed > 0`, then throws `cause` (500). The route comment that says nothing is sent changes. A `confirmMany` null stays `ib-not-pending` with no `by`.

**Changed assertions** (measured): `ib-pending-confirm-day.test.ts` 'a refusal inside a day leaves the day as it was …' and 'a day that refuses does not stop a later day that passes': `refused: [{ id: sell, error: 'ib-settle-first' }, { id: buy, error: 'ib-settle-first' }]` → `[{ id: sell, error: 'ib-settle-first' }, { id: buy, error: 'ib-confirm-day-held', by: sell }]` (the take-profit sell, stored first, fails alone; intent: the day stays whole).

- [ ] **Step 1: Failing tests.**

```ts
test('a row that fails on its own (fill-date-in-future, invalid-price) is named with its code; the others are held by it', ...)
test('a books failure is named by the shortest refused prefix in storing order', ...)
test('a confirmMany that answers null lists every row ib-not-pending with no by', ...)
// http-ib-pending-confirm-abort.test.ts
test('a repository that throws on the second day: the first day stays booked, the orders are sent once, the answer is 500', ...)
```

- [ ] **Step 2:** Run them; expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `bun test`; expected PASS with only the listed changes.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB Confirm all names the fill a day failed on and sends the orders it changed before an error"`.

---

### Task 10: Vision bounds, the days settled by fills, the refusal code of an un-settling write, and the early sale (decisions 4, 5, 6, 8)

**Files:**
- Modify: `packages/ingest/src/extract.ts` (`validateFill`), `apps/server/src/domain/ib/assumed-views.ts` (`settledByFills`), `domain/ib/view.ts` (`IbRunDetail.settledByFills`), `domain/ib/entry.ts` (`keepSettled`, the remap), `domain/ib/assumed-early.ts` (`earlyLostDates`), `domain/ib/booking.ts` (add, edit, delete throw `IbEarlyLostError`), `http/routes/ib-entries.ts` (the flag of the three fill routes)
- Test: `packages/ingest/test/extract.test.ts` (cases), new `apps/server/test/ib-settled-by-fills.test.ts`, `apps/server/test/ib-write-remap.test.ts`, `apps/server/test/http-ib-early-lost.test.ts`

**Interfaces:**
- Produces:

```ts
// extract.ts: PRICE_RE '^\d{1,9}(\.\d{1,4})?$' for the price; FEE_RE '^\d{1,7}(\.\d{1,4})?$' for the fee; a price of all zeros refused; shares <= MAX_ORDERED_SHARES
// assumed-views.ts
/** The days of the latest cycle that would be assumed days but for their booked fills: sent orders, from the cycle's start and the run's assume_from, on or before today, no mark, at least one booked fill that is not a take-profit fill; [] for another cycle. */
export function settledByFills(parts: IbParts, cycle: IbCycleRow, today: ISODate): { date: ISODate; fillIds: number[] }[]
// entry.ts
/** `then` with a mark ('manual', settleId null) for every day settled in `now` and not in `then`. */
function keepSettled(now: IbParts, then: IbParts): IbParts   // checkWrite remaps to ib-settle-first only when shownPasses(keepSettled(now, then), …)
// assumed-early.ts
/** Dates whose early entry is 'assumed' in assumption(now, cycle).early and 'misfit' in assumption(then, cycle).early; [] (and `then` not judged) when `now` has no assumed early entry. */
export function earlyLostDates(now: IbParts, then: IbParts, cycle: IbCycleRow): ISODate[]
```

Rules: `addIbFill`, `editIbFill`, `deleteIbFill` after the cycle-end check: dates non-empty and `!accept.acceptEarlyLoss` → throw `IbEarlyLostError(dates)` (409 `{ error, dates }`), nothing written. A confirm, a settle and a correction are not covered (followups).

**Changed assertions:** none (measured: the remap changes no existing assertion; no MR or VR test feeds a `validateFill` row with these figures).

- [ ] **Step 1: Failing tests.**

```ts
// extract.test.ts
test('validateFill refuses price "0" and "0.0000", a 10-digit price, shares above 1,000,000,000 and an 8-digit fee; fee "0" and the bounds themselves pass', ...)
test('a screenshot whose only row has a price of 0 extracts no fill (empty)', ...)
// ib-settled-by-fills.test.ts
test('one non-take-profit fill, two fills, a take-profit fill only (none), a marked day (none), another cycle (none)', ...)
// ib-write-remap.test.ts
test('deleting the only typed fill of a day a later booked sell needs answers ib-negative-shares, not ib-settle-first', ...)
test('a write a day assumed now carries still answers ib-settle-first', ...)
// http-ib-early-lost.test.ts
test('a typed sell dated before the early day that makes its sale a misfit: 409 { error: "ib-early-sale-lost", dates: [day] }, nothing written; with acceptEarlyLoss 201', ...)
test('a write dated the early day itself settles it and is not refused', ...)
test('a write that both ends the cycle and loses an early sale answers ib-cycle-ends first, then ib-early-sale-lost, then 201 with both flags', ...)
```

- [ ] **Step 2:** Run them; expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `bun test`; expected PASS with no changed assertion.
- [ ] **Step 5: Commit.** `git commit -m "feat: bounded vision figures, the days settled by fills, the code of an un-settling write and the IB early-sale refusal"`.

---

### Task 11: Undo the last settle (decision 11)

**Files:**
- Create: `apps/server/src/domain/ib/settle-undo.ts`, `apps/server/test/ib-settle-undo.test.ts`, `apps/server/test/http-ib-settle-undo.test.ts`
- Modify: `apps/server/src/domain/ib/view.ts` (`IbRunDetail.lastSettle`), `domain/ib/runs.ts` (`loadIbDetail` reads the record), `http/routes/ib-entries.ts` (`DELETE /runs/:id/settles/:settleId`; `ibFail` 409 list gains `ib-settle-not-latest`, `ib-settle-has-later`), `apps/server/test/ib-settle-repo-cases.ts` (`ended_cycle` written)

**Interfaces:**
- Consumes: Task 1's `ibSettleRepo`, Task 2's `latestEnded`.
- Produces:

```ts
export interface IbLastSettleView { id: number; how: IbSettleHow; days: ISODate[]; fills: number; at: string; undoable: boolean; blockedBy: 'ended-cycle' | 'later-entry' | null }
/** null when the latest cycle has no record. days: the marks carrying its id; fills: row.fillCount; at: ISO of row.at; blockedBy 'ended-cycle' when row.endedCycle, else 'later-entry' when a fill id > fillHighId or a correction id > correctionHighId. */
export function lastSettleView(parts: IbParts, row: IbSettleRow | null): IbLastSettleView | null
/** Under the run lock. Order: no such record of the run → IbNotFoundError; endedCycle, a cycle that is not the latest or latestEnded → ib-cycle-closed; not the newest of its cycle → ib-settle-not-latest; a later fill or correction → ib-settle-has-later; checkBooked on the run without the record's fills and marks (own codes, no remap); then ibSettleRepo.undo; endWrite (logged on failure). */
export function undoIbSettle(run: IbRunRow, settleId: number, deps: IbReadDeps): Promise<{ days: ISODate[]; fills: number }>
// route: 200 { days, fills, resent } (resent from resendAfter); 404 not found; 409 ib-settle-not-latest, ib-settle-has-later; 422 ib-cycle-closed and the books codes
```

- [ ] **Step 1: Failing tests.**

```ts
test('"Filled as assumed" undone: its fills and marks are gone, the days are assumed again, the record is gone, the orders are sent again', ...)
test('"Edit and book" undone the same way', ...)
test('refused ib-settle-not-latest for an older record; ib-settle-has-later after a typed fill, a correction, a confirm; allowed again once that fill is deleted', ...)   // Review Focus 4
test('a settle that ended its cycle: ib-cycle-closed, with the next cycle opened and, for a no-funds end, with none; while its cycle is the latest the detail shows blockedBy ended-cycle', ...)
test('a close record is never undoable', ...)
test('a settle\'s fill edited before the undo: the undo removes it as it stands, and the count is the count now', ...)
test('lastSettle on the detail: null without a record; undoable with blockedBy null; later-entry after a typed fill', ...)
test('DELETE /settles/:id of another run or an unknown id answers 404', ...)
```

- [ ] **Step 2:** Run them; expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `bun test` and the DB suite; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: undo the latest IB settle of a cycle that has not ended"`.

---

### Task 12: The Pending tab: the kind, the badges, the named refusal, days settled by hand, and Undo (web of decisions 1, 7, 9, 11, 12)

**Files:**
- Modify: `apps/web/src/api.ib.ts` (`confirmPending`'s `seen.kind` from `row.bookKind`; `updatePending` sends `orderKind`; `undoSettle`), `api.ib.pending.types.ts` (`orderKind`, `bookKind`, `settledByHand`; `IbPendingInput.orderKind`), `api.ib.types.ts` (`IbRunDetailDto.lastSettle`, `settledByFills`), `testing/ib.ts` (`IB_DETAIL` gains `settledByFills: []`, `lastSettle: null`), `testing/ibPending.ts`, `IbPendingRowDialog.tsx` (the kind field), `IbPendingRowTable.tsx` ("books as" line, the not-placed badge), `ibPendingRowText.ts` (`leftByConfirmAllWhy` reasons), `IbConfirmAllSummary.tsx` (`heldRow`, `leftSettledByHand`), `IbPendingPanel.tsx` (renders `IbSettleUndo`), `en.json`, `ko.json`
- Create: `apps/web/src/components/ib/IbSettleUndo.tsx` (+ test)

**Interfaces:**
- Consumes: Task 5's `IbLastSettleDto`, Tasks 8–11's wire fields.
- Produces:

```ts
undoSettle(id: number, settleId: number): Promise<{ days: string[]; fills: number; resent: boolean }>
export function IbSettleUndo(p: { runId: number; last: IbLastSettleDto; disabled: boolean; onBusyChange: (busy: boolean) => void; onDone: () => void }): JSX.Element
```

Rules: the label cell says `ib.pendingRows.booksAs` with `bookKind` set, else `ib.pendingRows.booksNoKind`, or in the warning tone `ib.pendingRows.booksNoKindSettles` when `warnDayOf(detail.warnDays, date)` is not null; the badge `ib.pendingRows.notPlaced` when `order.outcome === 'not-placed'`; the edit dialog's "Which order" field (`ib.fill.kind`) with first option `ib.pendingRows.kindFromOrder` (row has an order) or `ib.fill.kindNone`; the row lines `ib.pendingRows.settledByHand`, `ib.pendingRows.notInConfirmAllKind`; the summary words a row with `by` as `ib.confirmAll.heldRow` and adds `ib.confirmAll.leftSettledByHand`. Undo: the line `ib.undo.line` (how: `ib.undo.howAssumed` | `howManual` | `howClose`, time by `nyDateTime`), then "Undo" (`undoable`) or `ib.undo.blocked.ended` / `ib.undo.blocked.later`; the dialog `ib.undo.title`, `ib.undo.body`, `ib.undo.confirm`, Cancel; the answer `ib.undo.done` and `ib.assumed.resultResent` when `resent`; a 409 or 422 by its `ibErr` key; then the page reads the run again; the Undo shares the panel's busy guard both ways.

Catalog keys verbatim from the spec: `ib.pendingRows.booksAs`, `booksNoKind`, `booksNoKindSettles`, `kindFromOrder`, `notInConfirmAllKind`, `notPlaced`, `settledByHand`; `ib.confirmAll.heldRow`, `leftSettledByHand`; `ibErr.ib-confirm-day-held`; `ib.undo.line`, `howAssumed`, `howManual`, `howClose`, `button`, `title`, `body`, `confirm`, `done`, `blocked.later`, `blocked.ended`; `ibErr.ib-settle-not-latest`, `ibErr.ib-settle-has-later`.

**Changed assertions:** `api.ib.pending.test.ts`: the four confirm cases' fixtures gain `bookKind` equal to `order?.kind ?? null` (the sent `seen` is unchanged); `IbPendingRowsKeepKept.test.tsx` its one row literal gains the three fields; `IbPendingConfirmAll.test.tsx` the refused literal gains nothing (no `by`); no text assertion changes.

- [ ] **Step 1: Failing tests.**

```ts
it('the edit dialog sends orderKind (null for "From the matched order" / "Not set")', ...)
it('"books as: Quarter sell" with a saved kind; "books with no order kind, which settles …" in the warning tone on a day a typed fill settles', ...)
it('a differs row on a not-placed order shows the badge', ...)
it('the summary words a held row with the row that held it, and the settled-by-hand count', ...)
it('IbSettleUndo: the line and Undo; the dialog; done and resent lines; a 409 ib-settle-has-later worded; busy both ways', ...)
it('IbSettleUndo: blockedBy ended-cycle and later-entry show their reason and no button', ...)
it('confirmPending sends seen.kind from bookKind', ...)
```

- [ ] **Step 2:** `bun test apps/web`; expected FAIL on the new cases.
- [ ] **Step 3: Implement**; every grown file under 300 lines.
- [ ] **Step 4:** `bun test apps/web`; expected PASS with only the listed changes.
- [ ] **Step 5: Commit.** `git commit -m "feat: the IB Pending tab sets a waiting fill's order, explains what Confirm all leaves, and undoes the last settle"`.

---

### Task 13: The fill dialog's warnings and the early-loss step (web of decisions 2, 5, 8)

**Files:**
- Modify: `apps/web/src/components/ib/ibFillWarning.ts` (`fillUnsettleWarning`, `takeProfitOtherWarning`), `IbFillDialog.tsx`, `IbFillsPanel.tsx` (passes `assumedDays` and `settledByFills`), `en.json`, `ko.json`
- Create: `apps/web/src/components/ib/IbEarlyLossStep.tsx` (+ test)

**Interfaces:**
- Produces:

```ts
/** Decision 5: the stored fill's day is in settledByFills with fillIds equal to [fill.id] and the edit removes it from that day (a delete, a new date, the kind changed to take-profit). */
export function fillUnsettleWarning(t: Translate, settled: readonly { date: string; fillIds: number[] }[], fill: Pick<IbFillDto, 'id' | 'filledOn' | 'orderKind'>, chosen: { filledOn: string; orderKind: string } | 'delete'): string | null
/** Decision 2, the four conditions; the order named among several by fillPrice or price equal to the typed price, else the first sent; worded by orderLineText. */
export function takeProfitOtherWarning(t: Translate, days: readonly IbAssumedDayDto[], chosen: { side: string; orderKind: string; filledOn: string; shares: number; price: string }): string | null
export function IbEarlyLossStep(p: { dates: string[]; deleting: boolean; busy: boolean; onAccept: () => void; onCancel: () => void }): JSX.Element
```

Rules: the form shows both warnings in the existing warning box beside the settle warning; the delete step shows `ib.fill.unsettles` under `ib.fill.deleteWarning`; on 409 `ib-early-sale-lost` the dialog shows `IbEarlyLossStep` (`ib.fill.earlyLost` with `{dates}`, "Save anyway" `ib.fill.saveAnyway` or "Delete anyway" `ib.fill.deleteAnyway`), whose accept sends the same request with `acceptEarlyLoss: true` and every flag accepted before. Keys verbatim: `ib.fill.takeProfitOther`, `ib.fill.unsettles`, `ib.fill.earlyLost`, `ib.fill.saveAnyway`, `ib.fill.deleteAnyway`, `ibErr.ib-early-sale-lost`.

- [ ] **Step 1: Failing tests.**

```ts
it('takeProfitOther: shown for a typed take-profit matching the filled quarter sell; not when the take-profit row filled for those shares; not on a flagged day; the order named by price among two', ...)
it('unsettles: a delete, a new date and a kind changed to take-profit of the only fill of a settled-by-fills day warn; a second fill of the day does not', ...)
it('a 409 ib-early-sale-lost shows the step with the dates; Save anyway sends acceptEarlyLoss; Cancel saves nothing', ...)
it('a cycle end accepted first, then an early loss: the second retry carries both flags', ...)
```

- [ ] **Step 2:** `bun test apps/web`; expected FAIL on the new cases.
- [ ] **Step 3: Implement**; `IbFillDialog.tsx` under 300 lines.
- [ ] **Step 4:** `bun test apps/web`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: the IB fill dialog warns of a take-profit for another order, a day left unsettled and a lost early sale"`.

---

### Task 14: The smoke

**Files:**
- Modify: `scripts/e2e-ib-kit.ts` (`k.book` takes an optional `{ acceptCycleEnd: true }` put in the body), `scripts/e2e-ib-end.ts`, `scripts/e2e-ib-assumed-days.ts`, `scripts/e2e-ib-assumed-end.ts`, `scripts/e2e-ib-reverse-more.ts` (`carryOver` → `lockedCycle`), `scripts/e2e-ib-reverse.ts` (the call), `scripts/e2e-ib-capture.ts`, `scripts/e2e-ib-capture-more.ts`, `scripts/e2e-ib-capture-total.ts`, `scripts/e2e-ib-candles-more.ts`, `scripts/e2e-ib-stories.ts`
- Create: `scripts/e2e-ib-fills.ts`

**Interfaces:**
- Consumes: `makeIbKit`, `morning` (`e2e-ib-assumed-kit.ts`), `closeOthers` (`e2e-split-calendar-ib.ts`), the price step's last day (`e2e-ib-price.ts`: export its `P`).
- Produces: `checkIbFills(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void>`, called last by `checkIbStories`.

**Changed assertions** (measured in the prototype):
- `e2e-ib-end.ts` day 10: the typed sell-out first answers 409 `ib-cycle-ends` with `book: []` (every earlier day settled), then `k.book(…, { acceptCycleEnd: true })` 201; the rest of the day unchanged.
- `e2e-ib-assumed-end.ts` step 9: the button press answers the warning (one message, `renderIbCycleEnds` with days 8 and 9 and their fills, the Confirm/Cancel keyboard; no fill booked, no cycle), then `ib:fc:` books both days and opens cycle 2 (the step's message counts and `bot.sends` indices move by one); step 12: `POST /assumed { through: A(12) }` answers 409 with `book` listing day 12, then 200 with the flag.
- `e2e-ib-assumed-days.ts` step 6: the take-profit typed at `A(4)` 10:00 answers 422 `{ error: 'ib-cycle-end-blocked', days: [{ date: A(4), why: 'sale-before-close' }] }` and writes nothing; the same fill is typed after `evening(k, A(4))` (clock `A(4)` 17:30) → 201 and no mark; every later assertion of steps 6 and 7 unchanged.
- `e2e-ib-reverse-more.ts` `carryOver` (its 6 assertions) → `lockedCycle`: the sale of every share dated day 3 answers 409 `ib-cycle-ends` and writes nothing, then 201 with the flag and cycle 2 opens; a save of 180 with `reverseFrom: 'next'` writes (cycle 2, day 5, 180); `DELETE` and `PUT` of the sale answer 422 `ib-cycle-closed`; the change is taken back in cycle 2 (204).
- Confirms without `seen` get it (`e2e-ib-capture.ts` 2, `e2e-ib-capture-more.ts` 2, `e2e-ib-candles-more.ts` 1; the repeat confirm of `e2e-ib-capture.ts` sends `seen` and still answers 409 `ib-not-pending`).
- The exact "Confirm all" bodies (`e2e-ib-capture.ts:130`, `e2e-ib-capture-more.ts:59`, `:116`, `:234`, `e2e-ib-capture-total.ts:55`) gain `skippedSettledByHand: 0, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null` before `resent`; `:116` also: the main row `{ id: mainRow.id, error: 'ib-confirm-day-held', by: sellRow.id }`.

New step `e2e-ib-fills.ts` (ticker IBFV, 20 splits, pool 2000.00, cost 0, on the trading days after the price step's last, `closeOthers(k)` first; days the story books nothing for are settled with `k.settle`). Each line is an `ok`:
1. A "Filled as assumed" is undone: `lastSettle` undoable, `DELETE /settles/:id` 200 `{ days, fills, resent }`, the fills and marks gone, `pendingCount` back; a second undo 404.
2. After a new settle and a typed fill, its undo answers 409 `ib-settle-has-later`.
3. A day settled with "Edit and book" leaves its screenshot row to "Confirm all" (`skippedSettledByHand` 1); a confirm by hand books it.
4. A saved order kind on a "not expected" row is booked with it and the day's other assumed fills still count.
5. A confirm without `seen` answers 422 `invalid-body`.
6. Ruling B: a typed sell-out of every share dated after two open assumed days answers 409 with those days and their fills in `book`; the same request with `acceptCycleEnd` books the sell-out and both days (fills `assumed`, days marked) and the next order day's job opens cycle 2 on those books.
7. A sell-out with an earlier flagged day answers 422 `ib-cycle-end-blocked` until that day is booked with "Edit and book".

- [ ] **Step 1:** Apply the rewritten assertions; run the smoke; expected `e2e OK` (count N₁ = 1346 + the added lines of the rewrites).
- [ ] **Step 2:** Add the new step; run the smoke; expected `e2e OK — N assertions passed`. Record N and the counts before and after for Task 15's followups.
- [ ] **Step 3: Commit.** `bun run typecheck && bun test`; `git commit -m "test: the IB smoke under the locked cycles, the cycle-end question and the G5 fills"`.

---

### Task 15: The demo seed

**Files:**
- Modify: `scripts/demo-seed-runs.ts` (run C's `look` text names the warning: "press \"Filled as assumed\" -> a warning that it ends cycle 1, Accept -> cycle 2 opens")
- Create: `docs/superpowers/followups/2026-12-04-ib-fills-vs-assumed-followups.md` (section "Smoke" with Task 14's counts; the rest in Task 16)

- [ ] **Step 1:** `docker exec st-mariadb-test mariadb -uroot -ptest -N -e "SHOW DATABASES LIKE 'st_demo_ib_g5'"`; expected empty (otherwise stop and ask).
- [ ] **Step 2:** `bun run --cwd apps/web build`, then `bun scripts/demo-seed.ts st_demo_ib_g5 --at 2026-11-30T10:00:00-05:00`; expected every check passes (prototype: 195 of 195). A failing check: stop and ask.
- [ ] **Step 3:** `docker exec st-mariadb-test mariadb -uroot -ptest -e 'DROP DATABASE IF EXISTS st_demo_ib_g5'`; expected `SHOW DATABASES LIKE 'st_demo_ib_g5'` empty. No other database is touched.
- [ ] **Step 4: Commit.** `git commit -m "chore: the IB demo seed under the cycle-end question"`.

---

### Task 16: AGENTS.md, the followups file and the PR's closing list

**Files:**
- Modify: `AGENTS.md`, `docs/superpowers/followups/2026-12-04-ib-fills-vs-assumed-followups.md`

- [ ] **Step 1: AGENTS.md**, as the spec's "Also part of the work" lists: the overview sentences (Undo of the last settle; a waiting fill's order kind, `seen` required, "Confirm all" and days settled by hand; ended cycles are locked and every write that ends a cycle asks first, on Telegram by a second press, and books the open assumed days); the Conventions bullets "Two ways settle an assumed day" (the record, the Undo, a settle that ends the cycle books every open day before the end, the `close` record), "The booked entries of an IB run always pass the books check" (the remap, `landing` as the lock), "No IB cycle opens on an assumption" (no reopen; an accepted end books the open days before the end morning or is refused while one cannot be booked; an assumed sell-out no write caused still waits), the reverse-threshold bullet (the reopened-cycle carry-over and its known limit go), "The routes under `/api/ib/runs/:id/pending`" (`seen` required, `orderKind`), "A confirm", "\"Confirm all\"" (the named failing row, `skippedSettledByHand`, `skippedClosedCycle`, `cycleEnds`, `cycleEndBlocked`, the send after an error), "IB screenshot intake" (the vision bounds), the Telegram buttons bullet (`ib:fc:`, `ib:sc:`, `ib:x:`), the fill-dialog warnings in the web bullets; the migrations list (`0038_ib_settles.sql`, its prepended `UPDATE`, pinned whole in `migration-sql-ib-settles.test.ts`); the repo map (new: `domain/ib/settle-undo.ts`, `write-errors.ts`, `repo-types-settle.ts`, `db/repos-ib-settle.ts`, `components/ib/{IbSettleUndo,IbCycleEndDialog,IbEarlyLossStep}.tsx`, `useCycleEndAccept.tsx`, `useIbPendingActions.ts`, `cycleEndText.ts`, `api.ib.settle.types.ts`, `packages/telegram/src/ib-cycle-end.ts`, `scripts/e2e-ib-fills.ts`, the new tests; gone: `ib-reverse-carry.test.ts`); the smoke lines of `e2e-ib-end.ts`, `e2e-ib-assumed-days.ts`, `e2e-ib-assumed-end.ts`, `e2e-ib-reverse*.ts` (`lockedCycle`), `e2e-ib-capture*.ts` and the new step.
- [ ] **Step 2: The followups file**: deploy notes (migration `0038` and its `UPDATE`, none expected; earlier settles cannot be undone; an old browser tab confirms without `seen` and ends a cycle only to get the 409 until reloaded; cycles ended before the deploy are locked from the deploy on); where the build departs from the design (the ten points of "Where the spec cannot be built as written" above); known limits (the #200.25 warning on assumed days only; the early-loss check on the fill routes only; dropped vision rows are not counted; a fill forgotten before a cycle ended cannot be booked into it; a cycle end is refused while a day before it is flagged or waits for its close, so a "Filled as assumed" press books nothing then; an end on an unanswered split is no end until the split is answered; an `old-cycle` day inside a cycle blocks that cycle's end until booked by hand); what is left open; the measured blast radius of this plan and the smoke's counts (Task 14).
- [ ] **Step 3: The PR's closing list** (for the body): closes #175, #166, #176, #163 and #138; #174 stays open with 174.1–174.5 (G12); #200 stays open without items 9 and 25; #181 stays open with 181.2, 181.3 and 181.4.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "docs: AGENTS.md and the followups of typed and confirmed IB fills against assumed days"`.

---

## Self-review

- **Spec coverage:** decision 1 (Tasks 1, 8, 12), 2 (13), 3 (9), 4 (10), 5 (10, 13), 6 (10), 7 (9, 12), 8 (10, 13), 9 (12), 10 (1), 11 (1, 11, 12), 12 (8, 12), 13 (7), 14 (2, 6), 15 (3, 4, 5, 6), 16 (3, 4), 17 (3, 4, 14); the texts (4, 5, 6, 12, 13); the smoke, the seed, AGENTS.md, the followups and the closing list (14–16).
- **Type consistency:** `IbClosing`, `IbSettleRecord`, `IbSettleRow`, `IbWriteAccept`/`readAccept`, `endsCycleAfter(then, cycle, horizon, saleDay)`, `horizonOf`, `bookDays`, `closingOf`, `latestEnded`, `landing(parts, date, belongs, ended)`, `IbConfirmAllResult`'s fields and order, `IbCycleEndDto`, `IbLastSettleDto`, `useCycleEndAccept().withAccept` are named the same in every task that uses them.
- **Proportion:** bodies appear only for `endsCycleAfter` and the naming of a failing row; every other step is a signature, a rule and the test names with the spec's values.
