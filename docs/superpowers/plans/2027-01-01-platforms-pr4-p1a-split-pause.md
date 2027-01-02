# A split pauses every run (platforms PR 4, piece 1a) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A detected split pauses every active run on its ticker, of every strategy, tells the owner once what to cancel and what to answer, and only his answer or his Resume lets the run go on and sends today's orders again.

**Architecture:** One stored row per run and split event (`run_split_events`) beside a pause cause on `strategy_runs`. One read, `openSplitFor`, finds the split that stops a run (recorded, pending, due, a price jump, a removed one); one writer, `openSplitEvents`, pauses and tells; one way back, `resumeRun`, followed by `sendToday`, one function per strategy. The strategy code then loses its own hold steps, jump holds and releases.

**Tech Stack:** Bun, TypeScript, Drizzle over MariaDB 11, Hono, grammY, React, `bun test`.

**Spec:** `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (the **design**). Section numbers below are its sections; "row 17" is a row of its table in section 8.

**The owner's decisions, as the design quotes them:**

- "But remember these. - a split detection pauses all run with all strategies."
- "A price jump is only noticed on a ticker that an active Infinite Buying run holds. -> a price jump is noticed on a ticker that has any run with any strategy."
- "After user verification, same day order is possible, if platform accepts order on that day."
- "Split always pauses every afftected run. Only user resumes the paused runs. Keep notifying user about the paused runs, once per day."

**The plan's files.** This file is the index: constraints, cut, shared interfaces, coverage. Every task is in its hand's file and stands on its own text plus this file.

| File | Tasks |
| --- | --- |
| `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause-first.md` | 1 to 5 |
| `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause-a.md` | 6, 7 |
| `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause-b.md` | 8 |
| `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause-c.md` | 9 |
| `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause-d.md` | 10 to 12 |
| `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause-e.md` | 13 |
| `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause-last.md` | 14, 15 |

## Global Constraints

**The owner's working rules, and what each asks of an implementer here:**

1. "Do remove dead code." When your change takes the last caller of a function, a text key, a column or a test away, delete it in your task, unless "What goes" gives the deletion to a later task.
2. "Do removing duplicated code." Use the shared function named in "Shared interfaces". Do not write a second check of "is this split answered", "is it before the close" or "has he sold today".
3. "Do not skip simple fixes that enhance user experience." A reply that says "no" says why and what to press. If a line you touch can name the run, the order or the day, let it.
4. "Do check current code status and ignore irrelevant or invalid issues." Read the code before you follow this plan. Where a name or a line here is wrong, follow the code and say so in your report. Do not build for a case the code cannot reach.
5. "Do choose simpler fixes that can solve many of the problems together." One reader of open events for five pages is right; five readers are not.
6. "Do not make logic too complex and do lean toward user's manual intervention, giving user enough information." Never guess whether an order filled or a split is real. Say what is known and let him press.
7. "Do update documentation." The topic file that owns the behaviour changes in the same commit. Each task names its files.

**Project rules:**

- Work in your own worktree on a branch cut from `feat/split-pause`, which is cut from `main`. Nobody merges the pull request and nobody deploys.
- English only in code, comments, tests and docs. Korean only in the `ko` side of a catalog. Never a Hanzi or Cyrillic character.
- All user-facing copy goes through the en/ko catalogs, both languages in the same task. This plan gives the English text; write the Korean in the tone of its neighbours.
- No source file over about 300 lines; run `wc -l` on every file you add to. Near the limit: `apps/server/src/main.ts` 294, `packages/telegram/src/bot.ts` 273, `apps/server/src/db/repos-ib.ts` 259, `apps/web/src/pages/IbRun.tsx` 248, `apps/server/src/pipeline/day.ts` 247, `apps/server/src/pipeline/vr-day.ts` 247, `apps/server/src/domain/repo-types.ts` 239.
- `packages/*` never import `apps/*`.
- Money is bigint myriadths (`10_000n` is 1.00), never a float.
- Stored timestamps are UTC. Moments this plan adds are epoch seconds from the app's clock. Schedules and days are `America/New_York`.
- Time and `fetch` are injected. No test reaches a broker, a provider or the network.
- Strategy code says its strategy in its path (`AGENTS.md`, "Conventions").
- A migration is made with `bun run --cwd apps/server db:generate`, has a note in `docs/agentic_dev/shared/migrations.md`, and each statement edited by hand is pinned in `apps/server/test/migration-sql.test.ts`.
- Commit style `feat|fix|docs|test|refactor|chore:`. Match the comment density of the file you edit.
- **Every task is reviewed and merged into `feat/split-pause` alone, so every task ends green** from the repo root: `bun test`, `bun run typecheck`, and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` must pass after Task 15; between Task 8 and Task 15 it may be red when run as a program, while `scripts/` still typechecks.
- **No test asserts what a stub does.** A case that needs the real thing of a task running beside yours takes it as a parameter (`tell`, `steps`, `send`, `splitHooks`) and asserts the call, or it is in the task that owns the real thing, or in Task 14.
- **A test your change breaks is yours to repair in the same commit.** Each task lists the ones found by a search of `apps/server/test`, `packages/telegram/test` and `scripts` for what it renames, makes private or deletes. Search again before you commit: `grep -rlw <name> apps packages scripts`. The same holds for dead code: a renderer, catalog key, type or export that your deletion leaves without a caller goes with it.
- `bun test` runs the docs checker. A symbol or file you remove that a `Code:` line names must go from that line in the same commit: `grep -rlw <name> docs/agentic_dev`. Caps: an index 8,192 bytes, a topic file 25,600.

**Rules for tasks that run at once (6 to 10 and 13):**

- Edit only the files your task lists. If you need a change in another file, stop and report it.
- **Shared test fixtures are frozen** after Task 5: `apps/server/test/http-fakes.ts`, `day-fakes.ts`, `booking-fakes.ts`, `wire-capture-fakes.ts`, `http-fakes-books.ts`, `vr-fakes.ts`, `run-split-fakes.ts`, `run-split-answer-fixture.ts`, `split-hold-jobs-fixture.ts`, `split-pause-fakes.ts`, `repo-surface-types.ts`, and `ib-fakes*.ts` (the last one frozen for everybody but Tasks 10 to 12). Need more? Make a fixture of your own, named for your hand.
- Existing tests in `apps/server/test/` belong by name: `split-*`, `http-split-*`, `wire-split-*` to Task 6, except `split-hold-*`, which with `run-split-*`, `http-run-split*` and `wire-capture-split-hold` belong to Task 7 together with `wire-capture-status` and `live-lang-wire`; `day*`, `mr-*`, `http-mr*`, `wire-mr*` to Task 8; `vr-*`, `http-vr*`, `wire-vr*` to Task 9; `ib-*`, `http-ib*`, `wire-ib*`, `db-ib*`, `cross-check-once` and `live-lang-one-read` to Tasks 10 to 12; `dashboard*`, `http-dashboard` to Task 13. In `packages/telegram/test/`: `splits` to Task 6; `split-pause`, `split-holds`, `bot*` to Task 7; `digest` to Task 8; `vr` to Task 9; `ib*` to Tasks 10 to 12. `i18n.test.ts` compares the catalogs and needs no edit. A red test that is not yours: report it, do not edit it.
- **When two of these tasks meet:** the one merged second first takes `feat/split-pause` in and runs the whole suite again. What turns red only by the meeting (a stub that is real now, one notice more) it repairs, in whichever test file, and names it in the report.
- Old functions that "What goes" gives to Task 14 stay as they are and keep their tests until then.

**How tests are written here.** A comment in a test body is its setup. `TODAY` is `2027-02-10` (a Wednesday), `PREV` `2027-02-09`, ticker `TQQQ`, clock 10:45 New York unless the test says otherwise. "The 2:1 split" is a `price_splits` row of `TODAY`, 2 for 1, source `provider`. "The jump" is a close of `PREV` of `1_201_000n` and a stored price of today of `604_000n` at 04:31. "The due entry" is an open calendar entry of `TODAY`. "The pending split" is a pending row of `TODAY`. Assertions are given; they stand.

## Review Focus

1. **He presses an old button.** A question's [60 shares] button is pressed after the ratio was amended or the event closed: nothing is stored, and the reply says what is open now. Pinned in Task 7, `an old confirm button stores nothing and names the question that is open`.
2. **The run is closed while its question is open.** No daily line, no repeated question, and the button says that the run is closed. Pinned in Task 7, `a closed run with an open event is silent`, and Task 5, `resume refuses a closed run`.
3. **The provider is down when he presses Resume.** The look for a jump throws or times out: Resume is decided on the stored prices and works. Pinned in Task 5, `a failing look does not stop a resume`.
4. **Tickers in another spelling.** A run created as ` tqqq` is paused by a split recorded for `TQQQ`, and both are one turn of the jump step. Pinned in Task 4, `a run whose ticker is stored in lower case is paused too`, and Task 6, `two spellings of one ticker are looked at once`.
5. **A reverse split leaves less than one share of a voided order.** 5 shares after 1 for 10 are 0: the order is listed as it was sent, without "0 shares at" behind it. Pinned in Task 5, `an order that scales to no share has no new figures`.

## The cut

| # | Hand | Task | Waits for | Effort (`anthropic/claude-sonnet-5-6`) |
| --- | --- | --- | --- | --- |
| 1 | First | Event table, pause columns, voided parts, repositories, fakes | nothing | `#high` |
| 2 | First | The shared price functions, `jumpOn`, and the moved send and close-notice code | nothing | `#medium` |
| 3 | First | `openSplitFor`, the fill gate, the answers of MR and VR | 1, 2 | `#high` |
| 4 | First | The pause, `openSplitEvents`, the first start | 3 | `#high` |
| 5 | First | `resumeRun`, the hooks, today's answer, orders out, the stubs | 3 | `#high` |
| 6 | A | The jump step, the recorder's step, the split calendar | 4, 5 | `#high` |
| 7 | A | Messages, questions, buttons, the daily line, `/status` | 4, 5 | `#high` |
| 8 | B | Mean reversion | 4, 5 | `#high` |
| 9 | C | Value Rebalancing | 4, 5 | `#high` |
| 10 | D | IB: status, answers, removal, close notice | 4, 5 | `#high` |
| 11 | D | IB: the passes, the jump, `sendIbToday` | 6, 7, 10 | `#high` |
| 12 | D | IB: the second list of a day | 11 | `#high` |
| 13 | E | Web and Dashboard | 4, 5 | `#high` |
| 14 | Last | Wiring, deletions, second migration, tests across strategies | 6 to 13 | `#high` |
| 15 | Last | e2e stories, `AGENTS.md`, indexes, sweep | 14 | `#high` |

**At once:** 1 and 2; then 3; then 4 and 5; then 6, 7, 8, 9, 10 and 13 (six, the most allowed); 11 starts when 6, 7 and 10 are merged, beside what is left of 8, 9 and 13; 12 after 11; then 14; then 15. The longest chain has eight tasks: 1, 3, 4 (or 5), one of 6, 7 and 10, then 11, 12, 14, 15.

Task 11 needs 6 because it deletes `storePassPrices` and `serveStoredPrice`, whose work the real `lookForJumps` and `testJumpNow` take over, and 7 because its tests read the lines of the real `sendPauseLines`.

**15 tasks, where the design guesses 11 to 13.** The first hand has five instead of three or four: it holds every shared function for real, so the six tasks after it test against working code, and its parts 1/2 and 4/5 run side by side. A is two tasks with no file in common instead of two in a row.

**Real or stub after the first hand.** Real: `openSplitFor`, `answerSplit`, `openSplitEvents` (pausing, closing as `gone`, the automatic answer), `resumeRun`, `confirmNoSplit`, `countSplit`, `ordersOutOf`, `stopForFills`, `splitPauseLine`, and `sendMrToday`, `sendVrToday`, `sendIbToday` with today's behaviour. Stubs that do nothing until their hand fills them: `tellSplitEvent` and `sendPauseLines` (Task 7), `testJumpNow` and `lookForJumps` (Task 6), `renderTodayAnswer` (a plain English line until Task 7).

### Who edits what

Checked against the code at `336256a1`: no file is listed by two tasks that can run at once.

| Task | Source | Topic files in `docs/agentic_dev/` |
| --- | --- | --- |
| 6 | `apps/server/src/wire/split-jump.ts`, `apps/server/src/pipeline/split-recorded.ts` (new), `apps/server/src/pipeline/split-calendar.ts`, `apps/server/src/http/routes/split-calendar.ts`, `apps/server/src/wire/split-calendar-notice.ts`, `apps/server/src/wire/split-notice.ts`, `apps/server/src/wire/split-notice-holds.ts`, `packages/telegram/src/splits.ts`, `packages/telegram/src/i18n-split-recorded.ts` | `shared/splits.md`, `shared/split-calendar.md`, `shared/split-calendar-notice.md`, `shared/split-notice.md`, `shared/prices-and-closes.md` |
| 7 | `apps/server/src/wire/split-tell.ts`, `apps/server/src/wire/split-hold-actions.ts`, `apps/server/src/wire/split-hold-ask.ts`, `apps/server/src/wire/split-hold-text.ts`, `apps/server/src/wire/split-hold-status.ts`, `apps/server/src/pipeline/split-hold-step.ts`, `apps/server/src/wire/capture-status.ts`, `apps/server/src/http/routes/run-splits.ts`, `packages/telegram/src/bot.ts`, `packages/telegram/src/split-holds.ts`, `packages/telegram/src/i18n-split-holds.ts`, `packages/telegram/src/split-pause.ts`, `packages/telegram/src/i18n-split-pause.ts` | `shared/run-split-holds.md`, `shared/run-split-holds-answer.md`, `shared/run-split-holds-jobs.md`, `shared/notices.md` |
| 8 | `apps/server/src/pipeline/day.ts` (with `MorningSteps`), `apps/server/src/pipeline/mr-day-plan.ts`, `apps/server/src/pipeline/mr-send-today.ts`, `apps/server/src/http/routes/mr-runs.ts`, `apps/server/src/http/routes/mr-runs-status.ts`, `packages/telegram/src/digest.ts`, `packages/telegram/src/i18n-digest.ts`, `packages/telegram/src/i18n-mr.ts` | `strategies/mr/` except `web*.md` |
| 9 | `apps/server/src/pipeline/vr-day*.ts`, `apps/server/src/pipeline/vr-send-today.ts`, `apps/server/src/domain/vr/` (not `repo-types.ts`), `apps/server/src/wire/vr-status.ts`, `apps/server/src/http/routes/vr.ts`, `packages/telegram/src/vr.ts`, `packages/telegram/src/i18n-vr.ts` | `strategies/vr/` except `web*.md` |
| 10 to 12 | `apps/server/src/domain/ib/`, `apps/server/src/wire/ib-*.ts`, `apps/server/src/pipeline/ib-*.ts`, `apps/server/src/http/routes/ib*.ts`, `apps/server/src/sim/ib-sim-*.ts`, `packages/telegram/src/ib*.ts`, `packages/telegram/src/i18n-ib*.ts` | `strategies/ib/` except `web*.md` |
| 13 | `apps/web/`, `apps/server/src/domain/dashboard.ts` | `shared/dashboard.md`, `shared/run-split-holds-web.md`, `web*.md` of the three strategies |

Before them: Task 4 alone edits `apps/server/src/domain/ib/cancel-day.ts`, `apps/server/src/domain/run-pause.ts` and its three `wire/` files; Task 5 alone `packages/telegram/package.json`, `packages/telegram/src/i18n.ts` and `apps/server/src/http/app.ts`. After them: Task 14 alone `apps/server/src/db/`, `apps/server/src/domain/vr/repo-types.ts` and the two IB files with `holdReason`; Task 15 alone the last renderers of `packages/telegram/src/split-holds.ts`.

Files several hands read and nobody edits between Task 5 and Task 14: `apps/server/src/domain/vr/repo-types.ts`, `packages/telegram/package.json`, `apps/server/src/http/app.ts`, `apps/server/src/main.ts`, `apps/server/src/domain/run-split-*.ts`, `apps/server/src/domain/split-*.ts`, `apps/server/src/domain/repo-types*.ts`, `apps/server/src/db/`, `packages/telegram/src/i18n.ts`, `apps/server/src/wire/run-resume.ts`, `apps/server/src/wire/split-events.ts`, `apps/server/src/pipeline/send-today.ts`, `apps/server/src/pipeline/close*.ts`, `docs/agentic_dev/shared/split-pause.md`, `docs/agentic_dev/shared/runs-and-locks.md`, every index `README.md` but that of `strategies/ib/`, which names a file Task 11 deletes.

Of `scripts/`, Task 7 may edit `scripts/e2e-split-holds-mr-ratio.ts` and Tasks 10 to 12 `scripts/e2e-ib-*.ts` and `scripts/demo-seed-splits.ts`, each only to keep them compiling.

## Shared interfaces

Exact names. `ISODate` is from `@st/core`, `LangSource` from `@st/telegram/i18n`. Each is marked with the task that creates it.

### Stored (Task 1)

`run_split_events`, primary key (`run_id`, `effective_on`):

| Column | Type |
| --- | --- |
| `run_id` | int, not null |
| `effective_on` | date, not null |
| `found` | enum `missing`, `jump`, `due`, `pending`, `recorded`, `removed`, not null |
| `numerator`, `denominator` | int, null |
| `seen_json` | text, null; bigint prices as strings |
| `was` | enum `active`, `paused`, not null |
| `opened_at` | bigint, epoch seconds, not null |
| `told_at`, `asked_at`, `closed_at` | bigint, epoch seconds, null |
| `voided_json` | text, null; a JSON array of `mr_orders` ids |
| `orders_wait`, `had_fills` | boolean, not null, default false |
| `closed_by` | enum `answered`, `resumed`, `gone`, null |

`strategy_runs.pause_cause` varchar(16) null and `strategy_runs.pause_line_on` date null. `ib_day_plans.voided` int not null default 0; the unique index `ib_day_plans_day_part_unique` covers (`run_id`, `trade_date`, `part`, `voided`).

```ts
// apps/server/src/domain/run-split-types.ts
export type RunPauseCause = 'split'
export type SplitFound = 'missing' | 'jump' | 'due' | 'pending' | 'recorded' | 'removed'
export type SplitClosedBy = 'answered' | 'resumed' | 'gone'
export interface SplitEventRow {
  runId: number; effectiveOn: ISODate; found: SplitFound; numerator: number | null; denominator: number | null
  seen: JumpSeen | null; was: 'active' | 'paused'; openedAt: number; toldAt: number | null; askedAt: number | null
  voidedIds: number[]; ordersWait: boolean; hadFills: boolean; closedAt: number | null; closedBy: SplitClosedBy | null
}
export interface SplitEventWrite {
  runId: number; effectiveOn: ISODate; found: SplitFound; numerator: number | null; denominator: number | null
  seen: JumpSeen | null; was: 'active' | 'paused'; hadFills: boolean; at: number
  /** The open row of the same split under another day: it moves to `effectiveOn`. */
  movesFrom?: ISODate
  /** MR: the day whose `open` rows become `cancelled` with the reason `split`; their ids join `voidedIds`. */
  voidMrDay?: ISODate
  /** IB: a new open hold, or the open `split-suspected` hold turned into the owner's. */
  ibHold?: { from: ISODate; as: 'owner' | IbHoldEvidence } | 'to-owner'
}
export interface SplitEventClose {
  closedBy: SplitClosedBy; at: number; found?: SplitFound
  numerator?: number | null; denominator?: number | null    // stored when known; without one the stored ratio stays
  /** Active again, but only a run whose cause is `split` (C11). */
  activate?: boolean
  /** IB: the open holds end on this day. */
  ibHoldEndsOn?: ISODate
}
export interface SplitEventRepo {
  /** Ascending day. */
  listForRun(runId: number): Promise<SplitEventRow[]>
  listOpen(): Promise<SplitEventRow[]>
  /** One transaction. An active run becomes paused with the cause `split`. A closed row opens again: `closed_*`, `told_at`, `asked_at` and the voided ids are cleared. An open row keeps them, but `asked_at` is cleared when the ratio was unknown or another one. */
  open(w: SplitEventWrite): Promise<SplitEventRow>
  /** One transaction. Also rewrites `closed_by` of a closed row. False when there is no row. */
  close(runId: number, effectiveOn: ISODate, c: SplitEventClose): Promise<boolean>
  setTold(runId: number, effectiveOn: ISODate, at: number | null): Promise<void>
  setAsked(runId: number, effectiveOn: ISODate, at: number | null): Promise<void>
  setOrdersWait(runId: number, effectiveOn: ISODate, wait: boolean): Promise<void>
  /** Stores a whole row as given and touches nothing else, in one transaction; for the first start, and for a split answered on a run that was not stopped. With `cause`, a run that is paused gets it; its status, holds and marks stay. False, and nothing written, when the run has a row of that day: so it can be repeated. */
  put(row: SplitEventRow, cause?: RunPauseCause): Promise<boolean>
  /** Sets `pause_line_on` to `day` when it is another day or null. `before` is the old value. */
  claimPauseLine(runId: number, day: ISODate): Promise<{ claimed: boolean; before: ISODate | null }>
  restorePauseLine(runId: number, day: ISODate, before: ISODate | null): Promise<void>
}
```

`splitEventRepo: SplitEventRepo` is on every repository surface. `open` is for what was found now and pauses; `close` is for a row that is there; `put` is for the two cases neither can write.

```ts
// OrderRepo, changed: an omitted reason leaves the stored one, as today; null clears it
setStatus(id: number, status: OrderStatus, cancelReason?: string | null): Promise<void>
```
 `RunRow` and `SharedRunRow` get `pauseCause: RunPauseCause | null`. Every `updateStatus` and `updateStatusMany` writes `pause_cause = null`: a status he sets himself has no cause.

```ts
// RunSplitRepo: three changed methods, each one transaction with the answer
insert(a: NewRunSplitAnswer, and?: AnswerWrites): Promise<number>
insertWithState(a: NewRunSplitAnswer, state: RunState, ledger: (answerId: number) => NewLedgerEntry | null, and?: AnswerWrites): Promise<number>
remove(runId: number, id: number, reopen?: SplitEventWrite, restore?: RunRestore): Promise<boolean>
export interface RunRestore { state: RunState; ledger: NewLedgerEntry | null }    // an MR take-back
export interface AnswerWrites { replaces?: number; closes?: SplitEventClose & { effectiveOn: ISODate } }

