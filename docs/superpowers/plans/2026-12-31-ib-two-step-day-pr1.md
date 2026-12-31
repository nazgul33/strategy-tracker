# The IB day plan, stored and final (PR 1 of 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Infinite Buying day's orders are stored once in a table of their own, read from there by everything, and never sent in a second version.

**Architecture:** A new table `ib_day_plans` holds a run's day in two parts, `limit` (the limit take-profit) and `close` (everything that executes at the close). In this PR both parts are fixed in one transaction by the morning pass, under the run lock, together with the log row of the message. First the price of today replaces the provisional plan, then every sender of changed orders becomes a notice, a cancel message (after a split, or after the owner's own pause) or nothing, then the readers move from the newest sent log row to the stored parts.

**Tech Stack:** Bun, TypeScript, Drizzle over MariaDB 11, Hono, grammY, React, `bun test`.

**Spec:** `docs/superpowers/specs/2026-12-31-ib-two-step-day-design.md`. The cut, with the planner's calls this plan rests on: `docs/superpowers/plans/2026-12-31-ib-two-step-day-cut.md`.

## Global Constraints

- **Scope of this PR:** decisions 5, 10, 11, 12, 16, 17 and calls C10, C13, C15, C16, C18, C20, C23, C25. Not in it: a second step in the day, the 10:00 pause, a candle as the price of an order, any change of `ibPlan`'s output, `IB_ENGINE_VERSION` (stays 6), the simulator's rules, the new web layout.
- A part is written once, under the run lock (`withRunLock`), and is never updated or replaced. No code path of this PR may update or delete a row of `ib_day_plans`.
- No source file > ~300 lines; split by responsibility; no flat god-modules. Run `wc -l` on every file you add to. Near the limit now: `apps/server/src/db/repos-ib.ts` 300, `apps/server/test/ib-fakes.ts` 293, `apps/server/src/domain/ib/runs.ts` 266, `apps/server/src/domain/ib/assumed.ts` 220, `apps/server/src/main.ts` 298 (wiring that needs more than one line goes into a helper in `wire/`), `packages/telegram/src/i18n-ib.ts` 220.
- `packages/*` never import `apps/*`.
- Money via `@st/core/money` bigint myriadths, never float; cost in integer ppm. In tests `100_000n` is 10.00.
- Strategy-specific tables carry a prefix (`ib_` infinite buying).
- All user-facing copy via en/ko catalogs. This plan gives the English text; write the Korean entry next to it in the tone of its neighbours.
- Stored timestamps are UTC. Schedules in `America/New_York`. `fetch` always injectable for tests.
- English only in code, comments, tests and docs; Korean only in the ko side of a catalog. Never Chinese or Cyrillic characters.
- Commit style: `feat|fix|docs|test|refactor|chore:`. Match the comment density of the file you edit.
- Every task ends green: `bun test` and `bun run typecheck` from the repo root pass before its commit. `bun test` includes `scripts/agentic-docs.test.ts`: a renamed or removed symbol named in a `Code:` line of `docs/agentic_dev/` must be fixed in the same commit, and so must a named file. Each task lists the docs that name what it removes; check with `grep -rlF <name> docs/agentic_dev` for every name you remove or rename. Caps: an index `README.md` 8,192 bytes, a topic file 25,600, `AGENTS.md` 32,768.
- **How the tests are written here.** `f.ib.refs`, `f.ib.logs`, `f.ib.holds` are the fakes' arrays; Task 2 adds `f.ib.plans` and `f.ib.cancels`. A comment inside a test body is its setup and names the fixture calls; names a body uses without a declaration (`f`, `run`, `runId`, `deps`, `plans`, `after`, `view`, `req`, `sent`, `chats`, `at`) come from that fixture's answer. The assertions stand as given. `sent` is the list of Telegram texts, `IB_TODAY` 2026-12-08 (a Tuesday), `IB_PREV` 2026-12-07.
- **The holding day**, used all through: TQQQ, 20 splits, pool $2,000, no fee, one fill of 10 shares at 100_000n dated 2026-12-07, closes 100_000n on 2026-12-04 and 2026-12-07. Its plan for 2026-12-08 at a price of 101_000n: star price 113_500n; buy LOC main 113_400n x 4, average 100_000n x 6, ladder 90_900n, 83_300n, 76_900n, 71_400n x 1 each; sell LOC quarter 113_500n x 2; sell limit take-profit 115_000n x 8. With 5 more shares at 90_000n dated 2026-12-07 the take-profit is 111_200n x 12.
- DB tests need the test database: `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. Without it they skip.
- **`scripts/` compiles at every commit.** `bun run typecheck` covers it, so Tasks 3, 5, 12 and 17 each carry the smallest change to the scripts that keeps them compiling, and nothing more. What the stories assert is repaired in Tasks 23 to 25. In between only `scripts/e2e.ts`, run as a program, may be red (from Task 4 on); `bun test` and `bun run typecheck` never are.
- Docs are written in present tense in the topic file that owns the fact, in the same commit as the behaviour. Each task names the files; read their header and the section before editing.

## Review Focus

1. **Two writers fix the same day at once** (a pass and a settle's unblock): exactly one set of parts and one message; the loser sends nothing. Pinned in Task 6, `two fixes of one day at once write one set of parts and send one message`.
2. **The process dies between the parts and the send**: the parts stand, the row reads undelivered after the next start, and the retry sends the stored text, not a new plan. Pinned in Task 8, `a day whose send never happened is sent from the stored parts although the books moved`.
3. **A cancelled day whose message had not been delivered**: the retry must not send the orders after the cancel. The cancel message itself is repeated until a chat gets it. Pinned in Task 12, `an undelivered day with a cancel mark is not sent again` and `a cancel message that reached no chat is repeated by the passes until one gets it, then no more`; the owner's pause meeting a pass in Task 13, `a pause that meets the pass is one or the other: no orders after the cancel`.
4. **An old day that cannot be read** (damaged orders text or damaged state): the backfill keeps it `bad-log` and does not stop the start-up. Pinned in Task 15, `an unreadable row becomes a day with no readable orders`.
5. **A notice that reached nobody**: the owner must still get it once a chat works, and must not get it twice. Pinned in Task 9, `a notice that reached no chat is tried again, a told one is not`.

## File Structure

Created:

| File | Responsibility |
| --- | --- |
| `apps/server/src/domain/ib/repo-types-plan.ts` | The types of the plan and cancel repositories |
| `apps/server/src/db/repos-ib-plan.ts` | The Drizzle repositories `ibDayPlanRepo`, `ibDayCancelRepo` |
| `apps/server/test/ib-fakes-plan.ts` | Their in-memory fakes |
| `apps/server/src/domain/ib/day-plan.ts` | Splitting orders into parts, reading stored rows as a day, comparing parts; `dayStateOf`, the one read in it |
| `apps/server/src/domain/ib/plan-state.ts` | Pure: a stored state read back as a plan |
| `apps/server/src/domain/ib/fix-day.ts` | The one writer: plans the day under the run lock and fixes both parts |
| `apps/server/src/domain/ib/day-change.ts` | The detector: the current plan against the fixed parts |
| `apps/server/src/domain/ib/plan-backfill.ts` | The one-time fill of days before the change |
| `apps/server/src/wire/ib-stored-send.ts` | "Resend" and the undelivered retry, from stored parts |
| `apps/server/src/wire/ib-after-write.ts` | The plain notice, and what follows a write: first orders of an unblocked day, or that notice |
| `apps/server/src/wire/ib-day-cancel.ts` | The cancel message and its repeat |
| `apps/server/src/domain/ib/cancel-day.ts` | The cancel mark with its cause, its day hold and its log row |
| `apps/server/src/domain/ib/closed-answer.ts` | The day the outside calendar called closed, in memory |
| `apps/server/src/wire/ib-market-open.ts` | "The market is open" |
| `packages/telegram/src/i18n-ib-day.ts`, `packages/telegram/src/ib-day.ts` | The new entries and renderers of this design |
| `apps/server/test/ib-plan-fixture.ts` | `insertSentDay`, `insertLimitOnly`, `holdingDay`, `fixedDay` |
| `docs/agentic_dev/strategies/ib/day-plan.md` | The topic of the stored day plan |

Removed: `apps/server/src/domain/ib/fetch-reference.ts`, `apps/server/src/http/routes/ib-reference.ts`, `apps/server/src/domain/ib/resend.ts`, `apps/server/src/pipeline/ib-startup-resend.ts`, `apps/server/src/wire/ib-after-split-amend.ts`, `docs/agentic_dev/strategies/ib/morning-resend.md` (its living parts move to `day-plan.md`).

Renamed: `apps/server/src/wire/ib-premarket.ts` to `apps/server/src/wire/ib-price-today.ts`.

## Tasks

| # | Task | Part of the spec |
| --- | --- | --- |
| 1 | The price of today from the provider | decision 5 |
| 2 | Tables, repositories, fakes | decision 16, section 1 |
| 3 | The price of today, stored | section 2 |
| 4 | Remove the replacement of provisional orders and the reference route | section 4 |
| 5 | No price, no plan | sections 2 and 5 |
| 6 | The one writer of a day | section 1 |
| 7 | The tests write a sent day through one helper | tests |
| 8 | "Resend" and the retry from the stored parts | C10, section 4 |
| 9 | The detector and the plain notice | decision 11, C18 |
| 10 | Every write of the owner's ends in `afterWrite` | decision 11 |
| 11 | The candle and close hooks tell, the start-up check goes | C13 |
| 12 | The cancel message and its mark | decision 12, C15, C23 |
| 13 | The owner's pause cancels the day | decision 17 |
| 14 | A setting and a fixed part | C20 |
| 15 | The backfill | C16 |
| 16 | The engine judges one take-profit | section 1 |
| 17 | A run's parts, and a screenshot's day, read the stored plan | decision 16 |
| 18 | The run page, `/orders`, `/status` | decision 16 |
| 19 | The passes ask per part | section 1 |
| 20 | The cycle view, the day detail, the log check | decision 16 |
| 21 | "The market is open" | C25 |
| 22 | The web's words | section 6, in part |
| 23 | The e2e stories, first group | tests |
| 24 | The e2e stories, second group | tests |
| 25 | The e2e stories, third group, and the final day | tests |
| 26 | The demo seed and the measuring scripts | tests |
| 27 | The remaining docs | docs |

The removal (4) comes before "no price, no plan" (5) because its tests would break otherwise. Tasks 23 to 25 follow the smoke's own order.

---

### Task 1: The price of today from the provider

**Files:**
- Modify: `packages/market-data/src/yahoo.ts` (`fetchPreMarketPrice`, lines 119-152)
- Test: `packages/market-data/test/premarket.test.ts` (rename to `packages/market-data/test/price-of-today.test.ts`), `packages/market-data/test/timeout.test.ts`
- Docs: `docs/agentic_dev/shared/prices-and-closes.md` (it names `premarket.test.ts`; add `fetchPriceOfToday` beside `fetchPreMarketPrice`)

**Interfaces:**
- Consumes: nothing.
- Produces, exported from `@st/market-data`:
  - `interface PriceOfToday { price: bigint; at: number; session: 'pre' | 'regular' }`; `at` is the minute's start in epoch seconds
  - `fetchPriceOfToday(ticker: string, date: ISODate, fetchImpl?: typeof fetch): Promise<PriceOfToday | null>`
  - `fetchPreMarketPrice` stays until Task 3 removes it.

- [ ] **Step 1: Write the failing tests** in `price-of-today.test.ts`, next to the existing ones and with their helpers (`bars`, `answer`, `DATE` is 2026-11-27, New York in winter time):

```ts
const at = (h: number, m: number) => Math.floor(Date.UTC(2026, 10, 27, h + 5, m) / 1000)

test('the newest pre-market minute of the day answers, whatever its hour', async () => {
  const json = bars([[4, 10, 49], [7, 41, 49.5], [8, 2, 49.75]])
  expect(await fetchPriceOfToday('TQQQ', DATE, answer(json) as any)).toEqual({ price: 497_500n, at: at(8, 2), session: 'pre' })
})
test('a minute from 09:30 on is a regular-session price', async () => {
  const json = bars([[9, 29, 49], [9, 30, 50]])
  expect(await fetchPriceOfToday('TQQQ', DATE, answer(json) as any)).toEqual({ price: 500_000n, at: at(9, 30), session: 'regular' })
})
test('a minute before 04:00, from 16:00 on or of another day is no price of today', async () => {
  expect(await fetchPriceOfToday('TQQQ', DATE, answer(bars([[3, 59, 49], [16, 0, 50]])) as any)).toBeNull()
  expect(await fetchPriceOfToday('TQQQ', '2026-11-30', answer(bars([[8, 0, 49]])) as any)).toBeNull()
})
test('a null, zero or unreadable close is passed over for the minute before it', async () => {
  expect(await fetchPriceOfToday('TQQQ', DATE, answer(bars([[8, 0, 49], [8, 1, null], [8, 2, 0]])) as any)).toEqual({ price: 490_000n, at: at(8, 0), session: 'pre' })
})
```

- [ ] **Step 2: Run them.** `bun test packages/market-data/test/price-of-today.test.ts`. Expected: FAIL, `fetchPriceOfToday` is not exported.
- [ ] **Step 3: Implement `fetchPriceOfToday`** with the request of `fetchPreMarketPrice` unchanged (same URL). A minute counts when `epochToEtDate(ts) === date` and its New York minute is from 04:00 to before 16:00; the last one with a close above 0 wins; before 09:30 the session is `pre`, else `regular`. Any failure answers null, as today.
- [ ] **Step 4: Move the request, summer-time, `null close`, bad-status and time-limit cases** of the old tests onto the new function (the summer case: the bar stamped 08:30 UTC on 2027-07-15 is `pre`). The old cases that pin the 04:30 upper bound go away.
- [ ] **Step 5: Docs, then run** `bun test` (the whole suite: the docs checker reads the renamed test file's name) and `bun run typecheck`. Expected: PASS, no output.
- [ ] **Step 6: Commit.** `git add packages/market-data docs/agentic_dev && git commit -m "feat: the newest price of today from the provider, pre-market or regular"`

---

### Task 2: Tables, repositories, fakes

**Files:**
- Modify: `apps/server/src/db/schema-ib.ts`, `apps/server/src/db/repos-ib.ts` (return the two new repositories; it is at 300 lines, so add the import and one line and move `ibDayNoticeRepo` into `repos-ib-plan.ts` to make room), `apps/server/src/domain/ib/repo-types.ts`, `apps/server/src/domain/ib/repo-types-log.ts`, `apps/server/src/domain/ib/repo-types-day.ts`, `packages/strategies/src/ib/orders.ts` (`IbRef`), `packages/telegram/src/ib-views.ts` (`IbOrdersView.ref.source`), `packages/telegram/src/i18n-ib.ts`, `apps/server/src/domain/ib/log-light.ts`, `apps/server/src/domain/ib/log-check.ts`
- Create: `apps/server/src/domain/ib/repo-types-plan.ts`, `apps/server/src/db/repos-ib-plan.ts`, `apps/server/test/ib-fakes-plan.ts`
- Create by the generator: `apps/server/db/migrations/0061_ib_day_plans.sql` and its snapshot
- Modify: `apps/server/test/ib-fakes.ts` (wire the fake; it is at 293 lines, so move its notice fake into `ib-fakes-plan.ts`)
- Test: Create `apps/server/test/ib-day-plan-repo-cases.ts` (cases run against both), `apps/server/test/db-ib-day-plans.test.ts`, `apps/server/test/ib-day-plan-repo-fake.test.ts`; `apps/server/test/repo-surface-types.ts` and every typed log row in a test, which needs `parts` (`grep -lE "IbDayLogRow" apps/server/test/*.ts`); `packages/telegram/test/ib-orders-lines.test.ts`
- Docs: Create `docs/agentic_dev/strategies/ib/day-plan.md`; modify `docs/agentic_dev/strategies/ib/README.md`, `docs/agentic_dev/shared/migrations.md`, `AGENTS.md` only if its shared-table list needs it (it does not: both tables carry `ib_`)

**Interfaces:**
- Produces, in `repo-types-plan.ts` (re-exported by `repo-types.ts`):

```ts
export type IbPlanPartName = 'limit' | 'close'
export type IbPlanPriceSource = 'premarket' | 'regular' | 'candle' | 'last-close' | 'provisional-close'
/** `at`: the moment the price was seen, epoch seconds, null when it was not kept. `candle`: only for the source `candle`. */
export interface IbPlanPrice { price: bigint; source: IbPlanPriceSource; at: number | null; candle: { size: '30m' | '1h'; startAt: number } | null }
export interface IbDayPartRow {
  id: number; runId: number; tradeDate: ISODate; part: IbPlanPartName
  cycleSeq: number | null; ordersJson: string; price: IbPlanPrice | null; engineVersion: number
  /** Epoch seconds, from the app's clock. */
  fixedAt: number
}
export type IbDayPartFull = IbDayPartRow & { stateJson: string; explainJson: string }
export type NewIbDayPart = Omit<IbDayPartFull, 'id'>
export interface IbDayPlanRepo {
  /**
   * One transaction: the parts (of one run and day) and the log row. Null, and nothing written, when one of the parts exists, the day has a
   * cancel mark, a `limit` part is given while a `close` part exists, or a `close` part is given with no `limit` part stored or given. Answers the log row's id.
   */
  fix(parts: readonly NewIbDayPart[], log: NewIbDayLog): Promise<number | null>
  /** Rows dated on or after `from`, without state and explanation; ascending trade date, `limit` before `close`. */
  listFrom(runId: number, from: ISODate): Promise<IbDayPartRow[]>
  forDates(runId: number, dates: readonly ISODate[]): Promise<IbDayPartRow[]>
  /** The day's rows, whole, `limit` before `close`. */
  full(runId: number, day: ISODate): Promise<IbDayPartFull[]>
  /** Inserts the rows of a day that has none; the count written (0 when the day has a part). For the backfill only. */
  backfill(parts: readonly NewIbDayPart[]): Promise<number>
}
/** Why the day's sent orders are void: a split of `splitOn`, or the owner's own pause (decision 17). */
export type IbCancelBy = { cause: 'split'; splitOn: ISODate } | { cause: 'pause' }
export interface IbDayCancelRow { tradeDate: ISODate; by: IbCancelBy }
export interface IbDayCancelRepo {
  listFrom(runId: number, from: ISODate): Promise<IbDayCancelRow[]>
  get(runId: number, day: ISODate): Promise<IbDayCancelRow | null>
  /** False when the day has its mark already: the first cause stands. */
  put(runId: number, day: ISODate, by: IbCancelBy): Promise<boolean>
}
```

- `IbRepos` gains `ibDayPlanRepo: IbDayPlanRepo; ibDayCancelRepo: IbDayCancelRepo`.
- `IbLogKind` gains `'changed' | 'cancelled'`. `IbDayLogRow` gains `parts: 'limit' | 'close' | 'both' | null`; `NewIbDayLog` takes it as optional (absent: null). `IbDayLogRepo` gains `unplanned(): Promise<{ id: number; runId: number; tradeDate: ISODate; at: number }[]>`: the newest `morning` or `resend` row of every run and day that has no row in `ib_day_plans`, ascending id.
- `IbDayNoticeKind` gains `'books-changed' | 'market-open'`. `IbRefPriceRow.source`, `IbRef['source']` (beside `provisional-close`) and `IbOrdersView.ref.source` gain `'regular'`, all three here because `planView` hands the one to the next; `renderIbOrders` looks its line up by source, so the key `ib-ref-regular` comes too, en `Reference price: {price} (price of the regular session)`. The column `priced_at` is made here; Task 3 gives it its field `pricedAt`.
- The fakes object `f` (from `makeFakes`) exposes `f.ib.plans: IbDayPartFull[]` and `f.ib.cancels: (IbDayCancelRow & { runId: number })[]` beside `f.ib.refs`, `f.ib.logs` and `f.ib.holds`.

Schema (`schema-ib.ts`):

```ts
export const ibDayPlans = mysqlTable('ib_day_plans', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  tradeDate: date('trade_date', { mode: 'string' }).notNull(),
  part: mysqlEnum('part', ['limit', 'close']).notNull(),
  cycleSeq: int('cycle_seq'),
  ordersJson: text('orders_json').notNull(),
  price: bigint('price', { mode: 'bigint' }),
  priceSource: mysqlEnum('price_source', ['premarket', 'regular', 'candle', 'last-close', 'provisional-close']),
  priceAt: bigint('price_at', { mode: 'number' }),
  candleSize: mysqlEnum('candle_size', ['30m', '1h']),
  candleStartAt: bigint('candle_start_at', { mode: 'number' }),
  stateJson: mediumtext('state_json').notNull(),
  explainJson: mediumtext('explain_json').notNull(),
  engineVersion: int('engine_version').notNull(),
  fixedAt: bigint('fixed_at', { mode: 'number' }).notNull(),
}, (t) => ({ dayPartUnique: uniqueIndex('ib_day_plans_day_part_unique').on(t.runId, t.tradeDate, t.part) }))

