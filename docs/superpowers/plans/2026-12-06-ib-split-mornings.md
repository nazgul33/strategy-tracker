# Split mornings in the 04:30 job (G4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The 04:30 job keeps trying until one hour before the close for every active IB run whose orders have not gone out, starts trying when the server comes up, sends at once whenever the split a run waited on is answered (a record, a dismissal, an entry gone), and holds a day whose orders never go out.

**Architecture:** A new `apps/server/src/domain/ib/session-close.ts` gives the day's close, the cutoff and the kind of a clock slot. The day hold is an `ib_holds` row of reason `no-data` dated the day: `loadIbParts` leaves it out of its own order day, any `morning` or `resend` row deletes it (`liftDayHold`, `removeDayHold`). The passes become `early`, `retry` and `final` (`runIbMorning(deps, { kind })`, `runIbSlot` for the slots from 07:00); the skip, the "served" rule and the final message move to `apps/server/src/pipeline/ib-day-skip.ts`. The after-split send loop becomes `sendWaitingOrders` (`apps/server/src/wire/ib-waiting-send.ts`), called by the recorder chain, the calendar read and the dismissal route. Then the recorder's lone split, the Settings board's `run` state, the start-up pass, the smoke, the demo seed and the design record.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, grammY, croner, React (web), `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-06-ib-split-mornings-design.md` (head 75a7239; the owner's decisions D1 to D4 and the controller's calls are binding; this plan never reopens them).

## How the blast radius was measured

Baseline on this branch (`main` 59ec1d4 plus the spec only), measured first in a throw-away worktree: `bun run typecheck` clean; `bun test` **8060 pass / 414 skip / 0 fail** (8474 tests, 815 files); DB suite **8423 pass / 0 fail**; smoke **`e2e OK — 1450 assertions passed`**; demo seed **195 checks passed** (`st_demo_ib_g4`, checked absent first, dropped after; `bun run --cwd apps/web build` before).

A throw-away prototype (`git worktree add -b ib-g4-proto /tmp/opencode/ib-g4-proto` from 75a7239; removed with `git worktree remove --force` and its branch deleted, nothing committed) applied at once and minimally: `session-close.ts`; the pass kinds, served runs and `idle`, the slot crons; the skip at the first block with the plan's reason, the day hold for five reasons, the retry guard writing the skip, `failed` for a later pass; the hold left out of its own order day (`loadIbParts`), `removeDayHold` (real and fake), the lift in `planRun` and `logPlan`, `checkLog`'s rule; the final message; the run-error message once a day; the new and changed Telegram and web texts; the wider waiting set and the close guard of the after-split send; the calendar read and the dismissal route calling it; the gone message's `calendar-gone-sent`; the recorder's lone split; the board's `run` state. **No migration was needed.** `{ last: true }` was renamed `{ kind: 'retry' }` and `{ last: false }` `{ kind: 'early' }` (see "Cannot be built" 1).

| Run | Result under the prototype |
| --- | --- |
| typecheck | clean after the mechanical changes below |
| `bun test` | 7997 pass / 414 skip / 63 fail; one is a prototype artifact (the docs checker: stale `Code:` symbols) |
| DB suite | 8360 pass / 63 fail: the same failures, **no DB-only failure** |
| smoke | first failure `e2e-ib-assumed-end.ts` day 10; after the smoke edits listed in Task 3, **`e2e OK — 1452 assertions passed`** (two assertions added by the edits) |
| demo seed (`st_demo_ib_g4proto`, dropped after) | one failing check (`scripts/demo-seed-runs.ts`, story C, 04:30 counts); after the two edits listed in Task 3, **195 checks passed** |

The failing existing tests by cause (bun stops a test at its first failing `expect`; the line is that one; each test is listed again in its task with old → new and intent; the implementer updates the rest of each listed test to the same intent and lists every changed line in the commit body):

| Cause (task) | Tests |
| --- | --- |
| Texts (Task 2) | 11: `packages/telegram/test/ib-skipped.test.ts` :20, :28, :37; `packages/telegram/test/ib-split-texts.test.ts` :43, :52; `packages/telegram/test/ib-waiting-after-candles.test.ts` :26; `packages/telegram/test/ib-assumed-days.test.ts` :202, :219, :230 (the `SKIP` constant :199); `packages/telegram/test/ib-assumed-chunks.test.ts` :61; `packages/telegram/test/ib-assumed-cap.test.ts` :75. Plus three server constants that the pass tests compare: `apps/server/test/ib-day-retry.test.ts` :9 `UNSETTLED`, `apps/server/test/ib-day-assumed-split.test.ts` :184 `SKIPPED`, `apps/server/test/ib-day-expected-split.test.ts` :6 `TEXT` |
| Pass kinds, served runs, the first-block skip and its hold, the retry guard (Task 3) | 39 in 13 files: `apps/server/test/ib-day.test.ts` :52, :167, :174, :214; `apps/server/test/ib-day-retry.test.ts` :21, :64, :107, :132, :161, :183, :209, :239, :264; `apps/server/test/ib-day-assumed-fills.test.ts` :209; `apps/server/test/ib-day-assumed-split.test.ts` :208, :227, :243, :274; `apps/server/test/ib-day-expected-split-gate.test.ts` :77, :97, :114; `apps/server/test/ib-day-expected-split.test.ts` :17, :39, :73, :89; `apps/server/test/ib-day-reference-candle.test.ts` :19, :78; `apps/server/test/ib-day-skip-race.test.ts` :34; `apps/server/test/ib-day-split-blocks.test.ts` :44 (two tests); `apps/server/test/ib-day-split.test.ts` :33, :106, :140; `apps/server/test/ib-premarket-pass-step-only.test.ts` :38, :50; `apps/server/test/ib-premarket-pass.test.ts` :35, :92, :105; `apps/server/test/pipeline-jobs.test.ts` :26 |
| The wider waiting set (Task 5) | 1: `apps/server/test/ib-after-split.test.ts` :80 |
| The gone message (Task 6) | 4: `apps/server/test/split-calendar-notice-gone.test.ts` :23, :31; `packages/telegram/test/i18n-split-calendar.test.ts` :18, :71 |
| The banner text (Task 7) | 2: `apps/web/src/components/ib/IbExpectedSplitBanner.test.tsx` :97, :110 (the `TEXT` constant :41) |
| The lone split (Task 8) | 5: `apps/server/test/split-recorder-quiet.test.ts` :68; `apps/server/test/split-recorder-announce.test.ts` :27, :118; `apps/server/test/bars-splits.test.ts` :128, :160 |
| Mechanical, no expectation changes (Task 3) | `{ last: true }` → `{ kind: 'retry' }` and `{ last: false }` → `{ kind: 'early' }` in 26 test files and `scripts/e2e-ib-split-amend.ts`; `{ last }` → `{ kind: last ? 'retry' : 'early' }` in `apps/server/test/ib-day-assumed-fills.test.ts`, `apps/server/test/ib-day-retry.test.ts`, `apps/server/test/ib-day.test.ts`, `apps/server/test/ib-premarket-fixture.ts`, `scripts/e2e-ib-kit.ts`, `scripts/e2e-ib-candles-kit.ts`, `scripts/e2e-ib-split-morning.ts`; `IbMorningResult` narrowing `=== 'closed'` → `typeof x === 'string'` in `apps/server/test/ib-expected-split-fixture.ts` :36 and `apps/server/test/ib-sim-real.ts` :52 |
| Mechanical (Tasks 8, 9) | `ctxOf` in `apps/server/test/recorded-ctx.ts` gains `alone: false`; `apps/server/test/split-decisions-fixture.ts` gains two empty IB fakes |

The smoke and the demo seed (all in Task 3, the task that changes what they drive):