// IbCancelWrite gets, beside `pause`:
event?: SplitEventWrite          // written in the same transaction; then `pause` is absent

// IbDayPlanRepo: every old read answers live parts (`voided = 0`) only. New:
fix(parts, log, opts?: { again: boolean }): Promise<number | null>   // again: section 5, "How it is stored"
voidedParts(runId: number, day: ISODate): Promise<(IbDayPartFull & { voided: number })[]>   // newest voiding first
voidedDays(runId: number, from: ISODate): Promise<{ tradeDate: ISODate; liveSince: number | null }[]>
```

### Prices (Task 2)

```ts
// packages/strategies/src/split-prices.ts, exported again by packages/strategies/src/infinite-buying.ts
export function splitBand(before: bigint, after: bigint): { ratioNum: number; ratioDen: number } | null   // moved, unchanged
export function ibCloseAt(close: IbClose, priceSplits: readonly IbPriceSplit[], morning: ISODate): bigint   // moved, unchanged

// apps/server/src/domain/split-jump.ts
export interface JumpSeen { before: bigint; beforeOn: ISODate; after: bigint; afterOn: ISODate; afterAt: number | null; ratioNum: number; ratioDen: number }
export function jumpOn(i: {
  today: ISODate; closes: readonly { tradeDate: string; close: bigint }[]
  price: { price: bigint; pricedAt: number | null } | null; splits: readonly PriceSplitRow[]
}): { effectiveOn: ISODate; seen: JumpSeen } | null

