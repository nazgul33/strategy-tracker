# IB Assumed Fills Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a day's fills are not booked, an Infinite Buying run works out from the orders it sent that day and the day's stored close and high which orders filled, computes today's orders on that, says so, and lets the owner settle the day with one tap ("Filled as assumed") or by editing the assumed fills ("Edit and book").

**Architecture:** The per-order rule is a pure engine function. The server builds the assumed fills of the latest cycle from the daily log's sent orders and the stored prices, never stores them, and hands them to the replay next to the booked fills through `sliceOf`, so every reader shows the same books. A day stops being assumed when it is settled: a mark in `ib_settled_days`, or a booked fill that is not a take-profit fill. Settling books ordinary `ib_fills` rows.

**Tech Stack:** Bun, TypeScript, Drizzle + MariaDB, Hono, grammY, React, `bun test`.

**Spec:** `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md`, Part 1 ("The assumption") and Part 2 ("Settling a day", ways 1 and 2). This is plan 2 of 3. Plan 1 (Part 4, splits) is merged; plan 3 (Part 3, screenshot intake, and way 3) comes after. `AGENTS.md` describes the code as it stands.

## Global Constraints

- English only in code, comments, commits and docs. No Chinese or Cyrillic characters anywhere. User-facing strings go through the en/ko catalogs (`packages/telegram/src/i18n*.ts`, `apps/web/src/i18n/{en,ko}.json`); Korean is allowed there only.
- **The Korean texts in this plan are drafts.** Each must say what its English says and keep the same placeholders, but its terms follow the existing catalog (for example "보정" for correction, "평단가" for average price, "수량" for a share count, "가격 제공처" for the price provider). The implementer checks the catalog for every term and lists what was aligned. English texts are verbatim.
- The web catalogs list keys in `localeCompare` order with the same keys and placeholders in both languages (`apps/web/src/catalog.test.ts`).
- No source or test file over ~300 lines; split by responsibility, and never drop an assertion to meet the limit. `packages/*` never import `apps/*`.
- Money is bigint myriadths (`@st/core/money`), amounts integer cents; never a float.
- **Assumed fills are computed, never stored.** Only what happened is stored: orders sent (the daily log), booked fills, settled days.
- **Settled.** A day of a run is settled when it is before the run's `assume_from` (or `assume_from` is null), or it has a row in `ib_settled_days`, or the run has a booked fill dated that day whose order kind is not `take-profit`.
- **Assumed day.** A trading day of the run's latest cycle, on or after the cycle's start, that is not settled, has sent orders, and is before the order day (`orderDay(now)`: today until 16:00 New York, then the next trading day). Days of earlier cycles are never assumed.
- **Sent orders** of a day: the order rows of the newest `ib_day_logs` row for that trade date of kind `morning` or `resend`.
- **The per-order rule** (close and high in the share basis of that day, through `ibCloseAt(row, priceSplits, thatDay)`):

  | Order | Assumed |
  | --- | --- |
  | carries the remark `below-range` or `above-range` | not placed; never filled |
  | LOC buy at P | filled at the close when close ≤ P, else not filled |
  | LOC sell at P | filled at the close when close ≥ P, else not filled |
  | MOC | filled at the close |
  | limit sell at P | filled at P when the high ≥ P (with no stored high: when close ≥ P); else uncertain, counted as not filled |

  Every assumed fill is for the order's full share count, with the fee `feeCents(fillPrice, shares, cycle.costPpm)`.
- **Take-profit exception.** A booked fill with order kind `take-profit` does not settle its day; it replaces the assumption for that day's take-profit order only.
- **Open.** An assumed day is open when it has at least one assumed fill or a flag (`misfit`, `old-cycle`, `no-close`, `bad-log`). A flagged day counts as nothing filled.
- **Writes.** Every write of fills or corrections is first checked on the booked entries as they would be after the write: the booked entries always pass the books check and the cycle-end check on their own, so no booked fill ever rests on an assumed one. A failure there keeps its own code, unless the same checks pass once every assumed fill is counted: then the write only needs the earlier assumed days settled, and the code is `ib-settle-first`. (This is stricter than the design, which let an earlier day's assumed buy carry a typed sell.) Then the assumption is worked out for the run as it would be after the write: the write is refused with `ib-settle-first` when an assumed day before the day written that counts now would give way (`misfit`), or when the cycle would end before a booked fill both with the assumed fills of the days before the day written counted and with every assumed fill counted (the second reading keeps a later assumed buy, which keeps the cycle alive, from being left out). Assumed fills of later days never refuse a write: a later day that no longer fits is flagged `misfit`. (Amended during the build: the first wording checked the write on the booked entries plus the earlier days' assumed fills only, which refuses an innocent write when a later booked entry rests on a later assumed fill.)
- **No cycle opens on an assumption** (already true for an assumed split; now also for assumed fills).
- Commit style `feat|fix|docs|test|refactor|chore:`. Run everything from the repo root: `bun test`, `bun run typecheck`; DB suites with `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test`; the smoke with that variable and `bun scripts/e2e.ts`.

## Plan decisions (not in the spec)

- `IB_ENGINE_VERSION` goes to 3 (plan 1 took 2).
- `ib_runs.assume_from` is nullable; null means nothing is assumed. A new run gets its start date. The migration sets existing runs to the day after the upgrade (`DATE_ADD(CURDATE(), INTERVAL 1 DAY)`), so a time-zone slip can only delay the first assumed day.
- The day's high is read from the same last-close answer the jobs already request; a stored high is never emptied.
- A write refused because of an earlier day's assumed fill answers `ib-settle-first`; the text points to the Pending tab but does not name the day (the refusal body carries a code only). "Filled as assumed" for days that can only be settled together with later assumed days answers `ib-settle-with-later`, and one that would change what the days it leaves count for answers `ib-settle-flagged-first`.
- A typed fill is written first and its day's mark second (two writes). If the mark fails the day is still settled by the fill.
- `#/ib/pending` lists the runs that have open assumed days, each linking to its run page's Pending tab.
- A press of "Filled as assumed" books what the assumption is at that moment for every unflagged assumed day up to the day the button names.
- The message tells the owner to settle "with the button, on the run page, or by booking the fills"; the screenshot wording comes with plan 3.

## Review Focus

1. **A sent-orders row that cannot be read** (broken JSON, an order shape from an older engine version): the day is flagged `bad-log`, nothing throws, the run still gets its orders. Test in Task 5.
2. **No stored high** (a close stored before this plan, or by a job that had none): the limit order falls back to "close ≥ P". Tests in Tasks 2 and 5.
3. **Nothing is counted twice:** a fill typed on the Fills tab for an assumed day removes that day's whole assumption; a take-profit fill removes only the take-profit order's; "Filled as assumed" pressed twice books once. Tests in Tasks 5, 7, 9 and 11.
4. **Settling out of order:** the owner books Tuesday while Monday is still assumed, then settles Monday as "nothing filled": refused when Tuesday's booked sell needs Monday's shares. Tests in Tasks 7 and 9.
5. **A run from before this plan:** nothing before `assume_from` is assumed, and a null `assume_from` assumes nothing. Tests in Tasks 3 and 5.

---

### Task 1: The day's high is stored with the close

**Files:**
- Modify: `packages/market-data/src/yahoo.ts`, `packages/market-data/test/yahoo.test.ts`
- Modify: `apps/server/src/pipeline/day.ts` (`DayDeps`), `apps/server/src/pipeline/close.ts`, `apps/server/src/db/repos-bars.ts`, `apps/server/src/http/app.ts` (`HttpRepoSurface`), `apps/server/src/domain/repo-types.ts` (`DayRepoSurface` if it names the method), `apps/server/src/main.ts`
- Modify: `apps/server/test/http-fakes.ts`, `apps/server/test/close-splits.test.ts`, `apps/server/test/bars-db.test.ts` or a new `apps/server/test/db-price-high.test.ts`
- Create: `apps/server/test/price-high.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // packages/market-data
  export async function fetchLastClose(ticker: string, fetchImpl?: typeof fetch): Promise<{ date: ISODate; close: bigint; high: bigint | null; splits: SplitEvent[] }>
  // DayDeps
  fetchLastClose: (ticker: string) => Promise<{ date: ISODate; close: bigint; high?: bigint | null; splits?: SplitEvent[] }>
  persistClose?: (ticker: string, tradeDate: ISODate, close: bigint, high?: bigint | null) => Promise<void>
  // priceHistoryRepo
  upsertClose(row: { ticker: string; tradeDate: string; close: bigint; high?: bigint | null }): Promise<void>
  ```
- `high` is the `high` of the same bar the close is read from; null when that bar has none. `upsertClose` writes the close and, only when `high` is a value, the high; it never sets a stored high to null and never touches open or low. `fetchCloseOutcome` passes the answer's high to `persistClose`; `main.ts` wires `persistClose` to `upsertClose`. `upsertMany` stays for its other callers.