export const ibDayCancels = mysqlTable('ib_day_cancels', {
  runId: int('run_id').notNull(),
  tradeDate: date('trade_date', { mode: 'string' }).notNull(),
  cause: mysqlEnum('cause', ['split', 'pause']).notNull(),
  splitOn: date('split_on', { mode: 'string' }),                 // only for `split`
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({ pk: primaryKey({ columns: [t.runId, t.tradeDate] }) }))
```

Moments are epoch seconds in `bigint` columns, as `price_bars.start_at` is. The other changes: `ib_day_logs.kind` gets `changed`, `cancelled`; `ib_day_logs.parts` enum `limit`, `close`, `both`, nullable; `ib_day_notices.kind` gets `books-changed`, `market-open`; `ib_reference_prices.source` gets `regular` and the table gets `priced_at` bigint, nullable. Append new enum values at the end of each list.

- [ ] **Step 1: Write the shared cases** in `ib-day-plan-repo-cases.ts`: `export function dayPlanRepoCases(make: () => Promise<{ repos: Pick<IbRepos, 'ibDayPlanRepo' | 'ibDayCancelRepo' | 'ibDayLogRepo'>; runId: number }>)`, called by the two test files. With `part(name, over?)` building a `NewIbDayPart` for `2026-12-08` (`cycleSeq: 1`, `ordersJson: '[]'`, `price: { price: 101_000n, source: 'premarket', at: 1_796_722_200, candle: null }`, `stateJson: '{}'`, `explainJson: '[]'`, `engineVersion: 6`, `fixedAt: 1_796_722_200`) and `log` a `morning` row of the day:

```ts
test('both parts and the log row are written together and read back', async () => {
  const id = await repos.ibDayPlanRepo.fix([part('limit'), part('close')], log)
  expect(id).toBeGreaterThan(0)
  const rows = await repos.ibDayPlanRepo.listFrom(runId, '2026-12-08')
  expect(rows.map((r) => r.part)).toEqual(['limit', 'close'])
  expect(rows[0]!.price).toEqual({ price: 101_000n, source: 'premarket', at: 1_796_722_200, candle: null })
  expect('stateJson' in rows[0]!).toBe(false)
  expect((await repos.ibDayPlanRepo.full(runId, '2026-12-08'))[1]!.stateJson).toBe('{}')
})
test('a part is written once: a second fix writes nothing, no log row either', async () => {
  await repos.ibDayPlanRepo.fix([part('limit'), part('close')], log)
  expect(await repos.ibDayPlanRepo.fix([part('limit', { ordersJson: '[1]' }), part('close')], log)).toBeNull()
  expect((await repos.ibDayPlanRepo.listFrom(runId, '2026-12-08'))[0]!.ordersJson).toBe('[]')
  expect(await repos.ibDayLogRepo.listForDate(runId, '2026-12-08')).toHaveLength(1)
})
test('the limit part is never fixed after the close part, nor the close part alone', async () => {
  expect(await repos.ibDayPlanRepo.fix([part('close')], log)).toBeNull()
  await repos.ibDayPlanRepo.fix([part('limit')], log)
  expect(await repos.ibDayPlanRepo.fix([part('close')], log)).toBeGreaterThan(0)
  expect(await repos.ibDayPlanRepo.fix([part('limit')], log)).toBeNull()
})
test('no part is fixed on a day with a cancel mark, and the mark is written once', async () => {
  expect(await repos.ibDayCancelRepo.put(runId, '2026-12-08', { cause: 'split', splitOn: '2026-12-08' })).toBe(true)
  expect(await repos.ibDayCancelRepo.put(runId, '2026-12-08', { cause: 'pause' })).toBe(false)
  expect(await repos.ibDayCancelRepo.get(runId, '2026-12-08')).toEqual({ tradeDate: '2026-12-08', by: { cause: 'split', splitOn: '2026-12-08' } })
  await repos.ibDayCancelRepo.put(runId, '2026-12-09', { cause: 'pause' })
  expect((await repos.ibDayCancelRepo.listFrom(runId, '2026-12-09'))[0]).toEqual({ tradeDate: '2026-12-09', by: { cause: 'pause' } })
  expect(await repos.ibDayPlanRepo.fix([part('limit'), part('close')], log)).toBeNull()
})
test('a candle price keeps its size and start', async () => {
  const price = { price: 99_000n, source: 'candle' as const, at: 1_796_742_000, candle: { size: '30m' as const, startAt: 1_796_740_200 } }
  await repos.ibDayPlanRepo.fix([part('limit'), part('close', { price })], log)
  expect((await repos.ibDayPlanRepo.forDates(runId, ['2026-12-08']))[1]!.price).toEqual(price)
})
test('unplanned answers the newest sent row of each day without a plan', async () => {
  await repos.ibDayLogRepo.insert({ ...log, tradeDate: '2026-12-07' })
  const second = await repos.ibDayLogRepo.insert({ ...log, tradeDate: '2026-12-07', kind: 'resend' })
  await repos.ibDayPlanRepo.fix([part('limit'), part('close')], log)
  expect((await repos.ibDayLogRepo.unplanned()).map((r) => [r.id, r.tradeDate])).toEqual([[second, '2026-12-07']])
})
```

In `db-ib-day-plans.test.ts` also: `two fixes at once write one day` (20 days, each a `Promise.all` of two `fix` calls on two pool connections: one id, one null, two rows, and no call rejects); `a write that fails leaves nothing` (a log row whose `kind` the enum refuses: the call rejects and `listFrom` is empty). Filter `unplanned` by the test's run id: the DB suite shares a database.

- [ ] **Step 2: Run.** `bun test apps/server/test/ib-day-plan-repo-fake.test.ts`. Expected: FAIL, the module is missing.
- [ ] **Step 3: Edit the schema, then generate:** `bun run --cwd apps/server db:generate --name ib_day_plans`. Expected: one file `0061_ib_day_plans.sql` with two `CREATE TABLE` and the `ALTER TABLE` statements, no `DROP`. Edit nothing in it by hand: there is then no statement to pin in a `migration-sql*` test.
- [ ] **Step 4: Implement the repositories.** `fix`: in one transaction, `SELECT part FROM ib_day_plans WHERE run_id AND trade_date FOR UPDATE` and the cancel mark, decide by the rules above, insert the parts, insert the log row with the insert of `ibDayLogRepo` (share its `FROM_UNIXTIME` handling through one helper). A duplicate key (`apps/server/src/db/duplicate-key.ts`) rolls back and answers null. Two transactions that lock the gap of an empty day can deadlock on their inserts (error 1213): `fix` and `backfill` run inside `retryDeadlocks` (`apps/server/src/db/retry-deadlocks.ts`), and the second try finds the rows. The fake follows the same rules in one synchronous step after one `await Promise.resolve()`, as `insertIfAbsent` does.
- [ ] **Step 5: Run.** `bun test apps/server` and, with the test database, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-ib-day-plans.test.ts apps/server/test/db-fresh-migrations.test.ts`. Expected: PASS. `bun run typecheck`: the new log kinds and reference source reach records that must list every value (`REF_SOURCES` in `log-light.ts`, `loggedRef` in `log-check.ts`); add them there.
- [ ] **Step 6: Docs.** `day-plan.md` with the header of the fact format and the sections `## The two tables` (columns, the unique key, the cancel mark, what `fix` refuses) and `## What a log row says of its parts`. A row in the IB `README.md` (keep it under 8,192 bytes). In `migrations.md` a section `## 0061, not run in production yet`: two tables, enum values appended, two nullable columns, nothing edited by hand; the rows of old days come from the start-up step of Task 15.
- [ ] **Step 7: Commit.** `git add -A && git commit -m "feat: tables and repositories for the stored IB day plan and its cancel mark"`

---

### Task 3: The price of today, stored

**Files:**
- Modify: `apps/server/src/domain/ib/reference-price.ts`, `apps/server/src/domain/ib/repo-types-day.ts` and the reference repository with its fake (`pricedAt`), `apps/server/src/pipeline/day.ts` (`DayDeps`), `apps/server/src/main.ts`, `apps/server/src/http/app.ts`, `apps/server/src/wire/ib-actions.ts`, `apps/server/src/wire/ib-waiting-send.ts`, `apps/server/src/pipeline/split-calendar.ts` and the split calendar route (they pass the fetch on), `apps/server/src/wire/ib-split-fraction.ts` (line 134)
- Modify (web): `apps/web/src/api.ib.types.ts` (`IbRefSource` gains `regular`), `apps/web/src/components/ib/ibText.ts` (`REF_SOURCE_KEY`), `apps/web/src/components/ib/ibText.test.ts` (`SOURCES`), `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Modify (scripts, to keep them compiling): `scripts/e2e-ib-kit.ts` (lines 101, 119), `scripts/e2e-ib-candles-end.ts` (165 to 204)
- Modify: `packages/market-data/src/yahoo.ts` (remove `fetchPreMarketPrice`)
- Test: `apps/server/test/ib-reference-candle.test.ts`, `apps/server/test/ib-day-reference-candle.test.ts`, `apps/server/test/ib-pass-ref-race.test.ts`, `apps/server/test/db-ib.test.ts` (reference rows), `apps/server/test/ib-day-fixture.ts`, `apps/server/test/ib-split-fraction.test.ts`; and each file that compares a whole reference row or holds a typed one, which gains `pricedAt`: `ib-day.test.ts`, `ib-day-retry.test.ts`, `ib-day-split.test.ts`, `ib-day-split-jump.test.ts`, `ib-day-expected-split.test.ts`, `ib-day-expected-split-gate.test.ts`, `ib-day-assumed-split.test.ts`, `ib-after-split.test.ts`, `ib-after-split-reference.test.ts`, `ib-premarket-pass.test.ts`, `ib-premarket-candles.test.ts`, `ib-fetch-reference.test.ts`, `http-ib-reference.test.ts`, `http-ib-reference-jump.test.ts`, `ib-split-block.test.ts`, `ib-split-jump.test.ts`, `ib-log-check-split.test.ts`, `ib-view-close.test.ts`, `ib-day-skip-provisional.test.ts`, `db-price-splits.test.ts` in `apps/server/test/` (`grep -nE "source: 'premarket'" apps/server/test/*.ts`)
- Docs: `docs/agentic_dev/strategies/ib/reference.md` (`## The reference price of a day: storeReference`), `docs/agentic_dev/strategies/ib/split-after.md`, `docs/agentic_dev/shared/prices-and-closes.md`, `docs/agentic_dev/testing/e2e-ib-more.md` (each names `fetchPreMarketPrice`)

**Interfaces:**
- Consumes: `fetchPriceOfToday`, `PriceOfToday` (Task 1); the source `regular` and the column `priced_at` (Task 2).
- Produces:
  - `ReferencePriceDeps { repos; fetchPriceOfToday?: (ticker: string, date: ISODate) => Promise<PriceOfToday | null>; at?: number }`; the optional dep is renamed from `fetchPreMarketPrice` to `fetchPriceOfToday` in every deps type that carries it (`DayDeps`, `HttpDeps`, `IbWaitingSendDeps`, `IbActionDeps`)
  - `candlePriceOfToday(bars: readonly DayBar[], day: ISODate, at: number): PriceOfToday | null`; `candleClose` stays for the simulator
  - `storeReference(deps, ticker, day): Promise<{ row: IbRefPriceRow; storedNow: boolean } | null>` (unchanged shape)
  - `IbRefPriceRow` gains `pricedAt: number | null` (epoch seconds; optional in `insertIfAbsent`, absent: null)

- [ ] **Step 1: Write the failing tests** in `ib-reference-candle.test.ts`:

```ts
test('a price of any minute of today is stored with its source and moment', async () => {
  const at = nyInstant('2026-12-08', '10:12')
  const r = await storeReference({ repos: f.repos, fetchPriceOfToday: async () => ({ price: 99_000n, at, session: 'regular' }) }, 'TQQQ', '2026-12-08')
  expect(r).toEqual({ row: { ticker: 'TQQQ', tradeDate: '2026-12-08', price: 99_000n, source: 'regular', pricedAt: at }, storedNow: true })
})
test('without a provider price the newest finished candle of today is taken', async () => {
  // stored: 04:00 close 98_000n, 07:30 close 99_500n, 08:00 close 99_900n (still running at 08:03)
  const r = await storeReference({ repos: f.repos, fetchPriceOfToday: async () => null, at: nyInstant('2026-12-08', '08:03') }, 'TQQQ', '2026-12-08')
  expect(r!.row).toMatchObject({ price: 99_500n, source: 'premarket', pricedAt: nyInstant('2026-12-08', '08:00') })
})
test('yesterday\'s candles and the last close are no price of today', async () => {
  // stored: only candles of 2026-12-07 and the close of 2026-12-07
  expect(await storeReference({ repos: f.repos, fetchPriceOfToday: async () => null }, 'TQQQ', '2026-12-08')).toBeNull()
  expect(f.ib.refs).toEqual([])
})
test('the stored price is never replaced', async () => {
  await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: '2026-12-08', price: 98_000n, source: 'premarket', pricedAt: null })
  const r = await storeReference({ repos: f.repos, fetchPriceOfToday: async () => { throw new Error('not asked') } }, 'TQQQ', '2026-12-08')
  expect(r).toMatchObject({ row: { price: 98_000n }, storedNow: false })
})
```

(`nyInstant` is exported by `apps/server/src/sim/ib-sim-prices.ts`.) In `ibText.test.ts` add `regular` to `SOURCES`: each source has a text in both catalogs.

- [ ] **Step 2: Run.** `bun test apps/server/test/ib-reference-candle.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `candlePriceOfToday`: candles of `day` that ended by `at` (`startAt + 1800 <= at`), session `pre` or `regular`, close above 0, the latest start; `at` of the answer is the candle's end. `storeReference` takes `deps.at`, else the real clock; callers with an injected clock pass `nyNowOf(deps).at`.
- [ ] **Step 4: Follow the type.** `noticePremarketFraction` compares any stored source, not `premarket` only. Web key `ib.refSource.regular`, en "regular-session price". In `ib-day-fixture.ts` the option `premarket: bigint` is handed on as `{ price, at: <04:30 of the day>, session: 'pre' }`; `preCalls` stays. Remove `fetchPreMarketPrice` and its uses in `main.ts`. In the two scripts the dep becomes `fetchPriceOfToday` and answers `{ price, at, session: 'pre' }` for the price it answered.
- [ ] **Step 5: Run** `bun test` and `bun run typecheck`. Expected: PASS. Tests that pinned "only the 04:00 candle" change to the rule above (`ib-day-reference-candle.test.ts`).
- [ ] **Step 6: Docs and commit.** Rewrite the first section of `reference.md`: what may be stored, the source, the moment, never replaced. `git add -A && git commit -m "feat: any price of today can be the day's reference, with its source and minute"`

---

### Task 4: Remove the replacement of provisional orders and the reference route

**Files:**
- Rename: `apps/server/src/wire/ib-premarket.ts` to `apps/server/src/wire/ib-price-today.ts`
- Modify: `apps/server/src/pipeline/ib-day.ts`, `apps/server/src/pipeline/price-bars.ts` (the `reference` step and its seam), `apps/server/src/wire/ib-waiting-send.ts`, `apps/server/src/wire/ib-split-jump.ts`, `apps/server/src/wire/ib-split-fraction.ts`, `apps/server/src/domain/ib/resend.ts`, `apps/server/src/domain/ib/order-day.ts` (comment of `MORNING_PASS_AT`), `apps/server/src/http/routes/ib.ts` (line 7 imports `httpReplaceEnv` and `ibReferenceRouter`, line 57 calls the first after a resume, line 66 mounts the router), `apps/server/src/http/app.ts` (`httpPriceEnv`; `morningIdle` stays, `http/routes/price-bars-collect.ts` uses it)
- Delete: `apps/server/src/domain/ib/fetch-reference.ts`, `apps/server/src/http/routes/ib-reference.ts`
- Modify (web): `apps/web/src/api.ib.ts`, `apps/web/src/api.ib.types.ts`, `apps/web/src/components/ib/IbOrdersPanel.tsx`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Test: remove `apps/server/test/http-ib-reference.test.ts`, `http-ib-reference-candle.test.ts`, `http-ib-reference-jump.test.ts`, `http-ib-reference-others.test.ts`, `ib-fetch-reference.test.ts`, `ib-premarket-candles.test.ts`, `price-bars-job-reference.test.ts` (it tests only the seam that goes) (all in `apps/server/test/`); rewrite `ib-premarket-pass.test.ts` as `ib-price-today-pass.test.ts`, `ib-two-runs-pass.test.ts`, `ib-two-runs-sender.test.ts`, `ib-day-split-jump.test.ts`; adjust `ib-premarket-fixture.ts`, `ib-day-ticker-norm.test.ts`, `ib-split-fraction.test.ts`, `apps/web/src/components/ib/IbOrdersPanelActions.test.tsx`, `apps/web/src/api.ib.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/reference.md` (four sections go, their symbols into `## Removed or legacy`), `docs/agentic_dev/strategies/ib/api.md`, `docs/agentic_dev/strategies/ib/web.md`, `docs/agentic_dev/strategies/ib/split-holds.md`, `docs/agentic_dev/strategies/ib/split-expected.md`, `docs/agentic_dev/shared/candles-job.md`, `docs/agentic_dev/shared/jobs.md`, `morning.md`, `states-plan.md`, `telegram.md`, `day-log.md`, `split-after.md`, `morning-resend.md`, `glossary.md`, `README.md` in the IB folder (they name `ib-premarket.ts`, `ib-reference.ts` or a removed test), `docs/agentic_dev/testing/unit-and-db.md`

**Interfaces:**
- Consumes: `storeReference` (Task 3). This task comes before "no price, no plan" (Task 5): a plan blocked `no-price` would turn the tests of the replacement red one task before they go. Until Task 5 a morning with no price still sends its provisional orders; nothing replaces them.
- Produces, in `ib-price-today.ts`:
  - `interface PriceEnv { repos: IbPlanDeps['repos'] & Pick<IbRepos, 'ibDayNoticeRepo'>; today: () => string; now?: () => Date; notify: BroadcastDeps; lang: Lang }` (was `ReplaceEnv`)
  - `serveStoredPrice(env: PriceEnv, ticker: string, runs: readonly IbRunRow[]): Promise<number[]>`: `holdSplitJumps`, then `noticePremarketFraction`; the ids held
  - `storePassPrices(deps: DayDeps, open: readonly IbRunRow[], listed: readonly IbRunRow[], pending: ReadonlySet<string>): Promise<void>`: once per ticker of the active runs of `open` not in `pending`, `storeReference`, and `serveStoredPrice` with `listed` when this call stored it
- `httpPriceEnv(deps: HttpDeps): PriceEnv` in `http/app.ts` (was `httpReplaceEnv` in the deleted router's file).

- [ ] **Step 1: Write the failing test** in `ib-price-today-pass.test.ts`:

```ts
test('the price stored in the pass is the plan\'s, and one orders message goes out', async () => {
  await runIbMorning(deps, { kind: 'early' })
  expect(preCalls).toEqual([['TQQQ', IB_TODAY]])
  expect(sent).toHaveLength(1)
  expect(f.ib.refs[0]).toMatchObject({ price: 101_000n, source: 'premarket' })
})
test('two runs on one ticker: one request, one price, both sent', async () => {
  const second = await addIbRun(f, 'TQQQ', 'Two')
  await runIbMorning(deps, { kind: 'early' })
  expect(preCalls).toHaveLength(1)
  expect(sent).toHaveLength(2)
})
test('a price in a split band holds every holding run of the ticker before any is sent', async () => {
  // two runs of addIbRun, each with ibFill 10 at 100_000n; ibDaySetup's premarket 50_000n. The step before the loop pauses them, so the loop counts nothing
  expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 0, paused: 0 })
  expect((await f.repos.ibRunRepo.list()).map((r) => r.holdReason)).toEqual(['split-suspected', 'split-suspected'])
  expect(f.ib.logs.filter((l) => l.kind === 'morning')).toEqual([])
})
```

and in `apps/web/src/components/ib/IbOrdersPanelActions.test.tsx`: `there is no "Try fetching the current price"` (`queryByTestId('ibFetchRef')` is null for a provisional plan at 05:00).

- [ ] **Step 2: Run.** Expected: FAIL (`storePassPrices` missing; the button is there).
- [ ] **Step 3: Implement.** Remove `replaceProvisional`, `finalizeReference`, `finalizePass`, `referenceAfterCandles`, `AUTO_REPLACE_UNTIL`, `IbResendOpts.afterProvisional`, `ibReferenceRouter`, `fetchIbReference*`, `ibApi.fetchReference`, `IbReferenceOutcome`, `canFetch` and every `ib.fetchRef*` web key. `runPriceBars` loses its `reference` step and seam. `sendWaitingOrders` stores the price with `storeReference` and calls `serveStoredPrice` when it stored it; with no price it sends the provisional plan as now, until Task 5. The web test ids that go: `ibFetchRef`, `ibFetchRefNote`.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, and `grep -rnE "replaceProvisional|finalizeReference|referenceAfterCandles|fetchIbReference|httpReplaceEnv" apps packages scripts`. Expected: tests pass (cases of a removed option go with it); grep prints nothing.
- [ ] **Step 5: Docs and commit.** `git add -A && git commit -m "refactor: remove the provisional replacement and the reference route"`

---

### Task 5: No price, no plan

**Files:**
- Modify: `apps/server/src/domain/ib/view-plan.ts`, `apps/server/src/domain/ib/view-types.ts`, `apps/server/src/domain/ib/delivery.ts`, `apps/server/src/domain/ib/sent-orders.ts`, `apps/server/src/domain/ib/resend.ts`, `apps/server/src/wire/ib-waiting-send.ts`, `apps/server/src/wire/ib-split-jump.ts`, `apps/server/src/wire/ib-status.ts`, `apps/server/src/pipeline/ib-day-paused.ts`, `apps/server/src/domain/ib/plan-blocked.ts`, `apps/server/src/domain/ib/log-check.ts`, `apps/server/src/domain/ib/day-log.ts`, `apps/server/src/domain/ib/repo-types-log.ts`, `apps/server/src/pipeline/ib-day-skip.ts`, `apps/server/src/pipeline/ib-day-run.ts`, `apps/server/src/sim/ib-sim-day.ts`, `packages/telegram/src/ib-skipped.ts`, `packages/telegram/src/ib.ts`, `packages/telegram/src/ib-views.ts`, `packages/telegram/src/i18n-ib-assumed.ts`
- Modify (web): `apps/web/src/api.ib.types.ts` (`IbBlocked`), `apps/web/src/components/ib/ibText.ts` (`BLOCKED_KEY`), `apps/web/src/components/ib/IbOrdersPanel.test.tsx`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Modify (scripts, to keep them compiling): `scripts/e2e-ib.ts` (68, 148), `scripts/e2e-ib-candles-end.ts` (105 to 199), `scripts/e2e-split-calendar-ibsz.ts` (35)
- Create: `packages/telegram/src/i18n-ib-day.ts` (merged into the catalog where `i18n-ib-assumed.ts` is)
- Test: `apps/server/test/ib-view.test.ts`, `apps/server/test/ib-day.test.ts`, `apps/server/test/ib-settings-check.test.ts`, `apps/server/test/ib-log-check-ref.test.ts`, `packages/telegram/test/ib-skipped.test.ts`; create `apps/server/test/ib-day-no-price.test.ts`. Remove `apps/server/test/ib-resend-provisional.test.ts`, `apps/server/test/ib-day-undelivered-provisional.test.ts`, `apps/server/test/ib-day-skip-provisional.test.ts`, `packages/telegram/test/ib-skipped-provisional.test.ts`. The remaining tests that mention a provisional plan are listed by `grep -lE "provisional" apps/server/test/*.ts`; most only carry `provisional: false` in a state and stay as they are. `apps/server/test/ib-day-ticker-norm.test.ts`, `apps/server/test/ib-log-kind.test.ts` where they read `MESSAGE_KINDS` or a provisional row.
- Docs: `docs/agentic_dev/strategies/ib/reference.md` (`## A provisional plan` becomes `## No price of today, no plan`), `docs/agentic_dev/strategies/ib/states-plan.md`, `docs/agentic_dev/strategies/ib/telegram-days.md`, `day-log.md`, `telegram.md`, `morning.md`, `split-after.md`, `morning-resend.md` in the same folder (they name `provisionalOnly`, `MESSAGE_KINDS` or a removed test), `docs/agentic_dev/strategies/ib/README.md` (the "Reference price" and "Plan blocked" lines)

**Interfaces:**
- Consumes: `storeReference` (Task 3); no sender replaces provisional orders any more (Task 4), so no test of a replacement is left to break here.
- Produces:
  - `IbPlanView['blocked']` gains `'no-price'`, looked at last (after `no-close`). The plan then has no orders, `ref: null`, `buyAmountCents: 0`, and keeps `starPrice` and `starPpm`
  - `planView` and `IbPlanSite` gain `lastCloseStands?: true`: a plan with no stored price is worked out from the last close (`ref.source: 'provisional-close'`, `provisional: true`), as every plan was. Only `simDay` and `checkLog` pass it
  - `IbSkipReason` gains `'no-price'`; it is in `DAY_HOLD_REASONS`
  - `MESSAGE_KINDS` is gone; `SENT_KINDS` (`morning`, `resend`) is what carries an orders message. `dayDelivery` keeps its shape. The log kind `provisional` stays in the types for old rows
  - `IbPlanView.provisional` stays in the type (old states and the simulator hold it); for a real run it is always false

- [ ] **Step 1: Write the failing tests.** In `ib-view.test.ts`:

```ts
test('a run with no price of today has no orders, but keeps its star price and books', () => {
  const plan = planFor(parts, cycle, morning, { storedRef: null, date: '2026-12-08', expectedSplit: null, splitBlock: null, assumed: null })
  expect(plan).toMatchObject({ blocked: 'no-price', orders: [], ref: null, provisional: false, buyAmountCents: 0, starPrice: 113_500n, shares: 10, avg: 100_000n })
})
test('a missing close is named before a missing price', () => {
  expect(planFor(noClose, cycle, morningNoClose, site).blocked).toBe('no-close')
})
```

(`parts`, `cycle`, `morning`: the holding day of the Global Constraints.)

In `ib-day-no-price.test.ts` (with `ibDaySetup({}, { premarket: null })`, the closes seeded and the fill booked):

```ts
test('no price of today: one message, a held day, no orders; the pass that finds a price sends them', async () => {
  expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ skipped: 1, sent: 0 })
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain(t('ib-skipped-no-price', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY }))
  expect((await f.repos.ibHoldRepo.listForRun(runId)).map((h) => [h.reason, h.fromDate])).toEqual([['no-data', IB_TODAY]])
  expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ waiting: 1 })
  price = 101_000n
  expect(await runIbMorning(deps, { kind: 'retry' })).toMatchObject({ sent: 1 })
  expect(await f.repos.ibHoldRepo.listForRun(runId)).toEqual([])
})
```

```ts
test('a price found at 11:00, in the regular session, sends the orders and names its source', async () => {
  // ibDaySetup({}, { premarket: null }) as above; the early pass skips; the clock at 11:00; fetchPriceOfToday answers { price: 99_000n, at: 11:00, session: 'regular' }
  expect(await runIbMorning(deps, { kind: 'retry' })).toMatchObject({ sent: 1 })
  expect(sent.at(-1)).toContain('(price of the regular session)')
  expect(f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 99_000n, source: 'regular', pricedAt: nyInstant(IB_TODAY, '11:00') }])
})
test('a run settled after an `unsettled` skip that then has no price is held and told', async () => {
  // ibDaySetup({}, { premarket: null }) with the run set up as the unsettled one of ib-day-final.test.ts (a sale of IB_PREV assumed, the cycle looks ended)
  expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ skipped: 1 })
  expect(await f.repos.ibHoldRepo.listForRun(runId)).toEqual([])
  // 08:00: settleAsAssumed for IB_PREV; still no price
  expect(await runIbMorning(deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
  expect(sent.at(-1)).toContain('there is no price of today')
  expect((await f.repos.ibHoldRepo.listForRun(runId)).map((h) => [h.reason, h.fromDate])).toEqual([['no-data', IB_TODAY]])
  expect(await runIbMorning(deps, { kind: 'retry' })).toMatchObject({ waiting: 1 })
  expect(sent).toHaveLength(2)
  await runIbMorning(deps, { kind: 'final' })
  expect(sent).toHaveLength(3)                                 // `ib-unsent-final`
})
```

In `ib-settings-check.test.ts`: `test('the reverse choice is offered in the evening, when the next day has no price yet')`: at 20:00 on 2026-12-07, with a proposal that enters reverse mode, `flip` is `'enters'` (the present expectation of the file's first flip case, with no stored price).

In `ib-log-check-ref.test.ts`: the existing case of a row sent on the last close still checks `same: true` (now through `lastCloseStands`); and `test('a skipped row with no price of today checks as the same')`: a `skipped` row whose state has `blocked: 'no-price'` and `ref: null` answers `same: true`, with no orders on either side.

In `IbOrdersPanel.test.tsx`: a plan blocked `no-price` shows the text of `ib.blocked.noPrice` and no order row.

- [ ] **Step 2: Run them.** Expected: FAIL (`blocked` is null, a provisional plan is sent).
- [ ] **Step 3: Implement.** In `planView`: `storedRef === null` without `lastCloseStands` answers the base with `blocked: 'no-price'` and the star price of a plan worked out from the last close (the star price does not depend on the reference). `blockedNow` counts `no-price` as not blocked: it plans with no price on purpose. `skippedDay` reads the day's stored price under the lock and hands it to `planFor` (it keeps `splitBlockFor(parts, null, …)`), so that a skip is named `no-price` only when no price is stored and a run whose price arrived meanwhile answers `replan`. `planRun` maps `no-price` to the skip reason of the same name. `checkLog` passes `lastCloseStands: true` when the row's state has `ref.source` `provisional-close` or no usable price, but never for a row whose `blocked` is `no-price`: that row has no orders and its replay must have none.

  As built, `skippedDay` answers `waiting` as soon as the day has a `skipped` row. That leaves a run skipped `unsettled`, settled, and then without a price with no word and no held day. So: when the day has a `skipped` row, the reason now is one of `DAY_HOLD_REASONS` and the run has no day hold of today, it goes on as at the first block (hold, `skipped` row, message). The hold is the record that this was told: with it there the answer is `waiting` as now.
- [ ] **Step 4: Texts.** In `i18n-ib-day.ts`: `ib-skipped-no-price`, en `{name}  {ticker} — No orders yet today ({date}): there is no price of today for this ticker.` The retry and held lines follow it as for `no-data`. Remove the keys `ib-provisional`, `ib-skipped-provisional` and every `provisional` parameter of `renderIbOrders`, `renderIbSkipped`, `renderIbWaiting`, `renderIbSplitHold` with their callers (`provisionalOnly` in `ib-day-run.ts`, `ib-day-skip.ts`, `ib-day-paused.ts`, `ib-split-jump.ts`). Remove `provisionalOnly`, `isProvisionalRow`, `IbResendOpts.sendProvisional`, the parameter `replacesProvisional` with the key `ib-orders-replace-provisional`, and the `provisional` branch of `logPlan`. `sendWaitingOrders` with no price logs one line and sends nothing. Web key `ib.blocked.noPrice`: "No orders for this day yet: there is no price of the day for this ticker." `ib-ref-provisional-close` goes too; `IbOrdersView.ref.source` becomes `'premarket' | 'regular'` and `ordersViewOf` throws for a plan on the last close. In the scripts a removed key becomes the English words it had, as a string.
- [ ] **Step 5: Run** `bun test`, `bun run typecheck` and `grep -rnE "MESSAGE_KINDS|provisionalOnly|isProvisionalRow|sendProvisional" apps packages scripts`. Expected: PASS; grep prints nothing. Tests of evening views that showed provisional orders for the next day (`http-ib-runs-read.test.ts`, `ib-view-assumed.test.ts`, `wire-ib-status-orders.test.ts`) now expect `blocked: 'no-price'`.
- [ ] **Step 6: Docs and commit.** `git add -A && git commit -m "feat: an IB day with no price of today has no plan instead of a provisional one"`

---

### Task 6: The one writer of a day

**Files:**
- Create: `apps/server/src/domain/ib/day-plan.ts`, `apps/server/src/domain/ib/fix-day.ts`, `apps/server/test/ib-plan-fixture.ts`
- Modify: `apps/server/src/domain/ib/day-log.ts` (`logRow` takes `parts`), `apps/server/src/pipeline/ib-day-run.ts`, `apps/server/src/wire/ib-waiting-send.ts`, `apps/server/src/wire/ib-after-split.ts`, `apps/server/src/domain/ib/resend.ts` (`evenIfSame` goes; `liftDayHold` and `guardPending` move to `fix-day.ts`; `IbSendDeps`, an alias of `IbPlanDeps`, goes), and the files that import that alias: `apps/server/src/wire/ib-actions.ts`, `apps/server/src/wire/ib-after-candles.ts`, `apps/server/src/wire/ib-orders.ts`, `apps/server/src/wire/ib-price-today.ts`
- Test: create `apps/server/test/ib-day-plan.test.ts`, `apps/server/test/ib-fix-day.test.ts`, `apps/server/test/db-ib-fix-day.test.ts`; adjust `apps/server/test/ib-day.test.ts`, `ib-waiting-send.test.ts`, `ib-after-split.test.ts`, `ib-after-split-release.test.ts`, `ib-day-insert-throw.test.ts`, `split-calendar-job-send.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/day-plan.md`, `docs/agentic_dev/strategies/ib/morning.md`, `docs/agentic_dev/strategies/ib/split-after.md`; `day-log.md`, `states-more.md`, `telegram.md`, `morning-resend.md` in the same folder (`liftDayHold`, `guardPending`, `IbSendDeps`)

**Interfaces:**
- Consumes: `IbDayPlanRepo.fix`, `NewIbDayPart`, `IbPlanPrice` (Task 2); `readDay`, `planFor`, `ordersViewOf`, `takeSendTurn` (as built).
- Produces, in `day-plan.ts`:
  - `isLimitPart(o: IbOrder): boolean`: `isTakeProfitLimit(o)` of the engine
  - `splitOrders(orders: readonly IbOrder[]): { limit: IbOrder[]; close: IbOrder[] }`
  - `unionOrders(limit: readonly IbOrder[], close: readonly IbOrder[]): IbOrder[]`: the close orders, then the limit orders. This is the engine's own order (the limit take-profit comes last), so `sameOrders` holds against a plan
  - `partsOfPlan(i: { runId: number; cycleSeq: number; plan: IbPlanView; ref: IbRefPriceRow; at: number }): NewIbDayPart[]`: both parts, the same `price` (`{ price, source, at: ref.pricedAt, candle: null }`), `stateJson`, `explainJson`, `engineVersion` as `logRow` writes them, `fixedAt: at`
- Produces, in `fix-day.ts`:

```ts
export interface IbLoggedDay { logId: number; chunks: string[]; turn: SendTurn; plan: IbPlanView; lang: Lang }
export type IbFixAnswer =
  | ({ outcome: 'fixed'; run: IbRunRow } & IbLoggedDay)
  | { outcome: 'blocked'; run: IbRunRow; cycle: IbCycleRow; plan: IbPlanView }
  /** `already`: a part of the day exists. `inactive`: the run is gone or not active. */
  | { outcome: 'already' | 'cancelled' | 'inactive' }
/** Call under the run lock. `lang` is read once, right before the text is built. */
export function fixDayLocked(id: number, day: ISODate, lang: () => Lang, deps: IbPlanDeps): Promise<IbFixAnswer>
/** `fixDayLocked` under the run lock. */
export function fixDay(id: number, day: ISODate, lang: () => Lang, deps: IbPlanDeps): Promise<IbFixAnswer>
export function liftDayHold(…)   // unchanged, moved
export function guardPending(…)  // unchanged, moved
```

- `logRow(kind, runId, cycleSeq, plan, at?, parts?: 'limit' | 'close' | 'both')`.
- `IbLoadRepos` (`apps/server/src/domain/ib/load.ts`) also picks `ibDayPlanRepo` and `ibDayCancelRepo`, so every deps type built on it (`IbReadDeps`, `IbPlanDeps`, `IbWaitingSendDeps`) carries them.
- `sendWaitingOrders(deps, ticker, also?, label?, only?: ReadonlySet<number>)`: the last parameter was `resendSame`; `only` limits the runs looked at. It answers the ids sent, as before.
- The fixtures, in `ib-plan-fixture.ts`:

```ts
/**
 * The holding day (Global Constraints), nothing fixed yet; the price 101_000n is stored for today unless `premarket` is null. The other options go to
 * `ibDaySetup` (`crossCheck`, `send`, `allowedChatIds`, …). `plans` for the domain, `after` for the senders, `view` for the run page, `req` as in
 * `ib-http-fixture.ts`: the HTTP app over the same fakes, chats and clock. `at('HH:MM')` moves that clock (04:30 at first).
 * `chats.down = true` makes every Telegram send throw.
 */
export async function holdingDay(o?: Partial<DayDeps> & { premarket?: bigint | null; held?: boolean }): Promise<Awaited<ReturnType<typeof ibDaySetup>> & {
  run: IbRunRow; plans: IbPlanDeps; after: IbWaitingSendDeps; view: IbViewDeps
  req(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }>; at(hhmm: string): void; chats: { down: boolean }
}>
/** `holdingDay` after one `early` pass: both parts fixed at 04:30, one message sent. */
export const fixedDay: typeof holdingDay
```

  `held: false`: no fill is booked, so the plan is the first buy.

- [ ] **Step 1: Write the failing tests.** `ib-day-plan.test.ts`, with `DAY_ORDERS` of `ib-assumed-fixture.ts`:

```ts
test('the limit take-profit is the limit part, everything else the close part', () => {
  const { limit, close } = splitOrders(DAY_ORDERS)
  expect(limit.map((o) => o.kind)).toEqual(['take-profit'])
  expect(close.map((o) => o.kind)).toEqual(['main', 'average', 'quarter'])
  expect(unionOrders(limit, close)).toEqual(DAY_ORDERS)
})
test('a take-profit of type loc and a reverse day belong to the close part', () => {
  const loc = [order('sell', 'loc', 'quarter', 331_000n, 25), order('sell', 'loc', 'take-profit', 362_000n, 75)]
  expect(splitOrders(loc)).toEqual({ limit: [], close: loc })
  const reverse = [order('sell', 'moc', 'reverse-sell', null, 10)]
  expect(splitOrders(reverse)).toEqual({ limit: [], close: reverse })
})
```

`ib-fix-day.test.ts`, on `holdingDay()` (`AT` is 04:30 New York of the day, 1_796_722_200):

```ts
test('both parts and the message row are written in one go', async () => {
  const r = await fixDay(runId, IB_TODAY, () => 'en', plans)
  expect(r.outcome).toBe('fixed')
  const parts = await f.repos.ibDayPlanRepo.full(runId, IB_TODAY)
  expect(parts.map((p) => [p.part, ordersOf(p.ordersJson)!.length])).toEqual([['limit', 1], ['close', 7]])
  expect(ordersOf(parts[0]!.ordersJson)![0]).toMatchObject({ kind: 'take-profit', type: 'limit', price: 115_000n, shares: 8 })
  expect(parts.every((p) => p.cycleSeq === 1 && p.fixedAt === AT && p.price!.price === 101_000n)).toBe(true)
  expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'morning', parts: 'both', delivery: 'pending' })
})
test('two fixes of one day at once write one set of parts and send one message', async () => {
  const out = await Promise.all([fixDay(runId, IB_TODAY, () => 'en', plans), fixDay(runId, IB_TODAY, () => 'en', plans)])
  expect(out.map((r) => r.outcome).sort()).toEqual(['already', 'fixed'])
  expect(f.ib.plans).toHaveLength(2)
})
test('a day with nothing held has an empty limit part', async () => {
  const { f, runId } = await fixedDay({ held: false })          // the first buy: 111_100n x 9 and five ladder rows from 100_000n
  const [limit, close] = await f.repos.ibDayPlanRepo.full(runId, IB_TODAY)
  expect(limit!.ordersJson).toBe('[]')
  expect(ordersOf(close!.ordersJson)![0]).toMatchObject({ kind: 'main', price: 111_100n, shares: 9 })
})
test('the day hold is lifted by the fix, and stays when the plan is blocked', async () => {
  // a `no-data` hold of today inserted in both: holdingDay() and `noPrice = await holdingDay({ premarket: null })`
  expect((await fixDay(runId, IB_TODAY, () => 'en', plans)).outcome).toBe('fixed')
  expect(await f.repos.ibHoldRepo.listForRun(runId)).toEqual([])
  const b = await fixDay(noPrice.runId, IB_TODAY, () => 'en', noPrice.plans)
  expect(b).toMatchObject({ outcome: 'blocked', plan: { blocked: 'no-price' } })
  expect(await noPrice.f.repos.ibHoldRepo.listForRun(noPrice.runId)).toHaveLength(1)
})
test('a cancelled day and a paused run are not fixed', async () => {
  const other = await holdingDay()
  await f.repos.ibDayCancelRepo.put(runId, IB_TODAY, { cause: 'split', splitOn: IB_TODAY })
  expect((await fixDay(runId, IB_TODAY, () => 'en', plans)).outcome).toBe('cancelled')
  await other.f.repos.ibRunRepo.updateStatus(other.runId, 'paused', null)
  expect((await fixDay(other.runId, IB_TODAY, () => 'en', other.plans)).outcome).toBe('inactive')
  expect([f.ib.plans, other.f.ib.plans, f.ib.logs]).toEqual([[], [], []])
})
test('a split pending on the ticker blocks the fix', async () => {
  // one row for TQQQ in priceSplitPendingRepo
  expect(await fixDay(runId, IB_TODAY, () => 'en', plans)).toMatchObject({ outcome: 'blocked', plan: { blocked: 'split-pending' } })
})
test('a throw after the write leaves the row undelivered and the parts in place', async () => {
  f.repos.ibHoldRepo.removeDayHold = async () => { throw new Error('down') }
  await expect(fixDay(runId, IB_TODAY, () => 'en', plans)).rejects.toThrow('down')
  expect(f.ib.logs.at(-1)!.delivery).toBe('none')
  expect(f.ib.plans).toHaveLength(2)
})
```

`db-ib-fix-day.test.ts` repeats the race with the real repositories and two different `IbPlanDeps` objects.

- [ ] **Step 2: Run them.** Expected: FAIL, modules missing.
- [ ] **Step 3: Implement `fixDayLocked`.** In this order: read the run (not active: `inactive`); the cancel mark (`cancelled`); the day's parts (`already`); `readDay` for `day`, the stored reference, the pending splits; `planFor` with `splitBlockFor`; blocked: answer it, writing nothing; else build the text (`renderIbOrders(ordersViewOf(...))`), call `ibDayPlanRepo.fix` with `partsOfPlan` and `logRow('morning', …, 'both')` stamped with `deps.clock`; null from `fix`: `already`. Then inside `guardPending`: `liftDayHold`, `takeSendTurn`. The text is built before the write, so a render that throws writes nothing.
- [ ] **Step 4: Use it in `planRun`.** The section under the lock becomes `withRunLock(id, …)` around `fixDayLocked`, with the `paused` log row still written inside the same lock when `plan.blocked === 'paused'`. A `fixed` answer is sent with `sendIbOrdersFrom` as now; `split-jump` goes to `holdForJump`; `already` and `cancelled` are `nothing`.
- [ ] **Step 5: Use it in `sendWaitingOrders`.** For each waiting run: `fixDay(run.id, day, …)` and `sendIbOrdersFrom`; only `fixed` counts as sent. The released run of a `premarket` hold whose orders are out gets nothing here any more (Task 12 gives it the cancel message), so `toldToCancel` leaves `releaseExplainedHolds` and its callers.
- [ ] **Step 6: Run** `bun test`, `bun run typecheck`, `grep -rn "IbSendDeps" apps` (nothing), and with the database `TEST_DATABASE_URL=… bun test apps/server/test/db-ib-fix-day.test.ts`. Expected: PASS.
- [ ] **Step 7: Docs and commit.** `day-plan.md` gets `## A day is fixed once: fixDay` and `## The order of a day's orders`. `git add -A && git commit -m "feat: one writer fixes an IB day's orders in the stored plan"`

