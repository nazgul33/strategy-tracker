# The MR and VR split pause (G15) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a split of its ticker, hold a mean-reversion (MR) or Value Rebalancing (VR) run until the owner answers (Confirm, Edit figures, No
split), adjust its share balance and money balance through the answer without rewriting any stored record, and resume it in the new terms.

**Architecture:** One shared migration (`run_split_answers`, `run_split_asks`) and one shared pure hold rule (`splitHoldOf`) feed per-strategy
readers: MR applies an answer to its stored state once (with a `split` ledger row and a saved layout for take-back) and its rebuild replays
through answers; VR's books and current cycle read through answers. Gates in the booking paths, the MR plan and the VR step; one answer service
behind HTTP routes and Telegram buttons; the question goes out once per run and split from the morning jobs and the split recorder.

**Tech Stack:** Bun + TypeScript, Hono, MariaDB via Drizzle 0.44, grammY, React + Vite + Tailwind, `bun:test` (happy-dom for the web).

**Spec:** `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md` (read it whole before any task; its decisions 1 to 9 and calls C1 to C10
are cited by number).

## Global Constraints

- English only in code, comments and docs; no Hanzi or Cyrillic. All user-facing copy in the en/ko catalogs (Telegram
  `packages/telegram/src/i18n*.ts`, web `apps/web/src/i18n/en.json` and `ko.json` in `localeCompare` order with the same keys and placeholders).
- Money: prices are bigint myriadths, cash in integer cents (`number`, as `RunState.cashCents` and `vr_cash_moves`); every rounding is half up
  with `roundDiv` from `@st/core/money`; never float. Shares are whole numbers.
- No source file over about 300 lines. Files at the cap get a new neighbour file instead of growing: `apps/server/src/db/schema.ts` (293),
  `packages/telegram/src/i18n.ts` (294), `apps/server/src/http/routes/runs.ts` (280), `apps/server/src/wire/capture.ts` (276),
  `apps/web/src/pages/RunDetail.tsx` (286), `apps/web/src/pages/RunsList.tsx` (280). `scripts/e2e.ts` (306) must not grow.
- Agent docs change in the same commit as behaviour (AGENTS.md "Same change"); `bun test scripts/agentic-docs.test.ts` passes after every task;
  a topic file stays under 25,600 bytes (`docs/agentic_dev/shared/split-calendar.md` is at 25,511: Task 7 splits it before editing).
- DB tests seed every row they read (`describeIf`, `getDb`, `applyMigrations`, `getRepos`); every `bun test` session with `TEST_DATABASE_URL` runs
  in its own scratch database. Test DB: `mysql://root:test@127.0.0.1:3307/st_test`; an implementer that finds it down reports BLOCKED.
- Error codes (exact): `split-held`, `split-answered`, `split-fills-after`, `split-stale`, `split-answer-used`, `split-not-held`; each is a 409
  wherever a route answers it. A new ledger kind `split`; a new order cancel reason `split`; a new settings key `splitHoldFrom`.
- IB is untouched (C7). `IB_ENGINE_VERSION` stays 5.
- Commit style `feat|fix|docs|test|refactor|chore:`; at least one commit per task.

## Review Focus

1. **A run created on the split's day or after it** (the notice's `existed` rule: `createdAt.slice(0, 10) <= effectiveOn` existed): never held.
   Test in Task 2.