// apps/server/src/domain/reference-price.ts (moved from domain/ib/): storeReference, candleClose, candlePriceOfToday, unchanged
// apps/server/src/domain/day-window.ts
export function outsideMorningWindow(now: Date, today: ISODate): 'not-trading' | 'after-close' | 'before-morning' | null   // moved
// apps/server/src/http/close-notice.ts (renamed from http/mr-close-notice.ts)
export async function announceClosedRun(deps: HttpDeps, run: { id: number; ticker: string }, cancelled: number): Promise<void>
```

### The open split (Task 3)

```ts
// apps/server/src/domain/run-split-hold.ts
export interface HeldSplit { /* as today, but */ source: 'provider' | 'owner' | 'calendar' | 'pending' | 'prices' }

// apps/server/src/domain/split-open.ts
export type PauseStrategy = 'mr' | 'vr' | 'ib'
export interface SplitPauseRun { id: number; strategy: PauseStrategy; name: string; ticker: string; status: RunStatus; createdAt: string; pauseCause: RunPauseCause | null }
export interface OpenSplit extends HeldSplit { found: SplitFound; seen: JumpSeen | null }
export interface OpenSplitRead { open: OpenSplit | null; events: SplitEventRow[]; answers: RunSplitAnswerRow[]; splits: PriceSplitRow[] }
/** Section 2. Reads only. Null for a closed run. */
export function openSplitFor(repos: OpenSplitRepos, run: SplitPauseRun, today: ISODate): Promise<OpenSplitRead>
/** What a run list, a run page, the Dashboard and /status show; also for a run he paused himself. */
export function openSplitDto(repos: OpenSplitRepos, run: SplitPauseRun, today: ISODate): Promise<OpenSplitDto | null>
export interface OpenSplitDto {
  effectiveOn: ISODate; found: SplitFound; numerator: number | null; denominator: number | null; seen: JumpSeen | null
  /** False: nothing to answer, Resume is the action. */
  question: boolean
}
/** Every run of every strategy that is active or paused. */
export function liveRuns(repos: Pick<SplitPauseRepos, 'runRepo' | 'vrRunRepo' | 'ibRunRepo'>, ticker?: string): Promise<SplitPauseRun[]>
export function pauseRunOf(repos: Pick<SplitPauseRepos, 'runRepo' | 'vrRunRepo' | 'ibRunRepo'>, runId: number): Promise<SplitPauseRun | null>