---

### Task 7: The tests write a sent day through one helper

**Files:**
- Modify: `apps/server/test/ib-plan-fixture.ts`, `apps/server/test/ib-assumed-fixture.ts` (`assumedKit.sent`), and every test that inserts a sent row by hand: `grep -lE "ibDayLogRepo\.insert" apps/server/test/*.ts` (about 45 files, among them `ib-sent-rows.test.ts`, `ib-day-sent-at.test.ts`, `http-ib-early-orders.test.ts`, `ib-log-kind.test.ts`, `ib-capture.test.ts`, `ib-day-delivery-cases.ts`, `db-ib.test.ts`)
- Test: `apps/server/test/ib-plan-fixture.test.ts` (create)

**Interfaces:**
- Consumes: `IbDayPlanRepo.fix` (Task 2), `splitOrders` (Task 6).
- Produces, used by every later task:

```ts
/** What the morning writes: the `morning` log row and both parts. `orders`: the engine's orders, or a raw text for a day that cannot be read. */
export async function insertSentDay(repos: Pick<IbRepos, 'ibDayLogRepo' | 'ibDayPlanRepo'>, i: {
  runId: number; tradeDate: ISODate; orders: readonly IbOrder[] | string
  sentAt?: number        // epoch seconds; default 04:30 New York of the day
  cycleSeq?: number | null; price?: IbPlanPrice | null; state?: Record<string, unknown>; delivery?: IbDelivery | null; engineVersion?: number
}): Promise<number>      // the log row's id
/** The same with only the limit part (a day of PR 2, or a day whose close orders never went out). */
export async function insertLimitOnly(repos, i: { runId; tradeDate; limit: readonly IbOrder[]; sentAt?; cycleSeq?; price? }): Promise<number>
```

  A raw text goes whole into the close part and the limit part is `[]` (what the backfill of Task 15 does). `insertLimitOnly` calls `fix` with one part.

No production file changes in this task: it is a gate of its own because its diff is wide and mechanical.

- [ ] **Step 1: Write the failing test.**

```ts
test('insertSentDay writes what the morning writes, a raw text included', async () => {
  const { f, runId } = await holdingDay()
  const id = await insertSentDay(f.repos, { runId, tradeDate: IB_PREV, orders: DAY_ORDERS })
  expect(await f.repos.ibDayLogRepo.get(runId, id)).toMatchObject({ kind: 'morning', parts: 'both', tradeDate: IB_PREV })
  expect(f.ib.plans.map((p) => [p.part, ordersOf(p.ordersJson)!.length])).toEqual([['limit', 1], ['close', 3]])
  await insertSentDay(f.repos, { runId, tradeDate: '2026-12-04', orders: 'not json' })
  expect((await f.repos.ibDayPlanRepo.full(runId, '2026-12-04')).map((p) => p.ordersJson)).toEqual(['[]', 'not json'])
  await insertLimitOnly(f.repos, { runId, tradeDate: IB_TODAY, limit: [DAY_ORDERS[3]!] })
  expect((await f.repos.ibDayPlanRepo.full(runId, IB_TODAY)).map((p) => p.part)).toEqual(['limit'])
})
```

- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Write the two helpers.**
- [ ] **Step 4: Move the test rows over.** Replace each hand-made `morning` or `resend` insert with `insertSentDay`, starting with `assumedKit.sent` (it keeps its signature; the `kind` option goes, and a second call for one day becomes a second `resend` log row with the same text and no part). A test that inserts two different sent rows for a day keeps its two rows for now; Tasks 16 and 17 decide what becomes of it. No assertion changes.
- [ ] **Step 5: Run** `bun test`, `bun run typecheck`, `git diff --stat -- apps/server/src packages`. Expected: PASS; the last prints nothing.
- [ ] **Step 6: Commit.** `git add -A && git commit -m "test: a sent IB day is written with its stored parts"`