2. **A split dated on a Saturday** (the provider's row or a calendar entry): the hold, the gates and C3 use the next trading day; an answer to it
   covers a provider row dated the Monday. Test in Task 2.
3. **Two pending splits on one ticker** (a calendar entry and, weeks later, another): the oldest unanswered one holds; answering it moves the hold
   to the next. Test in Task 2.
4. **A paused run** (the owner's status `paused`) is held and asked too; resuming it does not end the hold; closing it ends every question. Tests
   in Tasks 2 and 6.
5. **Telegram Confirm pressed twice, or after a web answer**: one answer stored; the second press replies with what is stored and writes nothing.
   Test in Task 6.

---

### Task 1: The answers and asks tables, their repository, fakes and the start-up key (decision 3, C2)

**Files:**
- Create: `apps/server/src/db/schema-run-splits.ts`; `apps/server/src/db/repos-run-splits.ts`; `apps/server/src/domain/run-split-types.ts`;
  `apps/server/test/run-split-fakes.ts`
- Modify: `apps/server/src/db/schema.ts` (one `export * from './schema-run-splits'` line), `apps/server/src/db/repos.ts` (spread
  `getRunSplitRepos(db)`), `apps/server/src/domain/repo-types.ts` (re-export the types), `apps/server/src/http/app.ts` (`HttpRepoSurface` gains
  `runSplitRepo`), `apps/server/test/http-fakes.ts`, `apps/server/test/day-fakes.ts`, `apps/server/test/booking-fakes.ts` (wire the fake),
  `apps/server/src/main.ts` (write `splitHoldFrom` once at start)
- Generate: `bun run --cwd apps/server db:generate -- --name run_split_answers` → `apps/server/db/migrations/0044_run_split_answers.sql` and
  `meta/0044_snapshot.json`
- Test: `apps/server/test/migration-sql-run-splits.test.ts`, `apps/server/test/db-run-splits.test.ts`, `apps/server/test/run-split-fakes.test.ts`,
  `apps/server/test/split-hold-from.test.ts`
- Docs: `AGENTS.md` (Conventions: shared tables gain `run_split_answers`, `run_split_asks`), `docs/agentic_dev/shared/migrations.md` (0044),
  `docs/agentic_dev/shared/settings.md` (`splitHoldFrom`), new `docs/agentic_dev/shared/run-split-holds.md` (header and a first section on the
  tables) with its row in `docs/agentic_dev/shared/README.md`

**Interfaces:**
- Produces (`run-split-types.ts`):
  ```ts
  export type SplitAnswerKind = 'confirmed' | 'edited' | 'none' | 'auto'
  export interface RunSplitAnswerRow {
    id: number; runId: number; ticker: string; effectiveOn: ISODate; numerator: number; denominator: number; kind: SplitAnswerKind
    sharesAfter: number | null; cashInLieuCents: number; sharesBefore: number; stateBefore: string | null; createdAt: string; createdAtMs: number
  }
  export type NewRunSplitAnswer = Omit<RunSplitAnswerRow, 'id' | 'createdAt' | 'createdAtMs'>
  export interface RunSplitRepo {
    listForRun(runId: number): Promise<RunSplitAnswerRow[]>        // ascending effectiveOn, then id
    insert(a: NewRunSplitAnswer): Promise<number>                   // a duplicate (runId, effectiveOn) throws DomainError('split-answered')
    remove(runId: number, id: number): Promise<boolean>
    asked(runId: number, effectiveOn: ISODate): Promise<boolean>
    markAsked(runId: number, effectiveOn: ISODate): Promise<void>  // idempotent
  }
  export const SPLIT_HOLD_FROM = 'splitHoldFrom'
  ```
- Produces: `getRunSplitRepos(db: Db): { runSplitRepo: RunSplitRepo }`; `makeRunSplitFake(now = Date.now): { answers: RunSplitAnswerRow[]; asks: Set<string>; runSplitRepo: RunSplitRepo }`;
  `export async function ensureSplitHoldFrom(settings: { getAll(): Promise<Record<string, string>>; set(k: string, v: string): Promise<void> }, today: ISODate): Promise<void>`
  (in `apps/server/src/wire/split-hold-from.ts`; writes only when the key is absent; a throw is logged, never fatal).

- [ ] **Step 1: Write the failing tests.** Fake: insert then `listForRun` sorted by day; duplicate `(runId, effectiveOn)` throws
  `split-answered`; `remove` true once, false after; `asked`/`markAsked` per (run, day). `ensureSplitHoldFrom`: absent key → set to today; present
  → untouched. DB-gated `db-run-splits.test.ts`: the same contract on MariaDB, `createdAtMs` numeric, `stateBefore` round-trips a 100 KB string,
  `cash_in_lieu_cents` round-trips 0 and 12_340.
- [ ] **Step 2: Run** them. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement.** Tables in `schema-run-splits.ts` following `schema-split-calendar.ts`:
  `run_split_answers` (`id` int autoincrement PK, `run_id` int not null, `ticker` varchar(16) not null, `effective_on` date string not null,
  `numerator` int not null, `denominator` int not null, `kind` mysqlEnum(`confirmed`,`edited`,`none`,`auto`) not null, `shares_after` int null,
  `cash_in_lieu_cents` bigint mode number not null default 0, `shares_before` int not null, `state_before` mediumtext null, `created_at`
  timestamp string not null defaultNow; unique index `run_split_answers_run_day_idx` on (`run_id`, `effective_on`));
  `run_split_asks` (`run_id` int not null, `effective_on` date string not null, `asked_at` timestamp defaultNow; primary key (`run_id`,
  `effective_on`)). `createdAtMs` read as `unix_timestamp(created_at) * 1000`. Generate the migration; if Drizzle's output needs a hand edit, pin
  it; pin the whole file either way in `migration-sql-run-splits.test.ts` (copy `migration-sql-split-calendar.test.ts`: one `0044_*.sql`, the
  statements, `entries[44].tag`, `when` above 43's). Call `ensureSplitHoldFrom(repos.settingsRepo, todayEt())` in `main.ts` right after
  `getRepos`.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. Expected: 0 fail.
- [ ] **Step 5: Docs** as listed. `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit** `feat: run split answers and asks tables, repository and the splitHoldFrom key (G15)`

### Task 2: The shared hold rule, the pre-fill and closes through answers (decisions 1 and 3, C1, C2, C9, C10)

**Files:**
- Create: `apps/server/src/domain/run-split-hold.ts` (pure rule and loader), `apps/server/src/domain/run-split-prefill.ts` (pure pre-fill and the
  close conversion)
- Test: `apps/server/test/run-split-hold.test.ts`, `apps/server/test/run-split-prefill.test.ts`
- Docs: `docs/agentic_dev/shared/run-split-holds.md` (sections: which splits hold a run; the pre-fill; closes through an answer)

**Interfaces:**
- Consumes: Task 1's types; `isOpen`, `answeredBy`, `near`, `tradingDaysBetween` (`apps/server/src/domain/split-calendar.ts`); `isTradingDay`,
  `nextTradingDay` (`@st/calendar`).
- Produces (`run-split-hold.ts`):
  ```ts
  export interface HeldSplit { effectiveOn: ISODate; numerator: number; denominator: number; recorded: boolean; source: 'provider' | 'owner' | 'calendar' }
  export interface SplitHoldRun { id: number; ticker: string; status: 'active' | 'paused' | 'closed'; createdAt: string }
  export function tradingDayOf(day: ISODate): ISODate                                   // the day, or the next trading day
  export function applyingSplits(i: { run: SplitHoldRun; holdFrom: ISODate | null; today: ISODate; entries: readonly SplitCalendarRow[]; splits: readonly PriceSplitRow[] }): HeldSplit[]  // oldest first
  export function answerFor(split: Pick<HeldSplit, 'effectiveOn'>, answers: readonly RunSplitAnswerRow[]): RunSplitAnswerRow | null  // near()
  export function splitHoldOf(i: Parameters<typeof applyingSplits>[0] & { answers: readonly RunSplitAnswerRow[] }): HeldSplit | null
  export interface SplitHoldRepos { priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'>; splitCalendarRepo: Pick<SplitCalendarRepo, 'listForTicker'>; settingsRepo: { getAll(): Promise<Record<string, string>> }; runSplitRepo: Pick<RunSplitRepo, 'listForRun'> }
  export async function loadSplitHold(repos: SplitHoldRepos, run: SplitHoldRun, today: ISODate): Promise<{ hold: HeldSplit | null; answers: RunSplitAnswerRow[]; splits: PriceSplitRow[] }>
  ```
  Rules (spec decision 1): a closed run, no `holdFrom`, a split dated (as `tradingDayOf`) before `holdFrom`, or a split whose day is on or before
  the run's creation day (`createdAt.slice(0, 10) >= effectiveOn` means not existed) applies nothing; a calendar entry counts only when `isOpen`,
  its ratio is readable, its day is on or before today and `answeredBy(entry, splits)` is null; a recorded row and an entry `near` each other are
  one split (the row's day and ratio; `recorded` true only for a provider row); `effectiveOn` is `tradingDayOf` of the row's or entry's day.
- Produces (`run-split-prefill.ts`):
  ```ts
  export function splitPrefill(i: { sharesBefore: number; numerator: number; denominator: number; close: { date: ISODate; close: bigint } | null; effectiveOn: ISODate; recorded: boolean }): { sharesAfter: number; cashInLieuCents: number }
  export function closeThroughAnswers(close: { date: ISODate; close: bigint }, answers: readonly RunSplitAnswerRow[], splits: readonly PriceSplitRow[], day: ISODate): bigint
  ```
  `sharesAfter = floor(sharesBefore * n / d)`; cash = `(sharesBefore * n mod d) / d` shares × the close in the new terms (the close × d / n when
  `!recorded` and `close.date < effectiveOn`), converted from myriadths to cents, half up; no close → cash 0. `closeThroughAnswers` (C9) multiplies
  by d / n for each answer that is not `none`, has no provider row `near` its day, and has `close.date < answer.effectiveOn <= day` (copy the
  shape of `ibCloseAt` in `packages/strategies/src/ib/replay.ts`, owner case).

- [ ] **Step 1: Write the failing tests** (names and expectations): `'calendar entry alone holds from its day'`; `'a provider row alone holds,
  recorded true'`; `'a row and an entry two trading days apart are one split, the row's day and ratio'`; `'a run created on the split's day is not
  held'` (Review Focus 1); `'a split before splitHoldFrom holds nothing; no splitHoldFrom holds nothing'`; `'a Saturday split holds from
  Monday; an answer dated Monday covers it'` (Review Focus 2); `'two splits: the oldest unanswered holds, then the next'` (Review Focus 3); `'a
  paused run is held, a closed run is not'` (Review Focus 4); `'an answer covers a split within three trading days whatever its ratio'` (C10);
  `'a gone or dismissed entry, an unreadable ratio, an entry after today hold nothing'`. Pre-fill: 45 shares 1-for-10 close $5.00 (old terms,
  not recorded) → 4 shares, cash = 0.5 × $50.00 = $25.00 (2500 cents); the same recorded with the close $50.00 already in new terms → 2500;
  4-for-1 of 25 → 100, cash 0; 3-for-2 of 7 → 10, cash 0.5 share × close; no close → cash 0. `closeThroughAnswers`: an answered calendar-only
  1-for-10 converts a $5.00 close dated before it to $50.00; with a provider row `near` it, unchanged; a `none` answer unchanged; a close dated on
  the split's day unchanged.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** both files (each well under 150 lines).
- [ ] **Step 4: Run** `bun test apps/server/test/run-split-hold.test.ts apps/server/test/run-split-prefill.test.ts`, then `bun test` and
  `bun run typecheck`. Expected: 0 fail.
- [ ] **Step 5: Docs.** `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit** `feat: the shared split hold rule, the pre-fill and closes through an answer (G15)`

### Task 3: MR through an answer: the adjustment, the rebuild, and the booking gates (decisions 2 and 4, C3, C5)

**Files:**
- Create: `apps/server/src/domain/mr-split.ts` (pure adjustment), `apps/server/src/domain/mr-split-gate.ts` (the gates)
- Modify: `apps/server/src/domain/recompute.ts` (`rebuildState` takes answers; `rebookFillUnlocked`, `deleteFillUnlocked`, `recalcUnlocked` read
  them and call the gate), `apps/server/src/domain/booking.ts` (`bookUnlocked` calls the gate), `apps/server/src/domain/repo-types.ts`
  (`RepoSurface` gains `runSplitRepo`, `priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'>`, `splitCalendarRepo: Pick<SplitCalendarRepo,
  'listForTicker'>`, `settingsRepo: { getAll }`), `apps/server/test/booking-fakes.ts` (the new members), the routes' 409 mapping in
  `apps/server/src/http/routes/runs.ts` (fill POST), `fills.ts`, `pending.ts`, `corrections.ts` (one shared helper, for example
  `apps/server/src/http/split-conflict.ts` `export const SPLIT_CONFLICTS: readonly string[]` and `isSplitConflict(e: unknown): boolean`), and the
  Telegram `yes:` error table in `apps/server/src/wire/capture.ts` (two catalog keys `confirm-err-split-held`, `confirm-err-split-answered` in a new
  `packages/telegram/src/i18n-split-holds.ts` `SPLIT_HOLD_CATALOG`, spread into `CATALOG`)
- Test: `apps/server/test/mr-split.test.ts`, `apps/server/test/mr-split-gate.test.ts`, `apps/server/test/http-mr-split-gate.test.ts`
- Docs: `docs/agentic_dev/strategies/mr/booking.md`, `docs/agentic_dev/strategies/mr/edits.md`, `run-split-holds.md` (the MR adjustment)

**Interfaces:**
- Produces (`mr-split.ts`):
  ```ts
  export interface MrSplitApply { effectiveOn: ISODate; sharesBefore: number; sharesAfter: number; cashInLieuCents: number }
  export function applyMrSplit(state: RunState, a: MrSplitApply): RunState   // pure
  export function heldShares(state: RunState): number                         // held and force_sell buckets
  ```
  Spread: each held bucket's exact share is `shares × sharesAfter / sharesBefore`; floors first; the remaining whole shares one each to the
  largest remainders (ties: the bucket with the oldest `filledOn`, then the lower index); `buyPrice' = roundDiv(buyPrice × shares, newShares)`;
  `buyFeeCents`, `filledOn`, `state` (`held` or `force_sell`) and `ages` kept; a bucket left with 0 shares becomes `empty` and gets a
  `ClosedBucket { index, shares: old, buyPrice: old, soldPrice: 0n, buyFeeCents, sellFeeCents: 0, openedOn: filledOn, closedOn: effectiveOn }`
  (C5), its age entry removed; `cashCents += cashInLieuCents`. Throws `DomainError('split-stale')` when `heldShares(state) !== sharesBefore`.
- Modifies: `rebuildState(fills, poolCents, today, bucketCount, answers: readonly RunSplitAnswerRow[] = [])`: answers that are `none`, or `auto`
  with 0 shares, are skipped; for the others in day order, fills with `filledOn < answer.effectiveOn` are replayed by id first, then
  `applyMrSplit`, then the rest (by id) until the next answer.
- Produces (`mr-split-gate.ts`):
  ```ts
  export async function mrSplitGate(repos: SplitHoldRepos & Pick<RepoSurface, 'runRepo'>, runId: number, dates: readonly ISODate[], today: ISODate): Promise<void>
  ```
  Throws `DomainError('split-held')` when the run is held and any date is on or after the hold's day; throws `DomainError('split-answered')`
  when an answer that is not `none` has a day after any date (C3). `bookUnlocked` passes the fill's `filledOn`; `rebookFillUnlocked` the old and
  the new `filledOn`; `deleteFillUnlocked` the fill's; `confirmPendingFill` reaches it through `bookUnlocked`; `applyCorrection` through
  `rebookFillUnlocked`.

- [ ] **Step 1: Write the failing tests.** `applyMrSplit`: three buckets of 15, 1-for-10 (`sharesAfter` 4, cash 2500) → 2, 1, 1 with the oldest
  first on the tie, buy prices × 10 (cost kept), cash +2500, ages and `force_sell` kept; a 4-for-1 of 10 and 15 → 40 and 60; a large reverse
  split leaving a bucket at 0 → C5's closed tranche; `heldShares` mismatch → `split-stale`. `rebuildState`: fills before and after an answer
  replay to the same state as `applyMrSplit` on the pre-split state followed by the post-split fills; a `none` answer is a no-op; an answer and a
  fill booked earlier by id but dated after the split day (C8 makes the answer refuse this case; the replay still orders by day first). Gate:
  held run, fill dated the split day → `split-held`; dated the day before → passes; after an answer, a new fill dated before the day →
  `split-answered`; a rebook moving a date across the day → `split-answered`; a `none` answer gates nothing. HTTP: `POST /api/runs/:id/fills`,
  `PUT`/`DELETE /api/runs/:id/fills/:fillId`, `POST /api/pending/:id/confirm`, `POST /api/corrections/:id/apply` answer 409 with the code.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep `booking.ts` (258) and `recompute.ts` (215) under 300 lines: the gate and the adjustment live in the new files.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, and the DB run. Expected: 0 fail.
- [ ] **Step 5: Docs.** `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit** `feat: MR reads through a split answer, and its booking paths are gated (G15)`

### Task 4: VR through an answer: books, the current cycle, the ladder and the gates (decision 5, C3)

**Files:**
- Modify: `packages/strategies/src/value-rebalancing.ts` (`vrBooks` third input), `apps/server/src/domain/vr/view.ts` (`ladderOf`, `booksOf`,
  `lastCloseOf` readers), `apps/server/src/domain/vr/booking.ts` (`checkTotal` reads split-aware shares; the gate in `checkNewVrFill`,
  `editVrFill`, `deleteVrFill`; `VrBookingDeps.repos` widened), `apps/server/src/domain/vr/pending.ts` (`VrPendingDeps.repos` widened;
  `confirmAllVrPending` collects the new refusals), `apps/server/src/pipeline/vr-day.ts` (`decide`'s `vrBooks` call), `apps/server/src/wire/vr-status.ts`,
  `apps/server/src/domain/dashboard.ts` (their `vrBooks` calls, and C9: the VR run page's E and profit (`loadVrDetail`'s `lastCloseOf`) and the
  dashboard's MR and VR values read the stored close through `closeThroughAnswers`), `apps/server/src/http/routes/vr-entries.ts` (`vrFail`: the
  split codes are 409)
- Create: `apps/server/src/domain/vr/split-read.ts` (cycle and fills through answers)
- Test: `packages/strategies/test/vr-books-split.test.ts`, `apps/server/test/vr-split-read.test.ts`, `apps/server/test/http-vr-split-gate.test.ts`
- Docs: `docs/agentic_dev/strategies/vr/books.md`, `docs/agentic_dev/strategies/vr/method.md`, `run-split-holds.md` (the VR reading)

**Interfaces:**
- Modifies: `export interface VrSplit { effectiveOn: ISODate; sharesAfter: number; cashInLieuCents: number }` and
  `vrBooks(fills, moves, splits: readonly VrSplit[] = [])`: with splits, shares = the latest split's `sharesAfter` + the net of fills dated on or
  after its day; Pool += the sum of `cashInLieuCents`; costs and proceeds unchanged.
- Produces (`split-read.ts`):
  ```ts
  export function vrSplitsOf(answers: readonly RunSplitAnswerRow[]): VrSplit[]                     // not none; auto included
  export function cycleThroughAnswers(cycle: VrCycleRow, answers: readonly RunSplitAnswerRow[]): VrCycleRow  // decision 5 scaling for answers created after the cycle
  export function cycleFillsThroughAnswers(fills: readonly VrFill[], cycle: VrCycleRow, answers: readonly RunSplitAnswerRow[]): VrFill[]  // pre-split fills' shares × n/d half up
  ```
  `ladderOf(cycle, shares, fills, answers = [])` uses both before building the rungs. The gate reuses Task 3's `mrSplitGate` logic through a
  shared core (extract `splitGateCheck(hold, answers, dates)` from `mr-split-gate.ts` so MR and VR call the same rule).

- [ ] **Step 1: Write the failing tests.** `vrBooks`: 100 shares, a 4-for-1 answer (400), then a sell of 40 dated after → 360; cash in lieu adds
  to the Pool; no splits → unchanged. Cycle: `open_shares` 100, lots 5 and 5, `prev_close` $40, a 4-for-1 answer created after the cycle →
  400, 20, 20, $10; an answer created before the cycle → unchanged; lots never below 1. Ladder: 4-for-1 after one sell rung of 2 sold pre-split →
  the rung is 8 and counts 8 sold (spec test). `checkTotal`: a post-split sell of 360 of 400 passes; the old plain sum would refuse it. Gates and
  409s as in Task 3, for `POST/PUT/DELETE /api/vr/runs/:id/fills...` and the VR pending confirm; `confirmAllVrPending` lists `split-held` in
  `refused`. C9: after a calendar-only 1-for-10 answer, the VR detail's E reads the stored $5.00 close as $50.00; the dashboard likewise.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the DB run. Expected: 0 fail.
- [ ] **Step 5: Docs.** `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit** `feat: VR books, cycle and ladder read through a split answer, and its booking paths are gated (G15)`

### Task 5: The answer service and its routes (decision 3, decision 7's routes, C4, C8)

**Files:**
- Create: `apps/server/src/domain/run-split-answer.ts` (the service), `apps/server/src/http/routes/run-splits.ts` (the router)
- Modify: `apps/server/src/http/app.ts` (mount; `HttpDeps.afterSplitAnswer?: (runId: number) => Promise<void>`), `apps/server/src/http/routes/runs.ts`
  is NOT grown (the router owns `/runs/:id/split*`)
- Test: `apps/server/test/run-split-answer.test.ts`, `apps/server/test/http-run-splits.test.ts`
- Docs: `run-split-holds.md` (the answer, take-back, routes), `docs/agentic_dev/strategies/mr/api.md`, `docs/agentic_dev/strategies/vr/api.md`
  (one line each linking the shared routes)

**Interfaces:**
- Produces (`run-split-answer.ts`):
  ```ts
  export type SplitAnswerInput = { effectiveOn: ISODate; kind: 'confirmed' | 'edited' | 'none'; sharesAfter?: number; cashInLieuCents?: number; sharesBefore: number }
  export interface SplitRunRef { id: number; strategy: 'mr' | 'vr'; ticker: string; status: SplitHoldRun['status']; createdAt: string }
  export async function findSplitRun(repos, runId: number): Promise<SplitRunRef | null>     // runRepo first, then vrRunRepo
  export async function splitView(repos, run: SplitRunRef, today: ISODate): Promise<{ hold: HeldSplit | null; prefill: { sharesBefore: number; sharesAfter: number; cashInLieuCents: number } | null; answers: RunSplitAnswerRow[] }>
  export async function answerSplit(repos, run: SplitRunRef, input: SplitAnswerInput, today: ISODate): Promise<RunSplitAnswerRow>
  export async function takeBackSplit(repos, run: SplitRunRef, answerId: number): Promise<void>
  export async function answerAuto(repos, run: SplitRunRef, hold: HeldSplit, today: ISODate): Promise<RunSplitAnswerRow | null>   // C4: only when the run holds 0 shares
  ```
  All under `withRunLock(run.id)`. `answerSplit`: refuses `split-not-held` when the hold is not the input's day; `split-fills-after` (C8) when a
  fill of the run dated on or after the day exists; `split-stale` when `sharesBefore` differs from the run's current pre-split shares (MR
  `heldShares` of the stored state; VR books over fills dated before the day); `edited` needs `sharesAfter >= 1` and `cashInLieuCents >= 0`.
  MR (not `none`): stores `stateBefore` (the serialized stored state), saves `applyMrSplit`'s state, inserts one `mr_ledger` row
  `{ kind: 'split', amountCents: cashInLieuCents, ref: JSON.stringify({ answerId, effectiveOn }) }` (when cash is not 0). VR: the row only.
  `takeBackSplit`: refuses `split-answer-used` when a fill of the run dated on or after the answer's day was created after the answer; MR writes
  `stateBefore` back and a negative `split` ledger row; deletes the row.
- Produces: routes `GET /api/runs/:id/split` → `splitView` (bigints through `jsonBig`), `POST /api/runs/:id/split-answers` (body validated: 400 on
  a bad shape) → `answerSplit`, then `deps.afterSplitAnswer?.(id)` (its throw logged, the answer stands), `DELETE /api/runs/:id/split-answers/:answerId`
  → `takeBackSplit`; 404 for a run of neither strategy; the split codes 409; other `DomainError` 422.

- [ ] **Step 1: Write the failing tests.** Service, MR: confirm stores `confirmed`, the state equals `applyMrSplit`, one `split` ledger row of
  2500; edit stores `edited` with the owner's figures; none stores `none` and changes nothing; stale; fills-after; not-held; take-back restores
  the exact stored state and books -2500; take-back after a post-answer fill → `split-answer-used`; a seeded run's cash and a `force_sell`
  bucket are unchanged by an answer (spec's rebuild side effects absent). VR: confirm stores the row; books read through it; take-back deletes it.
  `answerAuto`: an MR run with no held bucket and a VR run with 0 shares get `auto`; a run with shares gets null. HTTP: the three routes, a VR id
  on the same paths, 404, 400, each 409.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the DB run. Expected: 0 fail.
- [ ] **Step 5: Docs.** `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit** `feat: the split answer service and its routes (G15)`

### Task 6: Telegram: the question, the buttons, the notices and /status (decisions 6, 8, 9; C6)

**Files:**
- Modify: `packages/telegram/src/i18n-split-holds.ts` (keys below), `packages/telegram/src/bot.ts` (`BotDeps.onSplitHold?`, an `sp:` branch after
  the `blocked()` check, `buildSplitHoldKeyboard`), `packages/telegram/src/splits.ts` (`SplitRecordedView` gains `held: Run[]` and
  `answerDiffers: { run: Run; answered: string; recorded: string }[]`; `other` and `split-recorded-other` removed), `apps/server/src/wire/split-notice.ts`
  (fills the new fields), `apps/server/src/main.ts` (wire the handler and the bot dep)
- Create: `packages/telegram/src/split-holds.ts` (`renderSplitHoldQuestion`), `apps/server/src/wire/split-hold-ask.ts` (`askSplitHold`),
  `apps/server/src/wire/split-hold-actions.ts` (`makeSplitHoldActions`), `apps/server/src/wire/split-hold-status.ts` (status lines, so
  `capture.ts` does not grow past its cap)
- Test: `packages/telegram/test/split-holds.test.ts`, `packages/telegram/test/bot-split-hold.test.ts`, `apps/server/test/split-hold-actions.test.ts`,
  `apps/server/test/split-hold-ask.test.ts`, the split notice tests (`apps/server/test/split-notice*.test.ts`, `packages/telegram/test/splits.test.ts`)
- Docs: `run-split-holds.md` (Telegram), `docs/agentic_dev/shared/split-notice.md`, `docs/agentic_dev/strategies/mr/telegram.md`,
  `docs/agentic_dev/strategies/vr/telegram.md`

**Interfaces:**
- Keys (en and ko, Korean to the owner's review): `split-hold-question` (`{ticker} {numerator}-for-{denominator} on {date} ({source})`, then
  `{strategy} run #{id} "{name}" is held until you answer.`, then `Shares after: {after} (from {before})   Cash in lieu: {cash}   (estimated)`,
  then `To edit the figures, open the run's page.`), `split-hold-source-calendar`, `split-hold-source-provider`, `split-hold-btn-confirm`,
  `split-hold-btn-none`, `split-hold-answered` (the stored answer), `split-hold-already` (a press after another answer), `split-hold-stale`,
  `split-hold-digest-line` (one line while held), `split-hold-auto-line` (C4), `split-recorded-held`, `split-recorded-answer-differs`,
  `split-hold-status-line`, plus Task 3's `confirm-err-split-*`.
- `main.ts` in this task wires `onSplitHold` into `createBot` without `afterSplitAnswer`; Task 7 adds it.
- Produces: `buildSplitHoldKeyboard(runId: number, effectiveOn: string, labels: { confirm: string; none: string })` →
  `sp:c:<runId>:<day>` and `sp:n:<runId>:<day>` (C6: no link button; the text says where to edit);
  `askSplitHold(deps: { repos; allowedChatIds; send; lang; notificationRepo }, run: SplitRunRef, hold: HeldSplit, prefill): Promise<boolean>`
  (sends once: `runSplitRepo.asked` false → `broadcastNotice` with the keyboard → `markAsked` when `recorded >= 1`);
  `makeSplitHoldActions(deps: { repos; allowedChatIds; send; lang; today: () => ISODate; afterSplitAnswer?: (runId: number) => Promise<void> }): { onSplitHold(chatId: string, cbData: string): Promise<void> }`
  (`afterSplitAnswer` is optional here: Task 7 builds it and wires it in `main.ts`; parses `/^sp:(c|n):(\d+):(\d{4}-\d{2}-\d{2})$/`;
  Confirm answers with the pre-fill read at the press; replies `split-hold-answered`, `split-hold-already` when an answer exists, or
  `split-hold-stale`; then `afterSplitAnswer(runId)`; never throws); `splitHoldStatusLines(repos, today, lang): Promise<string[]>` used by
  `onStatus` and `onOrders`.

- [ ] **Step 1: Write the failing tests.** Render: the question text and keyboard data for 1-for-10 with cash $25.00. Bot: an `sp:c:7:2027-03-15`
  press reaches `onSplitHold`; a blocked chat does not. Actions: Confirm stores `confirmed` and calls `afterSplitAnswer` once; a second press
  replies `split-hold-already` and writes nothing (Review Focus 5); No split stores `none`; a malformed data string replies nothing. Ask: sent once
  per (run, day) across two calls and a fresh repos object (persistent mark); not marked when nothing was recorded. Notice: a recorded split on a
  ticker with a held MR run lists it under `split-recorded-held`; an answer of another ratio or day lists `split-recorded-answer-differs`; the old
  `split-recorded-other` line is gone. Status: a held run gets its line.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the DB run. Expected: 0 fail.
- [ ] **Step 5: Docs.** `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit** `feat: the split hold question, its buttons, the notice lines and /status (G15)`

### Task 7: The jobs: the MR plan, the VR step, the recorder step, the advance notice and the re-send after an answer (decisions 2, 6, 8; C4, C9)

**Files:**
- Modify: `apps/server/src/pipeline/day.ts` (`planRun` checks the hold first: C4 `answerAuto` or `askSplitHold` and a digest line, then skip;
  the close through `closeThroughAnswers`), `apps/server/src/pipeline/vr-day.ts` (`decide` returns `{ kind: 'vr-split-held' }` before reading
  the close, C4, C9; `processVrRun` sends the held line and the question), `apps/server/src/domain/repo-types.ts` (`DayRepoSurface` gains
  `runSplitRepo`, `settingsRepo: { getAll }`), `apps/server/test/day-fakes.ts`, `apps/server/src/wire/split-calendar-notice.ts` (the line for MR
  and VR runs held on the day), `apps/server/src/main.ts` (the recorder step before `makeSplitNotice`; `afterSplitAnswer` for HTTP and Telegram),
  `docs/agentic_dev/shared/split-calendar.md` (split first: move its advance-notice sections to a new `docs/agentic_dev/shared/split-calendar-notice.md`
  with an index row, then edit there)
- Create: `apps/server/src/pipeline/split-hold-jobs.ts` (`makeSplitHoldStart`, `planMrAfterSplitAnswer`, `sendVrLadderAgain`, `makeAfterSplitAnswer`)
- Test: `apps/server/test/day-split-hold.test.ts`, `apps/server/test/vr-day-split-hold.test.ts`, `apps/server/test/split-hold-jobs.test.ts`,
  `apps/server/test/split-calendar-notice*.test.ts` (the new line)
- Docs: `run-split-holds.md` (the jobs), `docs/agentic_dev/strategies/mr/engine.md`, `docs/agentic_dev/strategies/vr/method.md`,
  `docs/agentic_dev/shared/jobs.md` (the recorder step), `split-calendar-notice.md`

**Interfaces:**
- Produces (`split-hold-jobs.ts`):
  ```ts
  export function makeSplitHoldStart(deps: DayDeps): (split: NewPriceSplit, ctx: RecordedContext) => Promise<void>   // whatever ctx.announce says
  export async function planMrAfterSplitAnswer(deps: DayDeps, runId: number): Promise<'planned' | 'after-close' | 'not-trading' | 'held'>
  export async function sendVrLadderAgain(deps: DayDeps, runId: number): Promise<boolean>
  export function makeAfterSplitAnswer(deps: DayDeps): (runId: number) => Promise<void>   // MR → planMrAfterSplitAnswer, VR → sendVrLadderAgain
  ```
  `planMrAfterSplitAnswer`: only on a trading day before 16:00 New York (`deps.now`); under the run lock, cancels the run's `open` orders dated
  today (`setStatus(id, 'cancelled', 'split')`), computes the day's orders from the stored state without `advanceDay`, saves them with
  `saveStateWithOrders`, then sends the digest as `planRun` does (extract the shared tail of `planRun` instead of copying it). A new
  `reason-split` key renders the cancel reason. `sendVrLadderAgain` sends the current cycle's message through the extracted `render`.

- [ ] **Step 1: Write the failing tests.** MR morning: a held run plans nothing, sends one question and a digest line, and the next morning a
  digest line only; an MR run with no shares gets `auto` and plans normally; after a calendar-only answer the plan reads the converted close
  (C9: a $5.00 close and a 1-for-10 answer give targets from $50.00); an active and a paused run on the ticker both asked (Review Focus 4).
  VR: `vr-split-held`, then after an answer the cycle and ladder in the new terms. Recorder step: a quietly recorded split (`announce` false) still
  asks. Re-send: an answer at 10:00 cancels today's two open orders with reason `split` and plans again with the same ages; at 17:00 →
  `after-close`, nothing written; VR ladder sent once. Advance notice: an MR run on the ticker gets the held-on-the-day line.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep `day.ts` (218) and `vr-day.ts` (154) under 300 lines.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the DB run. Expected: 0 fail.
- [ ] **Step 5: Docs.** `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit** `feat: the jobs hold, ask and re-plan around a split answer (G15)`

### Task 8: The web: the banner, the badges, the client and the texts (decision 7)

**Files:**
- Create: `apps/web/src/api.runsplits.ts`, `apps/web/src/api.runsplits.types.ts`, `apps/web/src/api.runsplits.test.ts`,
  `apps/web/src/components/SplitHoldBanner.tsx`, `apps/web/src/components/SplitHoldBanner.test.tsx`
- Modify: `apps/web/src/api.call.ts` (`ApiErrorCode` gains the six split codes), `apps/web/src/pages/RunDetail.tsx` and `apps/web/src/pages/VrRun.tsx`
  (render `<SplitHoldBanner runId={id} onChanged={...} />` in the banner slot; RunDetail grows by at most three lines), the run lists
  (`apps/web/src/pages/RunsList.tsx` must not grow: put the badge in a small component file; `apps/web/src/pages/VrRuns.tsx`), the server list
  rows (`GET /api/runs` rows and `loadVrSummaries` gain `splitHold: { effectiveOn: string; numerator: number; denominator: number } | null`, through
  a helper in `apps/server/src/domain/run-split-hold.ts` or a new file, not in `runs.ts`), `apps/web/src/i18n/en.json`, `ko.json`
- Docs: `docs/agentic_dev/strategies/mr/web.md`, `docs/agentic_dev/strategies/vr/web.md`, `run-split-holds.md` (the web)

**Interfaces:**
- Produces: `runSplitsApi: { get(runId): Promise<RunSplitViewDto>; answer(runId, body: SplitAnswerBody): Promise<RunSplitAnswerDto>; takeBack(runId, answerId): Promise<void> }`;
  `SplitHoldBanner({ runId, onChanged }: { runId: number; onChanged: () => void | Promise<void> })`: loads `GET /api/runs/:id/split`; held →
  the split, the pre-fill and Confirm / Edit figures (two fields: shares after, cash in lieu in dollars) / No split; `split-stale` reloads the
  pre-fill with the error text; answered (the latest answer of the last 30 days) → one line with the stored figures and Take back; nothing
  otherwise. `data-testid` values `splitHoldBanner`, `splitHoldConfirm`, `splitHoldEdit`, `splitHoldNone`, `splitHoldTakeBack`.

- [ ] **Step 1: Write the failing tests.** Banner: held → confirm posts `kind: 'confirmed'` with the pre-fill and calls `onChanged`; edit posts the
  typed figures (cash $12.40 → 1240 cents); none posts `none`; a 409 `split-stale` shows the text and reloads; answered → take back sends DELETE;
  nothing held and no answer → renders nothing. Client: URLs and bodies. Pages: RunDetail and VrRun render the banner (fetch stub routes); the
  lists show the "Split hold" badge for a row with `splitHold`. Catalog test passes (keys sorted, en/ko parity).
- [ ] **Step 2: Run** them (`bun test apps/web`). Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`. Expected: 0 fail.
- [ ] **Step 5: Docs.** `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit** `feat: the split hold banner, badges and client on the web (G15)`

### Task 9: The smoke: one MR story and one VR story

**Files:**
- Create: `scripts/e2e-split-holds.ts` (`checkSplitHolds(c: E2eCtx, dayDeps: DayDeps, httpDeps: HttpDeps, repos, sent)`)
- Modify: `scripts/e2e.ts` (call it once; the file must not grow: fold two existing adjacent calls into one helper line if needed)
- Docs: `docs/agentic_dev/testing/e2e-mr-vr.md` (the two stories), `docs/agentic_dev/testing/README.md` (the step order)

**Interfaces:**
- Consumes: Tasks 5 to 7 (`makeSplitHoldActions`, `makeAfterSplitAnswer`, `makeSplitHoldStart`, the routes); the calendar kit
  `scripts/e2e-split-calendar-kit.ts` for a listed split; `makeSplitRecorder` with a fake provider as `scripts/e2e-split-recorder.ts` does.

- [ ] **Step 1: Write the stories.** MR (ticker of its own, three buckets of 15 seeded through fills): a 1-for-10 listed for day D; at 07:30 on D
  the run is held (no orders, one question with 4 shares and the cash), a screenshot sell dated D is parked and its confirm refused
  `split-held`; Telegram `sp:c` confirms; the state is 2, 1, 1 with buy prices × 10 and one `split` ledger row; the orders of D are planned in
  the new terms; the parked sell confirms; `GET /api/runs/:id/split` shows the answer. VR (ticker of its own, a cycle open with 100 shares): a
  4-for-1 recorded mid-cycle by the recorder → held at once, the question sent even though no IB run assumes it; web `POST split-answers` with
  `edited` (400 shares, cash 0); the ladder message sent again with lots × 4 and rung prices ÷ 4; a sell of 40 books; take back refused
  `split-answer-used`.
- [ ] **Step 2: Run** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. Expected: every check passes (the earlier
  stories unchanged).
- [ ] **Step 3: Docs.** `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 4: Commit** `test: the smoke's MR and VR split hold stories (G15)`

### Task 10: The record and the full verification

**Files:**
- Create: `docs/superpowers/followups/2026-12-10-mr-vr-split-pause-followups.md`
- Modify: the design records `docs/agentic_dev/strategies/mr/design-record.md`, `docs/agentic_dev/strategies/vr/design-record.md`,
  `docs/agentic_dev/shared/design-record.md` (one line each); `run-split-holds.md` (`## Known limits`: the spec's four, plus the MR price chart
  reading stored closes unconverted after a calendar-only answer (C9 covers the plan, the VR page and the dashboard), one line each, linking the
  followups)

- [ ] **Step 1: Write the followups** in the shape of `docs/superpowers/followups/2026-12-10-collector-guards-followups.md`: what was built per
  decision with the tests that prove it; deploy notes (migration 0044, `splitHoldFrom`, the owner answers on Telegram or the run page); known
  limits; the Korean keys for the owner's review (#224); the `README.md` (owner's document) lines that are now stale about #158, for the owner;
  the review minors left; the closing list: **Closes #158**.
- [ ] **Step 2: Full verification** from the repo root: `bun test` (0 fail), `bun run typecheck`, the DB run (0 fail), the smoke (every check).
  Paste the summary lines into the followups.
- [ ] **Step 3: Commit** `docs: G15 followups, known limits and the design record`