// apps/server/src/domain/split-pause-types.ts
export type SplitPauseRepos = OpenSplitRepos & /* Pick of */ DayRepoSurface   // HttpRepoSurface and DayRepoSurface both satisfy it; pinned in apps/server/test/repo-surface-types.ts
export interface SplitPauseDeps {
  repos: SplitPauseRepos; allowedChatIds: string[]; lang: LangSource; today: () => ISODate; now?: () => Date
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  fetchPriceOfToday?: (ticker: string, date: ISODate) => Promise<PriceOfToday | null>
}
export const pauseDepsOf = (deps: DayDeps): SplitPauseDeps
export type TellWhat = 'pause' | 'gone' | 'recorded'
/** `ratioWas`: the ratio he was told before, when the event has another one now. */
export type TellSplit = (deps: SplitPauseDeps, run: SplitPauseRun, event: SplitEventRow, what: TellWhat, cancelled: IbCancelLogged | null, ratioWas?: { numerator: number; denominator: number } | null) => Promise<void>
```

Error kinds a route answers with 409 (`SPLIT_CONFLICTS`): the six of today and `split-unanswered` (new).

### Pausing (Task 4)

```ts
// apps/server/src/wire/split-events.ts
/** Section 3. Never rejects; a run that fails is logged and the others go on. Takes run locks: never call it under one. */
export function openSplitEvents(deps: SplitPauseDeps, ticker?: string, tell?: TellSplit): Promise<void>   // default tellSplitEvent
/** For one run and a split only the caller can see (IB's missing closes). */
export function openRunEvent(deps: SplitPauseDeps, run: SplitPauseRun, open: OpenSplit, tell?: TellSplit): Promise<void>