---

### Task 8: "Resend" and the retry from the stored parts

**Files:**
- Create: `apps/server/src/domain/ib/plan-state.ts`, `apps/server/src/wire/ib-stored-send.ts`
- Modify: `apps/server/src/http/routes/ib-log.ts`, `apps/server/src/pipeline/ib-day-paused.ts` (`sendAgain`), `apps/server/src/domain/ib/resend.ts` (`logIbPlan`, `undelivered`, `reachedAgainst` go), `apps/server/src/domain/ib/delivery.ts`
- Test: create `apps/server/test/ib-plan-state.test.ts`, `apps/server/test/ib-stored-send.test.ts`; rewrite `apps/server/test/ib-day-undelivered.test.ts`, `apps/server/test/http-ib-log.test.ts` (resend cases), `apps/server/test/http-ib-delivered.test.ts`, `apps/server/test/http-ib-runs-undelivered.test.ts`; remove `apps/server/test/ib-resend-retry-head.test.ts`. `logIbPlan` goes, so its other users in tests fix the day through a pass or `insertSentDay`: `grep -lw logIbPlan apps/server/test/*.ts` (`ib-after-candles-fixture.ts`, `ib-after-split.test.ts`, `ib-day-final.test.ts`, `ib-day-hold.test.ts`, `ib-day-insert-throw.test.ts`, `ib-day-market-closed.test.ts`, `ib-day-split-blocks.test.ts`, `ib-log-kind.test.ts`, `ib-orders-delivery.test.ts`, `ib-plan-expected-split.test.ts`, `ib-resend-changed.test.ts`, `ib-resend-stamp.test.ts`, `ib-startup-resend.test.ts`, `ib-view-assumed.test.ts`, `wire-ib-actions-fills-orders.test.ts`, `wire-ib-actions-split-ratio.test.ts`)
- Docs: `docs/agentic_dev/strategies/ib/day-plan.md` (`## "Resend" repeats the stored orders`), `docs/agentic_dev/strategies/ib/morning-resend.md` (its sections on Resend and the undelivered retry move there), `docs/agentic_dev/strategies/ib/api.md`; `split-expected.md`, `morning.md`, `day-log.md` in the same folder (`logIbPlan`, a removed test)

**Interfaces:**
- Consumes: `IbDayPlanRepo.full` (Task 2), `unionOrders`, `holdingDay`, `fixedDay` (Task 6), `insertSentDay`, `insertLimitOnly` (Task 7).
- Produces:
  - `planOfState(stateJson: string, orders: readonly IbOrder[], explainJson: string): IbPlanView | null` in `plan-state.ts`: a stored state read back; decimal strings become bigints in the fields `avg`, `starPrice`, `lastClose`, `prevCloses`, `ref.price`, each `assumedSplits[].avgBefore|avg`, each assumed day's `close`, `high`, `rows[].price|fillPrice`, `splitBlock.lastClose|price`; `closePendingDay: null`; a missing newer field gets its neutral value (`early: []`, `splitMismatches: []`, `takeProfitBooked: false`, `reverseOnPrice: false`); null when the text is not a state
  - In `ib-stored-send.ts`: `logStoredDay(run: IbRunRow, lang: Lang, deps: IbPlanDeps, opts?: { undeliveredOnly?: boolean }): Promise<IbLoggedDay | null>`: under the run lock; null with no part for the order day, a cancel mark, an unreadable part or state, or (with `undeliveredOnly`) unless `dayDelivery(...).retry`, and while the recorder has a pending split of the ticker (`priceSplitPendingRepo`) or the calendar lists an unanswered one (`expectedSplitNow`): the passes must not send again orders a split is about to void. The owner's own "Resend" is not held back; it plans nothing either way (C10)
  - `POST /api/ib/runs/:id/resend` keeps its answer `{ logId, sent, delivered }`; 409 `ib-nothing-to-send` when `logStoredDay` answers null

- [ ] **Step 1: Write the failing tests.**

```ts
// ib-plan-state.test.ts
test('a stored state reads back as the plan it was written from', () => {
  // `plan`: `planFor` on the parts of ib-view-assumed.test.ts (one assumed day) with one assumed split added; `ref` its stored reference row
  const [, close] = partsOfPlan({ runId: 1, cycleSeq: 1, plan, ref, at: AT })
  const back = planOfState(close!.stateJson, plan.orders, close!.explainJson)!
  expect(planDto({ ...back, closePendingDay: null })).toEqual(planDto({ ...plan, closePendingDay: null, assumedDays: plan.assumedDays.map((d) => ({ ...d, book: [] })) }))
})
test('a text that is no state answers null', () => {
  for (const s of ['', 'x', 'null', '[]', '{"kind":1}']) expect(planOfState(s, [], '[]')).toBeNull()
})
// ib-stored-send.test.ts
test('Resend sends the words of the first message again, whatever the books say now', async () => {
  const { f, runId, run, plans, sent } = await fixedDay()
  await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)          // the books moved
  const r = await logStoredDay(run, 'en', plans)
  expect(r!.chunks).toEqual([sent[0]])
  expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'resend', parts: 'both', ordersJson: f.ib.logs.at(-2)!.ordersJson })
  expect(f.ib.plans).toHaveLength(2)                            // no new part
})
test('Resend with nothing fixed for the order day answers null and writes nothing', async () => {
  const { f, run, plans } = await holdingDay()
  expect(await logStoredDay(run, 'en', plans)).toBeNull()
  expect(f.ib.logs).toEqual([])
})
test('Resend on a day with only the limit part sends that part', async () => {
  // const { f, run, runId, plans } = await holdingDay(); insertLimitOnly(f.repos, { runId, tradeDate: IB_TODAY, limit: [take-profit 115_000n x 8] })
  const r = (await logStoredDay(run, 'en', plans))!
  expect(r.plan.orders.map((o) => o.kind)).toEqual(['take-profit'])
  expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'resend', parts: 'limit' })
})
// ib-day-undelivered.test.ts
test('a day whose send never happened is sent from the stored parts although the books moved', async () => {
  // holdingDay(); chats.down = true; the early pass (delivery 'none', firstText the text it tried to send); ibFill 5 at 90_000n on IB_PREV; chats.down = false
  expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 1 })
  expect(sent.at(-1)).toBe(firstText)
})
test('the retry waits while a split of the ticker is pending or expected', async () => {
  // as above up to chats.down = false; then once a row for TQQQ in priceSplitPendingRepo, once a split calendar entry for TQQQ dated IB_TODAY
  expect(await logStoredDay(run, 'en', plans, { undeliveredOnly: true })).toBeNull()
  expect((await logStoredDay(run, 'en', plans))!.chunks).toEqual([firstText])    // the owner's own press
})
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The text of a stored day is `renderIbOrders(ordersViewOf(run, cycle, plan), lang)` with the cycle whose `seq` is the parts' `cycleSeq` and the plan of the newest part's state with the union of the parts as its orders. The language is today's setting. `ordersViewOf` loses `replacesSent` in Task 12; pass nothing for it here. The log row: kind `resend`, the state, explanation and engine version of the newest part, the union, `parts` naming the parts there are. `sendAgain` uses `undeliveredOnly` and keeps its outcomes.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Docs and commit.** Two lines in `day-plan.md` under `## Known limits`: "Resend" builds the text in the language set now, not in the one of the first message; and a booked take-profit share count named in the first message is not repeated (it is not part of the state). `git add -A && git commit -m "feat: Resend and the undelivered retry repeat the stored orders and never plan"`

---

### Task 9: The detector and the plain notice

**Files:**
- Create: `apps/server/src/domain/ib/day-change.ts`, `apps/server/src/wire/ib-after-write.ts`, `packages/telegram/src/ib-day.ts`
- Modify: `apps/server/src/domain/ib/day-plan.ts` (`storedDaysOf`, `dayAgainst`, `differsFrom`), `apps/server/src/domain/ib/resend.ts` (`orderDayPlan` moves to `day-change.ts`), `apps/server/src/domain/ib/day-log.ts` (`logStanding`), `packages/telegram/src/i18n-ib-day.ts`
- Modify (web, the words of the two log kinds): `apps/web/src/api.ib.types.ts` (`IbLogKind`), `apps/web/src/components/ib/ibEntryText.ts` (`LOG_KIND_KEY`), `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Test: create `apps/server/test/ib-day-change.test.ts`, `apps/server/test/ib-books-changed.test.ts`, `packages/telegram/test/ib-day.test.ts`; adjust the importers of `orderDayPlan`: `ib-after-closes.test.ts`, `ib-day-hold.test.ts`, `ib-day-split-jump-flat.test.ts` in `apps/server/test/`
- Docs: `docs/agentic_dev/strategies/ib/day-plan.md` (`## The plain notice`); `reference.md`, `split-expected.md`, `split-holds.md`, `morning-resend.md` in the same folder (`orderDayPlan`)

**Interfaces:**
- Consumes: `IbDayPlanRepo.listFrom`, `IbDayCancelRepo.get` (Task 2), `splitOrders`, `holdingDay`, `fixedDay` (Task 6), `insertLimitOnly` (Task 7).
- Produces, in `day-plan.ts`:

```ts
export interface IbStoredPart { orders: IbOrder[] | null; price: IbPlanPrice | null; fixedAt: number }
/** `orders`: the union (`unionOrders`); null when a part that exists cannot be read. */
export interface IbStoredDay { tradeDate: ISODate; cycleSeq: number | null; limit: IbStoredPart | null; close: IbStoredPart | null; orders: IbOrder[] | null }
/** Ascending trade date; the days of `cancelled` are left out. */
export function storedDaysOf(rows: readonly IbDayPartRow[], cancelled?: readonly ISODate[]): IbStoredDay[]
/** The fixed parts whose orders are not the plan's part of the same name (an unreadable part differs). */
export function dayAgainst(day: IbStoredDay, planOrders: readonly IbOrder[]): IbPlanPartName[]
/**
 * The one rule of "the orders sent no longer match", for the notice, the cancel and the run page: every fixed part when the plan's cycle is not the
 * day's or the plan is blocked `unsettled` or `no-funds` (the cycle looks finished); none for any other block; else `dayAgainst`.
 */
export function differsFrom(day: IbStoredDay, plan: Pick<IbPlanView, 'blocked' | 'orders'>, cycleSeq: number): IbPlanPartName[]
```

- In `day-change.ts`: `orderDayPlan` (moved, unchanged); `dayChange(run: IbRunRow, deps: IbPlanDeps): Promise<{ plan: IbPlanView; cycleSeq: number; day: IbStoredDay; differs: IbPlanPartName[] } | null>`: under the run lock, `orderDayPlan` against the fixed parts of the order day (`differsFrom`). Null when no part is fixed, the day is cancelled, the run is not active, or nothing differs. No path leaves a paused run with fixed parts and no mark: the owner's pause (Task 13) and a split hold (Task 12) both write it. `cycleSeq` is the plan's.
- In `ib-after-write.ts`:

```ts
export type IbAfterWriteDeps = IbWaitingSendDeps
/** The plain notice, once per run and day. True when it was told now. Never throws. */
export function noticeBooksChanged(run: IbRunRow, deps: IbAfterWriteDeps, opts?: { stillCurrent?: () => boolean }): Promise<boolean>
```

- Catalog: `ib-books-changed`, `ib-books-changed-ended`; web `ib.logKind.changed` "Notice: books changed", `ib.logKind.cancelled` "Orders cancelled" (written from Task 12 on). Nothing calls `noticeBooksChanged` before Task 10.

Texts (en): `ib-books-changed`: `{name}  {ticker} — The orders sent today ({date}) no longer match the books. They stay as sent, nothing is sent again; changes apply from the next trading morning. Check them at your broker.` `ib-books-changed-ended`, a second line when the plan is `unsettled` or `no-funds`: `The cycle now looks finished: the orders sent today belong to a finished cycle.` For `unsettled` the assumed splits and days and their buttons follow, as `renderIbWaitingAfterCandles` wrote them. `renderIbBooksChanged(v: { name; ticker; date; ended: boolean; assumedSplits?; assumedDays? }, lang): string[]` in `ib-day.ts`.

- [ ] **Step 1: Write the failing tests.**