| Script | Assertions |
| --- | --- |
| `scripts/e2e-ib-assumed-end.ts` | 4 changed, 2 added (day 10's first pass and 07:00 pass, the later pass `idle`; day 13's first pass) |
| `scripts/e2e-split-calendar-ib.ts` | 5 changed, 2 strengthened (IBSX steps 3, 4 and 6; IBSY's split morning and its "Resend") |
| `scripts/demo-seed-runs.ts` (story C) | 2 checks changed |

## Where the spec cannot be built as written, and how this plan resolves it

1. **"Rename `{ last }` to `{ kind }` throughout."** The old `last: true` is the 07:00 pass, which is a `retry` pass now; mapping it to `final` would add the final message to every such test. **Resolution:** `last: true` → `kind: 'retry'`, `last: false` → `kind: 'early'`; the kits keep their boolean parameter (`job(day, last = false)`, `pass(hhmm, last = false)`) and map it the same way.
2. **"The tickers of the active IB runs whose entries this read turned gone."** `applyAnswer` answers nothing. **Resolution:** `runSplitCalendar` reads the rows of the active IB tickers (`listForTickers(tickers, from)`) before and after `applyAnswer`; an entry turned gone is `isGone` after and not before. No repository change.
3. **`over` is an `IbMorningResult`, but `runIbMorning(deps, { kind })` is told its kind.** **Resolution:** a new `runIbSlot(deps)` (in `apps/server/src/pipeline/ib-startup.ts`) answers `closed` on a closed day, works out `passKindAt(deps.today(), nyNowOf(deps).time)`, answers `over` without registering a pass, else `runIbMorning(deps, { kind })`. Both slot crons call it.
4. **"With every run served it answers `idle`" and a pass with no run at all.** **Resolution:** a `retry` or `final` pass with no active or paused run left to serve (none listed included) answers `idle` (measured: `apps/server/test/ib-day.test.ts` :174, :214 change).
5. **"Later passes … count it `failed`" for `no-funds`.** A `no-funds` run is served, so `retry` and `final` passes never reach it; an `early` pass still lists it. **Resolution:** a skipped row that exists already answers `failed`, except for the reason `no-funds`, which answers `nothing` (as today).
6. **"Unblocked and nothing sent today: `replan`" and `unsettled`.** Today an `unsettled` plan unblocked under the skip's lock answers nothing. The spec's rule has no exception. **Resolution:** every reason replans (measured: `apps/server/test/ib-day-skip-race.test.ts` :34 changes: the pass sends the next cycle's orders the press opened and did not send).
7. **"An in-memory set in `ib-morning-state.ts`" for the run-error message.** A module-level set outlives a test and would swallow the message of another test with the same run id and day. **Resolution:** the set is kept per repositories object (`WeakMap<object, Set<string>>` keyed by `deps.repos`); production has one. Same behaviour; a restart sends it once more, as the spec says.
8. **"Where the [order-day] rule sits is the plan's call."** **Resolution:** `loadIbParts(run, repos, assumeBefore)` leaves out every hold for which `isDayHoldOf(h, assumeBefore)`; every caller passes its order day. `checkLog` has its own rule for a `skipped` row (it reads parts loaded for the order day of now).
9. **`calendar-gone-orders` "goes" while the gone message must still be correct between tasks.** **Resolution:** Task 2 adds `calendar-gone-sent`; Task 6 removes `calendar-gone-orders` with its last user.
10. **Smoke: "IBSY: after the owner's split, a `retry` pass (or "Resend", as now) sends."** **Resolution:** "Resend", as now (its assertions stay), plus the hold gone after it.

## Builder's calls

- **Files.** New: `apps/server/src/domain/ib/session-close.ts`, `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`, `waitingNotice`, `DAY_HOLD_REASONS`, `servedToday`, `unsentAtFinal`, `IbOutcome`), `apps/server/src/pipeline/ib-startup.ts` (`runIbSlot`, `runIbStartupPass`, `ibMorningLine`, `calendarBehind`), `apps/server/src/wire/ib-waiting-send.ts` (`sendWaitingOrders`, `IbWaitingSendDeps`), `docs/agentic_dev/strategies/ib/telegram-days.md`. `apps/server/src/pipeline/ib-day.ts` re-exports `waitingNotice` and `IbPassKind`.
- `IbPassKind` lives in `apps/server/src/domain/ib/session-close.ts` (the domain names the kinds `passKindAt` answers) and is re-exported by `apps/server/src/pipeline/ib-day.ts`.
- `Pass.final` becomes `Pass.late` (a `retry` or `final` pass: the `missing` trigger counts), so it is not read as the `final` kind.
- The appended Telegram lines are joined to the head with one space (one paragraph, as `goneText` appends today).
- `renderIbSkipped` and `renderIbWaiting` take an optional `until`; without it they render the head alone (their many direct test calls stay valid).
- `RecordedContext.alone: boolean` is required (every record sets it); `ctxOf` sets `false`.
- `BoardRepos.ibRunRepo` and `BoardRepos.ibCorrectionRepo` are required.
- The run-error and list-error messages: `noticeOnce(repos: object, key: string): boolean` in `apps/server/src/pipeline/ib-morning-state.ts`.
- The kits' calendar step gains a time: `calendar(day, splitCalendar, hhmm = '04:15')` in `scripts/e2e-ib-kit.ts`.
- Agent docs: the skipped-day, unsent and job-error messages move from `docs/agentic_dev/strategies/ib/telegram.md` (25,078 bytes) to a new `docs/agentic_dev/strategies/ib/telegram-days.md`, with a row in `docs/agentic_dev/strategies/ib/README.md` (8,034 bytes; the row below keeps it under 8,192).

## Global Constraints

- "No source file over ~300 lines: `apps/server/src/pipeline/ib-day.ts` is at 287, so the skip step and the 15:00 step move to a new `apps/server/src/pipeline/ib-day-skip.ts` and the start-up pass to a new `apps/server/src/pipeline/ib-startup.ts`; the shared sender leaves `apps/server/src/wire/ib-after-split.ts` (192) for a new `apps/server/src/wire/ib-waiting-send.ts`." `wc -l` every file you grow, tests included; new tests go in sibling files.
- "No migration: the day hold is an `ib_holds` row of the existing reason `no-data`. `IB_ENGINE_VERSION` does not change." If a task seems to need a migration: stop and ask.
- "Every send keeps its run lock rules: the plan is read and logged under the run lock, the message is sent after it is released; nothing that holds a run lock asks the provider."
- `orderDay()` and `IB_SESSION_END` (16:00) do not change. Only the retry passes and `sendWaitingOrders` stop at the real close (`sessionCloseOf`).
- Schedules in `America/New_York`; times compared as `'HH:MM'` strings from `nyNowOf`.
- `packages/*` never import `apps/*`. Money in bigint myriadths. Every user-facing string in English and Korean, copied verbatim from the spec's "Texts (en / ko)" table; log lines English only. No Chinese or Russian characters anywhere.
- No test is skipped, loosened or weakened. Every changed assertion is listed by its task (file, test, old → new, intent). A test is replaced only where the spec removes its subject (named with its replacement). An existing assertion that fails and is not listed in your task: stop and ask.
- Every task ends with `export PATH=$HOME/.bun/bin:$PATH; bun run typecheck` clean and `bun test` passing (it runs the agent docs checker `scripts/agentic-docs.test.ts`). Tasks 1 (repository) and 3 (passes) also run `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. Tasks 3, 5, 6, 7, 8 and 12 also run the smoke `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` from the repo root. A task that changes a shared type or contract fixes every caller and test in the same task.
- **The smoke never goes red at a commit:** Task 3 is the first and only task whose rules change what the smoke asserts; it edits the listed smoke assertions in the same commit (green: `e2e OK — 1452 assertions passed`). Tasks 5 to 8 must leave the count at 1452 (a failure there is a stop-and-ask). Task 12 adds the new stories.
- Agent docs (AGENTS.md "Agent docs" rules): a behaviour change updates its topic file in the same commit; a new, renamed or removed symbol or file named in a `Code:` line is updated with it; every path repo-root relative in backticks; topic files ≤ 25,600 bytes, indexes ≤ 8,192 (`wc -c` after each edit); facts once, linked elsewhere.
- Commit style `feat|fix|docs|test|refactor|chore:`.

## Review Focus

1. **A slot that fires late, or a clock read a few seconds after the slot.** Expected: `passKindAt` floors the time to the half hour: `14:59` is `retry`, `15:00` and `15:07` are `final`, `15:30` is `over`; on a 13:00-close day `12:29` is `final`'s slot (`12:00`) and `12:30` is `over`. Test in Task 1.
2. **The start-up pass and a cron pass at the same moment.** Expected: one skipped row, one message, one hold (both passes check under the run lock). Test in Task 10 (two `runIbMorning` calls started together on a blocked run).
3. **A run resumed (paused → active) at 11:10.** Expected: the 11:30 `retry` pass sends its orders as a `morning` row; a `paused` row written earlier that day does not keep it served. Test in Task 3.
4. **A `no-data` hold of an earlier day (written before the deploy, never lifted) and a send today.** Expected: only today's day hold is deleted; the earlier one stays and still holds its day. Test in Task 1 (fake and DB).
5. **A dismissal while the run is still blocked by a second calendar entry, or for a paused run.** Expected: nothing sent, `{ ok: true }`, the skipped row and the hold stay. Test in Task 7.

---

### Task 1: The day's close, the pass kinds, and the day hold left out of its own order day (decision 1's clock; decision 2's hold rule and lift; the log check)

**Files:**
- Create: `apps/server/src/domain/ib/session-close.ts`, `apps/server/test/session-close.test.ts`, `apps/server/test/ib-day-hold.test.ts`, `apps/server/test/db-ib-day-hold.test.ts`
- Modify: `apps/server/src/domain/ib/repo-types.ts` (`IbHoldRepo.removeDayHold`), `apps/server/src/db/repos-ib.ts` (`ibHoldRepo.removeDayHold`), `apps/server/test/ib-fakes.ts` (the fake's `removeDayHold`), `apps/server/src/domain/ib/load.ts` (`isDayHoldOf`; `loadIbParts` filters `holds`), `apps/server/src/domain/ib/resend.ts` (`liftDayHold`; `logPlan` calls it after a `resend` row), `apps/server/src/pipeline/ib-day.ts` (`planRun`: `liftDayHold` after the `morning` row, inside the lock), `apps/server/src/domain/ib/log-check.ts` (`checkLog`)
- Docs: `docs/agentic_dev/strategies/ib/states-more.md` ("## Hold": the `no-data` row is "the day hold", left out of the replay of its own order day, deleted by a sent row of its day; `Code:` adds `isDayHoldOf`, `removeDayHold`), `docs/agentic_dev/strategies/ib/day-log.md` ("## Row kinds and `SENT_KINDS`": a sent row deletes the day hold of its day (`liftDayHold`); "## The log check": a `skipped` row is replayed without the day hold of its own day), `docs/agentic_dev/strategies/ib/morning.md` ("## The order day and the New York clock": `sessionCloseOf`, `retryUntilOf`, `passKindAt` and that `orderDay` is unchanged; `Code:` gains `apps/server/src/domain/ib/session-close.ts (sessionCloseOf, retryUntilOf, passKindAt)`)

**Interfaces:**
- Produces:

```ts
// apps/server/src/domain/ib/session-close.ts
export type IbPassKind = 'early' | 'retry' | 'final'
/** 'HH:MM' New York: dayInfo(day).earlyCloseET when set, else '16:00'. */
export function sessionCloseOf(day: ISODate): string
/** One hour before sessionCloseOf(day): '15:00', or '12:00' before a 13:00 close. */
export function retryUntilOf(day: ISODate): string
/** The kind of a slot from 07:00: slot = time floored to the half hour; last = min(retryUntilOf(day) floored to the half hour, '15:00');
 *  slot > last → 'over'; slot === last → 'final'; else 'retry'. */
export function passKindAt(day: ISODate, time: string): 'retry' | 'final' | 'over'
// apps/server/src/domain/ib/repo-types.ts, IbHoldRepo
/** Deletes the run's rows of reason 'no-data' whose from_date is `day`; the row count. */
removeDayHold(runId: number, day: ISODate): Promise<number>
// apps/server/src/domain/ib/load.ts
/** The day hold of `day`: reason 'no-data' and from_date `day`. */
export const isDayHoldOf = (h: Pick<IbHoldRow, 'reason' | 'fromDate'>, day: ISODate): boolean
// apps/server/src/domain/ib/resend.ts
/** Deletes the run's day hold of `day`; call under the run lock right after writing a `morning` or `resend` row dated `day`. */
export function liftDayHold(repos: { ibHoldRepo: Pick<IbHoldRepo, 'removeDayHold'> }, runId: number, day: ISODate): Promise<number>
```

- Rules: `loadIbParts` answers `holds: holds.filter((h) => !isDayHoldOf(h, assumeBefore))`. `logPlan` calls `liftDayHold(deps.repos, run.id, plan.date)` only when the row it writes is `resend` (not `provisional`). `checkLog` builds its slice from `{ ...parts, holds: parts.holds.filter((h) => !isDayHoldOf(h, row.tradeDate)) }` when `row.kind === 'skipped'`, from `parts` otherwise. `IbLoadRepos` and the fakes of `ibHoldRepo` gain `removeDayHold` (the `Pick` of `IbRepos` follows).

**Changed assertions:** none (by cause; the prototype's failures all belong to later tasks). An existing failure here: stop and ask.

- [ ] **Step 1: Failing tests.**

```ts
// session-close.test.ts
test('sessionCloseOf and retryUntilOf: a full day and a 13:00 close', ...)
// sessionCloseOf('2026-12-08') === '16:00'; retryUntilOf('2026-12-08') === '15:00'; sessionCloseOf('2026-12-24') === '13:00'; retryUntilOf('2026-12-24') === '12:00'
test('passKindAt on a full day', ...)  // '07:00','07:30','14:30','14:59' → 'retry'; '15:00','15:07' → 'final'; '15:30' → 'over'   (Review Focus 1)
test('passKindAt on 2026-12-24 (13:00 close)', ...)  // '11:30' → 'retry'; '12:00','12:29' → 'final'; '12:30','14:30','15:00' → 'over'
// ib-day-hold.test.ts (ibDaySetup from ib-day-fixture; the hold and the skipped row seeded straight into the fakes:
// ibHoldRepo.insert({ runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' }))
test('the day hold is left out of the order day\'s plan: the page, "Resend" and resendIfChanged see the real plan', ...)
// orderDayPlan(run, { repos, now: { today: IB_TODAY, time: '10:00' } }).plan.blocked === null and orders.length > 0;
// logIbPlan(...) answers a log id; resendIfChanged(...) answers non-null when nothing was sent
test('the day hold counts from the next trading day: the replay of 2026-12-09 reads 2026-12-08 held', ...)
// loadIbParts(run, repos, '2026-12-09') → ibReplay of the latest cycle with target '2026-12-08' has kind 'held';
// a run in reverse on 2026-12-07 keeps mode 'reverse' and the same reverseDay on 2026-12-09 as on 2026-12-08 (the held day is not counted)
test('"Resend" deletes the day hold of its day and no other hold', ...)
// holds: no-data IB_TODAY, no-data '2026-12-07' (an earlier day), owner IB_TODAY; logIbPlan at 10:00 →
// s.f.ib.holds equals the 2026-12-07 no-data row and the owner row   (Review Focus 4)
test('a provisional row before 04:30 does not lift a hold', ...)   // a hold seeded for 2026-12-09, logIbPlan at 03:00 on 2026-12-09 with no ref → 'provisional' row, hold stays
test('checkLog of a skipped row of a held day reads same', ...)
// a skipped row written from the plan of the day (logRow('skipped', ...)) and the day hold; loadIbParts for the next day; checkLog(row, parts).same === true
// db-ib-day-hold.test.ts (DB)
test('removeDayHold deletes only the no-data rows of that run and from_date', ...)
// rows: run A no-data D, run A no-data D-1, run A owner D, run B no-data D → removeDayHold(A, D) === 1; the other three stay
```

- [ ] **Step 2:** `bun test apps/server/test/session-close.test.ts apps/server/test/ib-day-hold.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** the interfaces above and the docs listed under Files.
- [ ] **Step 4:** `bun run typecheck && bun test` and the DB suite; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB day hold left out of its own order day and lifted by a send; the day's close and the kinds of a pass"`

---

### Task 2: The texts (Telegram en/ko; `renderIbSkipped` with its retry and held lines; the final message; `calendar-gone-sent`)

**Files:**
- Modify: `packages/telegram/src/i18n-ib.ts`, `packages/telegram/src/ib.ts` (`renderIbSkipped`, `renderIbWaiting`, new `renderIbUnsentFinal`), `packages/telegram/src/i18n-split-calendar.ts` (add `calendar-gone-sent`; `calendar-gone-orders` stays until Task 6)
- Test: `packages/telegram/test/ib-skipped.test.ts`, `packages/telegram/test/ib-skipped-lines.test.ts` (new), the changed tests below
- Docs: create `docs/agentic_dev/strategies/ib/telegram-days.md` (header per the fact format; "## Skipped-day messages" and "## Errors of the 04:30 job" moved from `docs/agentic_dev/strategies/ib/telegram.md`, reworded with the new texts and the appended lines; a new "## The final message" for `ib-unsent-final`); `docs/agentic_dev/strategies/ib/telegram.md` loses those two sections and links to the new file; `docs/agentic_dev/strategies/ib/README.md` gains the row `| [telegram-days.md](telegram-days.md) | Skipped-day, unsent and job-error messages | \`apps/server/src/pipeline/ib-day-skip.ts\` |` (the main-code file exists from Task 3; until then write `packages/telegram/src/ib.ts`) and its `telegram.md` row's "Covers" becomes "Orders, the take-profit line, gained days, `/status`, `/orders`, the screenshot reply" (`wc -c` ≤ 8192); every link to the moved anchors (`grep -rn "telegram.md#skipped-day-messages\|telegram.md#errors-of" docs AGENTS.md`) points at `telegram-days.md`

**Interfaces:**
- Produces:

```ts
// packages/telegram/src/ib.ts
export function renderIbSkipped(
  v: { runId: number; name: string; ticker: string; date: string; reason?: IbSkipReason; expected?: IbExpectedSplitLine; split?: IbSplitBlockLine; until?: string }, lang: Lang,
): string
// head = today's choice of key (with the changed texts); with `until` and a reason other than 'no-funds':
//   head + ' ' + t('ib-skipped-retry', { until }) and, for no-data (or no reason), split-pending, split-expected, split-merge, split-books,
//   + ' ' + t('ib-skipped-held'); 'unsettled' gets the retry line only. Without `until`: the head alone.
export function renderIbWaiting(v: IbWaitingView & { until?: string }, lang: Lang): string[]   // its first line is renderIbSkipped({ ...v, reason: 'unsettled' })
export function renderIbUnsentFinal(v: { name: string; ticker: string; date: string; until: string; close: string }, lang: Lang): string   // t('ib-unsent-final', ...)
```

- Keys, copied verbatim from the spec's "Texts (en / ko)" table: changed `ib-skipped`, `ib-skipped-split-pending`, `ib-skipped-split-expected`, `ib-skipped-split-merge`, `ib-skipped-split-books`, `ib-skipped-unsettled`; new `ib-skipped-retry`, `ib-skipped-held`, `ib-unsent-final` (in `packages/telegram/src/i18n-ib.ts`), `calendar-gone-sent` (in `packages/telegram/src/i18n-split-calendar.ts`). `ib-skipped-no-funds` unchanged.

**Changed assertions** (old → new; intent: the message says what the spec's texts say):
- `packages/telegram/test/ib-skipped.test.ts` 'an unsettled cycle has its own line…' :20 (and its Korean line), 'a pending split has its own line…' :28, 'an expected split has its own line…' :37: the old strings → the new `ib-skipped-unsettled`, `ib-skipped-split-pending`, `ib-skipped-split-expected` texts (en and ko).
- `packages/telegram/test/ib-split-texts.test.ts` 'split-merge names both days and the ratio' :43, 'split-books names the split' :52: → the new `ib-skipped-split-merge` / `-books` texts.
- `packages/telegram/test/ib-waiting-after-candles.test.ts` '…the 07:00 message keeps its head' :26: the head `… — No orders today (2026-12-09): …start the next cycle.` → the new `ib-skipped-unsettled` text; :24 `not.toContain('No orders today')` gains `not.toContain('No orders yet today')` (strengthened, not replaced).
- `packages/telegram/test/ib-assumed-days.test.ts` :199 `SKIP` → the new head (used by :202, :219, :230).
- `packages/telegram/test/ib-assumed-chunks.test.ts` :61 `toContain('Soxl  SOXL — No orders today (2026-12-08)')` → `'Soxl  SOXL — No orders yet today (2026-12-08)'`.
- `packages/telegram/test/ib-assumed-cap.test.ts` :75 `toContain('No orders today')` → `toContain('No orders yet today')`.
- `apps/server/test/ib-day-retry.test.ts` :9 `UNSETTLED`, `apps/server/test/ib-day-assumed-split.test.ts` :184 `SKIPPED`, `apps/server/test/ib-day-expected-split.test.ts` :6 `TEXT`: → the new heads (the pass passes no `until` until Task 3). `apps/server/test/ib-after-candles-waiting.test.ts` :35 gains `not.toContain('No orders yet today')`.

- [ ] **Step 1: Failing tests** (`packages/telegram/test/ib-skipped-lines.test.ts`):

```ts
test('with until, every held reason gets the retry and held lines in both languages', ...)
// for reason of ['no-data','split-pending','split-merge','split-books'] (with their split/expected) and undefined:
// renderIbSkipped({ ...v, reason, until: '15:00' }, 'en') === `${head} The app keeps trying until 15:00 New York. If they never go out today, the day is held: it does not count toward reverse mode.`
// and 'ko' === `${koHead} 앱은 뉴욕 시간 15:00까지 계속 시도합니다. 오늘 끝내 주문이 나가지 않으면 그날은 보류되어 리버스 모드 일수에 들어가지 않습니다.`
test('unsettled gets the retry line only; no-funds gets neither', ...)
// renderIbSkipped({ ...v, reason: 'unsettled', until: '12:00' }, 'en').endsWith('The app keeps trying until 12:00 New York.');
// renderIbSkipped({ ...v, reason: 'no-funds', until: '15:00' }, 'en') === t('ib-skipped-no-funds', 'en', { name, ticker, date })
test('the waiting message\'s head carries the retry line', ...)   // renderIbWaiting({ ...waitingView, until: '15:00' }, 'en')[0].split('\n')[0] ends with the retry line
test('renderIbUnsentFinal names the cutoff and the close', ...)
// renderIbUnsentFinal({ name: 'Soxl', ticker: 'SOXL', date: '2026-12-24', until: '12:00', close: '13:00' }, 'en') ===
// 'Soxl  SOXL — Today\'s orders (2026-12-24) were not sent, and the app has stopped trying (12:00 New York). The day is held: it does not count toward reverse mode. Once the run is unblocked before 13:00, "Resend to Telegram" on the run\'s page still sends them.'
test('calendar-gone-sent in both languages', ...)   // t('calendar-gone-sent','en',{ list: '#3 Ib' }) === 'The orders of #3 Ib that waited for it today were sent.'
```

- [ ] **Step 2:** `bun test packages/telegram`; expected FAIL (new tests and the listed ones).
- [ ] **Step 3: Implement** the keys, the renderers, the listed test changes and the docs. The catalog tests' key lists gain the new keys (adding is not a listed change).
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB skipped-day texts say the app keeps trying and the day is held; the final message and calendar-gone-sent texts"`

---

### Task 3: The passes go on until the cutoff; the first block skips and holds the day; the retry guard writes the skip (decisions 1, 2, 3; 195.5, 195.7, N1, N3, 154.3, G2 leftover)

**Files:**
- Create: `apps/server/src/pipeline/ib-day-skip.ts`, `apps/server/src/pipeline/ib-startup.ts` (only `runIbSlot` and `ibMorningLine` in this task), `apps/server/test/ib-day-kinds.test.ts`, `apps/server/test/ib-day-first-block.test.ts`
- Modify: `apps/server/src/pipeline/ib-day.ts`, `apps/server/src/pipeline/wire.ts`, every test and script in the mechanical rows of the blast-radius table, the changed tests below, `scripts/e2e-ib-kit.ts`, `scripts/e2e-ib-candles-kit.ts`, `scripts/e2e-ib-split-morning.ts`, `scripts/e2e-ib-split-amend.ts`, `scripts/e2e-ib-assumed-end.ts`, `scripts/e2e-split-calendar-ib.ts`, `scripts/demo-seed-runs.ts`
- Docs: `docs/agentic_dev/strategies/ib/morning.md` ("## The passes": three kinds, the crons, `idle`, `over`, `runIbSlot`; "## What a pass does before it plans any run": a `retry` or `final` pass lists the runs, keeps those not served, answers `idle` with none, and runs steps 2 to 4 for them only; "## How a pass serves one run": cases 3, 4, 7 and 9 go to `skippedDay` on any pass; "## Skipped days, waits and the replan": the first block writes the skip, the five reasons that hold, later passes `failed`, the reason from the plan read under the lock, served; `Code:` lines: `waitingDay` goes, `skippedDay`, `waitingNotice`, `servedToday`, `DAY_HOLD_REASONS` under `apps/server/src/pipeline/ib-day-skip.ts`, `runIbSlot` under `apps/server/src/pipeline/ib-startup.ts`), `docs/agentic_dev/strategies/ib/split-expected.md` ("## The 04:30 job waits", "## The skipped day is read again under the lock", "## Merge and books blocks wait, a jump holds": no 07:00; the retry guard writes the skip; "## Known limits": the G2 leftover line goes), `docs/agentic_dev/strategies/ib/states.md` ("## Plan blocked": "The 04:30 job" column of rows `split-expected`, `split-merge`, `split-books`, `unsettled`, `no-close`, `no-funds`), `docs/agentic_dev/strategies/ib/states-more.md` ("## Hold": the day hold written for five reasons), `docs/agentic_dev/strategies/ib/day-log.md` (a `morning` row may follow a `skipped` row of its day), `docs/agentic_dev/strategies/ib/split-holds.md` (`missing` "from the 07:00 pass", wording only), `docs/agentic_dev/strategies/ib/writes.md` (:116 "the 07:00 'cycle looks finished' message" → the first-block message), `docs/agentic_dev/strategies/ib/telegram-days.md` (the passes send the lines with `{until}`; its "Main code:" and the IB index row's main code become `apps/server/src/pipeline/ib-day-skip.ts`), `docs/agentic_dev/shared/split-pending.md` ("## While pending": a split-pending day is skipped at the first block, held, and its orders go out the same day once recorded), `docs/agentic_dev/shared/jobs.md` ("## The cron table": the IB rows `30 4 * * 1-5`, `0 5,6 * * 1-5` (`early`), `0,30 7-14 * * 1-5` and `0 15 * * 1-5` (`runIbSlot`: `retry`, `final`, `over` after the cutoff)), `docs/agentic_dev/testing/e2e-ib.md` and `docs/agentic_dev/testing/e2e-calendar-and-sim.md` (the changed smoke steps)

**Interfaces:**
- Consumes: Task 1 (`IbPassKind`, `retryUntilOf`, `passKindAt`, `liftDayHold`), Task 2 (`renderIbSkipped(..., until)`, `renderIbWaiting`).
- Produces:

```ts
// apps/server/src/pipeline/ib-day.ts
export type IbMorningResult = 'closed' | 'idle' | 'over' | Counts
export type { IbPassKind }
export { waitingNotice }               // from ./ib-day-skip
export function runIbMorning(deps: DayDeps, opts: { kind: IbPassKind }): Promise<IbMorningResult>
interface Pass { late: boolean; splitPending: boolean; retried?: boolean }   // late: kind !== 'early'
// apps/server/src/pipeline/ib-day-skip.ts
export type IbOutcome = 'sent' | 'paused' | 'skipped' | 'failed' | 'nothing'
export const DAY_HOLD_REASONS: ReadonlySet<IbSkipReason>   // no-data, split-pending, split-expected, split-merge, split-books
/** Active: a SENT_KINDS row today, or a latest skipped row today whose logged plan's `blocked` is 'no-funds'. Paused: its 'paused' row today. */
export function servedToday(repos: DayRepoSurface, run: IbRunRow, today: ISODate): Promise<boolean>
/** `asked`: the caller's reason; `retried`: the plan was read once more in this pass already. */
export function skippedDay(deps: DayDeps, id: number, today: ISODate, asked: IbSkipReason, retried?: boolean): Promise<IbOutcome | 'replan'>
export function waitingNotice(view: { runId: number; name: string; ticker: string; date: ISODate; until?: string }, plan: IbPlanView, deps: DayDeps): NoticeText
// apps/server/src/pipeline/ib-startup.ts
export function runIbSlot(deps: DayDeps): Promise<IbMorningResult>   // see "Cannot be built" 3
/** The cron's log text: a string result as is, counts as `${sent} sent, ${paused} paused, ${skipped} skipped, ${failed} failed`. */
export function ibMorningLine(res: IbMorningResult): string
```

- The pass (`ibMorningPass`), the part the signatures do not fix:

```text
closed day → 'closed'; list active+paused runs (failure: as today)
if kind !== 'early': runs = runs not servedToday; none → 'idle' (no request, no step)
pending = askForSplits(runs); noticeSplitFractions(runs); finalizePass(runs)     // on the (filtered) list
for each run: processRun(..., { late: kind !== 'early', splitPending })
```

- `planRun` (the part that changes): sent today → nothing; paused → `pausedDay`; `splitPending` → `afterWaiting(skippedDay(..., 'split-pending', retried))`; `expectedSplitNow` → `afterWaiting(skippedDay(..., 'split-expected', retried))`; `splitSuspected({ …, last: pass.late })`; no last close → `afterWaiting(skippedDay(..., 'no-data', retried))`; under the lock as today (the `morning` row and `liftDayHold` from Task 1); after the lock every block but `paused` and `split-jump` → `afterWaiting(skippedDay(..., reason, retried))`. `afterWaiting('replan')` plans once more with `retried: true`; the old "blocked again" log line and `nothing` go (195.7). `waitingDay` goes.
- `skippedDay` under the run lock:

```text
run not active → null (nothing); a SENT_KINDS row today → null
plan read as today (no stored reference; split-pending: lastClose null)
plan.blocked === null → retried ? 'failed' : 'replan'
reason = asked === 'split-pending' ? 'split-pending' : plan.blocked === 'no-close' ? 'no-data' : plan.blocked
a skipped row today exists → reason === 'no-funds' ? null : 'failed'
DAY_HOLD_REASONS.has(reason) → ibHoldRepo.insert({ runId, fromDate: today, toDate: nextTradingDay(today), reason: 'no-data' })
insert logRow('skipped', ...); after the lock one message (kind 'ib-skipped'):
  unsettled: waitingNotice({ ..., until: retryUntilOf(today) }); else renderIbSkipped({ ..., reason, until: retryUntilOf(today), expected, split })
→ 'skipped'
```

- `apps/server/src/pipeline/wire.ts`: `ibMorning(pattern, run: () => Promise<IbMorningResult>)` logs `ib morning: ${ibMorningLine(res)}`; jobs `30 4 * * 1-5` and `0 5,6 * * 1-5` run `runIbMorning(deps, { kind: 'early' })`, `0,30 7-14 * * 1-5` and `0 15 * * 1-5` run `runIbSlot(deps)`. `startJobs` answers 15 jobs.

**Changed assertions** (old → new; the intent is the spec's rule named; each test is retitled where its title states the old rule):
- `apps/server/test/ib-day.test.ts`: 'Review Focus 1: a second pass, with or without last, …' :52: the `retry` iteration `NONE` → `'idle'` (a sent run is served). 'a run paused by the owner …' :167: second pass `{ paused: 1 }` → `'idle'` (its `paused` row serves it). 'a closed run is ignored' :174 and 'with only MR and VR runs …' :214: `NONE` → `'idle'` ("Cannot be built" 4).
- `apps/server/test/ib-day-retry.test.ts`: 'a failing close fetch without last …' :21: first `early` pass `{ failed: 1 }`, nothing written → `{ skipped: 1 }`, one skipped row, the day hold, one message `ib-skipped` with the retry and held lines; the later pass sends a `morning` row and the hold is gone (retitle: 'the first pass with no last close skips and holds the day; a later pass sends and lifts the hold'). 'last: a second final pass …' :64: second `retry` pass `{0,0,0,0}` → `{ failed: 1 }`, nothing written or sent. 'without funds …' :107: the `retry` iteration → `'idle'`. 'a waiting run is retried without a row or a message' :132: first pass `{ failed: 1 }` → `{ skipped: 1 }` with the waiting message (retry line, no held line), no hold; later passes `{ failed: 1 }` (retitle). 'the last pass skips it …' :161, 'a run waiting on an assumed sell-out … the last pass skips it …' :239, '… says it in Korean too' :264: the first line of the message gains ` The app keeps trying until 15:00 New York.` (ko: ` 앱은 뉴욕 시간 15:00까지 계속 시도합니다.`), the skip happens on the first pass. 'paused while waiting …' :183: the `retry` iteration → `'idle'`. '… it is retried without a row or a message; once the fills are booked …' :209: first pass `{ failed: 1 }` → `{ skipped: 1 }`; the later pass after booking sends the next cycle's orders (unchanged).
- `apps/server/test/ib-day-assumed-fills.test.ts` 'a run whose orders were resent this morning is not sent again …' :209: the `retry` iteration → `'idle'`.
- `apps/server/test/ib-day-assumed-split.test.ts`: 'a pending split leaves the run unplanned …' :208: `{ failed: 1 }` → `{ skipped: 1 }` (split-pending skip, hold); 'the next pass records the split and sends …' :227: `s.sent` length 1 → 2 (the skip message, then the orders), the hold gone after the send; 'the last pass skips a run whose split is still pending …' :243: `[SKIPPED]` → `[SKIPPED + retry line + held line]`, on the first pass; 'a pending split of one ticker does not stop a run on another ticker' :274: the pending runs count `skipped` instead of `failed` on the first pass (the other ticker's run still `sent: 1`).
- `apps/server/test/ib-day-expected-split-gate.test.ts`: 'a run that is blocked again after its retry is left alone …' :77: `none` and no row → the skip written from the plan read (`{ skipped: 1 }`, one row, the hold, one message) (195.7; retitle). 'closes in a split band and an expected split …' :97 and 'no previous close and an expected split …' :114: first pass `{ failed: 1 }` → `{ skipped: 1 }` split-expected (not paused, not no-data); "writes no hold" → writes the day hold (retitle).
- `apps/server/test/ib-day-expected-split.test.ts`: 'the 04:30, 05:00 and 06:00 passes send nothing …' :17: 04:30 `{ failed: 1 }` → `{ skipped: 1 }` (row, hold, message with both lines); 05:00 and 06:00 `{ failed: 1 }`, nothing more. 'the 07:00 pass writes one skipped row with no hold …' :39: `holds` `[]` → one day hold `{ fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' }`; the row and message come from the first pass; a later pass adds nothing. 'the next morning, with the entry still unanswered …' :73: `{ failed: 1 }` → `{ skipped: 1 }`. 'the provider reporting the split at the 05:00 pass …' :89: 04:30 `{ failed: 1 }` → `{ skipped: 1 }`; the 05:00 pass sends and the hold is gone.
- `apps/server/test/ib-day-reference-candle.test.ts` :19 and :78: the 04:30 pass `{ failed: 1 }` → `{ skipped: 1 }`; the later pass's send (and the candle's stored price) unchanged.
- `apps/server/test/ib-day-skip-race.test.ts` 'a press queued behind the plan settles first …' :34: `{0,0,0,0}`, only the `IB_PREV` morning row, nothing sent → `{ sent: 1 }`, a `morning` row of `IB_TODAY` for cycle 2 and one orders message ("Cannot be built" 6; keep the hook firing on the sent-row look under the skip's lock: adjust the call counter to that call; retitle 'a press queued behind the plan settles first: the skip replans and sends the next cycle's orders').
- `apps/server/test/ib-day-split-blocks.test.ts` (both tests) :44: 04:30 `{ failed: 1 }` → `{ skipped: 1 }` (the row with the block, the day hold, the message with both lines); 05:00 and 06:00 `{ failed: 1 }`; "no hold" → the day hold.
- `apps/server/test/ib-day-split.test.ts`: 'the next pass finds the run paused and adds nothing' :33: `{ paused: 1 }` → `'idle'`. '…an earlier pass fails and writes nothing' :106 and 'no close stored at all …' :140: `{ failed: 1 }` → `{ skipped: 1 }` no-data (row, hold, message), not paused (the `missing` trigger still waits for a `retry` pass).
- `apps/server/test/ib-premarket-pass-step-only.test.ts` :38 `s.pass('07:00', true)` `NONE` → `'idle'`; :50 `{ failed: 1 }` → `{ skipped: 1 }` (the waiting run's first block).
- `apps/server/test/ib-premarket-pass.test.ts` :35, :92 the 07:00 pass `NONE` → `'idle'`; :105 `asked` `[1, 2, 3, 4]` → `[1, 2, 3]` (an `idle` pass asks nothing).
- `apps/server/test/pipeline-jobs.test.ts` 'registers … the three IB jobs …': `IB_LAST = '0 7 * * 1-5'` → `IB_SLOTS = '0,30 7-14 * * 1-5'` and `IB_FINAL = '0 15 * * 1-5'`; `toHaveLength(14)` → 15; `ib(IB_LAST).nextRun(11:00Z)` 12:00Z → `ib(IB_SLOTS).nextRun(new Date('2026-12-08T12:00:00Z'))` `'2026-12-08T12:30:00.000Z'` and `ib(IB_FINAL).nextRun(new Date('2026-12-08T12:00:00Z'))` `'2026-12-08T20:00:00.000Z'`; the trigger loop runs the four IB patterns, each logging `ib morning: closed` once; title "the four IB jobs".
- Smoke `scripts/e2e-ib-assumed-end.ts`: day 10 the 04:30 pass `skipped 0, failed 1, no message, no row` → `skipped 1, failed 0`, one message starting with `t('ib-skipped-unsettled', …)` that carries the block and the button (the old 07:00 assertion's content, now on the first pass); added: the 07:00 pass `failed: 1` and no message; the later pass at 07:10 `sent/skipped/failed 0` → `=== 'idle'`. Day 13: the first pass carries the "cycle looks finished" message; added: its 07:00 pass `failed: 1`, no message.
- Smoke `scripts/e2e-split-calendar-ib.ts`: IBSX step 3 the three passes `failed: 1` each, no message → 04:30 `skipped: 1` with the one message `skipX` (`t('ib-skipped-split-expected', …)` + ' ' + `t('ib-skipped-retry', 'en', { until: '15:00' })` + ' ' + `t('ib-skipped-held', 'en')`), 05:00 and 06:00 `failed: 1`, no message, `texts0 + 1`; "no log row is written for the morning yet" → one `skipped` row and one hold; step 4 the 07:00 pass `skipped: 1` with the message → `failed: 1`, no message; "one skipped row, no hold" → one skipped row and its day hold; step 6 gains: the hold is gone after the orders. IBSY: `early` `failed: 1` and `last` `skipped: 1` → `early` `skipped: 1` with one message starting with `skipText`, `last` `failed: 1`, no message; after "Resend" also: the hold is gone. The header comment and the step comments follow.
- Demo seed `scripts/demo-seed-runs.ts` story C :88 `first.skipped === 0 && first.failed === 1` → `first.skipped === 1 && first.failed === 0`; :91 `last.skipped === 1` → `last.skipped === 0 && last.failed === 1`; the comment above them follows.

- [ ] **Step 1: Failing tests.**

```ts
// ib-day-kinds.test.ts (ibDaySetup)
test('a retry pass with every run served answers idle and asks the provider nothing', ...)   // a sent run: fetchLastClose and fetchPreMarketPrice not called
test('a retry pass asks only for the tickers of runs not served', ...)   // TQQQ sent, SOXL skipped split-expected: the provider is asked for SOXL only
test('a run skipped no-funds is served: a later retry pass neither serves it nor asks for its ticker', ...)   // its only run: 'idle'
test('the missing trigger counts from the first retry pass and not on early passes', ...)   // two missing closes: early → skipped no-data (not paused); retry → paused split-suspected
test('runIbSlot: over after the cutoff, closed on a closed day', ...)   // now 15:30 on IB_TODAY → 'over' and no request; deps.today '2026-11-26' → 'closed'
test('a run resumed at 11:10 is sent by the 11:30 retry pass', ...)   // paused at 04:30 (paused row), PATCH status active, retry → { sent: 1 }   (Review Focus 3)
// ib-day-first-block.test.ts
test('the first pass that finds a run blocked writes the skip, the day hold and one message with the retry and held lines', ...)   // per reason no-data, split-pending, split-expected, split-merge, split-books
test('unsettled and no-funds get the skip and one message, no hold', ...)
test('a later pass that finds it still blocked writes and sends nothing and counts failed', ...)
test('a run unblocked at 11:00 is sent by the 11:00 retry pass as a morning row and its day hold is deleted', ...)
test('a run skipped unsettled and settled at 10:00 without a send is sent by the 10:30 pass', ...)   // settleAsAssumed only (no sendChangedOrders)
// apps/server/test/ib-day-split-blocks.test.ts (G2 leftover, new test)
test('a pair or a broken book with no last close writes split-merge or split-books, its hold and its own message, not no-data', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/ib-day-kinds.test.ts apps/server/test/ib-day-first-block.test.ts`; expected FAIL.
- [ ] **Step 3: Implement**, then the mechanical renames, the listed test changes, the smoke and demo seed edits, and the docs. `wc -l apps/server/src/pipeline/ib-day.ts apps/server/src/pipeline/ib-day-skip.ts` (each ≤ ~300).
- [ ] **Step 4:** `bun run typecheck && bun test`, the DB suite, then the smoke; expected PASS and `e2e OK — 1452 assertions passed`.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB passes until one hour before the close; the first block skips and holds the day; the retry guard writes the skip"`

---

### Task 4: The final message and one run-error message a day (decisions 2 and 10)

**Files:**
- Modify: `apps/server/src/pipeline/ib-day-skip.ts` (`unsentAtFinal`), `apps/server/src/pipeline/ib-day.ts` (a `final` pass calls it after serving, also when it answers `idle`; `processRun` and the list failure use `noticeOnce`), `apps/server/src/pipeline/ib-morning-state.ts` (`noticeOnce`)
- Test: `apps/server/test/ib-day-final.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/telegram-days.md` ("## The final message"; "## Errors of the 04:30 job": once per run and day, once a day for the list), `docs/agentic_dev/strategies/ib/morning.md` ("## The passes": the final pass's message; the run-error line), `docs/agentic_dev/strategies/ib/states-more.md` (a day never sent keeps its hold)

**Interfaces:**
- Consumes: Task 2 `renderIbUnsentFinal`; Task 1 `isDayHoldOf`, `retryUntilOf`, `sessionCloseOf`.
- Produces:

```ts
// apps/server/src/pipeline/ib-day-skip.ts
/** For each active run of `runs` with a day hold dated today (ibHoldRepo.listForRun, isDayHoldOf) and no SENT_KINDS row today:
 *  one message renderIbUnsentFinal({ name, ticker, date: today, until: retryUntilOf(today), close: sessionCloseOf(today) }), kind 'ib-skipped'. Never throws. */
export function unsentAtFinal(deps: DayDeps, runs: readonly IbRunRow[], today: ISODate): Promise<void>
// apps/server/src/pipeline/ib-morning-state.ts
/** True the first time for this repositories object and key (kept in a WeakMap<object, Set<string>>); false after. */
export function noticeOnce(repos: object, key: string): boolean
// keys: `run-error|${runId}|${today}` and `list-error|${today}`; a failure is still logged every time
```

**Changed assertions:** none (measured: no existing test sends two run errors for one run and day on one repositories object).

- [ ] **Step 1: Failing tests** (`apps/server/test/ib-day-final.test.ts`):

```ts
test('the final pass sends ib-unsent-final once to a held run, not to a sent run and not to an unsettled one', ...)
// three runs: split-expected (held), sent at 04:30, unsettled (no hold); final pass → exactly one notification of kind 'ib-skipped'
// whose text === renderIbUnsentFinal({ name, ticker, date: IB_TODAY, until: '15:00', close: '16:00' }, 'en')
test('a run sent by Resend at 14:55 gets no final message', ...)   // held at 04:30, logIbPlan at 14:55 (hold lifted), final pass → no ib-unsent-final
test('ib-warn-run-error goes once per run and day over three passes; each failure is logged', ...)   // planning throws on every pass: one notification, three console.error lines
test('ib-warn-list-error goes once a day', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/ib-day-final.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: the IB final pass tells of a day never sent; one run-error message per run and day"`

---

### Task 5: One sender for every event that unblocks a skipped run (decision 4; N2, 154.3; the close guard)

**Files:**
- Create: `apps/server/src/wire/ib-waiting-send.ts`, `apps/server/test/ib-waiting-send.test.ts`
- Modify: `apps/server/src/wire/ib-after-split.ts` (`makeIbAfterSplit` keeps `releaseExplainedHolds` and the amendment step and calls `sendWaitingOrders(deps, split.ticker, released)`; `waitingRuns`, `unblocked`, `ensureReference`, `sendWaiting` and `blockedOf` move out; `IbAfterSplitDeps` becomes an alias of `IbWaitingSendDeps`)
- Docs: `docs/agentic_dev/strategies/ib/split-expected.md` ("## After a split is recorded": step 2 every active run with a skipped row today and no sent row, any reason; step 4 the close guard; new "## The waiting orders' sender" with `sendWaitingOrders`, its guards and its three callers (the two others land in Tasks 6 and 7: write them as they land); `Code:` lines), `docs/agentic_dev/shared/split-pending.md` (the split-pending day is sent by the record)

**Interfaces:**
- Consumes: Task 1 `sessionCloseOf`.
- Produces:

```ts
// apps/server/src/wire/ib-waiting-send.ts
export interface IbWaitingSendDeps { /* today's IbAfterSplitDeps, moved here unchanged: repos, allowedChatIds, send, lang, today, now?, fetchPreMarketPrice? */ }
/**
 * Every active IB run on the ticker with a skipped row dated today and no SENT_KINDS row today (both read under the run lock), plus `also`
 * (the runs the caller released), each once; kept when expectedSplitNow is null. Nothing (one log line) when orderDay(now) !== now.today or
 * now.time >= sessionCloseOf(now.today). Else referencePrice once for the ticker, then sendChangedOrders(run, ..., { sendProvisional: true }) per run.
 * Answers the ids sent. Never rejects.
 */
export function sendWaitingOrders(deps: IbWaitingSendDeps, ticker: string, also?: readonly IbRunRow[]): Promise<Set<number>>
```

- Log lines keep their texts (`ib orders after a recorded split: …`) with "a recorded split" → "an unblocking event" only where the line is now shared; the close-guard line: `ib waiting orders: the day's close has passed or the order day is not today, the orders are left to the morning job:` with `{ ticker, today, time, orderDay }`.

**Changed assertions:**
- `apps/server/test/ib-after-split.test.ts` 'a run on another ticker, a paused run and a run skipped for another reason get nothing' :80: `[s.runId]` → `[s.runId, noData]` sorted (the run skipped `no-close` that the record leaves unblocked is sent: decision 4); retitle '… a run skipped for another reason is sent when the record unblocks it'.

- [ ] **Step 1: Failing tests.**

```ts
// ib-waiting-send.test.ts (ibDaySetup; a run skipped split-expected at 04:30 by runIbMorning, then the entry dismissed in the fake calendar)
test('sends a waiting run once; a second call sends nothing', ...)   // first → Set{id}, one resend row, the day hold gone; second → empty Set
test('nothing without a skipped row today, nothing for a run sent', ...)
test('nothing at 16:00 on a full day, one log line', ...)
test('nothing at 13:00 on 2026-12-24, though orderDay() still reads today', ...)
test('a run still blocked by another entry is sent nothing and keeps its hold', ...)
// apps/server/test/ib-after-split.test.ts (new tests)
test('a record sends a run skipped split-pending, split-merge or split-books that it unblocks (N2, 154.3), and lifts its hold', ...)
test('a run still blocked after the record is sent nothing', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/ib-waiting-send.test.ts apps/server/test/ib-after-split.test.ts`; expected FAIL.
- [ ] **Step 3: Implement**, the listed change and the docs. `wc -l apps/server/src/wire/ib-after-split.ts apps/server/src/wire/ib-waiting-send.ts`.
- [ ] **Step 4:** `bun run typecheck && bun test`, the smoke (1452); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: one sender for IB runs a morning skipped, for any reason, until the day's real close"`

---

### Task 6: An entry gone at a calendar read sends, and the gone message says so (decisions 4 and 5; 195.1, 195.2)

**Files:**
- Modify: `apps/server/src/pipeline/split-calendar.ts` (`runSplitCalendar`), `apps/server/src/wire/split-calendar-notice.ts` (`notifySplitCalendar(deps, today, sent)`, `goneText`; `Runs.activeIb` goes), `packages/telegram/src/i18n-split-calendar.ts` (`calendar-gone-orders` removed)
- Test: `apps/server/test/split-calendar-job.test.ts` (or a sibling `apps/server/test/split-calendar-job-send.test.ts` if it would pass ~300 lines), `apps/server/test/split-calendar-notice-gone.test.ts`, `packages/telegram/test/i18n-split-calendar.test.ts`
- Docs: `docs/agentic_dev/shared/split-calendar.md` ("## The calendar job": the read calls the sender for the tickers whose entries it turned gone, before the notices; "## The advance notice": the gone message's `calendar-gone-sent` line; "## Known limits": the 195.1/195.2 line goes), `docs/agentic_dev/strategies/ib/split-expected.md` (the sender's second caller)

**Interfaces:**
- Consumes: Task 5 `sendWaitingOrders`; Task 2 `calendar-gone-sent`.
- Produces:

```ts
// apps/server/src/wire/split-calendar-notice.ts
/** `sent`: the runs the read's sender sent, by normTicker; a gone message of an entry on such a ticker ends with ' ' + t('calendar-gone-sent', { list: runList(runs) }); otherwise no line. */
export function notifySplitCalendar(deps: DayDeps, today: ISODate, sent?: ReadonlyMap<string, readonly { id: number; name: string }[]>): Promise<number>
```

- `runSplitCalendar`, after the mass-miss guard: `tickers` = distinct `normTicker` of the active IB runs (`deps.repos.ibRunRepo.list()`); `before` = `listForTickers(tickers, from)`; `applyAnswer`; the read time; `after` = `listForTickers(tickers, from)`; for each distinct ticker of an `after` row that `isGone` and whose `before` row was not: `sendWaitingOrders({ repos: deps.repos, allowedChatIds: deps.allowedChatIds, send: deps.send, lang: deps.digestLang, today: deps.today, now: deps.now, fetchPreMarketPrice: deps.fetchPreMarketPrice }, ticker)`; the sent ids become `{ id, name }` from the run list; then `notifySplitCalendar(deps, today, sent)`, `notifySplitDecisions(deps)`. A failure of this step is logged and the read goes on.

**Changed assertions:**
- `apps/server/test/split-calendar-notice-gone.test.ts` 'says where to send the orders again when an active Infinite Buying run is on the ticker' :23: `[`${GONE} ${ORDERS}`]` → `[GONE]` (nothing waited, nothing sent: no line, 195.2); '…in Korean' :31 → `[GONE_KO]`; `ORDERS`, `ORDERS_KO` go; retitle 'adds no line when no run on the ticker was sent'.
- `packages/telegram/test/i18n-split-calendar.test.ts` :18 `calendar-gone-orders` text → `t('calendar-gone-sent', 'en', { list: '#3 Ib' }) === 'The orders of #3 Ib that waited for it today were sent.'` (the removed key's subject is replaced by its successor); :71 the key list loses `calendar-gone-orders` and has `calendar-gone-sent`.

- [ ] **Step 1: Failing tests.**

```ts
// split-calendar-job(-send).test.ts (split-calendar-fixture's setup with an IB run on AAA skipped split-expected today, its entry announced and missed 1)
test('an entry gone at the 12:15 read sends the waiting run once, then the gone message names it', ...)
// sent texts: [the orders message (includes the run's head), `${GONE} The orders of #<id> <name> that waited for it today were sent.`] in that order
test('the 20:15 read sends nothing and adds no line', ...)
test('a second read sends nothing', ...)
test('an entry gone on a ticker with no skipped run adds no line', ...)
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement**, the listed changes and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the smoke (1452); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: an expected split that drops off the calendar sends the IB orders that waited for it; the gone message says so"`

---

### Task 7: A dismissal sends; the run page's banner says so (decisions 4 and 6; D1, D4, 195.9)

**Files:**
- Modify: `apps/server/src/http/routes/split-calendar.ts` (`splitCalendarRouter`, `case 'dismiss'`), `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (`ib.expected.text`)
- Test: `apps/server/test/http-split-calendar-dismiss.test.ts` (new; `apps/server/test/http-split-calendar.test.ts` is the setup to copy), `apps/web/src/components/ib/IbExpectedSplitBanner.test.tsx`
- Docs: `docs/agentic_dev/shared/split-decisions.md` ("## POST /api/split-calendar/:id/decision": a dismissal awaits the sender for the entry's ticker; the answer stays `{ ok: true }`), `docs/agentic_dev/strategies/ib/web.md` ("## The expected-split banner": the text; a dismissal sends), `docs/agentic_dev/strategies/ib/split-expected.md` (the third caller; "## When a run is blocked by an expected split": the calendar keeps blocking on its day whatever the pre-market price, D4)

**Interfaces:**
- Consumes: Task 5 `sendWaitingOrders`.
- Rule: after `calendar.dismiss(id)`, `await sendWaitingOrders({ repos: deps.repos, allowedChatIds: deps.allowedChatIds, send: deps.send, lang: deps.defaultSettings.digestLang, today: deps.today, now: deps.now, fetchPreMarketPrice: deps.fetchPreMarketPrice }, entry.ticker)` inside a try/catch that logs `[split-calendar] the orders after a dismissal failed:` and goes on; the answer stays `{ ok: true }`. `restore`, `watch`, `ack` send nothing.

**Changed assertions:**
- `apps/web/src/components/ib/IbExpectedSplitBanner.test.tsx` :41 `TEXT` (:97) and the Korean text (:110): → the spec's new `ib.expected.text` (en, ko) with `2-for-1` / `2026-12-07` filled in (intent: the banner says what the app now does).

- [ ] **Step 1: Failing tests** (`apps/server/test/http-split-calendar-dismiss.test.ts`, the HTTP fakes with an IB run on TQQQ skipped split-expected today and its entry open):

```ts
test('a dismissal sends the waiting run of its ticker and answers { ok: true }', ...)   // one resend row, one orders message, the day hold gone
test('a dismissal of another ticker\'s entry sends nothing', ...)
test('a sender that throws still answers 200 { ok: true } and logs one line', ...)   // repos.ibRunRepo.list throws after the dismiss
test('with a second open entry still blocking, or a paused run, nothing is sent and the skip and hold stay', ...)   // Review Focus 5
test('restore, watch and ack send nothing', ...)
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement**, the web texts and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the smoke (1452); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: dismissing an expected split on the web sends the IB orders that waited for it"`

---

### Task 8: A split recorded alone runs the IB steps (decision 7; 195.3)

**Files:**
- Modify: `apps/server/src/market/splits.ts` (`RecordedContext.alone`; a written member with no stored price before it, no owner's row replaced and no amendment joins `follow` with `announce: false`, `alone: true`; its log line), `apps/server/src/market/split-group.ts` (`addSummary` leaves `alone` members out of `older`), `apps/server/test/recorded-ctx.ts` (`ctxOf`: `alone: false`)
- Test: `apps/server/test/split-recorder-alone.test.ts` (new) and the changed tests below
- Docs: `docs/agentic_dev/shared/splits.md` ("## What follows a record": the lone split runs the chain with `alone: true`, the notice sends nothing, `addSummary` leaves it out; `wc -c` ≤ 25,600), `docs/agentic_dev/strategies/ib/split-expected.md` ("## After a split is recorded": the "runs nothing" sentence goes)

**Interfaces:**
- Produces: `RecordedContext.alone: boolean` (true: no stored price before it, no owner's row replaced, no amendment; then `announce` is false). Log line for it: `` `[splits] ${ticker}: recorded the split of ${effectiveOn} with no stored price before it; no notice` `` (instead of the "quietly" line).

**Changed assertions** (the spec reverses each subject; each test is replaced by its new rule):
- `apps/server/test/split-recorder-quiet.test.ts` 'does not call onRecorded for a split recorded without a fetch' :68: `told` `[]` → one entry per record, its context `announce: false, alone: true`; retitle 'a split recorded without a fetch runs the steps alone, with no notice'.
- `apps/server/test/split-recorder-announce.test.ts` 'a joined split on the oldest stored day runs nothing after it (152.2)' :27: `told` dates `[SPLIT.date]` → `[the joined split's date, SPLIT.date]`, the joined one with `alone: true` and not in `older`; 'a split with no stored price before it and no owner row runs nothing' :118: `[]` → one call with `alone: true, announce: false`; retitles accordingly.
- `apps/server/test/bars-splits.test.ts` '…records the later year\'s split without a refresh or an announcement' :128 and '…records today\'s split without a refresh or an announcement' :160: `r.told` `[]` → one entry with `announce: false, alone: true` (no announcement, intent kept).

- [ ] **Step 1: Failing tests** (`apps/server/test/split-recorder-alone.test.ts`, `split-recorder-fixture`):

```ts
test('a split recorded alone runs the merge and after-split steps with announce false and alone true', ...)
test('it is left out of older and logs the new line', ...)   // a group with an announced member: that member's ctx.older excludes the alone one; console.log called with the new line
test('the notice sends nothing for it', ...)                 // makeSplitNotice as onRecorded: no message
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement**, the listed changes and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the smoke (1452: `scripts/e2e-price-bars-holds.ts` steps 12 and 13 still send no message, measured); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: a split recorded with no stored price before it runs the IB steps, with no notice"`

---

### Task 9: A run's correction answers the entry on the Settings list (decision 8; 195.11)

**Files:**
- Modify: `apps/server/src/domain/split-decisions.ts` (`EntryState` gains `'run'`; `BoardRepos.ibRunRepo`, `BoardRepos.ibCorrectionRepo`; `loadSplitBoard`; `entryState`), `apps/server/src/wire/split-decisions-notice.ts` (`boardOf` passes `deps.repos.ibRunRepo`, `deps.repos.ibCorrectionRepo`), `apps/server/test/split-decisions-fixture.ts` (two empty fakes, settable by a test), `apps/web/src/api.splitcalendar.ts` (`SplitEntryState` gains `'run'`), `apps/web/src/components/SplitCalendarTable.tsx` (`DISMISSIBLE` gains `'run'`), `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (`settings.splits.state.run`: "Answered on a run" / "런에서 답함")
- Test: `apps/server/test/split-decisions-board-run.test.ts` (new), `apps/web/src/components/SplitCalendarTable.test.tsx` (a new test), `apps/web/src/splitCatalog.test.ts` (a new assertion for the new key)
- Docs: `docs/agentic_dev/shared/split-decisions.md` ("## The board" and "## Not seen": the `run` state and the rule; the 195.11 sentence goes; "## The calendar table": "Dismiss" on a `run` entry), `docs/agentic_dev/shared/split-calendar.md` ("## Entry states": `run`)

**Interfaces:**
- Produces:

```ts
export type EntryState = 'upcoming' | 'recorded' | 'owner' | 'run' | 'waiting' | 'decision' | 'dismissed' | 'gone'
export interface BoardRepos extends ExplainRepos {
  /* as today, plus */
  ibRunRepo: Pick<IbRunRepo, 'list'>
  ibCorrectionRepo: Pick<IbCorrectionRepo, 'listForRun'>
}
```

- Rule: an entry with `answeredBy(e, splits) === null` is *answered on a run* when an `active` or `paused` IB run on its ticker (`normTicker`) has a `split` or `manual` correction with `e.effectiveOn <= c.effectiveOn` and `tradingDaysBetween(e.effectiveOn, c.effectiveOn) <= 3`. Such an entry opens no `not-seen` item; `entryState` order: gone, dismissed, decision, recorded, owner, **run**, waiting/upcoming. The corrections are read once per IB run of a tracked ticker, only when the ticker has an entry.

**Changed assertions:** none (the fixture gains fakes only).

- [ ] **Step 1: Failing tests.**

```ts
// split-decisions-board-run.test.ts (TODAY 2026-12-10; entry TQQQ 2026-12-07, three trading days past)
test('a manual correction of an IB run two trading days after the entry gives state run and no not-seen item', ...)   // correction 2026-12-09
test('one four trading days after does not', ...)   // correction 2026-12-11 → 'decision' with a not-seen item, as today
test('a split correction counts; a cash or none correction does not; a closed run does not', ...)
// SplitCalendarTable.test.tsx
it('a run entry reads "Answered on a run" and has "Dismiss"', ...)
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement** and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: an IB run's split or manual correction answers the calendar entry on the Settings list"`

---

### Task 10: The start-up pass (decision 1; 195.5, N3, 194.12)

**Files:**
- Modify: `apps/server/src/pipeline/ib-startup.ts` (`runIbStartupPass`, `calendarBehind`), `apps/server/src/main.ts` (after `startJobs`: `void runIbStartupPass(dayDeps, (m) => console.log(`[jobs] ${m}`))`)
- Test: `apps/server/test/ib-startup.test.ts` (new), `apps/server/test/main-boot-order.test.ts` (a new test)
- Docs: `docs/agentic_dev/shared/jobs.md` ("## What runs at start-up": the pass, its window, the calendar read first), `docs/agentic_dev/strategies/ib/morning.md` ("## The passes": the start-up pass; overlapping passes are safe)

**Interfaces:**
- Consumes: `runIbMorning`, `ibMorningBusy`, `runSplitCalendar`, `SPLIT_CALENDAR_READ_AT`, `retryUntilOf`, `nyNowOf`, `todayEt`, `etTime`, `ibMorningLine`.
- Produces:

```ts
export type IbStartupResult = 'outside' | 'busy' | IbMorningResult
/** On a trading day (deps.today()) with New York time from '04:30' to before retryUntilOf(today), unless ibMorningBusy(): first, when
 *  calendarBehind(...) and deps.splitCalendar is wired, awaits runSplitCalendar(deps); then runIbMorning(deps, { kind: time < '07:00' ? 'early' : 'retry' }).
 *  Logs `ib morning (start-up): ${ibMorningLine(res)}` for a pass it ran. Never rejects (an error is logged `ib morning (start-up) error: …`). */
export function runIbStartupPass(deps: DayDeps, log?: (msg: string) => void): Promise<IbStartupResult>
/** True when the stored read time is missing, not a time, or (as New York date and 'HH:MM') before today's latest read slot passed:
 *  '12:15' when time >= '12:15', else '04:15'. */
export function calendarBehind(readAt: string | undefined, today: ISODate, time: string): boolean
```

**Changed assertions:** none.

- [ ] **Step 1: Failing tests.**

```ts
// ib-startup.test.ts (ibDaySetup with a clock on IB_TODAY)
test('nothing before 04:30, at 15:00 or later, on a closed day, or while a pass runs', ...)   // 'outside' x3, 'busy'; no provider request
test('an early pass at 06:10 and a retry pass at 08:00', ...)   // 06:10: a missing close → skipped and no paused (missing does not count); 08:00: a served run → 'idle'
test('a stale calendar read runs first; a fresh one does not', ...)   // readAt yesterday 20:15 at 08:00 → runSplitCalendar called before the pass; readAt today 04:15 → not called
test('the start-up pass and a cron pass started together write one skip, one hold and one message', ...)   // Review Focus 2
// main-boot-order.test.ts
test('main runs the IB start-up pass after it starts the jobs, without awaiting it', ...)   // src contains 'void runIbStartupPass(' after 'startJobs('
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement** and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: the IB morning pass runs at start-up on a trading day before the cutoff"`

---

### Task 11: The early-close day, end to end (tests only)

**Files:**
- Create: `apps/server/test/ib-early-close.test.ts` (2026-12-24, a 13:00 close in `NYSE_YEARS`; previous trading day 2026-12-23)
- Docs: `docs/agentic_dev/strategies/ib/morning.md` ("## The passes": `Tests:` gains the file)

**Changed assertions:** none.

- [ ] **Step 1: Tests.**

```ts
test('runIbSlot: 11:30 retry, 12:00 final, 12:30 to 15:00 over with no run served and no request', ...)
test('the final message at 12:00 names 12:00 and 13:00', ...)   // renderIbUnsentFinal({ ..., until: '12:00', close: '13:00' })
test('the start-up pass runs at 11:50 and not at 12:10', ...)
test('a dismissal at 13:30 and a record at 13:30 send nothing (one log line each), while orderDay() still reads today', ...)
test('on a full day (2026-12-08) the final pass is 15:00 and a dismissal at 15:30 sends', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/ib-early-close.test.ts`; expected PASS (the rules exist). A failure is a defect of the task that owns the rule: fix it there and note it in this commit.
- [ ] **Step 3: Commit.** `git commit -m "test: an IB early-close day: cutoff, final message, start-up and the close guard"`

---

### Task 12: The smoke's new stories

**Files:**
- Modify: `scripts/e2e-split-calendar-ib.ts` (a third ticker IBSZ: `days(nextTradingDay(P(14)), 9)`, `third: Day3 = [all[6], all[7], all[8]]`, `ibsz(c, dayDeps, http, sent, real, list, third)` after `ownerEnters`; split into a sibling `scripts/e2e-split-calendar-ibsz.ts` if the file would pass ~300 lines), `scripts/e2e-ib-kit.ts` (`calendar(day, splitCalendar, hhmm = '04:15')`)
- Docs: `docs/agentic_dev/testing/e2e-calendar-and-sim.md` ("## The split calendar, Infinite Buying half": IBSZ; the scope line), `docs/agentic_dev/testing/README.md` if it lists the tickers

The IBSZ story (`makeIbKit` with `afterSplit: true`, closes and pre-market prices on all three days, `closeOthers` first):
1. z1: the run is created; the 04:15 read of z1 lists `IBSZ 2 : 1` on z2 (one advance notice); the 04:30 pass sends the first buy; a buy is booked.
2. The entry is taken off the fake list; the 04:15 read of z2 counts a miss (`missed` 1, still open); the 04:30 pass of z2 → `{ skipped: 1 }`, one message equal to the full `ib-skipped-split-expected` text with the retry and held lines, one `skipped` row and one day hold; the 05:00 pass `{ failed: 1 }`, no message.
3. 12:15 read of z2 (`k.calendar(z2, calendar, '12:15')`): the entry is gone (`missed` 2); exactly two new messages, in order: the orders message (head of z2) and `${goneText('IBSZ', z2)} ${t('calendar-gone-sent', 'en', { list: runList([{ id, name }]) })}`; rows of z2 `['resend', 'skipped']`; no hold; the run page `sent: 'same'`.
4. The 20:15 read of z2: no message, no row.
5. The 20:15 read lists a new entry `IBSZ 3 : 2` on z3 (one advance notice); the 04:15 read of z3 lists it; the 04:30 pass of z3 skips with its message and hold; at 10:00 `POST /api/split-calendar/:id/decision { action: 'dismiss' }` → 200 `{ ok: true }`; exactly one new message, the orders of z3; rows of z3 `['resend', 'skipped']`; no hold; a second dismissal → 409 `not-open` and nothing sent.
6. The run is closed.

**Changed assertions:** none existing. Added: the IBSZ story.

- [ ] **Step 1:** Write the story; run the smoke; expected `e2e OK — N assertions passed` (N > 1452); record N for Task 14.
- [ ] **Step 2:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 3: Commit.** `git commit -m "test: the smoke's IBSZ story: an entry gone at 12:15 and a dismissal send the waiting IB orders"`

---

### Task 13: The demo seed

**Files:** none changed (story C's two checks changed in Task 3; measured 195/195 under the prototype).

- [ ] **Step 1:** `docker exec st-mariadb-test mariadb -uroot -ptest -N -e "SHOW DATABASES LIKE 'st_demo_ib_g4'"`; expected empty (otherwise stop and ask).
- [ ] **Step 2:** `bun run --cwd apps/web build`, then from the repo root `bun scripts/demo-seed.ts st_demo_ib_g4 --at 2026-11-30T10:00:00-05:00`; expected `195 checks passed`. A failing check: stop and ask.
- [ ] **Step 3:** `docker exec st-mariadb-test mariadb -uroot -ptest -e 'DROP DATABASE IF EXISTS st_demo_ib_g4'`; expected `SHOW DATABASES LIKE 'st_demo_ib_g4'` empty. No other database is touched.
- [ ] **Step 4:** Nothing to commit; the result goes into Task 14's followups.

---

### Task 14: The design record, the followups and the closing list

**Files:**
- Modify: `docs/agentic_dev/strategies/ib/history.md` (one row: "G4: split mornings in the 04:30 job (closes #195, #154)" | `docs/superpowers/specs/2026-12-06-ib-split-mornings-design.md` | `docs/superpowers/plans/2026-12-06-ib-split-mornings.md` | `docs/superpowers/followups/2026-12-06-ib-split-mornings-followups.md` (read before a deploy on a trading day: a start-up pass runs) | the passes until the cutoff, the day hold, the waiting orders' sender), `docs/agentic_dev/strategies/ib/split-expected.md` ("## Orders after a web answer on a morning with no stored price": "left to the split-morning work" → accepted, pointing at the spec's decision 9; "## After a split is recorded": a record after the close sends nothing that evening (195.4)), `docs/superpowers/followups/2026-12-01-split-calendar-followups.md` and `docs/superpowers/followups/2026-12-05-ib-splits-followups.md` (one line each under their known limits: "built by G4" with a link to the new followups file)
- Create: `docs/superpowers/followups/2026-12-06-ib-split-mornings-followups.md`

- [ ] **Step 1: The followups file.**
  - **Deploy notes** (the spec's, verbatim in substance): no migration, server and web change, no `IB_ENGINE_VERSION` change; a deploy on a trading day between 04:30 and the cutoff runs a pass at start-up, and the operational note of 194.12 (do not restart 04:15 to 07:05) is withdrawn; rows written before the deploy are read as written (a split-wait day skipped before it has no hold; a `no-data` hold dated the deploy day is left out of that day's plan and a send deletes it); the first days: messages at 04:30 instead of 07:00, late-day orders, `[jobs] ib morning` lines from 07:00 reading `idle` on a normal day; **the owner's production checks of #194 (194.10, 194.11)** on the first real split morning of an IB ticker: the calendar's advance message, the `[jobs] ib morning` lines from 04:30, the first-block message and its time, when the provider reported the split, whether the orders went out by themselves (the orders message, or the log line `ib orders after a recorded split`), and if nothing went out, the final message and that the next morning's plan does not count the day toward reverse mode.
  - **Where the build departs from the design:** "Where the spec cannot be built as written" 1 to 10 of this plan, one line each; the two that an operator could notice: a `retry` pass with no run answers `idle`; the run-error message is kept per repositories object.
  - **Known limits:** the spec's "Left open" list (a split that can never be recorded holds each day it blocks, #236 item 1; a day the server never served is not held; a start-up between the cutoff and the close runs nothing; `orderDay()` and `IB_SESSION_END` stay at 16:00 on an early-close day; N5's owner answers wait for the next pass or "Resend"; after 09:30 a pass cannot fetch a missing last close; the run-error message may come once more after a restart), and L1 accepted (195.6 first half).
  - **Measured:** this plan's blast-radius tables, the smoke's count (Task 12), the demo seed's 195/195 (Task 13).
  - **The PR's closing list, with evidence:** closes **#195** (195.1 Tasks 5, 6, 7: `ib-waiting-send.test.ts`, `split-calendar-job(-send).test.ts`, `http-split-calendar-dismiss.test.ts`, the smoke's IBSZ; 195.2 Task 6 `split-calendar-notice-gone.test.ts`; 195.3 Task 8 `split-recorder-alone.test.ts`; 195.4 closed as by design (documented in `split-expected.md`); 195.5 Tasks 3 and 10 `ib-day-kinds.test.ts`, `ib-startup.test.ts`; 195.7 Task 3 `ib-day-expected-split-gate.test.ts`; 195.9 closed as decided (D4); 195.10 built by G2 (155.2); 195.11 Task 9 `split-decisions-board-run.test.ts`; 195.6 and 195.8 were G1's) and **#154** (154.3 Tasks 1, 3, 5: `ib-day-hold.test.ts`, `ib-day-first-block.test.ts`, the after-split split-pending test; its last open item). **#194 stays open** until the owner reports 194.10 and 194.11 (194.12 answered by Task 10; 194.1 to 194.9 are G11's and G12's). #236 keeps item 1. #224: add G4's Telegram keys (`ib-skipped*`, `ib-skipped-retry`, `ib-skipped-held`, `ib-unsent-final`, `calendar-gone-sent`) and the web keys (`ib.expected.text`, `settings.splits.state.run`) to the Korean review.
- [ ] **Step 2:** `bun run typecheck && bun test` (the docs checker); expected PASS.
- [ ] **Step 3: Commit.** `git commit -m "docs: the design record and followups of the IB split mornings (G4)"`

---

## Self-review

- **Spec coverage:** decision 1 (Tasks 1 clock, 3 kinds and crons, 10 start-up, 11 early close), 2 (1 hold rule and lift, 3 the skip and hold, 4 final message), 3 (3), 4 (5 sender, 6 read, 7 dismissal), 5 (2 text, 6 wiring), 6 (7 docs; no rule), 7 (8), 8 (9), 9 (14), 10 (4), 11 (14), 12 (no migration: Global Constraints); the texts (2, 7, 9); the tests list (1 to 11); the smoke (3 changes, 12 new); the docs (each task, 14); deploy notes and closing list (14).
- **Type consistency:** `IbPassKind`, `sessionCloseOf`, `retryUntilOf`, `passKindAt` (1, 3, 4, 5, 10, 11); `removeDayHold`, `isDayHoldOf`, `liftDayHold` (1, 3, 4, 5); `IbMorningResult` with `idle`/`over`, `runIbMorning(deps, { kind })`, `runIbSlot`, `ibMorningLine` (3, 10, 11); `skippedDay(deps, id, today, asked, retried?)`, `servedToday`, `DAY_HOLD_REASONS`, `IbOutcome`, `waitingNotice` (3, 4); `unsentAtFinal`, `noticeOnce` (4); `renderIbSkipped(..., until)`, `renderIbWaiting`, `renderIbUnsentFinal` (2, 3, 4, 11); `sendWaitingOrders(deps, ticker, also?)`, `IbWaitingSendDeps` (5, 6, 7); `notifySplitCalendar(deps, today, sent?)` (6); `RecordedContext.alone` (8); `EntryState 'run'`, `BoardRepos.ibRunRepo/ibCorrectionRepo` (9); `runIbStartupPass`, `calendarBehind`, `IbStartupResult` (10).
- **Proportion:** bodies appear only for the pass, `planRun`'s routing and `skippedDay`; every other step is a signature, a rule and its tests with the spec's values.