- [ ] **Step 1: Write the failing tests.**
  - `yahoo.test.ts`: "fetchLastClose returns the high of the last bar" (close `1_252_000n`, high `1_268_800n` on the splits fixture's last bar); "the high is null when the bar has none".
  - `price-high.test.ts` (fakes): "upsertClose stores the high with the close"; "a later close without a high keeps the stored high"; "a later close with a high replaces it"; "it leaves open and low alone on a full bar".
  - The same four against the real repo in a DB-gated file.
  - `close-splits.test.ts`: "the answer's high is handed to persistClose" (`persistClose` called with `(ticker, date, close, high)`), "an answer without a high hands none".
- [ ] **Step 2: Run** those files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, and the DB-gated file. Expected: PASS.
- [ ] **Step 5: Commit** `feat: store the day's high with its close`.

---

### Task 2: The per-order assumption rule in the engine

**Files:**
- Create: `packages/strategies/src/ib/assume.ts`, `packages/strategies/test/ib-assume.test.ts`
- Modify: `packages/strategies/src/ib/types.ts` (`IB_ENGINE_VERSION`), `packages/strategies/src/ib/explain.ts` (`IbExplainCode`), `packages/strategies/src/infinite-buying.ts`

**Interfaces:**
- Consumes: `IbOrder` (`{ side; type: 'loc' | 'moc' | 'limit'; kind; price: bigint | null; shares; remarks }`).
- Produces:
  ```ts
  export const IB_ENGINE_VERSION = 3
  export type IbAssumedOutcome = 'filled' | 'not-filled' | 'uncertain' | 'not-placed'
  export interface IbAssumedRow { order: IbOrder; outcome: IbAssumedOutcome; fillPrice: bigint | null }   // fillPrice only for 'filled'
  /** What the close (and the high, when stored) of a day implies for each order sent that day. Rows come back in the order given. */
  export function ibAssumeDay(orders: readonly IbOrder[], close: bigint, high: bigint | null): IbAssumedRow[]
  // IbExplainCode gains 'assumed-day' | 'assumed-fill' | 'assumed-uncertain'
  ```
- The rule is the table in Global Constraints. A LOC or limit order with a null price is `not-filled`.

- [ ] **Step 1: Write the failing tests** (`order(side, type, kind, price, shares, remarks = [])` helper):

```ts
test('a LOC buy fills at the close when the close is at or below its price', () => {
  const o = order('buy', 'loc', 'main', 314_000n, 12)
  expect(ibAssumeDay([o], 310_200n, null)).toEqual([{ order: o, outcome: 'filled', fillPrice: 310_200n }])
  expect(ibAssumeDay([o], 314_000n, null)[0]!.outcome).toBe('filled')
  expect(ibAssumeDay([o], 314_100n, null)).toEqual([{ order: o, outcome: 'not-filled', fillPrice: null }])
})
test('a LOC sell fills at the close when the close is at or above its price', ...)   // 331_000n: close 331_000n filled @ close; 330_900n not filled
test('a MOC order always fills at the close', ...)                                    // price null -> filled @ close
test('a limit sell fills at its own price when the high reached it', ...)             // P 362_000n, high 362_000n -> filled @ 362_000n; high 361_900n -> uncertain
test('without a stored high the limit sell goes by the close', ...)                   // high null: close 362_000n -> filled @ 362_000n; close 361_900n -> uncertain
test('an order outside the acceptance range is not placed, whatever the close', ...)  // remarks ['below-range'] on a buy, ['above-range'] on a sell
test('the forced-minimum and big-number remarks change nothing', ...)
test('rows come back in the order given, one per order', ...)                         // a full first-half day: main, average, three ladder rows, quarter, take-profit
```

- [ ] **Step 2: Run** `bun test packages/strategies/test/ib-assume.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement,** export `ibAssumeDay`, `IbAssumedOutcome`, `IbAssumedRow` from `infinite-buying.ts`.
- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Expected: PASS (a test that pins the engine version through the constant keeps passing).
- [ ] **Step 5: Commit** `feat: the rule that tells which IB orders a day's close filled`.

---

### Task 3: Settled days, the fill's source and order price, `assume_from`

**Files:**
- Modify: `apps/server/src/db/schema-ib.ts`, `apps/server/src/db/repos-ib.ts`, `apps/server/src/domain/ib/repo-types.ts`, `apps/server/src/domain/ib/entry-views.ts`
- Create: `apps/server/db/migrations/0023_*.sql` and `meta/` (generated, plus one hand-appended statement)
- Modify: `apps/server/test/ib-fakes.ts`, `ib-fakes.test.ts`, `db-ib.test.ts`, `migration-sql.test.ts`, `repo-surface-types.test.ts`, and every test fixture that builds an `IbFillRow` or `IbRunRow` by hand

**Interfaces:**
- Produces, in `repo-types.ts`:
  ```ts
  export interface IbRunRow extends SharedRunRow, IbSettings { holdReason: 'split-suspected' | null; assumeFrom: ISODate | null }
  export interface IbFillRow { ...; source: 'manual' | 'capture' | 'assumed'; orderKind: string | null; orderPrice: bigint | null; createdAt: string }
  // IbFillPatch is unchanged: an edit never changes source or orderPrice
  export type IbSettledHow = 'assumed' | 'manual' | 'capture' | 'fill'
  export interface IbSettledDayRow { runId: number; tradeDate: ISODate; how: IbSettledHow; createdAt: string }
  export interface IbSettledDayRepo {
    /** Ascending tradeDate. */
    listForRun(runId: number): Promise<IbSettledDayRow[]>
    /** Marks the day; a mark that is already there is kept as it is. */
    mark(runId: number, tradeDate: ISODate, how: IbSettledHow): Promise<void>
    /** One transaction: the fills, then a mark for each day (an existing mark is kept). The new fill ids, in the order given. */
    settle(runId: number, days: { tradeDate: ISODate; how: IbSettledHow }[], fills: NewIbFill[]): Promise<number[]>
  }
  export interface IbDayLogRepo { ...; /** Rows of kind morning or resend with tradeDate on or after `from`, ascending id. */ listSent(runId: number, from: ISODate): Promise<IbDayLogRow[]> }
  export interface IbRepos { ...; ibSettledDayRepo: IbSettledDayRepo }
  ```
- `ibRunRepo.create` writes `assume_from = input.startDate`. `IbFillDto` (server) gains `orderPrice: bigint | null` and the wider `source`.
- Schema: `ib_runs.assume_from date` (nullable); `ib_fills.source` enum `('manual','capture','assumed')`; `ib_fills.order_price bigint` (nullable); table `ib_settled_days` (`run_id int`, `trade_date date`, primary key together, `how` enum `('assumed','manual','capture','fill')`, `created_at timestamp default now`).

- [ ] **Step 1: Change the schema and generate** `bun run --cwd apps/server db:generate -- --name ib_assumed_fills`. Append by hand, as the last statement of the generated file (after a `--> statement-breakpoint` line):

```sql
UPDATE `ib_runs` SET `assume_from` = DATE_ADD(CURDATE(), INTERVAL 1 DAY);
```

- [ ] **Step 2: Pin the migration** in `migration-sql.test.ts`: one file `0023_ib_assumed_fills.sql`; it creates `ib_settled_days` with `PRIMARY KEY(\`run_id\`,\`trade_date\`)`; it adds `assume_from` to `ib_runs` and `order_price` to `ib_fills`; it widens `source` to the three values; no DROP or RENAME; **its last statement is exactly the UPDATE above**; `journal.entries[23].tag` is the file name and its `when` is later than entry 22's.
- [ ] **Step 3: Write the failing tests.**
  - `ib-fakes.test.ts` and `db-ib.test.ts`, the same cases against the fake and the real repos: "a created run assumes from its start date"; "a fill keeps its source and order price, and an edit changes neither"; "mark keeps an earlier mark" (mark `assumed`, then `fill` -> still `assumed`); "settle writes the fills and the marks together and answers the ids in order"; "settle with no fills writes only the marks"; "a failing fill leaves no mark and no fill" (DB only: an out-of-range value in the second fill); "listSent answers morning and resend rows from the day on, oldest first, and no provisional, skipped or paused row".
  - `db-ib.test.ts`: "a run stored before the migration (assume_from null) reads back as null".
- [ ] **Step 4: Run** `bun test apps/server/test/ib-fakes.test.ts`. Expected: FAIL.
- [ ] **Step 5: Implement** the repos and the fake (`makeIbFakes` returns `settled` next to its other stores), and follow `bun run typecheck` through every hand-built row.
- [ ] **Step 6: Run** `bun test`, `bun run typecheck`, and `TEST_DATABASE_URL=… bun test apps/server/test/db-ib.test.ts apps/server/test/migration-sql.test.ts`. Expected: PASS.
- [ ] **Step 7: Commit** `feat: settled days, a fill's source and order price, and assume_from`.

---

### Task 4: A run's parts carry what the assumption needs

**Files:**
- Modify: `apps/server/src/domain/ib/load.ts`, `cycles.ts`, `apps/server/src/domain/dashboard.ts`, `apps/server/src/wire/ib-status.ts`, `apps/server/src/http/routes/ib.ts`, `ib-log.ts`, `dashboard.ts` (the route), and every other caller of `loadIbParts`, `loadDashboard`, `ibStatusBlocks`
- Modify: tests that build `IbParts` by hand or call those functions (`ib-view.test.ts`, `ib-splits.test.ts`, `ib-cycles.test.ts`, `ib-log-check.test.ts`, `dashboard.test.ts`, `wire-ib-status.test.ts`, `known-splits.test.ts`, …)
- Create: `apps/server/test/ib-load.test.ts`

**Interfaces:**
- Consumes: `IbSettledDayRepo.listForRun`, `IbDayLogRepo.listSent` (Task 3); `orderDay` (`domain/ib/order-day.ts`).
- Produces, in `load.ts`:
  ```ts
  export interface IbStoredClose extends IbClose { high: bigint | null }
  /** The orders sent for a day: the newest morning or resend row of that trade date. `orders` is null when the row cannot be read. */
  export interface IbSentOrders { tradeDate: ISODate; logId: number; cycleSeq: number | null; orders: IbOrder[] | null }
  export interface IbParts {
    run: IbRunRow; cycles: IbCycleRow[]; fills: IbFillRow[]; corrections: IbCorrectionRow[]; holds: IbHoldRow[]
    closes: IbStoredClose[]; priceSplits: PriceSplitRow[]
    /** Ascending trade date, from the latest cycle's start. */
    sent: IbSentOrders[]
    settled: IbSettledDayRow[]
    /** The order day: no day on or after it is assumed. */
    assumeBefore: ISODate
  }
  export interface IbLoadRepos extends Pick<IbRepos, ...as today | 'ibSettledDayRepo'> {
    priceHistoryRepo: { listForTicker(ticker: string, from?: string): Promise<{ tradeDate: string; close: bigint; high: bigint | null }[]> }
    priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'>
  }
  export async function loadIbParts(run: IbRunRow, repos: IbLoadRepos, assumeBefore: ISODate): Promise<IbParts>
  ```
- A sent row is read as: `orders` from `ordersJson` (an array whose items have `side` `buy`/`sell`, `type` `loc`/`moc`/`limit`, a string `kind`, `price` a decimal string or null, a positive whole `shares`, a `remarks` array of strings; prices become bigints); `cycleSeq` from `stateJson.cycleSeq` when it is a whole number. Anything else, or JSON that does not parse, gives `orders: null` (and `cycleSeq: null` when the state cannot be read). Reading never throws.
- `ensureCycle(run, repos, target)` loads with `assumeBefore = target`. The dashboard and `/status` stop building parts by hand and call `loadIbParts`: `loadDashboard(deps: { repos; today; expectedClose; ibAssumeBefore: ISODate })`, `ibStatusBlocks(repos, lang, today, assumeBefore)`; their callers pass `orderDay(nyNowOf(deps))`. The cycles and log routes pass the same.
- **No behaviour changes in this task:** `sliceOf` is untouched and no figure moves.

- [ ] **Step 1: Write the failing tests** in `ib-load.test.ts` (over `makeFakes()`): "loads the highs with the closes"; "sent holds the newest morning or resend row per day, from the latest cycle's start" (a morning row then a resend row on one day -> the resend's orders; a row before the cycle's start is left out; a provisional row is left out); "a row whose orders cannot be read comes back with orders null" (broken JSON; an item with a float share count; an unknown order type), each without a throw; "cycleSeq comes from the logged state"; "settled lists the run's marks"; "assumeBefore is what the caller gave".
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement,** then follow `bun run typecheck` through every caller and hand-built `IbParts`.
- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Expected: PASS with no expected value changed in an existing test (only construction and call sites).
- [ ] **Step 5: Commit** `refactor: an IB run's parts carry sent orders, highs and settled days`.

---

### Task 5: Assumed fills in every reader's books

**Files:**
- Create: `apps/server/src/domain/ib/assumed.ts`, `apps/server/src/domain/ib/slice.ts`
- Modify: `apps/server/src/domain/ib/load.ts` (rename), and every importer of `sliceOf` (`booking.ts`, `corrections.ts`, `cycles.ts`, `log-check.ts`, `view.ts`, `split-views.ts`, `owner-split.ts`, `domain/dashboard.ts`, `wire/ib-status.ts`)
- Create: `apps/server/test/ib-assumed.test.ts`, `apps/server/test/ib-assumed-flags.test.ts`, `apps/server/test/ib-assumed-fixture.ts`
- Modify: `apps/server/test/ib-view.test.ts`, `dashboard.test.ts`, `wire-ib-status.test.ts` (one case each)

**Interfaces:**
- Consumes: `ibAssumeDay`, `IbAssumedOutcome` (Task 2); `IbParts.sent` / `settled` / `assumeBefore` / `closes[].high`, `IbRunRow.assumeFrom` (Tasks 3, 4); `ibCloseAt`, `ibBookIssue`, `feeCents`.
- Produces:
  ```ts
  // load.ts — today's `sliceOf`, renamed: the booked fills and the stored and assumed-split corrections of a cycle
  export function bookedSliceOf(parts: IbParts, cycle: IbCycleRow, corrections?: readonly IbCorrectionRow[]): IbSlice
  // assumed.ts
  export type IbAssumedFlag = 'misfit' | 'old-cycle' | 'no-close' | 'bad-log'
  export interface IbAssumedDayRow { order: IbOrder; outcome: IbAssumedOutcome | 'booked'; fillPrice: bigint | null; feeCents: number | null }
  export interface IbAssumedDay {
    date: ISODate
    /** In the share basis of that day; null when not stored. */
    close: bigint | null; high: bigint | null
    flag: IbAssumedFlag | null
    rows: IbAssumedDayRow[]          // empty for no-close and bad-log
    fills: IbFill[]                  // the assumed fills that count; empty for a flagged day
    open: boolean
  }
  export interface IbAssumption { days: IbAssumedDay[]; notCountedYet: ISODate | null }
  export const ASSUMED_FILL_ID_BASE = 2_000_000_000
  export function isSettled(parts: Pick<IbParts, 'run' | 'fills' | 'settled'>, day: ISODate): boolean
  /** The assumed days of `cycle`, oldest first; none for a cycle that is not the latest. */
  export function assumption(parts: IbParts, cycle: IbCycleRow, corrections?: readonly IbCorrectionRow[]): IbAssumption
  // slice.ts
  /** The books the app shows: `bookedSliceOf` plus, for the latest cycle, the assumed fills. */
  export function sliceOf(parts: IbParts, cycle: IbCycleRow, corrections?: readonly IbCorrectionRow[]): IbSlice
  ```
- Every reader imports `sliceOf` from `./slice`; `load.ts` no longer exports a `sliceOf`. `assumed.ts` and `slice.ts` import `load.ts`; `load.ts` imports neither at runtime.

Rules of `assumption`:
- Candidates: the `parts.sent` days that are trading days, on or after both the cycle's start and `run.assumeFrom`, before `parts.assumeBefore`, and not settled. A null `assumeFrom` gives none.
- The newest candidate, when it is `prevTradingDay(assumeBefore)` and has no stored close, is `notCountedYet` and not a day.
- Per day, in this order: `orders === null` -> flag `bad-log`; `cycleSeq !== null && cycleSeq < cycle.seq` -> flag `old-cycle`; no stored close -> flag `no-close`; otherwise `rows = ibAssumeDay(orders, close, high)` with close and high read through `ibCloseAt({ date, close }, priceSplits, date)`.
- When the run has a booked fill dated that day with order kind `take-profit`, each row of kind `take-profit` gets outcome `booked` and no fill.
- A `filled` row becomes a fill `{ id: ASSUMED_FILL_ID_BASE + n, side, shares, price: fillPrice, feeCents: feeCents(fillPrice, shares, cycle.costPpm), filledOn: date }`, `n` counting up over the whole assumption, so an assumed fill sorts after every booked fill of its day.
- Fit. The books are judged whole: every booked fill and correction of the cycle (whatever their dates) plus the assumed fills of every unflagged day. When `ibBookIssue` is null and `ibBooks` can count the result, every day counts. Otherwise, repeat until they fit: find the first day F at whose end the books fail (the first date d, ascending, for which the entries dated on or before d do not fit); the newest counted assumed day dated on or before F is flagged `misfit` and its fills are dropped (its rows stay for display). When no counted day is on or before F, the booked entries alone fail there and nothing more is dropped. After the loop each dropped day, oldest first, counts again when the whole books fit with it, and that pass is repeated until it re-admits no day (the victim is picked by date, so a day that was not the cause can be dropped on the way to the one that was; and a day can fit only once a later day is back). So whenever the booked entries alone pass the books check, the slice every reader gets passes it too, and an assumed fill that carries a later booked entry (an assumed buy whose shares a booked sell then sells) is never dropped for it. (Amended twice during the build. The first wording judged a day on the entries dated on or before it, which let a close stored late put a sell before a booked later sell and show negative shares without a flag. The second judged each day against every booked entry but without the later assumed days, which dropped a correct assumed sell as soon as a later sell was booked that a later assumed buy had made possible.)
- Within a day, the assumed fills of filled `limit` orders are numbered before those of `loc` and `moc` orders (otherwise in sent order): a limit order fills during the day, before the close, and the average price depends on that order. The day's rows stay in sent order.
- `open` is `fills.length > 0 || flag !== null`.

- [ ] **Step 1: Write the fixture** `ib-assumed-fixture.ts`: a builder over `makeFakes()` for a TQQQ run from 2026-12-01 with cycle 1, helpers to add a sent row (`sent(day, orders, { kind = 'morning', cycleSeq = 1 })`), a close with or without a high, a booked fill with an order kind, a mark, and `partsAt(orderDay)` calling `loadIbParts`.
- [ ] **Step 2: Write the failing tests.**
  - `ib-assumed.test.ts`:
    ```ts
    it('assumes the day from its sent orders and close', ...)
    // 12-07 sent: buy LOC 12 @ 31.40 main, buy LOC 12 @ 30.55 average, sell LOC 25 @ 33.10 quarter, sell limit 75 @ 36.20 take-profit; close 31.02, high 31.80
    // -> one day, rows [filled @ 310_200n, not-filled, not-filled, uncertain]; one fill: buy 12 @ 310_200n, id ASSUMED_FILL_ID_BASE, fee from the cycle's rate; open true
    it('sliceOf carries the assumed fill and bookedSliceOf does not', ...)
    it('the books on the next morning count it; the books on its own morning do not', ...)
    it('a day with nothing assumed filled is not open', ...)
    it('a mark settles the day', ...)
    it('a booked fill that is not a take-profit fill settles the day', ...)
    it('a booked take-profit fill leaves the day assumed and takes the take-profit order out', ...)   // high reached 36.20: the row is 'booked', no assumed sell
    it('a day before assume_from is not assumed; a null assume_from assumes nothing', ...)
    it('today is not assumed before the order day moves on', ...)             // assumeBefore = the day itself
    it('the newest finished day without a close is not counted yet', ...)     // notCountedYet set, no day, no flag
    it('a day of an earlier cycle is never assumed', ...)
    it('the resend of a day replaces its morning orders', ...)
    it('a paused or skipped day has nothing to assume', ...)
    it('the close and the high are read in the day\'s own share basis', ...)   // a provider's 2-for-1 recorded for a later day: stored close 15.51 is read as 31.02
    it('assumed fill ids sort after a booked fill of the same day', ...)
    ```
  - `ib-assumed-flags.test.ts`: "bad-log: orders that cannot be read"; "old-cycle: the row was logged for an earlier cycle" (and a resend logged for the current cycle clears it); "no-close: an older day without a stored close", and "the flag goes away once the close is stored"; "misfit: the books cannot carry the day's assumed sell", with "a misfit day's fills are left out whole and later days are judged without them"; "a flagged day is open and counts as nothing filled".
  - One case each: `ib-view.test.ts` "the run's books include the assumed fill"; `dashboard.test.ts` "the IB row counts the assumed fill"; `wire-ib-status.test.ts` "/status counts the assumed fill".
- [ ] **Step 3: Run** the two new files. Expected: FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** `bun test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `feat: an IB run's books count the fills its sent orders imply`.

---

### Task 6: No cycle opens on assumed fills

**Files:**
- Modify: `apps/server/src/domain/ib/cycles.ts`, `packages/telegram/src/i18n-ib.ts`
- Modify: `apps/server/test/ib-cycles.test.ts` (or a new `ib-cycles-assumed.test.ts` if it would pass ~300 lines), `ib-day-retry.test.ts`, the Telegram rendering test of the skipped lines

**Interfaces:**
- Consumes: `assumption`, `sliceOf`, `bookedSliceOf` (Task 5).
- `endsOnAssumption(parts, cycle, morning)` is also true when, dated before `morning`, the cycle has an open assumed day (a counted assumed fill, or a flag) or the not-counted-yet day (amended during the build: the first wording named an assumed fill only). An assumed day before the end morning that is not open is left behind. The next cycle's pool still comes from booked fills only (`endBooks` reads `bookedSliceOf`); with `waiting` false no assumed fill is dated before the end morning, so the two agree.
- The wording of the waiting state covers fills too. `ib-skipped-unsettled`:
  - en: `{name}  {ticker} — No orders today ({date}): the cycle looks finished, but assumed days or an assumed split before its end are not settled yet. Settle them on the run page to start the next cycle.`
  - ko (draft): `{name}  {ticker} — 오늘({date}) 주문이 없습니다: 사이클이 끝난 것으로 보이지만 아직 가정 상태인 체결이나 분할에 따른 것입니다. 런 페이지에서 확정하면 다음 사이클이 시작됩니다.`

- [ ] **Step 1: Write the failing tests:** "an assumed sell-out opens no cycle and is waiting" (cycle 1 holds 10 shares; 12-07's sent orders sell them at a close that fills both sells; `ensureCycle` for 12-08 -> one cycle, `waiting: true`, plan blocked `unsettled`); "booking those fills opens the next cycle with the pool from the booked fills"; "a cycle sold out by booked fills, with only days where nothing is assumed filled, closes as before"; "an assumed fill dated on or after the end morning does not make the cycle wait" (the next cycle opens and that day is `old-cycle` in it); "a flagged day before the end morning makes the cycle wait"; "the not-counted-yet day before the end morning makes the cycle wait"; the job's waiting run is retried and skipped on the last pass with the new text (en and ko).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: assumed fills never end an IB cycle`.

---

### Task 7: Writes are checked against the earlier assumed days, and a typed fill settles its day

**Files:**
- Modify: `apps/server/src/domain/ib/slice.ts`, `booking.ts`, `corrections.ts`, `owner-split.ts`
- Create: `apps/server/test/http-ib-fills-assumed.test.ts`
- Modify: `apps/server/test/http-ib-split-answers.test.ts` or a new file for the corrections cases

**Interfaces:**
- Consumes: `assumption`, `bookedSliceOf` (Task 5); `IbSettledDayRepo.mark` (Task 3).
- Produces, in `slice.ts` (the signature is the implementer's; the behaviour is fixed):
  ```ts
  /**
   * The check a write dated `day` adds to its own. `now`: the run as stored; `then`: the run as it would be after the write.
   * Throws DomainError('ib-settle-first') when an assumed day before `day` that counts now is a misfit then.
   * Answers the slice the cycle-end check reads: the would-be booked entries plus the fills, as they count then, of the assumed days before `day`.
   */
  export function writeSliceOf(now: IbParts, then: IbParts, cycle: IbCycleRow, day: ISODate): IbSlice
  ```
- Every write (`addIbFill`, `editIbFill`, `deleteIbFill`, `addIbCorrection`, `removeIbSplitAnswer`, the owner-split checks) keeps its own checks on the would-be booked entries with their own codes, then runs the settle-first check with the day written (an edit that moves a fill uses the earlier of its two days; a correction uses its day), then the cycle-end check on the write slice and, when that fails, on the reader's would-be slice (every assumed fill that counts then; only booked fills are looked for on or after the end morning); a failure of both is `ib-settle-first`. The owner's split is checked this way for the run that enters it and for the run that removes it.
- The would-be fill of an add or an edit sorts after every stored fill and before every assumed fill of its day.
- After `addIbFill` and `editIbFill` store a fill whose order kind is not `take-profit`, the fill's day is marked (`how: 'fill'`). A take-profit fill marks nothing. A delete marks nothing and removes no mark.
- `IbLoadRepos` carries the whole `ibSettledDayRepo` since Task 4, so `IbReadDeps` is enough for the write path.

- [ ] **Step 1: Write the failing tests** in `http-ib-fills-assumed.test.ts` (fixture: Task 5's builder through `ibSetup`; 12-07 assumed with a buy of 12; now 12-09 morning, 12-08 assumed with nothing filled):

```ts
it('a fill typed for an assumed day settles it: the assumed fills stop counting', ...)      // POST buy 5 dated 12-07 -> books.shares counts 5, not 12 + 5; ib_settled_days has (12-07, 'fill')
it('a take-profit fill leaves the day assumed', ...)                                         // orderKind 'take-profit' -> the buy of 12 still counts; no mark
it('deleting the typed fill does not bring the assumption back', ...)
it('a sell typed for a later day is checked with the earlier assumed buy', ...)             // sell 12 dated 12-08 -> 201
it('a fill the earlier assumed day makes impossible answers ib-settle-first', ...)          // a buy on 12-08 that the cash left after the assumed buy cannot pay -> 422 ib-settle-first; nothing stored
it('a fill that fails on the booked fills alone keeps its own code', ...)                   // 422 ib-negative-shares
it('a later day\'s assumed fill never refuses a write', ...)                                 // a write dated 12-05 that leaves 12-07's assumed sell without shares -> 201, and 12-07 is then flagged misfit
it('moving a fill to an assumed day settles that day', ...)
```

Plus: "an innocent write is not refused when a later booked sell rests on a later assumed buy" (100 held; assumed sell of 75 on 12-04; assumed buy of 12 on 12-07; sell of 28 booked for 12-08; a cash correction dated 12-07 that the books carry -> 201); "a fill dated after an assumed sell-out answers ib-settle-first" (the cycle-end check with the assumed fills counted); "typing the fills of an assumed sell-out opens the next cycle" (through the route). For corrections: "a cash correction is checked with the assumed fills before its day"; "answering a split dated after an assumed day counts that day's assumed fills".

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: IB writes are checked against earlier assumed days, and a typed fill settles its day`.

---

### Task 8: The assumption in the plan, the run detail and the log

**Files:**
- Create: `apps/server/src/domain/ib/assumed-views.ts`, `apps/server/test/ib-assumed-views.test.ts`
- Modify: `apps/server/src/domain/ib/view.ts`, `day-log.ts`, `resend.ts`, `log-check.ts`, `runs.ts`, `apps/server/src/pipeline/ib-day.ts` (the `planView` calls only)
- Modify: `apps/server/test/ib-view.test.ts`, `http-ib-runs.test.ts` (wire-shape pins), `http-ib-log.test.ts`, `ib-log-check.test.ts`

**Interfaces:**
- Consumes: `assumption`, `IbAssumedDay` (Task 5).
- Produces:
  ```ts
  // assumed-views.ts
  export interface IbAssumedRowView { side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; remarks: string[]
    outcome: IbAssumedOutcome | 'booked'; fillPrice: bigint | null; feeCents: number | null }
  export interface IbAssumedDayView { date: ISODate; close: bigint | null; high: bigint | null; flag: IbAssumedFlag | null; open: boolean; rows: IbAssumedRowView[] }
  /** The open assumed days and, when it is assumed, the trading day before `orderDate`; oldest first. */
  export function assumedDayViews(a: IbAssumption, orderDate: ISODate): IbAssumedDayView[]
  export function assumedExplain(days: readonly IbAssumedDayView[]): IbExplainStep[]
  /** The unsettled days with sent orders from the cycle's start (and assume_from) through today: what a typed fill would settle. */
  export function warnDays(parts: IbParts, cycle: IbCycleRow, a: IbAssumption, today: ISODate): { date: ISODate; assumedFills: number | null }[]
  // view.ts
  export interface IbPlanView { ...; assumedDays: IbAssumedDayView[]; notCountedYet: ISODate | null }
  export function planView(i: { ...as today; assumedDays?: IbAssumedDayView[]; notCountedYet?: ISODate | null }): IbPlanView
  export interface IbRunDetail { ...; pendingCount: number; sentDiffers: boolean; warnDays: { date: ISODate; assumedFills: number | null }[] }
  export interface IbRunSummary { ...; pendingCount: number }
  ```
- `planView` puts `assumedExplain(assumedDays)` in front of the plan's own steps, also on a blocked plan. Steps: per day `{ code: 'assumed-day', params: { date, close, high, filled, notFilled, uncertain, notPlaced, flag } }` (prices as USD text as the other steps write them, an empty string for none); per filled row `{ code: 'assumed-fill', params: { date, side, type, kind, shares, price, fillPrice } }`; per uncertain row `{ code: 'assumed-uncertain', params: { date, kind, shares, price, high } }`.
- `pendingCount` is the number of open assumed days. `sentDiffers` is true when the plan is not blocked, a sent row exists for the plan's date, and its orders are not the plan's orders. `warnDays[].assumedFills` is null for a day whose close is not in yet (today before its close is stored; `notCountedYet`).
- Every builder of a plan passes them: the 04:30 job, the run detail, the resend, the log check. Because the state is logged whole, each log row carries `assumedDays` and `notCountedYet`.

- [ ] **Step 1: Write the failing tests** in `ib-assumed-views.test.ts`: "lists the open days and yesterday, oldest first, and leaves out an older day with nothing assumed filled"; "the explanation has one day step, one step per filled row and one per uncertain row, with the numbers"; "warnDays lists today with a null count before its close is in". In `ib-view.test.ts`: "the plan carries the assumed days and puts their steps first, also when blocked"; "pendingCount counts the open days"; "sentDiffers is true after a fill changed today's orders, false right after the send". In `http-ib-log.test.ts`: "a logged row keeps the assumed days it was computed on". In `ib-log-check.test.ts`: "a day settled differently from its assumption shows as a difference in a later row".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the IB plan, run detail and log carry the assumed days`.

---

### Task 9: Settling a day — "Filled as assumed" and "Edit and book"

**Files:**
- Create: `apps/server/src/domain/ib/settle.ts`, `apps/server/test/http-ib-settle.test.ts`, `apps/server/test/http-ib-settle-by-hand.test.ts`
- Modify: `apps/server/src/http/routes/ib-entries.ts` (or a new `ib-settle.ts` router mounted next to it, if the file would pass ~300 lines)

**Interfaces:**
- Consumes: `assumption` (Task 5), `checkWrite` (Task 7, `entry.ts`: the whole write rule on `now` and `then`), `IbSettledDayRepo.settle` (Task 3), `beginWrite` / `endWrite` / `landing` (`entry.ts`), the fill parsing of `booking.ts` (export what is needed; do not copy it).
- Produces:
  ```ts
  export interface IbSettleResult { days: { date: ISODate; fills: number }[]; left: { date: ISODate; flag: IbAssumedFlag }[]; fillIds: number[] }
  /** Books the assumed fills of every unflagged assumed day up to and including `through`, and marks those days. */
  export function settleAsAssumed(run: IbRunRow, through: unknown, deps: IbReadDeps): Promise<IbSettleResult>
  /** Books the given fills for one assumed day as manual fills and marks it; no fills records that nothing filled. */
  export function settleByHand(run: IbRunRow, day: string, body: unknown, deps: IbReadDeps): Promise<number[]>
  ```
- Routes: `POST /api/ib/runs/:id/assumed` with `{ through: 'YYYY-MM-DD' }` answers 200 with the result; `PUT /api/ib/runs/:id/assumed/:date` with `{ fills: [{ side, shares, price, fee?, orderKind? }] }` answers 201 `{ ids }`. Errors map as the other entry routes do.

Rules, both under the run lock, every check before any write:
- `settleAsAssumed`: `through` must be a date (`invalid-date`). The days are the assumed days dated on or before it. Each unflagged day's assumed fills are booked with source `assumed`, the order's kind, `orderPrice` the order's price (null for MOC), and the assumed fee; each of those days is marked `assumed`, also a day with nothing assumed filled. Flagged days are left and listed in `left`. The fills are booked in the order the assumption numbers them (within a day the filled limit orders first), so no figure moves. The would-be state (the fills as booked rows, the days marked) goes through `checkWrite` with the oldest settled day; when it is refused because a booked fill needs a later assumed day that this press leaves assumed, the code is `ib-settle-with-later` (the days can only be settled together with the later ones), not `ib-settle-first`. The press must move no figure: when the assumption of the days it does not settle (their flags and their fills) would differ after the write, it is refused with `ib-settle-flagged-first` (booking these days would change what the flagged days count for; the owner books the flagged days by hand first). One `ibSettledDayRepo.settle` call. With no assumed day the result is empty and nothing is written. An uncertain row books nothing.
- `settleByHand`: the day must be an assumed day of the run, flagged or not (`ib-day-not-assumed` otherwise). At most 50 fills (`invalid-body`). Each fill is parsed as a typed fill with the day as its date; source `manual`, `orderPrice` null, an absent fee from the cycle's rate. The would-be state (`then`: the fills as booked rows and the day marked, so the day's own assumed fills are gone from it also when no fill or only a take-profit fill is given) goes through `checkWrite` with the day (an earlier assumed day in the way, or one the fills need, answers `ib-settle-first`). One `settle` call with the mark `manual`.
- After either, `endWrite` runs, so a cycle the settle ends is closed and the next one opened.

- [ ] **Step 1: Write the failing tests.**
  - `http-ib-settle.test.ts`: "books the assumed fills and marks the day; no figure changes" (the run detail's `books` and `plan.orders` equal before and after; the fill has source `assumed`, the order kind, the order price); "settles every assumed day up to the given day, also one with nothing filled" (marks only); "leaves a flagged day and names it"; "a second call books nothing" (empty result, the fill count unchanged); "an uncertain take-profit is not booked"; "settling an assumed sell-out opens the next cycle"; "all or nothing: when the second day's fill cannot be stored, the first day is not settled either" (DB-gated variant in `db-ib.test.ts`; the fake asserts order of calls); "a malformed day is refused".
  - `http-ib-settle-by-hand.test.ts`: "books the edited fills as manual fills and marks the day"; "no fills records that nothing filled: the assumed fills stop counting"; "a ticked take-profit row is booked with the others"; "settles a flagged day"; "refuses a day that is not assumed" (a settled day, a day with no sent orders, today before the close); "refuses 51 fills"; "a fill the books cannot carry is refused and nothing is stored"; "Tuesday booked by hand while Monday is assumed: a sell that needs Monday's assumed buy answers ib-settle-first, one the booked shares carry is taken and Monday stays assumed"; "settling Monday as nothing filled while Tuesday's assumed sell needs Monday's assumed buy is taken, and Tuesday turns misfit"; "a day whose assumed sell a later booked sell only fits with a still later assumed buy cannot be settled alone: ib-settle-with-later, and settling through the later day works" (in `http-ib-settle.test.ts`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: settle an assumed IB day as assumed or by hand`.

---

### Task 10: The morning message explains the assumed days

**Files:**
- Modify: `packages/telegram/src/ib.ts` (move the assumed-split and assumed-day lines to a new `packages/telegram/src/ib-assumed.ts` if `ib.ts` would pass ~300 lines), `packages/telegram/src/i18n-ib.ts` (or a new `i18n-ib-assumed.ts` merged the same way, for the same reason), `packages/telegram/src/bot.ts`
- Modify: `apps/server/src/domain/ib/day-log.ts` (`ordersViewOf`), `apps/server/src/wire/ib-actions.ts`, `apps/server/src/wire/ib-status.ts`, `apps/server/src/pipeline/ib-day.ts`, `apps/server/src/http/routes/ib-log.ts`
- Create: `apps/server/test/ib-day-assumed-fills.test.ts`, `packages/telegram/test/ib-assumed-days.test.ts`

**Interfaces:**
- Consumes: `IbPlanView.assumedDays` (Task 8).
- Produces:
  ```ts
  // packages/telegram
  export interface IbAssumedDayLine { date: string; close: bigint | null; high: bigint | null; flag: 'misfit' | 'old-cycle' | 'no-close' | 'bad-log' | null
    rows: { side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; outcome: 'filled' | 'not-filled' | 'uncertain' | 'not-placed' | 'booked'; fillPrice: bigint | null }[] }
  export interface IbOrdersView { ...; assumedDays: IbAssumedDayLine[] }
  /** One row per split, then one row for the assumed fills when `fills` is given: `ib:f:<runId>:<through>`. */
  export function buildIbOrdersKeyboard(runId: number, splits: { effectiveOn: string; label: string }[], fills: { through: string; label: string } | null)
  // wire/ib-actions.ts
  export function ibOrderButtons(runId: number, plan: Pick<IbPlanView, 'assumedSplits' | 'assumedDays'>, lang: Lang): { reply_markup: … } | undefined
  ```
- `buildIbSplitKeyboard` and `ibSplitButtons` are replaced by these two at their call sites (the job and the resend route); a message with neither an assumed split nor an unflagged assumed day has no keyboard. The fills button names the newest unflagged assumed day shown.

Message: after the head line and the assumed-split lines, one block per assumed day of the view, oldest first, then one closing line. Keys (en verbatim; ko drafts):

| Key | en |
| --- | --- |
| `ib-assumed-day` | `{date}: the fills are not booked. Assumed from the close {close}:` |
| `ib-assumed-day-none` | `{date}: the fills are not booked. At the close {close} no order is assumed filled.` |
| `ib-assumed-filled` | `  filled      {side} {type} {shares} @ {price} ({kind}) → {shares} @ {fillPrice}` |
| `ib-assumed-filled-market` | `  filled      {side} {type} {shares} ({kind}) → {shares} @ {fillPrice}` |
| `ib-assumed-not-filled` | `  not filled  {n} other orders` |
| `ib-assumed-uncertain` | `  uncertain   {side} {type} {shares} @ {price} ({kind}): the day high was {high}. If it filled before or after hours, book it as a take-profit fill.` |
| `ib-assumed-uncertain-nohigh` | `  uncertain   {side} {type} {shares} @ {price} ({kind}): the close did not reach it. If it filled during the day or after hours, book it as a take-profit fill.` |
| `ib-assumed-not-placed` | `  not placed  {side} {type} {shares} @ {price} ({kind}): outside the order price acceptance range` |
| `ib-assumed-booked` | `  booked      {kind}: you booked this one yourself` |
| `ib-assumed-flag-misfit` | `{date}: the books cannot carry what the close implies for that day's orders. Nothing is assumed; book that day's fills on the run page.` |
| `ib-assumed-flag-old-cycle` | `{date}: that day's orders were sent for a cycle that has since ended. Nothing is assumed; book that day's fills on the run page.` |
| `ib-assumed-flag-no-close` | `{date}: no close is stored for that day. Nothing is assumed; book that day's fills on the run page.` |
| `ib-assumed-flag-bad-log` | `{date}: that day's sent orders cannot be read. Nothing is assumed; book that day's fills on the run page.` |
| `ib-assumed-days-how` | `Today's orders build on this. Settle it with the button, on the run page, or by booking the fills.` |
| `ib-btn-filled-assumed` | `Filled as assumed` |

Sides, types and kinds use the words the order lines already use. A flagged day shows only its flag line. `not filled` counts the rows of outcome `not-filled`; the line is left out when the count is 0.

- A pass of the job does not send a run that already has a `morning` **or a `resend`** row for today.
- `/status` says how many days a run has on assumed fills: `renderIbStatus` gains `assumedDays: number` on its view and, when it is above 0, the line `ib-status-assumed` — en: `{n} days on assumed fills; settle them on the run page.` (`ib-status-assumed-one`: `1 day on assumed fills; settle it on the run page.`). `ibStatusBlocks` passes the number of open assumed days.

- [ ] **Step 1: Write the failing tests.**
  - `ib-assumed-days.test.ts`: each line in en and ko; a day with one filled row, three not filled and one uncertain renders exactly five lines in that order; a flagged day renders one line; the closing line appears once after the last block; the keyboard has the split rows first and the fills row last, and the fills data is `ib:f:<runId>:<date>` (26 bytes at most for the largest run id).
  - `wire-ib-status.test.ts`: "/status names the number of open assumed days", and no such line without one.
  - `ib-day-assumed-fills.test.ts`: "the morning's orders are computed on yesterday's assumed fill, and the message says so" (the whole block is asserted line by line, and the orders equal those of a run where the fill is booked); "the message carries the Filled as assumed button for the newest unflagged day"; "a morning with nothing assumed has no block and no button"; "the log row keeps the assumed days"; "a run whose orders were resent this morning is not sent again by a later pass"; "an older open day is listed before yesterday".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the IB morning message explains the assumed days`.

---

### Task 11: The "Filled as assumed" button, and the orders after a settle

**Files:**
- Modify: `apps/server/src/wire/ib-actions.ts`, `apps/server/src/domain/ib/resend.ts`, `packages/telegram/src/i18n-ib.ts` (or the file Task 10 created), `apps/server/src/main.ts` if the handler's deps change
- Modify: `apps/server/test/wire-ib-actions.test.ts` (or a new `wire-ib-actions-fills.test.ts` if it would pass ~300 lines), `apps/server/test/http-ib-log.test.ts`

**Interfaces:**
- Consumes: `settleAsAssumed` (Task 9), `ibOrderButtons` (Task 10).
- Produces:
  ```ts
  // domain/ib/resend.ts
  /**
   * The order day's orders, logged as a `resend` row, when they are final (the day's reference price is stored) and differ from the
   * ones last sent for that day, or none were sent. Null otherwise; nothing is written then.
   */
  export function resendIfChanged(run: IbRunRow, lang: Lang, deps: IbReadDeps): Promise<{ logId: number; chunks: string[]; plan: IbPlanView } | null>
  ```
- `onIbAction` also accepts `/^ib:f:(\d+):(\d{4}-\d{2}-\d{2})$/`: it calls `settleAsAssumed`, replies, and then, when `resendIfChanged` answers, sends those orders to the chat with their buttons.
- Replies (en verbatim; ko drafts): `ib-settled`: `{name}  {ticker} — Booked as assumed: {list}.` with `{list}` items `{date} ({n} fills)` or `{date} (nothing filled)`, comma separated; followed, when days were left, by `ib-settled-left`: `Left for you to book on the run page: {list}.`; `ib-settled-nothing`: `{name}  {ticker} — Nothing is left to book as assumed.`; an unknown run answers `ib-settled-nothing` without the name (`ib-settled-gone`: `There is nothing to book as assumed any more.`); a refusal `ib-settle-with-later` answers `ib-settled-with-later`: `{name}  {ticker} — These days can only be booked together with the later assumed days. Use "Filled as assumed" under the newest orders message, or settle on the run page.`; a refusal `ib-settle-flagged-first` answers `ib-settled-flagged-first`: `{name}  {ticker} — Booking these days as assumed would change what the flagged days count for. Book the flagged days on the run page first.`; any other failure answers the existing `ib-action-failed`. The reply is sent before the orders.

- [ ] **Step 1: Write the failing tests:** "a press books the assumed days and says which" (en and ko, with one day of two fills and one of none); "a second press says nothing is left and books nothing"; "flagged days are named as left"; "an unknown run, a date that is not a date, and a run of another strategy" (the three replies); "after a settle that ends a cycle, the new cycle's orders are sent with their buttons and logged as a resend row"; "after a settle that changes nothing, no orders are sent"; "before 04:30 (no reference price stored for the order day) no orders are sent"; `resendIfChanged` unit cases: changed, unchanged, none sent yet, provisional, blocked.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: settle the assumed IB days from the Telegram message`.

---

### Task 12: Web — the Pending tab, its two ways to settle, and `#/ib/pending`

**Files:**
- Create: `apps/web/src/components/ib/IbPendingPanel.tsx`, `IbAssumedDialog.tsx`, `ibAssumedText.ts`, their tests; `apps/web/src/pages/IbPending.tsx`, `IbPending.test.tsx`, `apps/web/src/pages/IbRunPending.test.tsx`
- Modify: `apps/web/src/routes.ts`, `routes.test.ts`, `App.tsx`, `AppMenu.test.tsx`, `apps/web/src/pages/IbRun.tsx`, `IbRun.test.tsx` (the tab list only; it is at 300 lines), `apps/web/src/api.ib.ts`, `api.ib.types.ts`, `api.ib.test.ts`, `api.call.ts`, `apps/web/src/testing/ib.ts`, `apps/web/src/i18n/en.json`, `ko.json`

**Interfaces:**
- Consumes: the run detail's `plan.assumedDays`, `plan.notCountedYet`, `pendingCount` (Task 8); the two settle routes (Task 9).
- Produces:
  ```ts
  // api.ib.types.ts
  export type IbAssumedOutcome = 'filled' | 'not-filled' | 'uncertain' | 'not-placed' | 'booked'
  export type IbAssumedFlag = 'misfit' | 'old-cycle' | 'no-close' | 'bad-log'
  export interface IbAssumedRowDto { side: IbSide; type: IbOrderType; kind: IbOrderKind; price: string | null; shares: number; remarks: IbRemark[]; outcome: IbAssumedOutcome; fillPrice: string | null; feeCents: number | null }
  export interface IbAssumedDayDto { date: string; close: string | null; high: string | null; flag: IbAssumedFlag | null; open: boolean; rows: IbAssumedRowDto[] }
  // IbPlanDto gains assumedDays: IbAssumedDayDto[] and notCountedYet: string | null; IbLogStateDto reads both as optional
  // IbRunDetailDto gains pendingCount, sentDiffers, warnDays: { date: string; assumedFills: number | null }[]; IbRunSummaryDto gains pendingCount
  export interface IbSettleResultDto { days: { date: string; fills: number }[]; left: { date: string; flag: IbAssumedFlag }[]; fillIds: number[] }
  // api.ib.ts
  settleAsAssumed(id: number, through: string): Promise<IbSettleResultDto>                     // POST /api/ib/runs/:id/assumed
  settleByHand(id: number, date: string, fills: IbFillInput[]): Promise<{ ids: number[] }>      // PUT /api/ib/runs/:id/assumed/:date (each fill without filledOn)
  // routes.ts
  | { page: 'ibRun'; id: number; tab?: 'pending' } | { page: 'ibPending' }
  ```

Behaviour:
- `#/ib/<id>?tab=pending` opens the run page on its Pending tab; `#/ib/pending` opens `IbPendingPage` (it is no longer "not available"). The tab list of the run page becomes Fills, Pending, Corrections, Cycles, Daily log, Alerts; the Pending tab's label carries the count when `pendingCount > 0`.
- `IbPendingPanel({ runId, detail, onChanged })` reads the detail it is given (no request of its own):
  - nothing assumed: an empty note;
  - `plan.notCountedYet`: a note that that day's close is not in yet;
  - a "Filled as assumed" button (`ibFilledAsAssumed`) when at least one unflagged day is listed, naming the number of days; it asks for confirmation, calls `settleAsAssumed` with the newest listed day, shows what was booked and what was left, and calls `onChanged`;
  - per day (`ibAssumedDay-<date>`): the date, the close and the high, the flag in words, and a table of the day's orders with what is assumed for each (ladder rows that are not filled are folded into one line with their count); an "Edit and book" button (`ibEditAndBook-<date>`).
- `IbAssumedDialog({ runId, day, costPpm, onClose, onSaved })`: one editable line per filled row (side, shares, price prefilled with the fill price, fee prefilled with the assumed fee, order kind), each with a remove button; uncertain rows listed unticked, a tick adds them as a line at their order price; an "Add a fill" button; "Book" sends the lines through `settleByHand`. With no line the button reads "Nothing filled that day" and asks for confirmation first. Client checks as the fill dialog's (`ibFillChecks`).
- A banner on the run page (`ibAssumedBanner`) while `pendingCount > 0`: the count and a button that opens the Pending tab.
- `IbPendingPage`: the runs whose `pendingCount > 0`, each with its name, ticker, count and a link to `#/ib/<id>?tab=pending`; an empty note otherwise.
- Catalog (en verbatim; ko drafts), each slotted in order:

  | Key | en |
  | --- | --- |
  | `ib.assumed.banner` | `{n} days are running on assumed fills.` |
  | `ib.assumed.bannerOne` | `1 day is running on assumed fills.` |
  | `ib.assumed.bannerOpen` | `Open Pending` |
  | `ib.assumed.book` | `Book` |
  | `ib.assumed.bookNothing` | `Nothing filled that day` |
  | `ib.assumed.bookNothingConfirm` | `Record that nothing filled on {date}? The assumed fills of that day stop counting.` |
  | `ib.assumed.dayHead` | `{date} · close {close} · high {high}` |
  | `ib.assumed.dayHeadNoHigh` | `{date} · close {close}` |
  | `ib.assumed.dialogTitle` | `Fills of {date}` |
  | `ib.assumed.dialogHint` | `These are the fills the close implies. Change them to what your broker shows, then book.` |
  | `ib.assumed.addLine` | `Add a fill` |
  | `ib.assumed.editAndBook` | `Edit and book` |
  | `ib.assumed.empty` | `No day is running on assumed fills.` |
  | `ib.assumed.filledAs` | `Filled as assumed ({n} days)` |
  | `ib.assumed.filledAsOne` | `Filled as assumed (1 day)` |
  | `ib.assumed.filledAsConfirm` | `Book the assumed fills of these days as they stand? Uncertain orders are not booked.` |
  | `ib.assumed.flag.bad-log` | `That day's sent orders cannot be read. Nothing is assumed; book that day's fills.` |
  | `ib.assumed.flag.misfit` | `The books cannot carry what the close implies for that day's orders. Nothing is assumed; book that day's fills.` |
  | `ib.assumed.flag.no-close` | `No close is stored for that day. Nothing is assumed; book that day's fills.` |
  | `ib.assumed.flag.old-cycle` | `That day's orders were sent for a cycle that has since ended. Nothing is assumed; book that day's fills.` |
  | `ib.assumed.ladderNotFilled` | `{n} ladder rows not filled` |
  | `ib.assumed.notCountedYet` | `The close of {date} is not stored yet, so that day's fills are not counted yet.` |
  | `ib.assumed.outcome.booked` | `booked by you` |
  | `ib.assumed.outcome.filled` | `filled {shares} @ {price}` |
  | `ib.assumed.outcome.not-filled` | `not filled` |
  | `ib.assumed.outcome.not-placed` | `not placed (outside the acceptance range)` |
  | `ib.assumed.outcome.uncertain` | `uncertain (not reached in the regular session)` |
  | `ib.assumed.resultBooked` | `Booked: {list}.` |
  | `ib.assumed.resultLeft` | `Left for you to book: {list}.` |
  | `ib.assumed.resultNothing` | `Nothing was left to book.` |
  | `ib.assumed.tick` | `It filled` |
  | `ib.pendingRunLine` | `{n} days to settle` |
  | `ib.tabPendingCount` | `Pending {n}` |
  | `ibErr.ib-day-not-assumed` | `That day is not running on assumed fills any more. Reload the page.` |
  | `ibErr.ib-settle-first` | `An earlier day is still running on assumed fills, and this change depends on it or does not fit it. Settle the assumed days on the Pending tab first, oldest first.` |

  | `ibErr.ib-settle-flagged-first` | `Booking these days as assumed would change what the flagged days count for. Book the flagged days first, with "Edit and book".` |
  | `ibErr.ib-settle-with-later` | `These days can only be booked together with the later assumed days. Reload the page and try again.` |

  Add the four codes to `ApiErrorCode`. `IbPendingPage` lists active and paused runs only (a closed run keeps its count on its own page).

- [ ] **Step 1: Write the failing tests.**
  - `routes.test.ts` and `AppMenu.test.tsx`: `#/ib/pending` is the IB Pending page with IB and Pending highlighted; `#/ib/3?tab=pending` parses with the tab; the "not available" cases keep only vision review and sim for IB.
  - `IbPendingPanel.test.tsx`: the empty note; one day with filled, not filled, uncertain and not placed rows, each worded; ladder rows folded; a flagged day shows its flag and no table; "Filled as assumed" asks first, posts `{ through: <newest day> }`, shows the result and reloads; a refusal is shown; the not-counted-yet note.
  - `IbAssumedDialog.test.tsx`: prefilled lines; removing a line; ticking an uncertain row; adding a line; "Book" sends the lines without a date in the body; no line -> the nothing-filled confirmation and an empty list; a client check failure; a server refusal (422 `ib-settle-first`) worded.
  - `IbRunPending.test.tsx`: the tab list and the count; the address tab; the banner and its button; a settle refreshes the page.
  - `IbPending.test.tsx`: lists only runs with a count; the link; the empty note.
  - `api.ib.test.ts`: the two methods hit their routes with their bodies.
- [ ] **Step 2: Run** `bun test apps/web`. Expected: FAIL in the new cases.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test apps/web` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the IB Pending tab with Filled as assumed and Edit and book`.

---

### Task 13: Web — the warnings and notes around an assumed day

**Files:**
- Modify: `apps/web/src/components/ib/IbFillDialog.tsx`, `IbFillsPanel.tsx`, `IbOrdersPanel.tsx`, `IbSummary.tsx`, `IbLogEntry.tsx`, `explainText.ts`, `ibText.ts`, `apps/web/src/pages/IbRun.tsx`, `IbRuns.tsx`, `apps/web/src/api.ib.types.ts` (`IbFillDto`, `IbExplainCode`), `apps/web/src/i18n/en.json`, `ko.json`, and their tests (new test files where one is near 300 lines)

**Interfaces:**
- Consumes: `warnDays`, `sentDiffers`, `pendingCount`, `plan.assumedDays`, `plan.notCountedYet`, the three explain codes, `IbFillDto.source` with `assumed` and `orderPrice`.
- `IbFillDialog` gains `warnDays?: { date: string; assumedFills: number | null }[]`; `IbFillsPanel` passes it from the page.

Behaviour and texts (en verbatim; ko drafts):
- **Fill dialog.** While the chosen date is one of `warnDays` and the chosen order kind is not take-profit, a warning shows above the buttons: with a count, `ib.fill.settlesAssumed`: `Booking this settles {date}: its {n} assumed fills stop counting. To keep them, use Edit and book on the Pending tab.`; with a null count, `ib.fill.settlesOpen`: `Booking this settles {date}: nothing will be assumed for that day's other orders once its close is in. To book them together, wait for the close and use Edit and book on the Pending tab.` No warning for a take-profit fill, and none when editing a fill that already settles its day.
- **Fills tab.** A badge on a fill by its source: `ib.fillSource.assumed`: `assumed`, `ib.fillSource.capture`: `screenshot`; none for a typed fill.
- **Orders panel.** When `sentDiffers`: `ib.ordersDiffer`: `These differ from the orders last sent for this day. Tomorrow's assumption uses the sent ones; resend to replace them.` When `plan.notCountedYet`: the `ib.assumed.notCountedYet` note.
- **Summary.** When `pendingCount > 0`: `ib.assumedIncluded`: `These figures include assumed fills.`
- **Explanation** (`explainText.ts`): `ib.explain.assumed-day`: `{date}: fills not booked. Assumed from the close {close}: {filled} filled, {notFilled} not filled, {uncertain} uncertain, {notPlaced} not placed.` (a flagged day uses the `ib.assumed.flag.*` text); `ib.explain.assumed-fill`: `{date}: {side} {type} {shares} @ {price} ({kind}) is assumed filled at {fillPrice}.`; `ib.explain.assumed-uncertain`: `{date}: {kind} {shares} @ {price} was not reached in the regular session (high {high}); assumed not filled.`
- **Daily log entry.** A row's state lists its assumed days (read as optional: older rows have none), one line per day from the same wording as the explanation's day step.
- **Runs list.** A badge with `ib.pendingRunLine` on a run whose `pendingCount > 0`, linking to its Pending tab.
- The blocked text `ib.blocked.unsettled` becomes: `The cycle looks finished, but assumed days or an assumed split before its end are not settled yet. Settle them to start the next cycle.` (ko draft to match the Telegram line).

- [ ] **Step 1: Write the failing tests:** the fill dialog's two warnings, their absence for a take-profit kind, for another date and when editing; the source badges; the two orders-panel notes; the summary note; the three explain texts; the log entry's assumed days and an older row without the field; the runs list badge; the reworded blocked text.
- [ ] **Step 2: Run** `bun test apps/web`. Expected: FAIL in the new cases.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test apps/web` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: warnings and notes around an assumed IB day on the web`.

---

### Task 14: End-to-end smoke and the project documents

**Files:**
- Create: `scripts/e2e-ib-assumed.ts`
- Modify: `scripts/e2e-ib-kit.ts`, `scripts/e2e-ib.ts` / `e2e-ib-end.ts` (only to wire the new module in), `scripts/e2e.ts` (it is at 298 lines: add nothing but the call)
- Modify: `AGENTS.md`, `README.md` (only where it describes typing IB fills)
- Create: `docs/superpowers/followups/2026-11-30-ib-assumed-fills-followups.md`

**Interfaces:**
- Consumes: everything above. The kit gains what the smoke needs to finish a day: an `evening(day)` member that runs `runEveningCloses` with the script's clock after 17:00, a `HIGH` table next to `CLOSE` (its `fetchLastClose` answers the high), and bars for a refresh that carry it.

- [ ] **Step 1: Write the step module** on a run of its own (another ticker, so the existing IB smoke keeps its meaning), over five trading days:
  1. day 1: the 04:30 job sends the first buy; the evening job stores the close and the high; the run page's Pending tab lists day 1 as assumed with the buy filled, and the detail's shares count it; the evening view's orders for day 2 are computed on it;
  2. day 2 at 04:30: the message carries the block for day 1, line by line, and the "Filled as assumed" button; its orders equal those of the detail; the log row keeps the assumed day;
  3. the button is pressed: the fill is booked with source `assumed`, the order kind and the order price; `ib_settled_days` has day 1; no figure of the detail changed; a second press says nothing is left;
  4. day 3 at 04:30 with day 2 assumed: "Edit and book" through the route with one fill changed in price and one removed: manual fills, the mark, the detail's figures follow the booked fills;
  5. a day whose close fills nothing: it is not listed as needing to be settled, and "Filled as assumed" on a later day marks it;
  6. a take-profit fill typed before the close: the day stays assumed for its other orders that evening, and the take-profit is not counted twice;
  7. a fill typed on the Fills tab for an assumed day: the day's assumed fills stop counting and the day is marked;
  8. an assumed sell-out: no orders the next morning, the "cycle looks finished" skip on the last pass, then a settle opens cycle 2 and its orders go out;
  9. the dashboard's IB value counts the assumed fills while a day is assumed.
- [ ] **Step 2: Run** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. Expected: every step `ok`, exit code 0.
- [ ] **Step 3: Update `AGENTS.md`:** the overview (assumed fills are built; screenshot intake for IB is not), the repo map (every file this plan adds: check `git diff --stat` against the branch point), the migration paragraph (`0023`, with its hand-appended UPDATE pinned in `migration-sql.test.ts`), and the conventions: replace "`ib_day_logs` records what was sent and is never read back as state" by the rule as it now stands (the order rows of an unsettled day, and the cycle number logged with them, are what the assumption is made from); add the settled rule, the assumed-day rule, the per-order table in one sentence, the take-profit exception, the flags, the write rule, `sliceOf` / `bookedSliceOf` / `writeSliceOf`, the two settle routes, the `ib:f:` button, the stored high, `assume_from`, and that a pass does not send a run already resent today.
- [ ] **Step 4: Write the followups file** in the shape of `docs/superpowers/followups/2026-11-29-ib-splits-followups.md`: what the branch does; deploy notes (the migration and its backfill; deploy web and server together; the first mornings to watch); the spec's known limits for Parts 1 and 2 (the take-profit limit order outside the regular session, partial fills, nothing un-settles a day); the plan decisions above that are limits; and every finding the reviews deferred.
- [ ] **Step 5: Run** `bun test`, `bun run typecheck`, `TEST_DATABASE_URL=… bun test`. Expected: PASS, 0 fail.
- [ ] **Step 6: Commit** `docs: IB assumed fills in the smoke, AGENTS.md and the followups`.