```ts
// ib-day-change.test.ts: each case starts from fixedDay() unless it says otherwise
test('nothing changed: no difference', async () => {
  const { run, plans } = await fixedDay()
  expect(await dayChange(run, plans)).toBeNull()
})
test('a late fill dated yesterday moves both parts', async () => {
  const { f, runId, run, plans } = await fixedDay()
  await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
  const c = (await dayChange(run, plans))!
  expect(c.differs).toEqual(['limit', 'close'])
  expect(c.plan.orders.at(-1)).toMatchObject({ kind: 'take-profit', price: 111_200n, shares: 12 })
})
test('a setting that moves only the buys leaves the limit part the same', async () => {
  await patchIbSettings(runId, { ladderMaxRows: 2 }, plans)      // the ladder loses 76_900n and 71_400n
  expect((await dayChange(run, plans))!.differs).toEqual(['close'])
})
test('today\'s own fills never move today\'s plan', async () => {            // C4
  await ibFill(f, runId, 'sell', 8, 115_000n, IB_TODAY)
  expect(await dayChange(run, plans)).toBeNull()
})
test('a sale booked yesterday that ends the cycle differs', async () => {
  await ibFill(f, runId, 'sell', 10, 115_000n, IB_PREV)
  const c = (await dayChange(run, plans))!
  expect([c.cycleSeq, c.differs]).toEqual([2, ['limit', 'close']])  // see below
})
test('blocked by a split or a missing close: no answer', async () => {
  // twice fixedDay() with ibFill 5 at 90_000n on IB_PREV; then: a row for TQQQ in priceSplitPendingRepo / the stored close of IB_PREV deleted
  expect(await dayChange(run, plans)).toBeNull()
})
test('a paused run gets no answer', async () => {
  // fixedDay(); ibRunRepo.updateStatus(runId, 'paused', null); ibFill 5 at 90_000n on IB_PREV
  expect(await dayChange((await f.repos.ibRunRepo.get(runId))!, plans)).toBeNull()
})
test('no part, or a cancel mark: no answer', async () => {
  const a = await holdingDay()
  expect(await dayChange(a.run, a.plans)).toBeNull()
  const b = await fixedDay()
  await ibFill(b.f, b.runId, 'buy', 5, 90_000n, IB_PREV)
  await b.f.repos.ibDayCancelRepo.put(b.runId, IB_TODAY, { cause: 'split', splitOn: IB_TODAY })
  expect(await dayChange(b.run, b.plans)).toBeNull()
})
test('a day with only the limit part is compared on that part alone', async () => {
  // holdingDay(); insertLimitOnly with the take-profit 115_000n x 8; patchIbSettings ladderMaxRows 2: dayChange is null; then ibFill 5 at 90_000n on IB_PREV:
  expect((await dayChange(run, plans))!.differs).toEqual(['limit'])
})
// ib-books-changed.test.ts
test('the notice goes out once per run and day', async () => {
  const { f, runId, run, after, sent } = await fixedDay()
  await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
  expect([await noticeBooksChanged(run, after), await noticeBooksChanged(run, after)]).toEqual([true, false])
  expect(sent.filter((s) => s.includes('no longer match the books'))).toHaveLength(1)
  expect(f.ib.logs.filter((l) => l.kind === 'changed')).toHaveLength(1)
  expect(f.ib.plans).toHaveLength(2)
})
test('a notice that reached no chat is tried again, a told one is not', async () => {
  const { f, runId, run, after, chats } = await fixedDay()
  await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
  chats.down = true                                            // the copy is recorded, no chat gets it
  expect(await noticeBooksChanged(run, after)).toBe(false)
  expect(await f.repos.ibDayNoticeRepo.has(runId, IB_TODAY, 'books-changed')).toBe(false)
  chats.down = false
  expect(await noticeBooksChanged(run, after)).toBe(true)
  expect(await noticeBooksChanged(run, after)).toBe(false)
})
test('with no Telegram chat the recorded web copy counts as told', async () => {
  // fixedDay({ allowedChatIds: [] }) and the late fill
  expect([await noticeBooksChanged(run, after), await noticeBooksChanged(run, after)]).toEqual([true, false])
})
test('two calls at once tell once', async () => {
  // fixedDay() and the late fill
  expect((await Promise.all([noticeBooksChanged(run, after), noticeBooksChanged(run, after)])).sort()).toEqual([false, true])
})
test('the log row of the notice belongs to the cycle of the orders', async () => {
  // fixedDay(), then ibFill sell 10 at 115_000n on IB_PREV: the plan is of cycle 2, the parts of cycle 1
  expect(await noticeBooksChanged(run, after)).toBe(true)
  expect(sent.at(-1)).toContain('belong to a finished cycle')
  expect(loggedSeq(f.ib.logs.at(-1)!)).toBe(1)
})
```

  When the sale of `IB_PREV` ends the cycle, the next cycle opens (`ensureCycle`) and its plan is not blocked: the parts carry `cycleSeq` 1 and the plan 2. The message then has the `ended` line. `ended` is: the plan's cycle is not the parts', or the plan is `unsettled` or `no-funds`.

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `noticeBooksChanged`: `dayChange`; claim the mark `books-changed` under the lock (`has`: stop; else `put`) before the send, as `notifyIbTakeProfit` does; broadcast the text outside the lock (kind `ib-orders-changed`). It is told when `deliveryOf(allowed chats, result)` is not `none`; `recorded` alone does not count, because `broadcastNotice` records each copy before it sends it. Told: insert a log row of kind `changed` (`logRow` with the parts' `cycleSeq`, `ordersJson` `[]`, no delivery). Not told: remove the mark under the lock. The row takes the parts' cycle because `cycleDates` and `lightsOfCycle` place a day by its rows' cycle; the plan's would put the day into two cycles. `logStanding`: a row of kind `changed` or `cancelled` is not checkable.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Docs and commit.** `git add -A && git commit -m "feat: the plain notice that the sent IB orders no longer match the books"`

---

### Task 10: Every write of the owner's ends in `afterWrite`

**Files:**
- Modify: `apps/server/src/wire/ib-after-write.ts`, `apps/server/src/wire/ib-actions.ts` (`onFills`, the split answer), `apps/server/src/http/routes/ib-entries.ts`, `apps/server/src/http/routes/ib-pending.ts`, `apps/server/src/http/routes/ib-settings.ts`, `apps/server/src/wire/ib-orders.ts` (comments of `sendChangedOrders`: its callers left are the candle steps and the amended split)
- Modify (web, the wire only): `apps/web/src/api.ib.ts`, `apps/web/src/api.ib.assumed.types.ts`, `apps/web/src/components/pending/pendingViewTypes.ts`, `apps/web/src/components/ib/ibText.ts`, `IbAssumedDialog.tsx`, `IbPendingPanel.tsx`, `IbPendingReview.tsx`, `IbSettingsModal.tsx`, `IbSettleUndo.tsx` in the same folder, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Test: create `apps/server/test/ib-after-write.test.ts`; rewrite `http-ib-settle-resend.test.ts` (as `http-ib-settle-notice.test.ts`), `http-ib-settle*.test.ts`, `http-ib-confirm-checked*.test.ts`, `http-ib-settings-reverse.test.ts`, `http-ib-early-orders.test.ts`, `http-ib-closed-pending.test.ts`, `http-ib-expected-split.test.ts`, `wire-ib-actions-fills-orders.test.ts` in `apps/server/test/` where they read `resent` or `delivered` (`grep -ln "resent" apps/server/test/http-ib-*.ts`); web: `IbPendingPanelResent.test.tsx` (as `IbPendingPanelOrders.test.tsx`), `ibText.test.ts`, `api.ib.test.ts`, `api.ib.pending.test.ts` and the fixtures `apps/web/src/testing/ib.ts`, `ibSettingsModal.ts`
- Docs: `docs/agentic_dev/strategies/ib/day-plan.md`, `settles.md`, `api.md`, `api-more.md`, `telegram-buttons.md`, `pending.md`, `reverse.md`, `reverse-settings.md`, `web-pending.md` in the same folder

**Interfaces:**
- Consumes: `noticeBooksChanged`, `dayChange` (Task 9), `sendWaitingOrders` with `only` (Task 6).
- Produces, in `ib-after-write.ts`:

```ts
export type IbOrdersAnswer = 'sent' | 'differ' | null
/** After any write of the owner's, under no lock: first orders of a day skipped today, else the notice. Never throws. */
export function afterWrite(run: IbRunRow, deps: IbAfterWriteDeps, label: string): Promise<IbOrdersAnswer>
```

- Wire: `POST …/assumed`, `PUT …/assumed/:date`, `DELETE …/settles/:id`, "Confirm checked" and `POST …/settings` with `reverseFrom` answer `orders: 'sent' | 'differ' | null` in place of `resent` and `delivered`. The 201 of a fill and a correction and the 204s do not change.
- Catalog (web): `ib.assumed.resultSent`, `ib.assumed.resultDiffer`, `ib.settingsSavedDiffer`.

The server and the web change together: `apps/web` reads the answers' fields.

Who calls what (each former sender, and what it becomes):

| Former sender | Now |
| --- | --- |
| `onFills` (Telegram "Filled as assumed") | `afterWrite` after the reply |
| the web settles, the undo, "Confirm checked" (also on `PressAborted`) | `afterWrite`; its answer is `orders` |
| fill add, edit, delete; correction add and delete (sent nothing or only `sendWaiting`) | `afterWrite`, answer dropped |
| the owner's answer to an assumed split on web and Telegram, a decided pair | `sendWaitingOrders` for the ticker as now, then `noticeBooksChanged` for each active run on the ticker that was not sent |
| the entered split, the removed owner's split | `sendWaitingOrders` as now; Task 12 puts the cancel message before it |
| the settings save (any), a reverse change taken back | `afterWrite`; the route with `reverseFrom` answers it |

- [ ] **Step 1: Write the failing tests** in `ib-after-write.test.ts`:

```ts
test('the notice goes out once per run and day', async () => {
  const { f, runId, run, after, sent } = await fixedDay()
  await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
  expect(await afterWrite(run, after, 'a fill')).toBe('differ')
  expect(await afterWrite(run, after, 'a fill')).toBe('differ')
  expect(sent.filter((s) => s.includes('no longer match the books'))).toHaveLength(1)
  expect(f.ib.logs.filter((l) => l.kind === 'changed')).toHaveLength(1)
  expect(f.ib.plans).toHaveLength(2)
})
test('a skipped day that the write unblocks gets its first orders', async () => {
  // holdingDay(); insertSentDay for IB_PREV with a quarter sell LOC of all 10 shares at 95_000n, assumed filled at 100_000n (the unsettled run of ib-day-final.test.ts);
  // the early pass skips the day `unsettled`; settleAsAssumed through IB_PREV; then
  expect(await afterWrite(run, after, 'a settle')).toBe('sent')
  expect(f.ib.logs.filter((l) => l.tradeDate === IB_TODAY).map((l) => l.kind)).toEqual(['skipped', 'morning'])
  expect(f.ib.plans.filter((p) => p.tradeDate === IB_TODAY).map((p) => p.cycleSeq)).toEqual([2, 2])
})
test('nothing fixed and nothing skipped: silence', async () => {
  const { run, after, sent } = await holdingDay()
  expect(await afterWrite(run, after, 'a fill')).toBeNull()
  expect(sent).toEqual([])
})
test('after the close the order day is tomorrow and nothing is told', async () => {
  // fixedDay(); ibFill 5 at 90_000n on IB_PREV; at('16:05')
  expect(await afterWrite(run, after, 'a fill')).toBeNull()
})
test('the answer to an assumed split raises the plain notice, not a cancel', async () => {
  // fixedDay({ premarket: 50_500n }) with a 2:1 split dated IB_TODAY recorded before the pass (closes halved), so 20 shares are assumed;
  // then POST /api/ib/runs/:id/corrections answers the split with 19 shares
  expect(sent.filter((s) => s.includes('no longer match the books'))).toHaveLength(1)
  expect(f.ib.cancels).toEqual([])
})
```

  HTTP: `POST …/assumed` that changes the orders answers `orders: 'differ'` and no `resent` key; `POST …/settings` with `reverseFrom: 'now'` that changed nothing answers `orders: null`.

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `afterWrite`: today skipped and no part: `sendWaitingOrders(deps, run.ticker, [], label, new Set([run.id]))`; its set has the run: `sent`. Otherwise `noticeBooksChanged`, and `differ` whenever `dayChange` answered, told now or not (call `dayChange` once and hand it on through an inner function). In the web replace `IbResent` with `IbOrdersAnswer` and `resentText` with `ordersAnswerText(t, answer)`: `sent` "The orders of today were sent to Telegram.", `differ` "The orders sent today no longer match the books. They stay as sent; changes apply from the next trading morning.", null nothing.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, `grep -rnE "resentText|IbResent" apps`. Expected: tests pass; grep prints nothing.
- [ ] **Step 5: Docs and commit.** The table above goes into `day-plan.md` in the fact format. `git add -A && git commit -m "feat: a write after the orders went out is told once and never re-sends them"`

---

### Task 11: The candle and close hooks tell, the start-up check goes

**Files:**
- Modify: `apps/server/src/wire/ib-after-candles.ts`, `apps/server/src/wire/ib-after-closes.ts`, `apps/server/src/domain/ib/resend.ts` (`unsettledWithSent` goes), `apps/server/src/main.ts`, `packages/telegram/src/ib-skipped.ts`, `packages/telegram/src/i18n-ib-assumed.ts`
- Delete: `apps/server/src/pipeline/ib-startup-resend.ts`
- Test: rewrite `ib-after-candles.test.ts`, `ib-after-candles-pass.test.ts`, `ib-after-candles-waiting.test.ts`, `ib-after-closes.test.ts`, `ib-after-closes-closed.test.ts`, `ib-assumed-candles.test.ts`, `split-hold-restart.test.ts` where they expect a second orders message, all in `apps/server/test/`; remove `ib-startup-resend.test.ts`; adjust `main-boot-order.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/day-plan.md`, `morning.md`, `telegram-gained.md`, `states-plan.md` in the same folder, `docs/agentic_dev/shared/jobs.md`, `docs/agentic_dev/shared/candles-job.md`

**Interfaces:**
- Consumes: `noticeBooksChanged` (Task 9).
- Produces: `noticeAfterCandles(deps, gained, stillCurrent, opts?)`, the renamed `resendAfterCandles` with its parameters and its count of runs told. `daily` and `touchesUnsettled` stay. `makeDailyChangedHook` calls it. `runIbStartupResend` is removed: "Resend" and the undelivered retry of the passes cover a restart (Task 8).
- The notice kind `settle-waiting` is written no more (old rows stay); the key `ib-waiting-after-candles` and the renderer `renderIbWaitingAfterCandles` go: the plain notice with its `ended` line takes their place (C13).

- [ ] **Step 1: Write the failing tests** in `ib-after-candles.test.ts` (its fixture `ib-after-candles-fixture.ts`: orders out for Wednesday, candles gained for Tuesday):

```ts
test('late candles that move the books are told once and send no orders', async () => {
  const before = structuredClone(f.ib.plans)
  expect(await noticeAfterCandles(deps, gained, () => true)).toBe(1)
  expect(await noticeAfterCandles(deps, gained, () => true)).toBe(0)
  expect(sent.at(-1)).toContain('no longer match the books')
  expect(f.ib.plans).toEqual(before)
  expect(f.ib.logs.filter((l) => l.kind === 'resend')).toEqual([])
})
test('a sale the candles show, which ends the cycle, is told with the ended line and the settle buttons', async () => {
  // the case of ib-after-candles-waiting.test.ts that told `ib-waiting-after-candles`
  expect(sent.at(-1)).toContain('belong to a finished cycle')
})
test('a step that was taken over tells nobody', async () => {
  expect(await noticeAfterCandles(deps, gained, () => false)).toBe(0)
})
```

  In `ib-after-closes.test.ts`: a corrected daily close of an unsettled day gives one notice and unchanged parts. Boot: `main-boot-order.test.ts` no longer expects the start-up check.

- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement.** `gainedSale` and `tellWaiting` go: `noticeBooksChanged` tells whatever the change was, with `stillCurrent` asked right before its claim.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, `grep -rnE "resendAfterCandles|runIbStartupResend|renderIbWaitingAfterCandles|unsettledWithSent" apps packages scripts`. Expected: tests pass; grep prints nothing.
- [ ] **Step 5: Docs and commit.** `git add -A && git commit -m "feat: late candles and closes are told, the start-up check of changed orders goes"`

---

### Task 12: The cancel message and its mark

**Files:**
- Create: `apps/server/src/wire/ib-day-cancel.ts`, `apps/server/src/domain/ib/cancel-day.ts`
- Delete: `apps/server/src/wire/ib-after-split-amend.ts`, `apps/server/src/domain/ib/resend.ts`
- Modify: `apps/server/src/wire/ib-after-split.ts`, `apps/server/src/wire/ib-split-jump.ts` (`sentTime`), `apps/server/src/domain/ib/split-hold.ts` (`pauseForSplit`), `apps/server/src/wire/ib-orders.ts` (`sendChangedOrders` goes), `apps/server/src/http/routes/ib-entries.ts` (the split entry), `apps/server/src/domain/ib/delivery.ts`, `apps/server/src/domain/ib/day-plan.ts` (`dayStateOf`), `apps/server/src/pipeline/ib-day-run.ts`, `apps/server/src/pipeline/ib-day-skip.ts`, `apps/server/src/domain/ib/view-types.ts`, `apps/server/src/domain/ib/runs.ts` (`readForPlan`), `apps/server/src/domain/ib/view-plan.ts` (`planView`, `IbPlanSite`), `apps/server/src/domain/ib/view.ts`, `apps/server/src/domain/ib/plan-input.ts` (`readDay`), `apps/server/src/pipeline/ib-day-paused.ts` (`sendAgain` passes the repositories to `dayDelivery`), `apps/server/src/domain/ib/day-log.ts` (`ordersViewOf` loses `replacesSent`), `packages/telegram/src/ib.ts`, `packages/telegram/src/ib-views.ts`, `packages/telegram/src/ib-day.ts`, `packages/telegram/src/i18n-ib-day.ts`, `packages/telegram/src/i18n-ib.ts` (the key `ib-orders-replace` goes)
- Modify (web): `apps/web/src/api.ib.types.ts` (`IbBlocked`), `apps/web/src/components/ib/ibText.ts` (`BLOCKED_KEY`), `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Modify (scripts, to keep them compiling: the key `ib-orders-replace`): `scripts/e2e-ib-assumed-closes.ts`, `scripts/e2e-ib-candles-end.ts`, `scripts/e2e-ib-candles-more.ts`, `scripts/e2e-ib-delivery.ts`, `scripts/e2e-ib-fills-msg.ts`, `scripts/e2e-ib-reverse.ts`, `scripts/e2e-ib-split-amend.ts`
- Test: create `apps/server/test/ib-split-cancel.test.ts`, `apps/server/test/ib-day-cancelled.test.ts`; rewrite `ib-after-split-amend.test.ts` into the first; rewrite `ib-after-split-reference.test.ts`, `ib-after-split-release.test.ts`, `ib-day-split-jump.test.ts`; remove `ib-resend-changed.test.ts`, `ib-resend-stamp.test.ts`; `ib-day-hold.test.ts`, `ib-day-split-blocks.test.ts`, `ib-plan-expected-split.test.ts`, `ib-day-insert-throw.test.ts`, `ib-orders-delivery.test.ts`, `ib-day-undelivered.test.ts` drop their cases of `resendIfChanged` and `sendChangedOrders`
- Docs: `docs/agentic_dev/strategies/ib/day-plan.md` (`## A split cancels the day`), `split-after.md`, `split-holds.md`, `split-owner.md` in the same folder; delete `morning-resend.md` there (move what still holds into `day-plan.md`) and its row in `README.md` and the links to it in `api.md`, `day-log.md`, `glossary.md`, `morning.md`, `settles.md`, `states-plan.md`, `telegram-gained.md`, `telegram.md`, `web.md`; `docs/agentic_dev/shared/jobs.md`, `docs/agentic_dev/shared/split-pending.md` (`splitPendingFor`), `docs/agentic_dev/shared/runs-and-locks.md` (`resend.ts`); the topics that still name `sendChangedOrders` (`grep -rl sendChangedOrders docs/agentic_dev`)

**Interfaces:**
- Consumes: `IbDayCancelRepo` (Task 2), `storedDaysOf`, `differsFrom`, `orderDayPlan` (Task 9), `IbAfterWriteDeps` (Task 9), `deliveryOf` (as built).
- Produces:
  - `cancelForSplit(deps: IbAfterWriteDeps, split: { ticker: string; effectiveOn: ISODate }, label: string): Promise<Set<number>>`: the ids cancelled; never throws
  - In `cancel-day.ts`: `markCancelledLocked(repos, runId: number, day: ISODate, by: IbCancelBy): Promise<IbCancelLogged | null>` with `IbCancelLogged { logId: number; day: ISODate; turn: SendTurn }`, called under the run lock, and `markCancelled`, the same under the lock it takes: the mark, the day hold (`no-data`, `day` to the next trading day) unless there is one, and a log row of kind `cancelled` with `delivery: 'pending'`, `ordersJson` `[]` and the parts' `cycleSeq`; null when the mark was there
  - `sendDayCancelled(deps: IbAfterWriteDeps, run: IbRunRow, logged: IbCancelLogged): Promise<IbDelivery>`: builds the message from the stored parts and the mark's cause, sends it in its turn, writes the row's delivery. Never throws
  - `cancelAgain(deps: IbAfterWriteDeps, run: IbRunRow, day: ISODate): Promise<'sent' | 'failed' | 'nothing'>`: when the day's newest `cancelled` row has delivery `none`, claims it (`pending`, under the lock) and hands it to `sendDayCancelled`, whatever the mark's cause. No new row, no orders to place
  - `cancelToldOf(repos, runId, day): Promise<boolean>`: false only while the newest `cancelled` row reads `none`
  - `IbPlanView['blocked']` gains `'cancelled'`, looked at right after `paused`: the order day has a cancel mark. `readForPlan` and `readDay` answer `cancelled: boolean`; `planFor`'s site takes `cancelled?: boolean`
  - `dayDelivery` answers `{ undelivered: false, retry: false }` for a day with a mark (its `repo` argument becomes `Pick<IbRepos, 'ibDayLogRepo' | 'ibDayCancelRepo'>`)
  - In `day-plan.ts`: `interface IbDayState { limit: boolean; close: boolean; cancelled: boolean }` and `dayStateOf(repos: Pick<IbRepos, 'ibDayPlanRepo' | 'ibDayCancelRepo'>, runId: number, day: ISODate): Promise<IbDayState>`: which parts are fixed, and the mark
  - `renderIbDayCancelled(v: { name; ticker; date; by: IbCancelBy | { cause: 'jump' }; orders: IbOrderLine[] }, lang): string`

Which runs `cancelForSplit` cancels: an active run on the ticker (`normTicker`) whose latest cycle assumes a split of that day (`cycleAssumes`), `effectiveOn` on or before the order day, the order day being today, with a fixed part today and no mark, whose plan (`orderDayPlan`) is blocked for any reason or differs from the fixed parts (`differsFrom`). The cause is not told apart: a run whose plan differed already, by a late fill or a missing close, is cancelled too when a split its cycle assumes is recorded (accepted; planner's call 32). A plan that is the same (nothing held, no figure moved) cancels nothing. The message names every sent order. Text (en) `ib-day-cancelled-split`: `⚠️ {name}  {ticker} — The books changed with the stock split of {splitOn}. Cancel at your broker the orders sent today ({date}):`, the order lines, then `ib-day-cancelled-end`: `Nothing more is sent for this day. The next orders come on the next trading morning.` For a run held `split-suspected` the first line of a repeat is `ib-day-cancelled-jump`: `⚠️ {name}  {ticker} — The price of today moved like a stock split. Cancel at your broker the orders sent today ({date}):`. Web key `ib.blocked.cancelled`: "The orders sent for this day are void: cancel them at your broker. The next orders come on the next trading morning."

The split events, all through `cancelForSplit`: a recorded one, an amended ratio, one the owner enters, and an owner's split removed after the orders went out (`DELETE …/splits/:date`: the orders were built on a split that did not happen, so they are wrong by its ratio; ruled, planner's call 29). The owner's answer to an assumed split and a decided pair keep the plain notice (Task 10).

- [ ] **Step 1: Write the failing tests.**

```ts
// ib-split-cancel.test.ts: the fixedDay(); then a 2:1 split dated IB_TODAY is recorded (closes halved as the recorder does)
const SPLIT = { ticker: 'TQQQ', effectiveOn: IB_TODAY }
test('a recorded split cancels the day: one message with the orders, a mark, a held day', async () => {
  await afterSplit(SPLIT)                                                      // makeIbAfterSplit(after)
  expect(sent.filter((s) => s.includes('Cancel at your broker'))).toHaveLength(1)
  expect(sent.at(-1)).toContain('11.50')                                       // the take-profit of 115_000n
  expect(f.ib.cancels).toEqual([{ runId, tradeDate: IB_TODAY, by: { cause: 'split', splitOn: IB_TODAY } }])
  expect((await f.repos.ibHoldRepo.listForRun(runId)).map((h) => [h.reason, h.fromDate, h.toDate])).toEqual([['no-data', IB_TODAY, '2026-12-09']])
  expect(f.ib.plans).toHaveLength(2)                                            // the parts are not touched
  expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'cancelled', ordersJson: '[]', delivery: 'telegram' })
})
test('a second record, and an amended ratio, cancel nothing twice', async () => {
  await afterSplit(SPLIT); await afterSplit(SPLIT); await afterSplit(SPLIT, { amendedFrom: { numerator: 2, denominator: 1 } })
  expect(sent.filter((s) => s.includes('Cancel at your broker'))).toHaveLength(1)
})
test('an amended ratio after a day fixed on the old one cancels it', async () => {
  // 2:1 dated IB_TODAY recorded before 04:30, the day fixed on it; then the record becomes 3:1
  await afterSplit(SPLIT, { amendedFrom: { numerator: 2, denominator: 1 } })
  expect(f.ib.cancels).toHaveLength(1)
})
test('a split the owner enters cancels every run on the ticker whose day it changes', async () => {
  // holdingDay() and a second run `two` of addIbRun with ibFill 10 at 100_000n; the early pass
  expect((await req('POST', `/api/ib/runs/${one}/splits`, { effectiveOn: IB_TODAY, numerator: 2, denominator: 1 })).status).toBe(201)
  expect(f.ib.cancels.map((c) => c.runId).sort()).toEqual([one, two].sort())
})
test('removing an owner\'s split after the orders went out cancels the day', async () => {
  // fixedDay({ premarket: 50_500n }) with the owner's 2:1 split dated IB_TODAY entered before the pass (20 shares); a second run on TQQQ in the same state
  expect((await req('DELETE', `/api/ib/runs/${one}/splits/${IB_TODAY}`)).status).toBe(204)
  expect(f.ib.cancels.map((c) => c.runId).sort()).toEqual([one, two].sort())
  expect(sent.filter((s) => s.includes('no longer match the books'))).toEqual([])
})
test('a cancel message that reached no chat is repeated by the passes until one gets it, then no more', async () => {
  const { f, run, runId, deps, after, chats, sent } = await fixedDay()
  chats.down = true
  await cancelForSplit(after, SPLIT, 'a recorded split')
  expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'cancelled', delivery: 'none' })
  expect(await servedToday(f.repos, run, IB_TODAY)).toBe(false)
  chats.down = false
  await runIbMorning(deps, { kind: 'retry' })
  expect(sent.filter((s) => s.includes('Cancel at your broker'))).toHaveLength(1)
  expect(f.ib.logs.filter((l) => l.kind === 'cancelled').map((l) => l.delivery)).toEqual(['telegram'])
  expect(f.ib.logs.filter((l) => l.kind === 'resend')).toEqual([])
  expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle')
  expect(f.ib.plans.filter((p) => p.runId === runId)).toHaveLength(2)
})
test('a process that dies between the mark and the send repeats the cancel after the next start', async () => {
  // fixedDay(); markCancelled alone (the row reads 'pending'); f.repos.ibDayLogRepo.sweepPendingDelivery(); one `retry` pass
  expect(sent.filter((s) => s.includes('Cancel at your broker'))).toHaveLength(1)
})
test('a run that holds nothing and whose orders are the same keeps its day', async () => {
  // fixedDay({ held: false }): the first buy at 111_100n x 9 stands on the stored price of today
  expect((await cancelForSplit(after, SPLIT, 'a recorded split')).size).toBe(0)
})
test('a split dated tomorrow, or an answered one that changes nothing, cancels nothing', async () => {
  expect((await cancelForSplit(after, { ticker: 'TQQQ', effectiveOn: '2026-12-09' }, 'x')).size).toBe(0)
  // and: the split already answered `none` for the run, so that its books do not move
  expect(f.ib.cancels).toEqual([])
})
test('a jump found with orders out writes the mark with the split hold', async () => {
  // fixedDay(); f.ib.refs[0]!.price = 50_000n; env: `after` with `notify` and `lang` (PriceEnv)
  expect(await holdSplitJumps(env, 'TQQQ', [run])).toEqual([runId])
  expect(f.ib.cancels).toHaveLength(1)
  expect((await f.repos.ibRunRepo.get(runId))!.holdReason).toBe('split-suspected')
})
test('no plain notice follows a cancel', async () => {
  // after the first test's record
  expect(await noticeBooksChanged(run, after)).toBe(false)
})
// ib-day-cancelled.test.ts
test('nothing is fixed after a cancel: a pass, a settle and a waiting send write nothing', async () => {
  // holdingDay with a mark for IB_TODAY and no part
  await runIbMorning(deps, { kind: 'early' }); await afterWrite(run, after, 'a settle'); await sendWaitingOrders(after, 'TQQQ')
  expect([f.ib.plans, f.ib.logs, sent]).toEqual([[], [], []])
})
test('an undelivered day with a cancel mark is not sent again', async () => {
  // holdingDay(); chats.down = true; the early pass (delivery 'none'); markCancelled and its row told ('telegram'); chats.down = false
  expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle')
  expect(f.ib.logs.filter((l) => l.kind === 'resend')).toEqual([])
})
test('Resend of a cancelled day answers 409 ib-nothing-to-send', async () => {
  expect(await req('POST', `/api/ib/runs/${runId}/resend`, {})).toEqual({ status: 409, body: { error: 'ib-nothing-to-send' } })
})
test('a recorded split that releases a premarket hold raised today cancels and sends no orders', async () => {
  // the jump test's day, then the record: the run is active again
  await afterSplit(SPLIT)
  expect((await f.repos.ibRunRepo.get(runId))!.status).toBe('active')
  expect(f.ib.logs.filter((l) => l.kind === 'morning')).toHaveLength(1)
})
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Order in `makeIbAfterSplit`: release the explained holds, `cancelForSplit`, then `sendWaitingOrders` for the runs that have no part. For the entered and the removed split the route calls `cancelForSplit` before `sendWaiting`. `markCancelled` comes before the message, and the mark stays whatever becomes of the send: the orders are void whether or not the message arrived. The row's delivery is written after the send (`deliveryOf`, `guardPending` for a throw), so a message that reached no chat, or that a crash cut off (`sweepPendingDelivery` at start-up covers every kind of row), reads `none`. `planRun` looks at the mark before anything else, for a paused run too, and answers `cancelAgain`; `servedToday` counts a cancelled day served only when `cancelToldOf`. `skippedDay` answers `nothing` on a mark. This repeats the message to cancel, never the orders. `pauseForSplit` calls `markCancelledLocked` (cause `split`, dated today) in its own lock section when a part of today is fixed, and answers what it logged, so that no run is left paused with parts that nobody cancelled. `holdSplitJumps` takes the time for `ib-split-sent-cancel` from the newest part's `fixedAt`, and writes the row's delivery from its own hold message, which says "cancel"; a caller whose message does not say so writes `none`, and the next pass sends the cancel message. `ordersViewOf` loses its last replace parameter; `resend.ts` goes whole with `splitPendingFor` (the fix is blocked `split-pending` by the plan). In the scripts the removed key becomes its English words, as a string.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, `grep -rnE "sendChangedOrders|resendIfChanged|resendAfterAmendment|splitPendingFor|ib-orders-replace|domain/ib/resend" apps packages scripts docs/agentic_dev`. Expected: tests pass; grep prints only lines of `## Removed or legacy` sections.
- [ ] **Step 5: Docs and commit.** One line under `## Known limits`: after the last pass of the day a cancel message that reached no chat is not repeated. `git add -A && git commit -m "feat: a split cancels the day's sent orders with one message and a mark"`

---

### Task 13: The owner's pause cancels the day

**Files:**
- Modify: `apps/server/src/domain/ib/order-day.ts` (`pauseFrom`), `apps/server/src/domain/ib/runs.ts` (`setIbStatus`), `apps/server/src/http/routes/ib.ts` (`PATCH /runs/:id`, the only place a run is paused by hand), `apps/server/src/wire/ib-day-cancel.ts`, `packages/telegram/src/ib-day.ts`, `packages/telegram/src/i18n-ib-day.ts`
- Test: create `apps/server/test/ib-pause-cancel.test.ts`; `apps/server/test/http-ib-runs-pause.test.ts`, `ib-order-day.test.ts`, and the tests that pause a run after its orders (`grep -lE "status: 'paused'" apps/server/test/*ib*.ts`)
- Docs: `docs/agentic_dev/strategies/ib/day-plan.md` (`## The owner's pause cancels the day`), `api.md`, `states.md`, `states-more.md`, `telegram.md` in the same folder

**Interfaces:**
- Consumes: `markCancelledLocked`, `sendDayCancelled`, `cancelAgain`, `dayStateOf` (Task 12), `IbCancelBy` (Task 2), `holdingDay`, `fixedDay` (Task 6), `insertLimitOnly` (Task 7).
- Produces:
  - `pauseFrom(now: NyNow, closeFixedToday: boolean): ISODate`: today on a trading day whose close (`sessionCloseOf`) has not passed; after the close today when the close part is not fixed; else the next trading day
  - `setIbStatus` answers `'ok' | 'invalid-transition' | 'split-hold' | { cancelled: IbCancelLogged }`; the last is a pause that voided orders, whose message the caller sends after the lock
  - Telegram keys: `ib-day-cancelled-pause`, en `⚠️ {name}  {ticker} — You paused this run. Cancel at your broker the orders sent today ({date}):`; `ib-day-cancelled-end-pause`, en `Nothing more is sent for this day, even if you resume the run today.`

The rule (decision 17): the owner pauses a run whose order day is today (before its close), with a part fixed and no mark. In the lock section that pauses it: the owner's hold from today, the mark with the cause `pause`, its day hold and its `cancelled` log row. Then one cancel message with every order sent. With a mark there already (a split's) the pause sends nothing. After the close, or with no part fixed, the pause cancels nothing and is as it was. All of today's runs are manual, so the message is a text without buttons. The app's own pauses (a split check) are Task 12's.