// apps/server/src/wire/split-tell.ts  (stub; Task 7)
export const tellSplitEvent: TellSplit
```

### Going on (Task 5)

```ts
// apps/server/src/domain/today-answer.ts
export interface OutOrder {
  side: 'buy' | 'sell'; type: 'loc' | 'limit' | 'market' | 'stop'; shares: number; price: bigint | null
  /** In the terms after the split; null without a ratio, after "No split", and when less than one share is left. */
  then: { shares: number; price: bigint | null } | null
}
export interface TodayFill { side: 'buy' | 'sell'; shares: number; price: bigint; waiting: boolean }
export type NoOrdersWhy = 'after-close' | 'not-trading' | 'before-morning' | 'no-price' | 'no-close' | 'prices-pending' | 'deleted-fills' | 'already-out' | 'own-pause' | 'step-due' | 'inactive' | 'nothing-due' | 'failed' | 'off'
export type TodayAnswer =
  | { kind: 'sent'; same: boolean }                        // same: "Nothing changed. Place again only what you cancelled."
  | { kind: 'none'; why: NoOrdersWhy }
  | { kind: 'fill'; fills: TodayFill[]; voided: OutOrder[]; numerator: number | null; denominator: number | null }
export function scaleOrders(orders: readonly OutOrder[], ratio: { numerator: number; denominator: number } | null): OutOrder[]

// apps/server/src/domain/orders-out.ts
/** What he may have at the broker for the run today: MR the open rows of today, or those the event voided (of two voidings, the newer one's); VR the open rungs; IB the day's newest parts, live or voided. */
// `followedAnswerId` (VR) is passed ONLY for the answer just stored by the act that calls: the ladder is then read without it, in the terms
// he placed it, and `scaleOrders` adds the new ones (Task 9's `fill` answer). A later plain Resume passes none: the ladder already reflects
// older answers.
export function ordersOutOf(repos: SplitPauseRepos, run: SplitPauseRun, today: ISODate, followedAnswerId?: number): Promise<OutOrder[]>

// apps/server/src/domain/today-fills.ts
export function fillsOfToday(repos: SplitPauseRepos, run: Pick<SplitPauseRun, 'id' | 'strategy'>, today: ISODate): Promise<TodayFill[]>
/** The fill rule of section 5 for MR and VR. `deleted-fills`: an event with `hadFills` was closed today by an answer with figures. */
export function stopForFills(repos: SplitPauseRepos, run: SplitPauseRun, today: ISODate): Promise<{ stop: null | 'fill' | 'deleted-fills'; fills: TodayFill[] }>

// apps/server/src/wire/run-resume.ts
export interface SplitHooks { look(ticker: string): Promise<void>; sendToday(runId: number): Promise<TodayAnswer> }
export interface ResumeDeps extends SplitPauseDeps { splitHooks?: SplitHooks }
export type ResumeAnswer =
  | { kind: 'resumed'; today: TodayAnswer } | { kind: 'active' } | { kind: 'refused'; code: 'split-unanswered'; split: OpenSplitDto }
  // `confirmNoSplit` only: his "no split" is gone, so the run counts the split; nothing changed. Text: `split-pause-already-counted` ({shares}).
  | { kind: 'refused'; code: 'split-counted'; shares: number }
  | { kind: 'not-found' } | { kind: 'closed' }
export function resumeRun(deps: ResumeDeps, runId: number): Promise<ResumeAnswer>
/** IB, a record after his "no split": [No split, I am sure]. A `split-unanswered` refusal whose split is `recorded` is another denied record:
 * the confirmed one is closed and this one waits for the next press. Text: `split-pause-one-more` ({ticker}, {num}, {den}, {day}). */
export function confirmNoSplit(deps: ResumeDeps, runId: number): Promise<ResumeAnswer>
/** IB, the same: [Count the split]. Other `DomainError`s of `removeIbSplitAnswer` are thrown; the caller answers them as the corrections route does. */
export function countSplit(deps: ResumeDeps, runId: number): Promise<{ kind: 'counted'; shares: number } | { kind: 'refused'; code: 'ib-cycle-closed' | 'split-not-held' } | { kind: 'not-found' }>
/** Late-bound hooks for main.ts. */
export function lateSplitHooks(): { hooks: SplitHooks; ready(h: SplitHooks): void }

// apps/server/src/http/pause-deps.ts; HttpDeps gets `splitHooks?: SplitHooks`
export function httpPauseDeps(deps: HttpDeps): ResumeDeps
// apps/server/src/pipeline/send-today.ts
export function sendToday(deps: DayDeps, runId: number): Promise<TodayAnswer>      // dispatches; a throw becomes { kind: 'none', why: 'failed' }
// apps/server/src/pipeline/mr-send-today.ts, apps/server/src/pipeline/vr-send-today.ts, apps/server/src/wire/ib-send-today.ts
export function sendMrToday(deps: DayDeps, runId: number): Promise<TodayAnswer>
export function sendVrToday(deps: DayDeps, runId: number): Promise<TodayAnswer>
export function sendIbToday(deps: SplitPauseDeps, runId: number): Promise<TodayAnswer>

// apps/server/src/wire/split-jump.ts  (stub; Task 6)
// `tell` goes to openSplitEvents; default tellSplitEvent
export function testJumpNow(deps: SplitPauseDeps, ticker: string, tell?: TellSplit): Promise<void>
export function lookForJumps(deps: DayDeps, tickers?: readonly string[], tell?: TellSplit): Promise<void>
// apps/server/src/pipeline/split-hold-step.ts  (stub; Task 7)
export function sendPauseLines(deps: DayDeps): Promise<void>

// packages/telegram/src/split-pause.ts
/** "Paused: split 2 for 1, not answered" */
export function splitPauseLine(s: { found: string; numerator: number | null; denominator: number | null; question: boolean }, lang: Lang): string
/** `a` is TodayAnswer as JSON-like data; packages cannot import it, so its shape is declared there and pinned by a type test. */
export function renderTodayAnswer(a: TodayAnswerView, lang: Lang): string
```

**How a cancel mark finds its event.** The mark of an IB day has a day of its own, `splitOn`. `pauseForSplitLocked` (Task 4) writes the event's `effectiveOn` there, not today's date as `pauseForSplit` does now: a jump between two closes, and missing closes, are dated the trading day before. An event can still move to another day afterwards (`movesFrom`), and the mark stays. So a mark and an event belong together when `near(mark.splitOn, event.effectiveOn)` holds (`apps/server/src/domain/split-calendar.ts`, three trading days). `mayFixAgain` (Task 12) asks that, and never for equal days.

**Lock order:** a ticker's jump turn first, a run lock second, a send turn last. `openSplitEvents`, `testJumpNow`, `lookForJumps`, `resumeRun`, `sendToday` are never called under a run lock.

**Catalog keys.** Telegram: `split-pause-*` (Tasks 5 and 7, `packages/telegram/src/i18n-split-pause.ts`), `digest-again-*` (8), `vr-again-*` (9), `ib-again-*` (12). Web: `splitPause.*` (13). **Callbacks:** `sp:r:<runId>:<day>` Resume, `sp:k:<runId>:<day>` Count the split, `sp:s:<runId>:<day>` No split, I am sure; `sp:c` and `sp:n` as today.

### The wire, as the web gets it

Bigints are strings (`jsonBig`), in myriadths.

| Route | Answer | Task |
| --- | --- | --- |
| `GET` run lists and details of MR, VR, IB, `GET /api/dashboard` | each run has `splitHold: OpenSplitDto \| null` and `pauseCause: 'split' \| null`; IB loses `holdReason`, and its detail's `splitHold` of today (trigger and prices) gives its name to this one, which carries the prices in `seen` | 8, 9, 10, 13 |
| `PATCH /api/mr/runs/:id`, `/api/vr/runs/:id`, `/api/ib/runs/:id` with `{ status: 'active' }` | 200 `{ ok: true, today: TodayAnswer }`; 409 `{ error: 'split-unanswered', split: OpenSplitDto }` | 8, 9, 10 |
| `POST /api/mr/runs/bulk-status` with `active` | `{ updated, refused: { id, name, split: OpenSplitDto }[] }` | 8 |
| `GET /api/runs/:id/split` | as today; `hold` also has `found`, `seen`, `question`; new `fillsAfter: { date: ISODate; count: number }[]` | 7 |
| `POST /api/runs/:id/split-answers` | 201 `{ answer, today: TodayAnswer }`; `split-fills-after` also carries `fillsAfter` | 7 |
| `DELETE /api/runs/:id/split-answers/:answerId` | 200 `{ shares: number }` (was 204) | 7 |
| `DELETE /api/ib/runs/:id/splits/:date` | 200 `{ paused: OpenSplitDto }` when a due or pending split, or a price jump, near the removed day still stands, else 204 | 10, 13 |
| `POST /api/ib/runs/:id/split-confirm-none` (new) | as the PATCH | 10 |
| `POST /api/ib/runs/:id/split-count` (new) | 200 `{ shares }`; 409 `{ error: 'ib-cycle-closed' }` | 10 |
| `POST /api/ib/runs/:id/corrections`, `POST /api/ib/runs/:id/splits` | as today, and `today: TodayAnswer` when the entry resumed the run | 10 |
| `GET` of an opened IB cycle day | as today, and `voided: { n: number; fixedAt: number; orders: IbOrderDto[] }[]` | 12 |

## What the migrations write

**First migration (Task 1, `0062`).** The new table and columns; the changed unique index; then by hand:

1. Every row of `run_split_asks` of a run that is not closed becomes an event: `found` is `recorded` when `price_splits` has a row of the run's ticker and that day, else `due`; the ratio of that row, or of a readable `split_calendar` row of the day, else null; `was` is the run's status; `opened_at` and `asked_at` are the time it was asked; `told_at` null.
2. Such an event is closed (`closed_by` `answered`, `closed_at` the answer's time) when `run_split_answers` has a row of the run within six calendar days of it. Only the day of a question is stored, and the closing flag alone never counts as an answer (`openSplitFor` reads the answers), so the wide window can hide nothing.

An open event on an active MR or VR run is the "cut off" case of section 1: the first `openSplitEvents` pauses the run and tells him once.

**The first start (Task 4, `ensureSplitPause` in `apps/server/src/wire/split-pause-from.ts`).** In code and not in SQL, because it needs trading days and `cycleAssumes`. It runs while the setting `splitPauseFrom` is absent, before any job, and a failure stops the start like a failed migration:

1. Each IB run that is paused and has an open `split-suspected` hold: an event of the day `holdSplitOn(hold)`, `found` `jump` or `missing` by its trigger, `seen` from its two prices, `was` `active`, `told_at` now; cause `split`.
2. Each `price_splits` row of source `owner`: a closed event (`found` `recorded`, `answered`) for every live run that counts it: IB when `cycleAssumes` its day, MR and VR when an answer near the day has figures or was automatic.
3. Last, `splitPauseFrom` = today.

Steps 1 and 2 write with `splitEventRepo.put`, step 1 with the cause `split`. `put` leaves a day that has a row alone, and a row and its cause are one transaction. So a start that failed halfway is simply run again.

**Second migration (Task 14, `0063`).** Drops `ib_runs.hold_reason` and `run_split_asks`. Both run at the same first start, so step 1 of the first start reads holds, never `hold_reason`.

## What goes

| Goes | File | Task |
| --- | --- | --- |
| `splitSuspected`, `splitJumpOf` (its missing-closes check stays as `closesMissing`) | `apps/server/src/domain/ib/split-check.ts` | 11 |
| `releaseExplainedHold`, `pauseForSplit`, `pauseForJump` | `apps/server/src/domain/ib/split-hold.ts` | 10 (the first), 11 |
| `explainsHold`, `coversHold` | `apps/server/src/domain/ib/split-hold-rule.ts` | 10 |
| `releaseExplainedSiblings` | `apps/server/src/domain/ib/split-others.ts` | 10 |
| `releaseSplitHold` | `apps/server/src/domain/ib/corrections.ts` | 10 |
| `releaseExplainedHolds` | `apps/server/src/wire/ib-after-split.ts` | 10 |
| The `active` branch and the answer `split-hold` of `setIbStatus`; the code `ib-split-hold` | `apps/server/src/domain/ib/runs.ts`, `apps/server/src/http/routes/ib.ts`, `apps/web/src/` | 10, 13 |
| Every reader of `holdReason` | `apps/server/src/domain/ib/`, `apps/server/src/wire/ib-*.ts`, `apps/web/src/` | 10, 13 |
| `splitHoldView` and its type `IbSplitHoldView` of the server | `apps/server/src/domain/ib/view.ts`, `apps/server/src/domain/ib/view-types.ts` | 10 |
| `renderIbSplitHold`, `IbSplitHoldView`, `IbSplitHoldSent`, the keys `ib-split-head*`, `ib-split-closes`, `ib-split-nobars*`, `ib-split-premarket`, `ib-split-sent-cancel`, `ib-split-cancel-list` (`ib-split-answer` stays: `packages/telegram/src/ib-day.ts` uses it) | `packages/telegram/src/ib.ts`, `packages/telegram/src/ib-skipped.ts`, `packages/telegram/src/ib-views.ts`, `packages/telegram/src/i18n-ib.ts` | 11 |
| `holdSplitJumps` and its file, `storePassPrices`, `serveStoredPrice`, `PriceEnv`'s old home, `holdForJump`, `sendHoldMessage` | `apps/server/src/wire/ib-split-jump.ts`, `apps/server/src/wire/ib-price-today.ts`, `apps/server/src/pipeline/ib-day-paused.ts`, `apps/server/src/wire/ib-day-cancel.ts` | 11 |
| The case "a recorded split the part does not assume" of `cancelDueDays` | `apps/server/src/wire/ib-due-cancels.ts` | 11 |
| `held`, the calls of `holdStep` and `holdStepOfPaused`, the second `loadSplitHold` | `apps/server/src/pipeline/day.ts` | 8 |
| `SplitHeld`, `heldText`'s split case, the same calls | `apps/server/src/pipeline/vr-day.ts` | 9 |
| The branch `unchanged`; the early return after "No split" | `apps/server/src/pipeline/mr-send-today.ts`, `apps/server/src/pipeline/vr-send-today.ts` | 8, 9 |
| `holdOf` | `apps/server/src/wire/vr-status.ts` | 9 |
| `splitHoldStatusLines`; `renderSplitHoldStatusLine` with the key `split-hold-status-line` | `apps/server/src/wire/split-hold-status.ts`; `packages/telegram/src/split-holds.ts`, `packages/telegram/src/i18n-split-holds.ts` | 7 |
| The notice kind `vr-split-held` (a varchar: no migration) | `apps/server/src/db/schema-vr.ts`, `apps/server/src/domain/vr/repo-types.ts` | 14 |
| `renderSplitHoldAutoLine`, `renderSplitHoldNoRatioQuestion`, their keys `split-hold-auto-line` and `split-hold-question-no-ratio`; the notice kind `split-hold-auto` | `packages/telegram/src/split-holds.ts`, `packages/telegram/src/i18n-split-holds.ts`; `apps/server/src/pipeline/split-hold-step.ts` | 14 |
| `renderSplitHoldQuestion`, `renderSplitHoldDigestLine`, `SplitHoldQuestionView`, their keys `split-hold-question`, `split-hold-digest-line`, `split-hold-source-*` (two e2e scripts use them until their repair) | `packages/telegram/src/split-holds.ts`, `packages/telegram/src/i18n-split-holds.ts` | 15 |
| `askSplitHold` and its file | `apps/server/src/wire/split-hold-ask.ts` | 7 (its use), 14 (the file, with `holdStep`) |
| `holdStep`, `holdStepOfPaused`, `sendHeldLine`, `HoldStep` (`closeThrough` stays) | `apps/server/src/pipeline/split-hold-step.ts` | 14 |
| `makeSplitHoldStart`, `makeAfterSplitAnswer` and their file | `apps/server/src/pipeline/split-hold-jobs.ts` | 14 |
| `lateAfterSplitAnswer`, `HttpDeps.afterSplitAnswer`, `httpPriceEnv` | `apps/server/src/wire/split-hold-actions.ts`, `apps/server/src/http/app.ts` | 14 |
| `loadSplitHold`, `splitHoldOf`, `applyingSplits`, and a type of the file that nothing names then | `apps/server/src/domain/run-split-hold.ts` | 14 |
| `splitHoldBadge`, `withSplitHold` and their file | `apps/server/src/domain/run-split-badge.ts` | 14 |
| `asked`, `markAsked`, `runSplitAsks` | `apps/server/src/db/repos-run-splits.ts`, `apps/server/src/db/schema-run-splits.ts`, `apps/server/src/domain/run-split-types.ts` | 14 |
| `hold_reason`, `IbRunRow.holdReason`, the parameter `holdReason` of `ibRunRepo.updateStatus`, `IbCancelWrite.pause` with evidence | `apps/server/src/db/schema-ib.ts`, `apps/server/src/db/repos-ib.ts`, `apps/server/src/db/repos-ib-plan.ts`, `apps/server/src/domain/ib/repo-types*.ts`, `apps/server/src/domain/ib/runs.ts`, `apps/server/src/sim/ib-sim-parts.ts` | 14 |
| Tables `run_split_asks`, column `ib_runs.hold_reason` | migration `0063` | 14 |

## Coverage

Test files are in `apps/server/test/` unless a path is given. Row tests are named `row <n>: ...`.

| Case | Task | Test file |
| --- | --- | --- |
| Rows 1 to 8, 27 to 29 | 8 | `mr-split-rows.test.ts` |
| Rows 36, 39, 42, 43 | 8 | `mr-split-state-rows.test.ts` |
| Rows 9 to 16, 30 to 32 | 9 | `vr-split-rows.test.ts` |
| Rows 37, 40; 42 and 43 for VR | 9 | `vr-split-state-rows.test.ts` |
| Rows 18 to 26 (written, voided, resumes) | 10 | `ib-split-rows.test.ts` |
| Rows 17, 33, 34, 35, 38, 41, 44 | 11 | `ib-split-day-rows.test.ts` |
| "New list" of rows 17 to 26 | 12 | `ib-second-list.test.ts` |
| Column "Message" of rows 1 to 44 | 7 | `split-tell-rows.test.ts` |
| Parts B and C against a recorded split and a jump | 8, 9, 10, 11 | the same files, each row run for both |
| The three rules below the table | 4 (found, ratio), 7 (repeat, question again), 8 and 9 (a fill after the close is refused until he answers, MR and VR) | `split-events.test.ts`, `split-tell.test.ts`, `mr-split-rows.test.ts`, `vr-split-rows.test.ts` |
| Row 21's own text and daily line; row 25's old and new ratio | 7; the old ratio is handed on by 4 | `split-tell-rows.test.ts`, `split-pause-lines.test.ts`; `split-events.test.ts` |
| N1, N2 | 4 | `split-events.test.ts` |
| N3 | 4 (MR, VR), 10 (IB) | `split-events.test.ts`, `ib-split-rows.test.ts` |
| N4 | 8, 9, 11 | `mr-split-lock.test.ts`, `vr-split-lock.test.ts`, `ib-split-lock.test.ts` |
| N5 | 7 | `split-tell.test.ts` |
| N6 | 7, 14 | `split-pause-lines.test.ts`, `split-pause-all.test.ts` |
| N7 | 6 (found and told once, through `tell`), 14 (the real message) | `split-jump-step.test.ts`, `split-pause-all.test.ts` |
| N8 | 8, 9, 12 | `mr-send-today.test.ts`, `vr-send-today.test.ts`, `ib-second-list.test.ts` |
| Two findings in one pass; one pause of two fails | 4 | `split-events.test.ts` |
| "No split" with fills of yesterday and today; figures refused with the steps | 3, 8, 9 | `run-split-answer-open.test.ts`, `mr-send-today.test.ts`, `vr-send-today.test.ts` |
| A record after "no split" | 8 (MR), 9 (VR, new cycle), 10 (IB, ended cycle) | the row files (rows 8, 16, 26) |
| Jumps: one ticker with only MR, only VR | 6 | `split-jump-step.test.ts` |
| Three strategies on one ticker, 04:30, first at 07:30, both jobs at once | 14 | `split-pause-all.test.ts` |
| No shares, each strategy; next plan in the new terms | 8, 9, 11 | the row files (42 to 44) |
| No price or close; split in the same request; "No split" and tomorrow's closes; 15% edges | 2 (edges), 3, 6 | `split-jump.test.ts`, `split-open.test.ts`, `split-jump-step.test.ts` |
| An IB run with shares: as today | 11 | `ib-split-block.test.ts` |
| The notice of a fractional move | 6 | `split-jump-step.test.ts` |
| Event write of an MR run fails on a jump; record after a ladder went out | 8, 9 | `mr-split-lock.test.ts`, `vr-send-today.test.ts` |
| The second list after a jump dated the trading day before, and after an event that moved | 4 (the mark), 12 | `split-events.test.ts`; `ib-may-fix-again.test.ts`, `ib-second-list.test.ts` |
| A second IB list, all sentences | 12 | `ib-second-list.test.ts`, `ib-second-list-more.test.ts` |
| An old take-profit filled before the cancel | 12 | `ib-second-list-fills.test.ts` |
| His own pause, no second list | 12 | `ib-second-list-more.test.ts` |
| No hang; two callers, one finding | 14; 6 | `split-pause-all.test.ts`; `split-jump-step.test.ts` |
| A removed split | 4, 10, 14 | `split-events-removed.test.ts`, `ib-split-rows.test.ts`, `split-pause-all.test.ts` |
| Deleted fills | 8, 9 | `mr-send-today.test.ts`, `vr-send-today.test.ts` |
| The daily line | 7 (the lines); 8 (the job calls for them, on a holiday too); 11 (the 08:00 pass, `ib-paused` beside it); 14 (the trigger pressed twice: one line) | `split-pause-lines.test.ts`; `day-pause-lines.test.ts`; `ib-day-pause-lines.test.ts`; `split-pause-all.test.ts` |
| A failing send, each strategy; no second cancel message | 7, 11 | `split-tell.test.ts`, `ib-split-day-rows.test.ts` |
| The Telegram button | 7 | `split-hold-actions-resume.test.ts` |
| A first start that fails between its steps 1 and 2 and is run again | 4 | `split-pause-from.test.ts` |
| Every list served and the outside calendar says closed: the changed books are still told | 11 | `ib-day-market-closed.test.ts` |
| Migration; first start | 1, 4 | `db-split-events-migration.test.ts`, `split-pause-from.test.ts` |
| End to end | 15 | `scripts/e2e-split-pause.ts` and the changed stories |

## Planner's calls

1. **15 tasks**, see "The cut".
2. **`openSplitFor` is a new function in a new file** beside `loadSplitHold`, which Task 14 deletes. Changing the old one in place would change MR's and VR's morning before their tasks run.
3. **The IB hold and his old splits are converted at the first start, not in SQL.** The rule needs trading days. It also survives that both migrations run at the same start.
4. **`pause_cause` is a varchar**, so piece 1b adds a cause without a migration of an enum. Rows 39 to 41 are tested with a made-up cause in the fakes; the sentence that names such a cause is 1b's, as no other cause exists here.
5. **Moments are epoch seconds from the app's clock**, like `fixed_at`, so "closed today" can be tested with an injected time.
6. **The event joins IB's cancel transaction** as `IbCancelWrite.event`; `splitEventRepo.open` and `ibDayCancelRepo.cancel` share one helper, `writeEventWith(tx, w)`.
7. **Order of the 07:30 job:** trading day, outside calendar, `lookForJumps`, `openSplitEvents`, plan; `sendPauseLines` in the `finally`. **Order of an IB pass:** trading day, `sendPauseLines` (not for a pass of one run), run list, outside calendar, `lookForJumps`, `openSplitEvents`, `cancelDueDays`, run list again, the rest. The question to the outside calendar moves before the filter of served runs; it is answered once a day, so it costs at most the same one request. A pass that finds every run served and the answer "closed" now ends as `market-closed` and not as `idle`; it still does what the `idle` end does, `unsentAtFinal` in the last pass and `noticeChangedRuns`, so he hears of changed books.
8. **"MR with no row of today"** (section 5) is read as "no row of today but those cancelled for `split`". A run that answered a pending split has such rows, and it is the one that waits (row 2).
9. **The log check** knows the first list of a day by `voidedDays`: a sent row written before the live parts of its day is the send of a voided list.
10. **The reply goes where he pressed**, the web page or the chat. The orders themselves always go to Telegram.
11. **Two new IB routes**, `split-confirm-none` and `split-count`, so that the web has the two buttons the Telegram message has.
12. **The take-back route answers 200 with the count** instead of 204, as section 4 has the reply show it.
13. **`http/mr-close-notice.ts` becomes `http/close-notice.ts`**, since all three strategies use it. For VR the count is the open rungs, for IB the live orders of today.
14. **A failing first-start step stops the start.** Going on would leave a held IB run looking like one he paused himself, and Resume would then plan it in the old terms.
15. **`sendPauseLines` stays in `apps/server/src/pipeline/split-hold-step.ts`**, as the design says, although little else is left there.

16. **`put` is one method for two needs:** the event of a run already paused (first start, step 1) and a closed event on a run that was not stopped (first start, step 2; row 22). Two methods would differ by one column.
17. **The old ratio is read from the event row under the run lock, before the write,** and handed to `tellSplitEvent`. It is not stored: when that message fails, its repeat names the new ratio only.
18. **The steps of the 07:30 job are a last parameter of `runMorningPipeline`** with the real ones as default, so that its order is tested while two of them are stubs.

**Points only the owner can decide:** none. Everything above follows from the design or can be changed later without touching stored data.

## Before the pull request

Task 15 runs these and puts the output in its report:

- [ ] Every name in "What goes": `grep -rnw <name> apps packages scripts docs/agentic_dev AGENTS.md` finds nothing, or only a `## Removed or legacy` line or a migration.
- [ ] `bun test scripts/agentic-docs.test.ts` passes; no index over 8,192 bytes, no topic file over 25,600.
- [ ] Both catalogs: the tests that compare `en` and `ko` keys pass for `packages/telegram` and `apps/web`, and no key of the old texts is left unused.
- [ ] `find apps packages scripts -name '*.ts' -o -name '*.tsx' | grep -v node_modules | xargs wc -l | awk '$1 > 300'` lists nothing that `main` did not list.
- [ ] No `packages/` file imports `apps/`.
- [ ] `bun test`, `bun run typecheck`, the DB suite and `scripts/e2e.ts` pass.
- [ ] The description of the pull request lists the two migrations, that the server stops if the first-start step fails, and that IB runs now stop at every split.