The day hold is written beside the owner's hold because a resume the same day ends the owner's hold on today, which leaves today uncovered; the day stays held and nothing is fixed (C15).

- [ ] **Step 1: Write the failing tests** in `ib-pause-cancel.test.ts`; `pause` and `resume` are `req('PATCH', '/api/ib/runs/' + runId, { status: 'paused' | 'active' })`:

```ts
test('a pause at 11:00 with the day fixed: one cancel message with the orders, the mark, a hold from today', async () => {
  const { f, runId, at, sent } = await fixedDay()
  at('11:00')
  expect((await pause()).status).toBe(200)
  expect(sent.filter((s) => s.includes('You paused this run'))).toHaveLength(1)
  expect(sent.at(-1)).toContain('11.50')                       // the take-profit
  expect(sent.at(-1)).toContain('11.34')                       // the main buy: every order is named
  expect(f.ib.cancels).toEqual([{ runId, tradeDate: IB_TODAY, by: { cause: 'pause' } }])
  expect((await f.repos.ibHoldRepo.listForRun(runId)).map((h) => [h.reason, h.fromDate, h.toDate]).sort()).toEqual([['no-data', IB_TODAY, '2026-12-09'], ['owner', IB_TODAY, null]])
  expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'cancelled', delivery: 'telegram' })
})
test('with only the limit part out the message names that one order', async () => {
  // holdingDay(); insertLimitOnly with the take-profit 115_000n x 8; pause
  expect(sent.at(-1)).toContain('11.50')
  expect(sent.at(-1)).not.toContain('11.34')
})
test('a pause before any part is fixed cancels nothing and holds from today', async () => {
  // holdingDay(); pause
  expect([sent, f.ib.cancels]).toEqual([[], []])
  expect((await f.repos.ibHoldRepo.listForRun(runId)).map((h) => [h.reason, h.fromDate])).toEqual([['owner', IB_TODAY]])
})
test('a pause after the close cancels nothing and holds from the next trading day', async () => {
  // fixedDay(); at('16:05'); pause
  expect([sent.length, f.ib.cancels]).toEqual([1, []])
  expect((await f.repos.ibHoldRepo.listForRun(runId)).map((h) => h.fromDate)).toEqual(['2026-12-09'])
})
test('a resume the same day fixes nothing that day; the next morning sends', async () => {
  const { f, deps, after, runId, at } = await fixedDay()
  at('11:00'); await pause(); at('11:30'); await resume()
  await runIbMorning(deps, { kind: 'retry' }); await sendWaitingOrders(after, 'TQQQ')
  expect(f.ib.plans.filter((p) => p.tradeDate === IB_TODAY)).toHaveLength(2)          // the first two, untouched
  expect(f.ib.logs.filter((l) => l.kind === 'morning')).toHaveLength(1)
  // then 2026-12-09 at 04:30 with its close and price stored: one pass
  expect(f.ib.plans.filter((p) => p.tradeDate === '2026-12-09')).toHaveLength(2)
})
test('a resume of a run paused before any part was fixed gets its orders from the next pass', async () => {
  // holdingDay(); pause at 05:00; resume at 05:10; one `early` pass
  expect(f.ib.plans).toHaveLength(2)
})
test('a cancel message for a pause that reached no chat is repeated by the passes, the run still paused', async () => {
  // fixedDay(); chats.down = true; pause at 09:00; chats.down = false; two `retry` passes
  expect(sent.filter((s) => s.includes('You paused this run'))).toHaveLength(1)
  expect(f.ib.logs.filter((l) => l.kind === 'cancelled').map((l) => l.delivery)).toEqual(['telegram'])
})
test('a pause of a day a split cancelled sends no second message', async () => {
  // fixedDay(); cancelForSplit; pause
  expect(sent.filter((s) => s.includes('Cancel at your broker'))).toHaveLength(1)
  expect(f.ib.cancels[0]!.by.cause).toBe('split')
})
test('a late fill after a pause-cancel raises no plain notice, and "Resend" answers 409', async () => {
  // fixedDay(); pause; ibFill 5 at 90_000n on IB_PREV
  expect(await afterWrite((await f.repos.ibRunRepo.get(runId))!, after, 'a fill')).toBeNull()
  expect((await req('POST', `/api/ib/runs/${runId}/resend`, {})).status).toBe(409)
})
test('a pause that meets the pass is one or the other: no orders after the cancel', async () => {
  // holdingDay(); Promise.all([runIbMorning(deps, { kind: 'early' }), pause()])
  const orders = sent.findIndex((s) => s.includes('11.34') && !s.includes('You paused this run')), cancel = sent.findIndex((s) => s.includes('You paused this run'))
  expect([orders, cancel]).toEqual(f.ib.plans.length === 0 ? [-1, -1] : [0, 1])
})
```

  In `ib-order-day.test.ts`: `pauseFrom` at 10:00 is `2026-12-08` with the close part fixed or not; at 16:00 with it fixed `2026-12-09`, without `2026-12-08`; on a Saturday `2026-12-07`; at 13:00 on 2026-11-27 (an early close) with it fixed `2026-11-30`.

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `setIbStatus` reads `dayStateOf` for today under the lock. The route sends with `sendDayCancelled` and answers `{ ok: true }` whether or not a chat got the message: the passes repeat it (`cancelAgain`, Task 12, which `planRun` asks before it looks at the run's status). The cancel takes its send turn in the lock, so it goes out behind an orders message still on its way. That a pause-cancelled day counts as no orders for the assumption is pinned in Task 17, where the readers move to the parts.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`. Expected: PASS. Tests that expected the hold from the next trading day after a sent morning now expect today and the message.
- [ ] **Step 5: Docs and commit.** `git add -A && git commit -m "feat: pausing by hand after the orders went out tells the owner to cancel them"`

---

### Task 14: A setting and a fixed part

**Files:**
- Modify: `apps/server/src/domain/ib/runs.ts` (`writeLocked`; 266 lines: move the parsing functions `parseIbSettings`, `parseIbSettingsPatch`, `parseIbCreate`, `checkReverseFits` and `IbBadInput` into a new `apps/server/src/domain/ib/settings-parse.ts` first and re-export them), `apps/server/src/domain/ib/settings-check.ts`, `apps/server/src/domain/ib/reverse-take-back.ts`, `apps/server/src/domain/ib/reverse-change.ts`
- Modify (web): `apps/web/src/components/ib/IbSettingsModal.tsx`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Test: `apps/server/test/ib-settings-check.test.ts`, `apps/server/test/http-ib-settings-reverse.test.ts`, `apps/web/src/components/ib/IbSettingsModalReverse.test.tsx`; create `apps/server/test/ib-settings-fixed-day.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/reverse-settings.md`

**Interfaces:**
- Consumes: `IbDayPlanRepo.listFrom` (Task 2), `holdingDay` (Task 6), `insertSentDay`, `insertLimitOnly` (Task 7), `afterWrite` (Task 10).
- Produces: `reverseDayFor(i: { target: ISODate; closeFixed: boolean; choice?: IbReverseFrom; honoured: boolean }): ISODate` in `reverse-change.ts`: the next trading day when `closeFixed`, or when the choice is `next-day` and honoured; else `target`. `IbSettingsCheck` gains `closeFixed: boolean`; `date` is the day the change would apply from.

The rule (C20): a reverse change is dated the order day while that day's close part is not fixed, and the next trading day once it is, whatever `reverseFrom` says. All other settings need no date: they shape whatever part is planned next. A cancelled order day counts as fixed.

- [ ] **Step 1: Write the failing tests.**

```ts
test('with the close part fixed a reverse change starts the next trading day, chosen "now" or not', async () => {
  const { f, runId, plans } = await holdingDay()
  await insertSentDay(f.repos, { runId, tradeDate: IB_TODAY, orders: DAY_ORDERS })
  expect((await patchIbSettings(runId, { reverseAboveTenths: 100 }, plans, 'order-day'))!.changeOn).toBe('2026-12-09')
})
test('with no part, or only the limit part, "now" is today', async () => {
  // once on holdingDay as it is, once after insertLimitOnly
  expect((await patchIbSettings(runId, { reverseAboveTenths: 100 }, plans, 'order-day'))!.changeOn).toBe(IB_TODAY)
})
test('the check judges the day the change would apply from and offers no choice for a fixed day', async () => {
  // fixedDay(); proposal: the run's settings with reverseAboveTenths 100
  expect(await checkIbSettings(run, proposal, undefined, plans)).toMatchObject({ date: '2026-12-09', closeFixed: true, deferrable: false })
})
test('another setting saved at 07:00 shapes the next morning and raises the notice today', async () => {
  const { f, runId, req, sent } = await fixedDay()
  const before = structuredClone(f.ib.plans)
  expect((await req('POST', `/api/ib/runs/${runId}/settings`, { ladderMaxRows: 2 })).status).toBe(204)
  expect(f.ib.plans).toEqual(before)
  expect(sent.filter((s) => s.includes('no longer match the books'))).toHaveLength(1)
})
test('a reverse change taken back after the fix leaves today as sent', async () => {
  // fixedDay(); patchIbSettings reverseAboveTenths 100, dated 2026-12-09 by the fixed close part
  await takeBackReverseChange(run, '2026-12-09', plans)
  expect(await dayChange(run, plans)).toBeNull()
})
```

  Web: `the "now" option is replaced by one line when today's close orders are fixed`: with `closeFixed: true` the choice (`ibReverseFrom`) is absent and the text of key `ib.reverseFixedDay` shows: "Today's orders went out, so the change applies from {date}."

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, reading the parts under the same run lock as the save. The check replays for `date` as it does for the order day today; its assumed fills of today are not known, so with `closeFixed` it is judged on the books as they stand (say so in the function's comment).
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, `wc -l apps/server/src/domain/ib/runs.ts apps/server/src/domain/ib/settings-parse.ts`. Expected: PASS; both under 300.
- [ ] **Step 5: Docs and commit.** `git add -A && git commit -m "feat: a reverse change applies to the first day whose close orders are not fixed"`

---

### Task 15: The backfill

**Files:**
- Create: `apps/server/src/domain/ib/plan-backfill.ts`
- Modify: `apps/server/src/wire/boot-sweeps.ts` (a last step of `runBootSweeps`, which `main` awaits after `applyMigrations` and before the bot, the jobs and the HTTP server; `main.ts` has 298 lines and does not change), `docs/agentic_dev/shared/migrations.md`
- Test: create `apps/server/test/ib-plan-backfill.test.ts`, `apps/server/test/db-ib-plan-backfill.test.ts`; `apps/server/test/main-boot-order.test.ts`, and the tests of `runBootSweeps` (`grep -lw runBootSweeps apps/server/test/*.ts`), whose fake repositories gain `ibDayPlanRepo`
- Docs: `docs/agentic_dev/strategies/ib/day-plan.md` (`## Days before the stored plan`)

**Interfaces:**
- Consumes: `IbDayLogRepo.unplanned`, `get`; `IbDayPlanRepo.backfill` (Task 2); `ordersOf`, `splitOrders` (Task 6).
- Produces: `backfillDayPlans(repos: Pick<IbRepos, 'ibDayLogRepo' | 'ibDayPlanRepo'>, log: (msg: string) => void): Promise<number>`: the parts written; `partsOfLogRow(row: IbDayLogRow, at: number): NewIbDayPart[]`, pure, always two parts.

What a row gives: `cycleSeq` from the state (`loggedSeq`); the orders split; both parts `fixedAt: at`; `price` from the state's `ref`: `premarket` and `regular` as they are, `last-close` and `provisional-close` under the same name, null for a missing or unreadable price, `at: null`, `candle: null`; the row's state, explanation and engine version unchanged.

- [ ] **Step 1: Write the failing tests.**

```ts
test('a day before the change gets two parts from its newest sent row', async () => {
  // by ibDayLogRepo.insert, dated 2026-12-01: `morning` at 04:30 with DAY_ORDERS, its take-profit at 361_000n; `resend` at 05:10 with DAY_ORDERS (362_000n)
  expect(await backfillDayPlans(f.repos, () => {})).toBe(2)
  const parts = await f.repos.ibDayPlanRepo.full(runId, '2026-12-01')
  expect(parts.map((p) => [p.part, p.fixedAt])).toEqual([['limit', AT_0510], ['close', AT_0510]])
  expect(ordersOf(parts[0]!.ordersJson)![0]!.price).toBe(362_000n)
})
test('it is idempotent and leaves a day with a part alone', async () => {
  await backfillDayPlans(f.repos, () => {})
  const before = structuredClone(f.ib.plans)
  expect(await backfillDayPlans(f.repos, () => {})).toBe(0)
  expect(f.ib.plans).toEqual(before)
})
test('an unreadable row becomes a day with no readable orders', async () => {
  // ordersJson 'not json', state '{'
  const parts = await f.repos.ibDayPlanRepo.full(runId, '2026-12-01')
  expect(parts.map((p) => p.ordersJson)).toEqual(['[]', 'not json'])
  expect(storedDaysOf(parts)[0]!.orders).toBeNull()
})
test('a skipped, paused or provisional row gives no plan', async () => {
  // one row of each kind, each on its own day
  expect(await backfillDayPlans(f.repos, () => {})).toBe(0)
})
test('one row that fails is logged and the others are written', async () => {
  // two old days; ibDayPlanRepo.backfill rejects for the first
  expect(await backfillDayPlans(f.repos, () => {})).toBe(2)
})
```

  Boot order: `the backfill has finished before the first job starts`.

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The step logs `[main] ib day plans: ${n} parts written` when n is above 0, in a `try` of its own like its neighbours. It never throws: a server must not stay down for an old row.
- [ ] **Step 4: Run** `bun test` and `TEST_DATABASE_URL=… bun test apps/server/test/db-ib-plan-backfill.test.ts`. Expected: PASS.
- [ ] **Step 5: Docs and commit.** In `migrations.md` under 0061: the start-up step, and that this note goes once production has run it. `git add -A && git commit -m "feat: days sent before the stored plan get their parts at start-up"`

---

### Task 16: The engine judges one take-profit

**Files:**
- Modify: `packages/strategies/src/ib/take-profit.ts`, `packages/strategies/src/infinite-buying.ts` (exports), `apps/server/src/domain/ib/day-judgement.ts`
- Test: `packages/strategies/test/ib-take-profit.test.ts`; remove `packages/strategies/test/ib-take-profit-rows.test.ts`; `apps/server/test/ib-day-judgement.test.ts`, `apps/server/test/ib-day-judgement-guard.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/engine.md`, `docs/agentic_dev/strategies/ib/assumed-candles.md`

**Interfaces:**
- Consumes: nothing new. (Since Task 12 no sender writes a second version, so every sent row of a day holds the same orders.)
- Produces:

```ts
export interface IbJudgeInput {
  /** The day's limit part: when it was fixed (epoch seconds) and its orders. */
  limit: { fixedAt: number; orders: readonly IbOrder[] }
  bars: readonly IbDayBar[]; high: bigint | null; regularOpenAt: number
}
export function ibJudgeTakeProfit(input: IbJudgeInput): IbTakeProfitJudgement | null
```

  `IbSentDay` and `ibJudgedOrders` are removed. `IB_ENGINE_VERSION` stays 6: a day with one send is judged as before.

The rule, whole: null with no placed limit take-profit in the part. The window is every candle of the day that ends after `fixedAt` (`fixedAt < startAt + 1800`). First the earliest `pre` or `regular` candle of the window that reaches the price: filled before the close, seen in that candle. Else, with `high >= price`, filled before the close and seen in the day's high when `fixedAt < regularOpenAt`, or when `bars` holds no regular candle at all (planner's call 7). Else the earliest `post` candle that reaches it: filled after the close. Else `uncertain`.

- [ ] **Step 1: Write the failing tests.** Keep the table of `ib-take-profit.test.ts` and call it with one part; add:

```ts
test('the window runs from the limit part\'s moment to the end of the day', () => {
  // price 115_000n; fixed 10:12; 09:30 candle high 116_000n (ended 10:00), 10:00 candle high 114_000n, 10:30 candle high 115_000n
  expect(judge({ fixedAt: at('10:12'), bars })).toMatchObject({ outcome: 'filled', place: 'before-close', seen: { by: 'candle', startAt: at('10:30') } })
})
test('the candle running at the moment of the fix counts', async () => {
  expect(judge({ fixedAt: at('10:12'), bars: [bar('10:00', 115_000n)] })).toMatchObject({ outcome: 'filled', seen: { by: 'candle', startAt: at('10:00') } })
})
test('the day\'s high counts for a part fixed before 09:30', async () => {
  expect(judge({ fixedAt: at('09:30') - 1, bars: [bar('10:00', 114_000n)], high: 115_000n })).toMatchObject({ outcome: 'filled', seen: { by: 'day-high' } })
})
test('the day\'s high does not count for a part fixed from 09:30 on, when regular candles are stored', async () => {
  expect(judge({ fixedAt: at('09:30'), bars: [bar('10:00', 114_000n)], high: 115_000n })).toMatchObject({ outcome: 'uncertain', seen: null })
})
test('with no regular candle stored the day\'s high counts whatever the moment', async () => {
  expect(judge({ fixedAt: at('11:00'), bars: [], high: 115_000n })).toMatchObject({ outcome: 'filled', seen: { by: 'day-high' } })
})
```

- [ ] **Step 2: Run** `bun test packages/strategies`. Expected: FAIL.
- [ ] **Step 3: Implement**; remove `partsOf`, `dealt`, `sameTakeProfit` and the folding. In `judgeDay` build `limit` from its `rows`: the orders of the newest row, the moment of the first. Its `orders` answer is the newest row's orders. Cases of the judgement tests with two different rows of one day go: such a day cannot exist after the backfill.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`. Expected: PASS, `ib-sim-parity.test.ts` among them unchanged.
- [ ] **Step 5: Docs and commit.** `git add -A && git commit -m "refactor: the take-profit judgement takes one limit part and its moment"`

---

### Task 17: A run's parts, and a screenshot's day, read the stored plan

**Files:**
- Modify: `apps/server/src/domain/ib/load.ts`, `apps/server/src/domain/ib/day-judgement.ts`, `apps/server/src/domain/ib/assumed.ts`, `apps/server/src/domain/ib/assumed-early.ts`, `apps/server/src/domain/ib/assumed-views.ts` (lines 122 and 137), `apps/server/src/domain/ib/cycle-end.ts` (lines 60 and 64), `apps/server/src/domain/ib/settle.ts` (line 170), `apps/server/src/domain/ib/pending-view.ts` (line 124), `apps/server/src/domain/ib/view.ts` (`sentAgainst`), `apps/server/src/domain/ib/sent-orders.ts` (`sentOrdersOf`, `IbSentOrders`, `IbSentDayRow` go; `ordersOf` and `SENT_KINDS` stay), `apps/server/src/domain/ib/pending-days.ts` (it takes `sentOrdersOf` and calls `judgeDay` with rows, so it changes in this commit), `apps/server/src/domain/ib/repo-types-log.ts` and `apps/server/src/db/repos-ib.ts` (`listSent`, `sentForDates` and `IbSentRow` go), `apps/server/src/wire/ib-after-candles.ts`, `apps/server/src/wire/ib-take-profit-notice.ts` (`settledTold`, `withdrawalsLocked`, and `decideRun`, which asks for a `SENT_KINDS` row of today at line 179: it asks for the limit part and no mark), `apps/server/src/wire/ib-split-jump.ts`, `apps/server/src/sim/ib-sim-day.ts`, `apps/server/src/sim/ib-sim-parts.ts`
- Modify (scripts, to keep them compiling: `listSent`): `scripts/e2e-ib-candles-more.ts` (89), `scripts/e2e-ib-candles-end.ts` (118)
- Test: create `apps/server/test/ib-parts-readers.test.ts`; `apps/server/test/ib-load.test.ts`, `ib-assumed.test.ts`, `ib-assumed-views-book.test.ts`, `ib-day-judgement.test.ts`, `ib-sim-parity.test.ts`, `ib-take-profit-notice-settled.test.ts`, `ib-after-closes-withdraw.test.ts`, `ib-pending-days.test.ts`, `ib-pending-labels-candles.test.ts`, `capture-route-closed.test.ts`, `ib-sent-rows.test.ts`, `ib-day-sent-at.test.ts`, `repo-surface-types.ts`, `db-ib-sent.test.ts` (goes with `listSent`), `ib-fakes.ts` (`sentOrdersOfOrders` becomes `storedDayOfOrders`). Files that build `IbParts` by hand: `grep -lE "parts\.sent|sent: \[" apps/server/test/ib-*.ts`
- Docs: `docs/agentic_dev/strategies/ib/assumed.md`, `assumed-candles.md`, `states.md`, `states-plan.md`, `day-log.md`, `pending.md`, `capture.md`, `sim.md` in the same folder (`Code:` lines and the "newest sent row" sentences)

**Interfaces:**
- Consumes: `storedDaysOf`, `IbStoredDay` (Task 9), `IbDayPlanRepo.listFrom`, `.forDates`, `IbDayCancelRepo.listFrom` (Task 2), `ibJudgeTakeProfit` (Task 16).
- Produces:
  - `IbParts.sent` is replaced by `plans: IbStoredDay[]` (from the latest cycle's start, ascending, cancelled days left out) and `cancelled: ISODate[]`
  - `judgeDay(i: { date; day: Pick<IbStoredDay, 'limit' | 'orders'>; bars; stored; priceSplits; ticker; before }): DayJudged`; with no limit part `judgement` is null
  - `loadDaysExpected(run, dates, repos)` with its signature and answer unchanged; `IbDayRepos` picks `ibDayPlanRepo` and `ibDayCancelRepo` in place of `ibDayLogRepo`
  - `storedDayOfOrders(tradeDate, orders, cycleSeq = 1, fixedAt?)` in the fakes: an `IbStoredDay` split from a list

- [ ] **Step 1: Write the failing tests** in `ib-parts-readers.test.ts`: every reader on a day with two parts, one part and none, and a cancelled day. The day is `A_DAY` (2026-12-07) with `DAY_ORDERS`, close 310_000n, high 365_000n, order day `A_NEXT`; `k` is `assumedKit(f, runId)` of `ib-assumed-fixture.ts`, on the run its other tests build:

```ts
test('two parts: the whole day is assumed', async () => {
  await k.sent(A_DAY, DAY_ORDERS)
  const day = assumedOf(await k.partsAt(A_NEXT)).days[0]!
  expect(day.rows.map((r) => [r.order.kind, r.outcome])).toEqual([['main', 'filled'], ['average', 'not-filled'], ['quarter', 'not-filled'], ['take-profit', 'filled']])
  expect(day.rows[3]!.seen).toEqual({ by: 'day-high' })
})
test('only the limit part: the take-profit is still judged and assumed, no other order is', async () => {
  await insertLimitOnly(f.repos, { runId, tradeDate: A_DAY, limit: [DAY_ORDERS[3]!] })
  const day = assumedOf(await k.partsAt(A_NEXT)).days[0]!
  expect(day.rows.map((r) => [r.order.kind, r.outcome])).toEqual([['take-profit', 'filled']])
  expect(day.fills.map((x) => [x.side, x.shares, x.price])).toEqual([['sell', 75, 362_000n]])
})
test('no part: the day is no assumed day', async () => {
  expect(assumedOf(await k.partsAt(A_NEXT)).days).toEqual([])
})
test('a cancelled day is no assumed day, and its candles are not read', async () => {
  const asked: string[][] = []                                // f.repos.priceBarRepo.barsOn wrapped: pushes its dates
  await k.sent(A_DAY, DAY_ORDERS)
  await f.repos.ibDayCancelRepo.put(runId, A_DAY, { cause: 'split', splitOn: A_DAY })
  const parts = await k.partsAt(A_NEXT)
  expect([parts.plans, parts.cancelled, assumedOf(parts).days]).toEqual([[], [A_DAY], []])
  expect(asked).toEqual([[A_NEXT]])
})
test('a day the owner\'s pause cancelled reads the same way, and a fill of it is his to book', async () => {
  // k.sent(A_DAY, DAY_ORDERS); ibDayCancelRepo.put(runId, A_DAY, { cause: 'pause' })
  const parts = await k.partsAt(A_NEXT)
  expect([parts.plans, parts.cancelled, assumedOf(parts).days]).toEqual([[], [A_DAY], []])
  // then ibFill sell 75 at 362_000n on A_DAY: the shares are booked
  expect((await k.partsAt(A_NEXT)).fills.at(-1)).toMatchObject({ side: 'sell', shares: 75, filledOn: A_DAY })
})
test('the order day\'s take-profit counts early from its limit part alone', async () => {
  // limit part of A_NEXT fixed 04:30; an 08:00 candle of A_NEXT with high 362_000n; 100 shares booked
  expect(assumedOf(await k.partsAt(A_NEXT)).early).toMatchObject([{ date: A_NEXT, why: 'assumed', place: 'before-close' }])
})
test('a day whose close part cannot be read is bad-log', async () => {
  await k.sent(A_DAY, 'not json')
  expect(assumedOf(await k.partsAt(A_NEXT)).days[0]).toMatchObject({ flag: 'bad-log', rows: [], fills: [] })
})
test('a day with only the limit part and a settle by hand offers its one order', async () => {
  // insertLimitOnly, no stored close
  await settleByHand(run, A_DAY, { fills: [line('sell', 75, '36.2', 'take-profit')] }, deps)
  expect((await f.repos.ibFillRepo.listForRun(runId)).at(-1)).toMatchObject({ orderKind: 'take-profit', shares: 75 })  // `line` as in http-ib-settle-by-hand.test.ts
})
test('the not-counted-yet day needs a part; a limit part is enough', async () => {
  // the kit's run with the close of A_DAY left out of seedCloses
  expect(assumedOf(await k.partsAt(A_NEXT)).notCountedYet).toBeNull()
  await insertLimitOnly(f.repos, { runId, tradeDate: A_DAY, limit: [DAY_ORDERS[3]!] })
  expect(assumedOf(await k.partsAt(A_NEXT)).notCountedYet).toBe(A_DAY)
})
test('the told take-profit is withdrawn and told from the parts', async () => {
  // a stored candle of IB_TODAY with high 115_000n in each: fixedDay(); holdingDay() with insertLimitOnly; fixedDay() with a cancel mark
  for (const [deps, told] of [[both.deps, 1], [limitOnly.deps, 1], [cancelled.deps, 0]] as const) expect(await notifyIbTakeProfit(deps)).toBe(told)
})
test('touchesUnsettled looks at the parts', async () => {
  expect(await touchesUnsettled(run, deps, plans, new Set([A_DAY]))).toBe(false)
  await insertLimitOnly(f.repos, { runId, tradeDate: A_DAY, limit: [DAY_ORDERS[3]!] })
  expect(await touchesUnsettled(run, deps, plans, new Set([A_DAY]))).toBe(true)
})
```

  In `ib-pending-days.test.ts`, with `const expected = async (d: ISODate) => (await loadDaysExpected(run, [d], f.repos)).get(d)!`:

```ts
test('two parts: a take-profit fill and a buy fill are both expected', async () => {
  await k.sent(A_DAY, DAY_ORDERS)
  expect((await expected(A_DAY)).rows!.map((r) => r.order.kind)).toEqual(['main', 'average', 'quarter', 'take-profit'])
})
test('only the limit part: the take-profit is expected, a buy is not', async () => {
  await insertLimitOnly(f.repos, { runId, tradeDate: A_DAY, limit: [DAY_ORDERS[3]!] })
  expect((await expected(A_DAY)).rows!.map((r) => r.order.kind)).toEqual(['take-profit'])
})
test('no part: nothing is expected', async () => {
  expect(await expected(A_DAY)).toMatchObject({ rows: null, checked: true })
})
test('a cancelled day expects nothing', async () => {
  await k.sent(A_DAY, DAY_ORDERS)
  await f.repos.ibDayCancelRepo.put(runId, A_DAY, { cause: 'split', splitOn: A_DAY })
  expect(await expected(A_DAY)).toMatchObject({ rows: null, checked: true })
})
test('an unreadable part: nothing is expected and nothing throws', async () => {
  await k.sent(A_DAY, 'not json')
  expect(await expected(A_DAY)).toMatchObject({ rows: null, checked: true })
})
test('a day of an earlier cycle is read as well', async () => {
  // cycle 2 inserted with startDate A_NEXT; the parts of A_DAY carry cycleSeq 1
  expect((await expected(A_DAY)).rows).toHaveLength(4)
})
```

- [ ] **Step 2: Run.** Expected: FAIL to compile, then FAIL.
- [ ] **Step 3: Implement.** `loadIbParts` reads `ibDayPlanRepo.listFrom` and `ibDayCancelRepo.listFrom` from the latest cycle's start. `barDays` come from `plans`. `sentAgainst(parts, plan)` keeps its three answers: `none` with no part for the plan's day (or a cancelled one), `same` when `dayAgainst` is empty and the cycle is the same, else `differs`. The assumption's `cycleSeq` test reads the day's. `simDay` builds its day with the same splitter and moment (`storedDayOf` in `day-plan.ts`: `storedDayOf(tradeDate, cycleSeq, orders, fixedAt, price): IbStoredDay`); its results do not change. `sentTime` reads `fixedAt` from the parts. `loadDaysExpected` reads `forDates` in place of `sentForDates`, and the marks from the earliest date on. In the two scripts `listSent` becomes `storedDaysOf(await repos.ibDayPlanRepo.listFrom(…))`.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, `grep -rnE "listSent|sentForDates|sentOrdersOf|IbSentOrders|parts\.sent" apps/server/src scripts`. Expected: tests pass; grep prints nothing.
- [ ] **Step 5: Docs and commit.** `git add -A && git commit -m "refactor: the assumption and its readers and a screenshot's day take their orders from the stored plan"`

---

### Task 18: The run page, /orders, /status

**Files:**
- Modify: `apps/server/src/domain/ib/view.ts`, `apps/server/src/domain/ib/view-types.ts`, `apps/server/src/domain/ib/runs.ts` (`loadIbDetail`), `apps/server/src/wire/ib-status.ts`, `apps/server/src/domain/ib/day-plan.ts` (`fixedDayOf`), `packages/telegram/src/i18n-ib-day.ts`, `apps/web/src/api.ib.types.ts`, `apps/web/src/testing/ib.ts`
- Test: `apps/server/test/wire-ib-status.test.ts`, `wire-ib-status-open.test.ts`, `wire-ib-status-orders.test.ts`, `http-ib-runs-read.test.ts`, `dashboard-ib.test.ts`; create `apps/server/test/ib-view-fixed-day.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/api.md`, `docs/agentic_dev/strategies/ib/telegram.md` (`/orders`, `/status`)

**Interfaces:**
- Consumes: `IbParts.plans` (Task 17), `IbDayPlanRepo.full`, `IbDayCancelRepo.get` (Task 2), `differsFrom` (Task 9).
- Produces, on the wire of `GET /api/ib/runs/:id` (PR 3 builds on these names):

```ts
export interface IbFixedPart {
  part: 'limit' | 'close'; orders: IbOrder[] | null        // null: cannot be read
  price: IbPlanPrice | null                                // { price, source, at, candle }
  fixedAt: number                                          // epoch seconds
}
/** What is fixed for the plan's day; null when no part is and the day has no cancel mark. */
export interface IbFixedDay { date: ISODate; parts: IbFixedPart[]; differs: ('limit' | 'close')[]; cancelled: IbCancelBy | null }
```

  `IbRunDetail` gains `fixed: IbFixedDay | null`; `sent` and `undelivered` stay. `fixedDayOf(rows: readonly IbDayPartRow[], cancel: IbDayCancelRow | null, day: ISODate, against: { plan: Pick<IbPlanView, 'blocked' | 'orders'>; cycleSeq: number } | null): IbFixedDay | null`. `differs` is `differsFrom` of Task 9, the same function the notice uses, and empty for a cancelled day or with `against` null. A paused run hands null. `sent` follows `differs`.

- [ ] **Step 1: Write the failing tests.**

```ts
test('the detail carries both parts as fixed, although the books moved', async () => {
  const { f, run, runId, view } = await fixedDay()
  await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
  const d = await loadIbDetail(run, view)
  expect(d.fixed!.parts[0]!.orders).toMatchObject([{ kind: 'take-profit', price: 115_000n, shares: 8 }])
  expect(d.fixed!.differs).toEqual(['limit', 'close'])
  expect(d.plan.orders.at(-1)).toMatchObject({ price: 111_200n, shares: 12 })
})
test('a day with only the limit part shows that part', async () => {
  // holdingDay(); insertLimitOnly with the take-profit 115_000n x 8
  expect((await loadIbDetail(run, view)).fixed!.parts.map((p) => p.part)).toEqual(['limit'])
})
test('no part: fixed is null and sent is none', async () => {
  const { run, view } = await holdingDay()
  expect(await loadIbDetail(run, view)).toMatchObject({ fixed: null, sent: 'none' })
})
test('a cancelled day: fixed.cancelled names the cause, sent is none', async () => {
  // fixedDay(); ibDayCancelRepo.put(runId, IB_TODAY, { cause: 'split', splitOn: IB_TODAY })
  expect(await loadIbDetail(run, view)).toMatchObject({ fixed: { cancelled: { cause: 'split', splitOn: IB_TODAY }, differs: [] }, sent: 'none', plan: { blocked: 'cancelled' } })
  // and after the owner's pause and his resume the same day: cancelled { cause: 'pause' }, blocked 'cancelled'
})
test('/orders shows the union of the parts of the order day, else of today', async () => {
  // blocks = await ibOrdersBlocks(…): fixedDay(): 8 order lines; holdingDay() with insertLimitOnly: 1; fixedDay() at('16:05'), nothing for 2026-12-09: today's 8
  expect(blocks[0]!.split('\n').slice(2)).toHaveLength(8)
})
test('/orders of a cancelled day shows no orders but the line that they were cancelled', async () => {
  expect(blocks[0]).toContain(t('ib-orders-cancelled-split', 'en', { date: IB_TODAY }))
  expect(blocks[0]).not.toContain('11.50')
})
test('/status reads T and the mode from today\'s stored part', async () => {
  expect((await ibStatusBlocks(f.repos, 'en', IB_TODAY, IB_TODAY))[0]).toContain('1.000')   // T of the holding day
  f.ib.plans.forEach((p) => { p.stateJson = '{' })
  expect(await ibStatusBlocks(f.repos, 'en', IB_TODAY, IB_TODAY)).toHaveLength(1)
})
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `/orders`: parts of the order day, else of today; an unreadable day adds nothing. New keys `ib-orders-cancelled-split`, en `The orders of {date} are void after a stock split: cancel them at your broker.`, and `ib-orders-cancelled-pause`, en `The orders of {date} are void because you paused the run: cancel them at your broker.` `/status` parses the newest part's `stateJson` inside a guard.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`. Expected: PASS (web fixtures get `fixed: null` in `apps/web/src/testing/ib.ts`, and the DTO `fixed` in `apps/web/src/api.ib.types.ts` with prices as decimal strings).
- [ ] **Step 5: Docs and commit.** `git add -A && git commit -m "feat: the run page's wire, /orders and /status read the stored day plan"`

---

### Task 19: The passes ask per part

**Files:**
- Modify: `apps/server/src/pipeline/ib-day-run.ts`, `apps/server/src/pipeline/ib-day-skip.ts` (`servedToday`, `skippedDay`, `unsentAtFinal`), `apps/server/src/pipeline/ib-day.ts` (`sentToday`, `closedTell`), `apps/server/src/wire/ib-waiting-send.ts` (`waitingRuns`), `apps/server/src/wire/ib-after-split.ts` (`releaseExplainedHolds`), `apps/server/src/domain/ib/delivery.ts`, `apps/server/src/domain/ib/fix-day.ts` (`liftDayHold`)
- Test: create `apps/server/test/ib-day-per-part.test.ts`; `apps/server/test/ib-day-final.test.ts`, `ib-day-skip-asked.test.ts`, `ib-day-market-closed.test.ts`, `ib-waiting-send.test.ts`, `ib-day-delivery-cases.ts`
- Docs: `docs/agentic_dev/strategies/ib/morning.md`, `docs/agentic_dev/strategies/ib/states-plan.md`

**Interfaces:**
- Consumes: `dayStateOf`, `IbDayState`, `cancelToldOf`, `cancelAgain` (Task 12), `insertLimitOnly` (Task 7).
- Produces: `dayDelivery` reads the newest `morning` or `resend` row, and only when a part is fixed.

The question each one asks, for `today`:

| Reader | Question |
| --- | --- |
| `servedToday` (active) | cancelled and `cancelToldOf`, or the close part is fixed and `dayDelivery(...).retry` is false; else the `no-funds` skip as now |
| `servedToday` (paused) | cancelled: `cancelToldOf`; else a `paused` row or the close part |
| `planRun` | cancelled: `cancelAgain`; close part fixed: `sendAgain`; else plan |
| `skippedDay`, `unsentAtFinal`, `waitingRuns`, `releaseExplainedHolds` | the close part is not fixed and the day is not cancelled |
| `closedTell` | orders are out when the limit part is fixed |
| `liftDayHold` (in `fixDayLocked`) | the close part is fixed by this write |

- [ ] **Step 1: Write the failing tests**, each on two parts, one part (`insertLimitOnly`), none and a cancelled day. The four days, at the head of the file: `both = fixedDay`; `none = holdingDay`; `limitOnly`: `holdingDay()` and `insertLimitOnly` with the take-profit 115_000n x 8; `cancelled`: `fixedDay()` with a cancel mark and its row told.

```ts
test('servedToday: both parts yes, only the limit part no, none no, cancelled yes', async () => {
  for (const [make, want] of [[both, true], [limitOnly, false], [none, false], [cancelled, true]] as const) {
    const { f, run } = await make()
    expect(await servedToday(f.repos, run, IB_TODAY)).toBe(want)
  }
})
test('waitingRuns keeps a skipped run whose limit part alone is fixed, not a cancelled one', async () => {
  // export waitingRuns for the test; const a = await limitOnly(), b = await cancelled(); a `skipped` row of today in both
  expect((await waitingRuns(a.after, 'TQQQ', IB_TODAY, 'x')).map((r) => r.id)).toEqual([a.runId])
  expect(await waitingRuns(b.after, 'TQQQ', IB_TODAY, 'x')).toEqual([])
})
test('the closed answer says "some" when one run has its limit part', async () => {
  // limitOnly() with crossCheck answering { agree: false, remoteOpen: false }; a second run of addIbRun with nothing fixed
  expect(await runIbMorning(deps, { kind: 'early' })).toBe('market-closed')
  expect(sent[0]).toContain('Orders went out earlier today for some Infinite Buying runs')
})
test('a day with only the limit part keeps its day hold', async () => {
  // a `no-data` hold of today, insertLimitOnly, one pass
  expect((await f.repos.ibHoldRepo.listForRun(runId)).map((h) => h.reason)).toEqual(['no-data'])
})
test('the final message goes to a run with no close part', async () => {
  await unsentAtFinal(deps, [run], IB_TODAY)                 // limit part alone, day hold of today
  expect(sent).toHaveLength(1)
})
```

  In this PR `fixDayLocked` answers `already` for a day with only a limit part; PR 2 fixes the second part there.

- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement** the table through `dayStateOf`; no pass reads `SENT_KINDS` rows any more, except `dayDelivery`.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, `grep -rn "SENT_KINDS" apps/server/src`. Expected: tests pass; grep prints `sent-orders.ts`, `delivery.ts`, `cycle-days.ts` and the repositories only.
- [ ] **Step 5: Docs and commit.** `git add -A && git commit -m "refactor: the morning passes ask which part of the day is fixed"`

---

### Task 20: The cycle view, the day detail, the log check

**Files:**
- Modify: `apps/server/src/domain/ib/cycle-days.ts`, `apps/server/src/domain/ib/cycle-day-detail.ts`, `apps/server/src/http/routes/ib-cycles.ts`, `apps/server/src/domain/ib/log-check.ts`, `apps/server/src/domain/ib/log-light.ts`, `apps/server/src/domain/ib/day-log.ts`
- Modify (web): `apps/web/src/api.ib.cycles.types.ts`, `apps/web/src/components/ib/ibCycleText.ts`
- Test: `apps/server/test/ib-cycle-days.test.ts`, `ib-cycle-days-seq.test.ts`, `ib-cycle-day-detail.test.ts`, `http-ib-cycles.test.ts`, `http-ib-cycles-open.test.ts`, `ib-log-check.test.ts`, `ib-log-check-ref.test.ts`, `http-ib-log-engine.test.ts`; `apps/web/src/components/ib/ibCycleText.test.ts`, `IbRunCyclesPanel.test.tsx`
- Docs: `docs/agentic_dev/strategies/ib/cycle-view.md`, `docs/agentic_dev/strategies/ib/day-log.md`

**Interfaces:**
- Consumes: `IbDayPlanRepo.listFrom`, `IbDayCancelRepo.listFrom` (Task 2), `storedDaysOf` (Task 9).
- Produces:
  - `cycleDays(parts, lights, stored: { plans: readonly IbStoredDay[]; cancelled: readonly ISODate[] }, cycle)`; the route reads both from the shown cycle's start (`parts.plans` and `parts.cancelled` only start at the latest cycle, and `storedDaysOf` leaves cancelled days out)
  - `IbRunDay.sent` becomes `{ part: 'limit' | 'close'; at: number; price: bigint | null; source: IbPlanPriceSource | null }[]` from the parts; `refPrice` and `refSource` are the close part's, else the limit part's, else the head row's. `IbRunDay` gains `cancelled: boolean` (either cause)
  - `IbRunDayDetail` gains `fixed: IbFixedDay | null` (Task 18), with `differs: []`
  - `headOf(rows)`: the newest `morning` or `resend` row, else the newest row that is not `changed` or `cancelled`, else the newest row
  - `checkLog` compares the orders of the part or parts the row carried (`row.parts`; null and `both`: all)

- [ ] **Step 1: Write the failing tests.**

```ts
test('a day with two parts lists both moments; a resent message adds none', async () => {
  // fixedDay(); day: the row of IB_TODAY from cycleDays
  expect(day.sent).toEqual([{ part: 'limit', at: AT, price: 101_000n, source: 'premarket' }, { part: 'close', at: AT, price: 101_000n, source: 'premarket' }])   // with and without a `resend` row
})
test('a day with only the limit part, and one with none', async () => {
  // limitDay: holdingDay() with insertLimitOnly; skippedDayRow: holdingDay({ premarket: null }) after the early pass
  expect(limitDay.sent.map((x) => x.part)).toEqual(['limit'])
  expect(skippedDayRow).toMatchObject({ sent: [], headKind: 'skipped', cancelled: false })
})
test('the order day with a part has its orders out; a cancelled one has not', async () => {
  expect(day.filled.orderDay).toBe(true)
  expect(cancelledDay).toMatchObject({ cancelled: true, filled: { orderDay: false } })
})
test('a notice after the orders does not become the day\'s head', async () => {
  expect(headOf([{ id: 1, kind: 'morning' }, { id: 2, kind: 'changed' }])!.id).toBe(1)
  expect(headOf([{ id: 1, kind: 'skipped' }, { id: 2, kind: 'cancelled' }])!.id).toBe(1)
})
test('an ended cycle\'s days read their parts and their cancel marks', async () => {
  // the run of http-ib-cycles.test.ts whose cycle 1 ended on IB_PREV (cycle 2 is the latest): insertSentDay on two days of cycle 1, a mark on the second
  // days: GET /api/ib/runs/:id/cycles/1/days
  expect(days[0]).toMatchObject({ cancelled: false, sent: [{ part: 'limit' }, { part: 'close' }] })
  expect(days[1]).toMatchObject({ cancelled: true })
})
test('a day whose notice came from the next cycle\'s plan is in one cycle only', async () => {
  // fixedDay(); ibFill sell 10 at 115_000n on IB_PREV; noticeBooksChanged: the parts and the `changed` row are of cycle 1, cycle 2 is open
  expect([daysOf1.map((d) => d.date).includes(IB_TODAY), daysOf2.map((d) => d.date).includes(IB_TODAY)]).toEqual([true, false])
})
test('the check of a row that carried one part compares that part', async () => {
  // holdingDay(); insertLimitOnly with the take-profit 115_000n x 8; patchIbSettings ladderMaxRows 2; row: the log row, parts: loadIbParts
  expect(checkLog(row, parts)).toMatchObject({ same: true, ordersChanged: false })
})
test('changed and cancelled rows are not checkable', async () => {
  expect([res.status, await res.json()]).toEqual([409, { error: 'ib-log-not-checkable' }])   // one request per kind
})
test('a row on a regular-session price replays on it', async () => {
  // holdingDay({ premarket: null }) at('10:12'), fetchPriceOfToday answering { price: 99_000n, at: 10:12, session: 'regular' }, one pass
  expect(checkLog(row, parts)).toMatchObject({ same: true, now: { ref: { price: 99_000n, source: 'regular' } } })
})
```

  Web `ibCycleText.test.ts`: two parts at one moment show the time once (`04:30`); at two moments both (`04:31 · 10:03`); a cancelled day adds the word of key `ib.cycles.sent.cancelled`, "cancelled".

- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement.** `ib.cycles.sent.resend` goes from both web catalogs; `ib.cycles.detail.sentReplaced` stays only for old days with two different sends: the detail shows it when the date has two sent rows with different orders.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Docs and commit.** `git add -A && git commit -m "refactor: the cycle view and the log check read a day's stored parts"`

---

### Task 21: "The market is open"

**Files:**
- Create: `apps/server/src/wire/ib-market-open.ts`, `apps/server/src/domain/ib/closed-answer.ts`
- Modify: `apps/server/src/pipeline/ib-market-closed.ts`, `apps/server/src/pipeline/ib-day.ts`, `apps/server/src/domain/ib/runs.ts` (`IbViewDeps` also picks `ibDayNoticeRepo`; `loadIbDetail`), `apps/server/src/domain/ib/view-types.ts` (`IbRunDetail`), `apps/server/src/wire/ib-actions.ts`, `apps/server/src/wire/ib-waiting-send.ts`, `apps/server/src/http/app.ts` (`HttpDeps.openMarket`), `apps/server/src/http/routes/ib.ts` (the route, and the detail's field), `apps/server/src/main.ts`, `packages/telegram/src/bot.ts` (keyboard), `packages/telegram/src/i18n-digest.ts`, `packages/telegram/src/i18n-ib-day.ts`
- Test: create `apps/server/test/ib-market-open.test.ts`, `apps/server/test/http-ib-market-open.test.ts`; `apps/server/test/ib-day-market-closed.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/morning.md`, `api-more.md`, `telegram-buttons.md` in the same folder; `AGENTS.md` ("Calendar data maintenance": one clause)

**Interfaces:**
- Consumes: `IbDayNoticeRepo` kind `market-open` (Task 2), `dayStateOf` (Task 12).
- Produces:
  - `closedAnswer(repos: object): ISODate | null` and `noteClosedAnswer(repos: object, day: ISODate | null): void` in `domain/ib/closed-answer.ts` (domain code reads it, so it is not in the pipeline's `ib-morning-state.ts`): the day the outside calendar called closed, in memory
  - `runIbMorning(deps, opts: { kind: IbPassKind; only?: number })`
  - `openMarket(deps: DayDeps, runId: number): Promise<IbOpenAnswer>` with `type IbOpenAnswer = 'sent' | 'no-orders' | 'not-needed' | 'not-found'`; `HttpDeps.openMarket?: (runId: number) => Promise<IbOpenAnswer>`
  - `POST /api/ib/runs/:id/market-open`: 200 `{ outcome: 'sent' | 'no-orders' | 'not-needed' }`, 404 `not found`
  - Telegram callback `ib:mo:<runId>:<YYYY-MM-DD>`; keyboard `buildIbMarketOpenKeyboard(rows: { runId: number; label: string }[], date: ISODate)`
  - `IbRunDetail` gains `marketClosed: boolean`: today is `closedAnswer`, the run is active, has no mark and no close part

Behaviour: on a closed answer a pass serves only the active runs with the mark of today, through the usual steps; with none it answers `market-closed` as now. `openMarket` refuses a day that is not a trading day of the app's calendar or that has passed its close (`not-needed`), puts the mark, runs one pass for the run alone, kind `retry` from 07:00 and `early` before, never `final`, and answers `sent` when its close part is fixed afterwards. The pass's own skip message tells why when it is not. A press works until the day's close, after the last automatic pass too. `sendWaitingOrders` sends nothing to an unmarked run while today is `closedAnswer`: this holds a settle or a split answer from starting a day that no step may run.

- [ ] **Step 1: Write the failing tests.**

```ts
test('a closed answer: nothing is written and the message has one button per waiting run', async () => {
  // `closedDay()` at the head of the file: holdingDay({ crossCheck: async () => ({ agree: false, remoteOpen: false }) }); here with two more runs of addIbRun, one paused
  expect(await runIbMorning(deps, { kind: 'early' })).toBe('market-closed')
  expect([f.ib.plans, f.ib.logs]).toEqual([[], []])
  expect(JSON.stringify(sentExtras[0])).toContain(`ib:mo:${runId}:${IB_TODAY}`)
})
test('pressing it sends that run\'s orders and leaves the other alone', async () => {
  expect(await openMarket(deps, runId)).toBe('sent')
  expect(new Set(f.ib.plans.map((p) => p.runId))).toEqual(new Set([runId]))
})
test('the next pass serves the marked run although the answer is still closed', async () => {
  // closedDay(); ibDayNoticeRepo.put(runId, IB_TODAY, 'market-open')
  expect(await runIbMorning(deps, { kind: 'retry' })).toMatchObject({ sent: 1 })
})
test('a blocked run answers no-orders and is told why', async () => {
  // closedDay with premarket: null
  expect(await openMarket(deps, runId)).toBe('no-orders')
  expect(sent.at(-1)).toContain('there is no price of today')
})
test('a press for another day, or after the close, does nothing', async () => {
  // the clock at 16:05; and a callback dated 2026-12-07
  expect(await openMarket(deps, runId)).toBe('not-needed')
  expect(f.ib.plans).toEqual([])
})
test('a press at 15:10 still works, and never sends the final message', async () => {
  // closedDay() at('15:10'), once as it is and once with premarket: null
  expect(await openMarket(deps, runId)).toBe('sent')
  expect(await openMarket(blocked.deps, blocked.runId)).toBe('no-orders')
  expect(blocked.sent).toHaveLength(1)                         // the skip message alone, no `ib-unsent-final`
})
test('an unmarked run gets no first orders from a settle on such a day', async () => {
  // holdingDay({ premarket: null }), the early pass (a `skipped` row), a price stored, noteClosedAnswer(f.repos, IB_TODAY)
  expect(await afterWrite(run, after, 'a settle')).toBeNull()
})
test('the detail says marketClosed until the mark is there', async () => {
  // closedDay() after one early pass
  expect((await loadIbDetail(run, view)).marketClosed).toBe(true)
  await f.repos.ibDayNoticeRepo.put(runId, IB_TODAY, 'market-open')
  expect((await loadIbDetail(run, view)).marketClosed).toBe(false)
})
test('an open answer later in the day clears it', async () => {
  noteClosedAnswer(f.repos, IB_TODAY)
  await runIbMorning(deps, { kind: 'retry' })               // crossCheck now answers { agree: true, remoteOpen: true }
  expect(closedAnswer(f.repos)).toBeNull()
})
```

- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement.** In `ib-market-closed` and `ib-market-closed-some` replace the sentence about "Resend to Telegram" with `If the market is open, press "The market is open" for each run below, or on its page.` Button label key `ib-btn-market-open`: `The market is open: {name}`. Reply keys `ib-market-open-sent`, `ib-market-open-none`, `ib-market-open-over`.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Docs and commit.** `git add -A && git commit -m "feat: \"the market is open\" runs a day the outside calendar calls closed"`

---

### Task 22: The web's words

**Files:**
- Modify: `apps/web/src/components/ib/IbOrdersPanel.tsx`, `apps/web/src/components/ib/ibText.ts` (`fixedOrders`), `apps/web/src/api.ib.ts`, `apps/web/src/api.ib.types.ts`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Test: `apps/web/src/components/ib/IbOrdersPanel.test.tsx`, `IbOrdersPanelActions.test.tsx`, `IbOrdersPanelNotes.test.tsx`, `ibText.test.ts` in the same folder, `apps/web/src/api.ib.test.ts`, `apps/web/src/testing/ibOrdersPanel.ts`
- Docs: `docs/agentic_dev/strategies/ib/web.md`

**Interfaces:**
- Consumes: `detail.fixed` (Task 18), `detail.marketClosed`, `POST …/market-open` (Task 21). The words of blocked `no-price` (Task 5), of blocked `cancelled` (Task 12), of the source `regular` (Task 3) and of the two new log kinds (Task 9) are there already.
- Produces: `ibApi.openMarket(id: number): Promise<{ outcome: 'sent' | 'no-orders' | 'not-needed' }>`; `fixedOrders(detail): IbOrderDto[] | null` in `ibText.ts` (close, then limit; null when nothing is fixed or a part cannot be read). PR 3 replaces the panel; its test ids `ibBlocked`, `ibOrdersDiffer`, `ibOrdersUndelivered`, `ibOrdersNotSent`, `ibResendNote` stay until then.

What the panel shows: with a fixed day its orders come from `fixed`, not from `plan.orders`, whether or not the plan is blocked. With a cancelled day (`fixed.cancelled`), whether the run is active or paused: the line of its cause and no table. "Resend to Telegram" shows whenever a part is fixed and the day is not cancelled, else not at all. "The market is open" shows with `marketClosed`. The star price line and the explanation stay for a plan blocked `no-price`.

| Key | English |
| --- | --- |
| `ib.cancelled.split` | A stock split changed the books after the orders went out: cancel them at your broker. The next orders come on the next trading morning. |
| `ib.cancelled.pause` | You paused the run after the orders went out: cancel them at your broker. Nothing more is sent for this day, even if you resume the run today. |
| `ib.ordersDiffer` | The books changed after these orders were sent. They stay as sent; changes apply from the next trading morning. |
| `ib.ordersUndelivered` | The orders message for this day did not reach Telegram; press "Resend to Telegram". |
| `ib.ordersNotSent` | These orders were not sent. |
| `ib.ordersUnreadable` | The stored orders of this day cannot be read. |
| `ib.marketClosed` | The outside calendar says the market is closed today, so no orders were sent. |
| `ib.marketOpen` | The market is open |
| `ib.marketOpen.sent`, `.noOrders`, `.notNeeded` | The orders were sent. / No orders could be sent; the message on Telegram says why. / Nothing to do: the day is over or its orders are out. |
| `ib.logKind.resend` | Repeated |

`ib.ordersSentBefore`, `ib.provisional` and any `ib.fetchRef*` key left are removed.

- [ ] **Step 1: Write the failing tests:** `a fixed day shows the sent orders although the plan has others`; `a day whose cycle looks finished still shows the sent orders`; `a cancelled day shows its cause, no table and no Resend` (once per cause; for `pause` once paused and once resumed); `blocked no-price shows the star price and no Resend`; `"The market is open" posts and re-reads the run`; `a day with one unreadable part says so`. Assert by test id and the English text above.
- [ ] **Step 2: Run** `bun test apps/web`. Expected: FAIL. **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, and `bun run --cwd apps/web build`. Expected: PASS; the build ends without an error.
- [ ] **Step 5: Docs and commit.** `git add -A && git commit -m "feat: the run page shows the orders as sent and says what applies tomorrow"`

---

### Task 23: The e2e stories, first group: mornings, assumed days, screenshots

**Files:**
- Modify: `scripts/e2e-ib-kit.ts` (260 lines), `scripts/e2e-ib.ts`, `scripts/e2e-ib-end.ts`, `scripts/e2e-ib-splits.ts`, `scripts/e2e-ib-assumed.ts`, `scripts/e2e-ib-assumed-kit.ts` (`sentOf`), `scripts/e2e-ib-assumed-closes.ts`, `scripts/e2e-ib-assumed-days.ts`, `scripts/e2e-ib-assumed-end.ts`, `scripts/e2e-ib-capture.ts`, `scripts/e2e-ib-capture-kit.ts` (it reads the newest `SENT_KINDS` row), `scripts/e2e-ib-capture-more.ts`, `scripts/e2e-ib-capture-total.ts`
- Docs: `docs/agentic_dev/testing/e2e-ib.md`, `docs/agentic_dev/testing/e2e-ib-mornings.md`

**Interfaces:**
- Consumes: everything above. `sentOf(k, day)` answers the union of the day's parts (`k.repos.ibDayPlanRepo.full`); `logOf` stays by log kind.

The smoke stops at the first check that fails, so Tasks 23 to 25 follow the order in which the stories run (`scripts/e2e-ib-stories.ts`), and each ends where the next group begins.

What each asserts now, in all three groups: where a story waited for a second orders message (`resend` rows, `resent: true`, the replace line), it asserts one notice, `orders: 'differ'`, unchanged parts, and the next morning's orders on the new books. Where it asserted a provisional plan or `POST /reference`, it asserts blocked `no-price`, then the orders of the pass that finds a price. The amended split asserts the cancel message, the mark and no orders until the next morning. A story that pauses a run by hand after its orders asserts the cancel message, the mark and no orders that day after the resume (`scripts/e2e-ib.ts`, `scripts/e2e-ib-end.ts`, `scripts/e2e-ib-delivery.ts`, `scripts/e2e-ib-closed.ts` among them). The compile-only edits of Tasks 3, 5, 12 and 17 (a removed key's words as a string) go with the assertion they stood in.

- [ ] **Step 1: Run** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. Expected: `E2E FAILED` in `checkIb`; the stories before it are ok.
- [ ] **Step 2: Repair** `checkIb`, then `checkIbAssumed`, then `checkIbCapture`, running the smoke after each.
- [ ] **Step 3: Run** the smoke. Expected: ok through the last check of `checkIbCapture`; the first failure, if any, is in `checkIbSplitCalendar` or later. Then `bun test`, `bun run typecheck`: PASS.
- [ ] **Step 4: Docs and commit.** `git add -A && git commit -m "test: the first IB stories follow a day whose orders are final"`

---

### Task 24: The e2e stories, second group: the split calendar, candles, reverse, price

**Files:**
- Modify: `scripts/e2e-split-calendar-ib.ts`, `scripts/e2e-split-calendar-ibsz.ts`, `scripts/e2e-ib-candles.ts`, `scripts/e2e-ib-candles-kit.ts`, `scripts/e2e-ib-candles-more.ts`, `scripts/e2e-ib-candles-end.ts`, `scripts/e2e-ib-candles-pending.ts`, `scripts/e2e-ib-reverse.ts`, `scripts/e2e-ib-reverse-more.ts`, `scripts/e2e-ib-price.ts`
- Docs: `docs/agentic_dev/testing/e2e-calendar-and-sim.md`, `docs/agentic_dev/testing/e2e-candles.md`, `docs/agentic_dev/testing/e2e-ib-more.md`

**Interfaces:**
- Consumes: `sentOf` and the rules of Task 23.

- [ ] **Step 1: Run** the smoke. Expected: `E2E FAILED` in `checkIbSplitCalendar`.
- [ ] **Step 2: Repair** `checkIbSplitCalendar`, `checkIbCandles`, `checkIbReverse`, `checkIbPrice`, running the smoke after each. The candle story that replaced a provisional plan becomes: a morning with no price (told, held), a stored candle that has ended, the next pass sends.
- [ ] **Step 3: Run** the smoke. Expected: ok through the last check of `checkIbPrice`. `bun test`, `bun run typecheck`: PASS.
- [ ] **Step 4: Docs and commit.** `git add -A && git commit -m "test: the IB candle, calendar and reverse stories follow the stored day plan"`

---

### Task 25: The e2e stories, third group: fills, split mornings, delivery, and the final day

**Files:**
- Create: `scripts/e2e-ib-final-day.ts`
- Modify: `scripts/e2e-ib-stories.ts`, `scripts/e2e-ib-fills.ts`, `scripts/e2e-ib-fills-msg.ts`, `scripts/e2e-ib-fills-rows.ts`, `scripts/e2e-ib-fills-end.ts`, `scripts/e2e-ib-split-morning.ts`, `scripts/e2e-ib-split-amend.ts`, `scripts/e2e-ib-delivery.ts`, `scripts/e2e-ib-oneshot.ts`, `scripts/e2e-ib-closed.ts`, `scripts/e2e-ib-safe-candles-end.ts`, `scripts/e2e-ib-safe-candles-msg.ts`, `scripts/e2e-confirm-checked-ib.ts`, `scripts/e2e-price-bars-holds.ts` where they read `resent` or a `resend` row
- Docs: `docs/agentic_dev/testing/e2e-ib-more.md`, `e2e-ib-last.md`, `e2e-confirm-checked.md`, `e2e-order.md` in the same folder

**Interfaces:**
- Consumes: `sentOf` and the rules of Task 23.

- [ ] **Step 1: Write the new story** `e2e-ib-final-day.ts`, registered last in `e2e-ib-stories.ts`: 04:30 orders (two parts in the database, one message); a fill typed for yesterday (one notice, the same parts, `sent: 'differs'`); "Resend" (the first message's text again); a restart of the backfill (0 written); the next morning's orders on the new books; a split recorded that day (cancel message, mark, `/orders` says cancelled, "Resend" 409); the morning after it, orders again; that day the owner pauses at 11:00 (cancel message for the pause, mark) and resumes at 11:30 (no orders, blocked `cancelled`); the next morning, orders.
- [ ] **Step 2: Run** the smoke. Expected: `E2E FAILED` in `checkIbFills`.
- [ ] **Step 3: Repair** the stories from `checkIbFills` to the end of the smoke, in their order, running it after each.
- [ ] **Step 4: Run** the smoke. Expected: every story ok, the scratch database dropped. `bun test`, `bun run typecheck`: PASS.
- [ ] **Step 5: Docs and commit.** `git add -A && git commit -m "test: the whole smoke follows a day whose orders are final, with a story of its own"`

---

### Task 26: The demo seed and the measuring scripts

**Files:**
- Modify: `scripts/demo-seed-kit.ts`, `scripts/demo-seed-runs.ts`, `scripts/demo-seed-capture.ts`, `scripts/demo-seed-verify.ts`, `scripts/measure-ib-routes-seed.ts`, `scripts/measure-ib-routes.ts`
- Docs: `docs/agentic_dev/testing/tools.md`

**Interfaces:**
- Consumes: `partsOfPlan` (Task 6), `IbDayPlanRepo.fix` (Task 2).

- [ ] **Step 1: The seeds.** `demo-seed*.ts` go through the real pass, so they need a price for the seeded moment; the verify step checks two parts for the seeded day. `measure-ib-routes*.ts` write parts with `partsOfPlan` beside each log row.
- [ ] **Step 2: Run** `bun scripts/demo-seed.ts st_demo_check --at 2026-12-08T10:00:00Z` with the test server's URL as `docs/agentic_dev/testing/tools.md` says. Expected: its verify lines ok, two parts for the seeded day. Then `measure-ib-routes.ts` as the same file says: every measured route answers 200. `bun test`, `bun run typecheck`: PASS.
- [ ] **Step 3: Docs and commit.** `git add -A && git commit -m "test: the demo seed and the measuring scripts write stored day plans"`

---

### Task 27: The remaining docs

**Files:**
- Modify: `AGENTS.md` (overview sentence), `docs/agentic_dev/strategies/ib/README.md`, `docs/agentic_dev/strategies/ib/history.md` (22,153 bytes: check the cap), `docs/agentic_dev/strategies/ib/day-plan.md`, `docs/agentic_dev/shared/jobs.md`, `docs/agentic_dev/README.md` if it names a removed topic, `README.md` where it describes provisional orders or replacements (`grep -nE "provisional|replace" README.md`)
- Create: `docs/superpowers/followups/2026-12-31-ib-two-step-day-followups.md`
- Test: `scripts/agentic-docs.test.ts` (runs in `bun test`)

- [ ] **Step 1: Sweep.** `grep -rnEi "provisional|sent again|replaces the|newest sent row|start-up check" docs/agentic_dev README.md AGENTS.md`. Every hit that describes the old behaviour is corrected or moved into a `## Removed or legacy` line. The simulator's provisional reference and old log rows stay as they are.
- [ ] **Step 2: `AGENTS.md` overview.** Replace the clause "sends the day's orders on Telegram at 04:30 New York" with "fixes the day's orders once, from 04:30 New York on, stores them as the day's plan and sends them on Telegram, never in a second version, and tells the owner to cancel them when a split or his own pause voids them".
- [ ] **Step 3: `history.md`.** One line in the design record: the spec, the cut, this plan, the followups file, and that PR 1 of 3 is built.
- [ ] **Step 4: The followups file** lists the known limits: "Resend" builds its text in the present language setting and without the booked share count; "the market is open" forgets a closed answer at a restart until the next pass; a cancel message that reached no chat is not repeated after the last pass; closing a run after its orders went out sends no cancel message (only a split and the owner's pause do); after the last pass (15:00, or 12:00 before a 13:00 close) until the close there is no way to first orders for a run with no part, resumed late or with a price found late, until PR 2's retry; and any left by the reviews.
- [ ] **Step 5: Run** `bun test scripts/agentic-docs.test.ts` and `wc -c docs/agentic_dev/strategies/ib/*.md AGENTS.md`. Expected: PASS; README under 8,192, topics under 25,600.
- [ ] **Step 6: The whole check.** `bun test`, `bun run typecheck`, `TEST_DATABASE_URL=… bun test`, `TEST_DATABASE_URL=… bun scripts/e2e.ts`. Expected: all pass.
- [ ] **Step 7: Commit.** `git add -A && git commit -m "docs: the IB day plan is stored and final"`

---

## Where each invariant and each listed reader is pinned

| Invariant of the design's section 1 | Task, test |
| --- | --- |
| A part is written once, under the run lock, never updated | 2, `a part is written once…`; 6, `two fixes of one day at once…` |
| The limit part before or with the close part, never after | 2, `the limit part is never fixed after the close part…` |
| The day's orders are the union of the parts; none with a cancel mark | 17, `two parts…`, `only the limit part…`, `a cancelled day…` |
| "Was the day served?" per part | 19, `servedToday: both parts yes, only the limit part no…` |
| The window from the limit part's moment; day-high before 09:30 | 16, `the window runs from…`, `the day's high counts for a part fixed before 09:30` |
| A message holds no orders of its own | 8, `Resend sends the words of the first message again…`; 18, `/orders shows the union…` |

| Reader | Task |
| --- | --- |
| `sentOrdersOf`, `assumption`, `earlyDaysOf`, `loadDaysExpected` | 17 |
| `partsOf`, `ibJudgeTakeProfit` | 16 |
| `sentAgainst` | 17 (rule), 18 (wire), 22 (panel) |
| `ibOrdersBlocks` | 18 |
| `headOf`, `cycleDays`, `checkLog` | 20 |
| `servedToday`, `planRun`, `skippedDay`, `liftDayHold`, `waitingRuns`, `dayDelivery`, `closedTell` | 19 |
| `pauseFrom` | 13 |

| Sender of the design's list | Becomes | Task |
| --- | --- | --- |
| `replaceProvisional`, the reference route | removed | 4 |
| `sendWaitingOrders` | first orders only | 6 |
| "Resend" | the stored text | 8 |
| the Telegram settle, the web settles and "Confirm checked", the settings route | the plain notice | 10 |
| `resendAfterCandles`, `makeDailyChangedHook` | the plain notice | 11 |
| `runIbStartupResend` | removed | 11 |
| `resendAfterAmendment`, the send after a recorded split, the removed owner's split | the cancel message | 12 |
| The owner's pause (it said nothing) | the cancel message | 13 |
