# Infinite Buying reads the candles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "normal" take-profit of an Infinite Buying run is judged from the stored 30-minute candles of every session, also on the day itself (assumed, counted, shown and told once), a fill has a place in its day, and a day's plan that has no stored reference price takes the stored 04:00 candle before the last close.

**Architecture:** The rule is pure and lives in `packages/strategies` (`ibJudgeTakeProfit`, `ibAssumeDay`, the engine's order of a day's fills); the server loads the candles and every sent row of the days it judges with the run's other parts and hands them in, so every reader of the assumption follows. Two new steps run after a collector run (the told line; the orders of a run whose past day gained candles) and never inside the collector. The 04:30 job keeps its request; the candle is one more source in `referencePrice`.

**Tech Stack:** Bun + TypeScript, Drizzle on MariaDB, Hono, React; `bun test`; the operator smoke (`scripts/e2e.ts`).

**Spec:** `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` (approved; read it whole before any task). `AGENTS.md` describes the code this plan changes, as built.

## Global Constraints

- Money is bigint myriadths, fees integer cents; no float. A candle's high is compared with a price in the day's own share basis, through the conversion `dayPrices` uses (`ibCloseAt(…, date)`), nothing rounded by hand.
- Assumed fills are computed on every read and never stored. Candles are read with one query per ticker for all the days a read judges (`priceBarRepo.barsOn`), never one per day or per order.
- `packages/*` never import `apps/*`: the rule is in `packages/strategies`; the server hands it rows, candles and prices.
- A caller that hands in no candles and one sent row per day gets exactly today's result: every existing test of the assumption, the labels, the settles and the smoke keeps passing unchanged unless a task names the change.
- The booked entries of a run pass every check on their own; an assumed take-profit never carries a booked fill (`checkWrite`, `writeSliceOf`, `endsOnAssumption` treat the early take-profit as an assumed fill).
- Every existing fill keeps its place in its day (`close`): nothing booked before this change moves.
- The collector keeps its guarantees: the new steps change no candle, take no part in holds, run after the collector's own messages and cannot make a collector run fail (each is caught and logged). `market/splits.ts`, `priceSplitRepo.record` and `adjustBarsBefore` do not change.
- Every path that sends orders keeps reading the plan through `readForPlan` under the run lock. A step that may send does so only through `sendChangedOrders`.
- A stored reference price is never replaced. The 04:30 job's request is unchanged and is asked before the candle.
- A told mark is written only when the broadcast recorded a copy (`recorded >= 1`).
- English texts quoted in the spec are verbatim; every text goes through the en/ko catalogs; Korean says the same with the catalog's existing terms; web catalog keys stay in `localeCompare` order with the same keys and placeholders in both languages. Times shown are New York time.
- No source or test file over ~300 lines; split by responsibility, never by dropping an assertion.
- Migrations are `drizzle-kit generate --name <name>` output, pinned whole in a test (`migration-sql-*.test.ts`); earlier migrations are not edited.
- Commands, from the repo root: `bun run typecheck`; `bun test`; `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`; `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` (last line `e2e OK — N assertions passed`; 1066 before this plan). Run the DB commands one at a time.

## Review Focus

1. **A take-profit counted twice, or not at all.** A take-profit fill typed (or confirmed from a screenshot) for a day whose take-profit is assumed, early or not; a resend during the day with another take-profit price when the first row's price was reached before it and when it was not; a sent row of a cycle that ended during the day. (Tasks 3, 5, 6)
2. **The order of a day's fills.** Booked and assumed fills of the three places with ids in any order; a booked after-close take-profit behind assumed close fills; every existing fixture's figures unchanged while every fill is `close`. (Task 4)
3. **Orders that must not go out.** The step after a collector run with nothing sent for the order day, a blocked or provisional plan, unchanged orders, a run blocked by an expected split, after 16:00, and while a pass of the 04:30 job runs; the reference price read before 07:30. (Tasks 2, 8)
4. **The share basis.** A candle's high of a day before a provider's split recorded later, before an owner's split, on the split day itself; the 04:00 candle on a split morning; a ticker whose candles are stopped (no candle of the day: today's rule, nothing assumed early). (Tasks 2, 3, 5, 6)
5. **Told once, and truly.** A second collector run, a restart of the server (no memory), a broadcast that recorded nothing, a take-profit that does not fit the books, a booked take-profit, a settled day, the day's high alone deciding. (Task 7)

---

### Task 1: Read the candles of given days and every sent row with its moment

**Files:**
- Modify: `apps/server/src/domain/repo-types.ts` (`PriceBarRepo`), `apps/server/src/db/repos-price-bars.ts`, `apps/server/src/domain/ib/repo-types.ts` (`IbSentRow`, `IbDayLogRepo`), `apps/server/src/db/repos-ib.ts`, `apps/server/src/domain/ib/sent-orders.ts`, `apps/server/src/domain/ib/load.ts`
- Modify (fakes): `apps/server/test/price-bar-fakes.ts`, `apps/server/test/ib-fakes.ts` and every fixture that builds `IbParts` or an `IbLoadRepos` by hand (typecheck finds them)
- Test: `apps/server/test/db-price-bars-days.test.ts` (new, DB-gated), `apps/server/test/db-ib-sent.test.ts` (extend), `apps/server/test/ib-load.test.ts` (extend), `apps/server/test/ib-sent-rows.test.ts` (new)

**Interfaces:**
- Produces:
  - `PriceBarRepo.barsOn(ticker: string, tradeDates: readonly ISODate[]): Promise<DayBar[]>` with `export interface DayBar { startAt: number; tradeDate: ISODate; session: 'pre' | 'regular' | 'post'; high: bigint; close: bigint }`: the stored `30m` candles of the ticker (upper-cased as the repo does) on those trade dates, ascending `startAt`; an empty list of dates answers `[]` without a query; one statement (`trade_date IN (…)`, the index by ticker, size and trade date).
  - `IbSentRow` gains `sentAt: number` (epoch seconds: `unix_timestamp(created_at)` read in SQL, as `price_bar_tickers` instants are read; never the string column). `ibDayLogRepo.listSent` returns it. New `ibDayLogRepo.sentForDates(runId: number, tradeDates: readonly ISODate[]): Promise<IbSentRow[]>`: every `morning` and `resend` row of those dates, ascending id (`[]` for no dates).
  - `IbSentOrders` gains `rows: IbSentDayRow[]`, `export interface IbSentDayRow { id: number; sentAt: number; cycleSeq: number | null; orders: IbOrder[] | null }`: every sent row of the day, ascending id. `tradeDate`, `cycleSeq` and `orders` stay the newest row's, as today. `sentOrdersOf(rows)` builds both.
  - `IbParts` gains `bars: DayBar[]`; `IbLoadRepos` gains `priceBarRepo: Pick<PriceBarRepo, 'barsOn'>`. `loadIbParts` reads, in one `barsOn` call, the trade dates of `sent` that have no row in `settled`, plus `assumeBefore` (the order day).
- Consumes: nothing new.

- [ ] **Step 1: Write the failing tests.**
  - `db-price-bars-days.test.ts`: store candles of two days and both sizes for a ticker of its own (`price-bar-ticker.ts` names it), ask one day: only that day's `30m` candles, ascending start, with `session`, `high`, `close` as stored; ask both days: both; ask a day with none: `[]`; ask `[]`: `[]`; another ticker's candles of the same day are not returned.
  - `db-ib-sent.test.ts`: two sent rows of one day and one of another, a `skipped` row between them: `listSent` returns the three sent rows with `sentAt` within 5 seconds of the host's `Date.now() / 1000`; `sentForDates(run, [day1])` returns day 1's two rows ascending id and no `skipped` row; `sentForDates(run, [])` is `[]`.
  - `ib-sent-rows.test.ts` (pure): `sentOrdersOf` of rows `{id 1, day A, sentAt 100}`, `{id 3, day A, sentAt 300}`, `{id 2, day B, sentAt 200}`: day A has `orders` of id 3 and `rows` of ids `[1, 3]` with their `sentAt`; a row whose `ordersJson` is not a list has `orders: null` in `rows` and does not make the day's other rows null.
  - `ib-load.test.ts`: `loadIbParts` asks `barsOn` once, with the unsettled sent dates and the order day, and puts the answer in `parts.bars`; a run with no cycle asks for the order day only.
- [ ] **Step 2: Run them; they fail** (`barsOn`, `sentForDates`, `rows`, `bars` do not exist).
- [ ] **Step 3: Implement.** The fakes answer `[]` for `barsOn` unless a test gives candles; fixtures that build `IbParts` get `bars: []` and `rows` through `sentOrdersOf` (a helper in the fakes for hand-built `IbSentOrders`: one row, `sentAt` 0).
- [ ] **Step 4: `bun run typecheck`, `bun test`, the DB suite; the smoke still prints 1066.**
- [ ] **Step 5: Commit** `feat: the candles of given days and every sent row of a day can be read`.

---

### Task 2: The 04:00 candle is a reference price before the last close

**Files:**
- Modify: `apps/server/src/domain/ib/reference-price.ts`, `apps/server/src/pipeline/ib-day.ts` (the deps it passes), `apps/server/src/wire/ib-after-split.ts`, `apps/server/src/domain/ib/resend.ts` (`orderDayPlan`), `apps/server/src/domain/ib/runs.ts` (`loadIbDetail`), `apps/server/src/main.ts` and `wire/deps.ts` where the deps are built
- Test: `apps/server/test/ib-reference-candle.test.ts` (new), `apps/server/test/ib-day-reference-candle.test.ts` (new), `apps/server/test/http-ib-reference-candle.test.ts` (new), `apps/server/test/ib-after-split-reference.test.ts` (extend)

**Interfaces:**
- Consumes: `PriceBarRepo.barsOn`, `DayBar` (Task 1).
- Produces:
  - `ReferencePriceDeps` gains `repos.priceBarRepo?: Pick<PriceBarRepo, 'barsOn'>`. `referencePrice(deps, ticker, day, lastClose)` order: the stored row; `deps.fetchPreMarketPrice` when given (a price above 0); **the candle** when `priceBarRepo` is given: the `DayBar` of `day` with `session === 'pre'` whose `startAt` is 04:00 New York of `day` (`nyInstant(day, 4, 0)`: use the calendar package's New York conversion the collector uses; EST and EDT) and whose `close` is above 0, stored with `source: 'premarket'`; then `lastClose` (`source: 'last-close'`), or null when it is null. `insertIfAbsent` as now.
  - `export function candleReferenceOpen(now: Date): boolean`: true from 07:30 New York on (`REFERENCE_FROM_CANDLE_AT = { hour: 7, minute: 30 }`).
  - `orderDayPlan` and `loadIbDetail`: when `ibRefPriceRepo.get(ticker, orderDay)` is null, the order day is New York's today and `candleReferenceOpen(now)`, they call `referencePrice({ repos }, ticker, orderDay, null)` (no fetch, no last close) and use its row when it answers one; otherwise as now (provisional on the last close).

**Requirements:**
- The passes of the 04:30 job and `ensureReference` of the after-split step pass `priceBarRepo`, so their order is request, candle, last close (a waiting pass: request, candle, nothing).
- Before 07:30 New York a read of the plan stores nothing and is provisional as today.

- [ ] **Step 1: Write the failing tests.**
  - `ib-reference-candle.test.ts`: (a) request 51.10 and candle 51.08: the row is 51.10 `premarket`, `barsOn` is not asked; (b) no request price, candle 51.08: row 51.08 `premarket`; (c) no request price, a `pre` candle starting 04:30 only: the last close, `last-close`; (d) candle close 0: skipped; (e) a stored `last-close` row and a candle: the stored row, nothing written; (f) `lastClose` null, no request, no candle: null and nothing stored; (g) the 04:00 instant on 2027-01-15 (EST, 09:00 UTC) and on 2027-07-15 (EDT, 08:00 UTC); (h) `candleReferenceOpen` at 07:29:59 false, at 07:30:00 true (New York).
  - `ib-day-reference-candle.test.ts`: the 05:00 pass of a run the 04:30 pass could not serve (no previous close then), with no request price and the 04:00 candle stored: orders sent on the candle's price, the message names the pre-market price; the 04:30 pass with no request price and no candle: the last close, as today (one existing assertion style, unchanged); a waiting pass (`split-expected`) with no request price and a candle: the candle's close stored as it is (`premarket`: today's candles are today's trades, on the new basis), never the last close.
  - `http-ib-reference-candle.test.ts`: `GET /api/ib/runs/:id` at 09:00 with no stored reference and the candle stored: `plan.provisional` false, `plan.ref.source` `premarket`, the row is stored; a second read after the candle's close changed: the same price; at 07:00: provisional, nothing stored; an order day that is tomorrow (after 16:00): provisional; `POST /resend` at 09:00 after a hold answered: a `resend` row (not `provisional`), orders on the candle.
  - `ib-after-split-reference.test.ts`: no request price, candle stored: the reference is the candle's and the orders are sent once.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: The four commands (smoke 1066).**
- [ ] **Step 5: Commit** `feat: a day with no stored reference price takes the stored 04:00 candle before the last close`.

---

### Task 3: The take-profit judgement (pure)

**Files:**
- Create: `packages/strategies/src/ib/take-profit.ts`, `packages/strategies/test/ib-take-profit.test.ts`, `packages/strategies/test/ib-take-profit-rows.test.ts`
- Modify: `packages/strategies/src/ib/assume.ts`, `packages/strategies/src/ib/types.ts` (`IB_ENGINE_VERSION = 4`), `packages/strategies/src/infinite-buying.ts` (exports), `packages/strategies/test/ib-assume.test.ts`, `apps/server/test/ib-day.test.ts` (the pinned version)

**Interfaces:**
- Produces (exported from `@st/strategies/infinite-buying`):
```ts
export type IbSession = 'pre' | 'regular' | 'post'
export type IbDayPlace = 'before-close' | 'close' | 'after-close'
/** A stored 30-minute candle of the day; `high` in the day's own share basis. */
export interface IbDayBar { startAt: number; session: IbSession; high: bigint }
/** A sent row of the day, ascending; `orders` null for a row that cannot be read. */
export interface IbSentDay { sentAt: number; cycleSeq: number | null; orders: readonly IbOrder[] | null }
export type IbSeen = { by: 'candle'; startAt: number; session: IbSession } | { by: 'day-high' }
export interface IbTakeProfitJudgement { order: IbOrder; outcome: 'filled' | 'uncertain'; place: 'before-close' | 'after-close' | null; seen: IbSeen | null }
export interface IbJudgeInput {
  rows: readonly IbSentDay[]; bars: readonly IbDayBar[]
  /** The daily bar's high in the day's basis; null when the day's close is not stored or no high is. */
  high: bigint | null
  /** Epoch seconds of 09:30 New York of the day. */
  regularOpenAt: number
}
/** Null when no row that takes part has a placed limit take-profit. */
export function ibJudgeTakeProfit(input: IbJudgeInput): IbTakeProfitJudgement | null
/** The newest row's orders with its take-profit order replaced by the judged one, or the judged one added when the newest row has none. */
export function ibJudgedOrders(rows: readonly IbSentDay[], judgement: IbTakeProfitJudgement | null): IbOrder[]
export function ibAssumeDay(orders: readonly IbOrder[], close: bigint, high: bigint | null, takeProfit?: IbTakeProfitJudgement | null): IbAssumedRow[]
export interface IbAssumedRow { order: IbOrder; outcome: IbAssumedOutcome; fillPrice: bigint | null; place: IbDayPlace | null; seen: IbSeen | null }
```

**The rule (spec, "Which candles judge a take-profit"):**
- Rows that take part: those with `cycleSeq` equal to the newest row's (a null `cycleSeq` equals only null), with readable `orders`.
- A row's take-profit: its order of kind `take-profit`, type `limit`, a price, no `above-range` or `below-range` remark. Rows without one have no window.
- Windows: a candle belongs to the last row whose `sentAt` is before the candle's end (`startAt + 1800`), that is: from the candle that contains the row's moment up to, not including, the candle that contains the next row's moment (next of any row that takes part, with or without a take-profit).
- In row order, the first that holds: (1) a `pre` or `regular` candle of the row's window with `high >= price`: `filled`, `before-close`, `seen` the earliest such candle; (2) `high` (the daily high) not null and `>= price` when exactly one row takes part and has a take-profit and its `sentAt < regularOpenAt`, or when `bars` has no `regular` candle (then for the newest row with a take-profit): `filled`, `before-close`, `seen: { by: 'day-high' }`; (3) a `post` candle of the last row's window with `high >= price`: `filled`, `after-close`, the earliest such candle; (4) `uncertain` for the newest row's take-profit (`place` and `seen` null). Step 1 is tried for every row before step 2.
- `ibAssumeDay` with a judgement: the order equal to `judgement.order` (the judged orders contain it) gets the judgement's outcome (`filled` at its price) with `place` and `seen`; every other row as today, with `place` `close` for a filled LOC or MOC row and `before-close` for a limit sell filled by today's rule, null when not filled. Without a judgement (undefined or null) the result is today's with the same places.

- [ ] **Step 1: Write the failing tests** (prices in dollars for reading; write them as myriadths). `T(h, m)` is epoch seconds of that New York time on one day; one take-profit of 10 shares at 52.10 unless said.
  - one row at 04:30, a `regular` candle at 10:00 with high 52.10: filled, before-close, seen candle 10:00 regular; high 52.0999: uncertain.
  - the 04:00 candle with high 60 and nothing else: uncertain (it is in no window).
  - a `pre` candle at 08:00 with 52.10: filled before-close, seen pre.
  - only a `post` candle at 17:00 with 52.10: filled after-close; with a regular candle at 15:00 also reaching: before-close (the 15:00 one).
  - two candles reach, 11:00 and 13:00: seen 11:00.
  - two rows, 04:30 at 52.10 and 11:10 at 50.00: (a) a 10:00 candle with 52.10: the first row's order, filled; (b) nothing before 11:00, the 11:00 candle (it contains 11:10) with 51.00: the second row's order at 50.00, filled, seen 11:00; (c) a 10:30 candle with 51.00 only: uncertain for the second row's order (51.00 is below the first row's price, and the candle is before the second row's window); (d) a post candle with 50.50: the second row's, after-close.
  - a first row of cycle 3 and a newest row of cycle 4: the first row is not judged (its price reached at 10:00 gives nothing).
  - a newest row with no take-profit (reverse mode) and a first row whose price was reached before it: the first row's order, filled; `ibJudgedOrders` adds it to the newest row's orders.
  - the daily high: one row at 04:30, candles all below, `high` 52.11: filled before-close, seen day-high; the same with the row at 09:45: uncertain; two rows: uncertain; no regular candle at all, two rows, `high` 52.11: filled for the newest row's order (today's rule); `high` null: candles only.
  - a take-profit of type `loc`, one with `above-range`, one with a null price: `ibJudgeTakeProfit` answers null.
  - `ibAssumeDay`: with a judgement filled after-close the take-profit row is `filled` at 52.10 with `place` `after-close` and the close rows are `close`; with an uncertain judgement the row is `uncertain` although `high` is above the price (the judgement decides); with no judgement every existing case of `ib-assume.test.ts` passes with the added `place` and `seen` fields.
  - `IB_ENGINE_VERSION` is 4.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement** `take-profit.ts` (the judgement and `ibJudgedOrders`) and the fourth argument of `ibAssumeDay`.
- [ ] **Step 4: `bun run typecheck`, `bun test`** (callers compile unchanged: the argument is optional; rows gain two fields, so tests that compare whole rows are updated to include `place` and `seen`, values as the rule above says and nothing else changed).
- [ ] **Step 5: Commit** `feat: the take-profit of a day is judged from the candles of every session, row by row`.

---

### Task 4: A fill's place in its day

**Files:**
- Modify: `apps/server/src/db/schema-ib.ts` (`ib_fills.day_part`), `apps/server/db/migrations/0032_ib_fill_place.sql` (+ `meta/`, generated), `apps/server/src/domain/ib/repo-types.ts` (`IbFillRow`, `NewIbFill`), `apps/server/src/db/repos-ib.ts`, `apps/server/src/db/repos-ib-pending.ts`, `packages/strategies/src/ib/types.ts` (`IbFill.place`), `packages/strategies/src/ib/books.ts`, `apps/server/src/domain/ib/load.ts` (`fillOf`), `apps/server/src/domain/ib/booking.ts`, `apps/server/src/domain/ib/settle.ts`, `apps/server/src/domain/ib/pending.ts`, `apps/server/src/domain/ib/pending-all.ts`, `apps/server/src/http/routes/ib-entries.ts` (the fill bodies and the fill DTO)
- Create: `apps/server/src/domain/ib/fill-place.ts`
- Test: `packages/strategies/test/ib-books-place.test.ts` (new), `apps/server/test/migration-sql-ib-place.test.ts` (new), `apps/server/test/db-ib-fill-place.test.ts` (new, DB-gated), `apps/server/test/ib-fill-place.test.ts` (new), `apps/server/test/http-ib-fills-place.test.ts` (new), `apps/server/test/http-ib-settle-place.test.ts` (new)

**Interfaces:**
- Consumes: `IbDayPlace` (Task 3).
- Produces:
  - `ib_fills.day_part ENUM('before-close','close','after-close') NOT NULL DEFAULT 'close'`; `IbFillRow.dayPart: IbDayPlace`; `NewIbFill.dayPart?: IbDayPlace` (absent: `close`).
  - `IbFill.place?: IbDayPlace` (absent: `close`). `books.ts` orders a day's events: corrections, then fills by place (`before-close`, `close`, `after-close`), then by id.
  - `export function placeOfFill(i: { orderKind: string | null; takeProfitType: 'normal' | 'loc'; afterClose: boolean; judged?: IbDayPlace | null }): IbDayPlace` in `fill-place.ts`: `judged` when it is given and not null; else `after-close` when `afterClose` and the kind is `take-profit` and the type is `normal`; else `before-close` when the kind is `take-profit` and the type is `normal`; else `close`.
  - Fill bodies (`POST /api/ib/runs/:id/fills`, `PUT …/fills/:fid`, the lines of `PUT …/assumed/:date`) take `afterClose?: boolean`; the fill DTO answers `dayPart`. An edit whose body has no `afterClose` and does not change the kind to or from `take-profit` keeps the stored `dayPart`; a kind changed to `take-profit` is `before-close` (or `after-close` with the box), away from it `close`.

**Requirements:**
- "Filled as assumed" stores each fill with the place of its assumed row (Task 5 gives the rows their places; until then every assumed row has the place Task 3's `ibAssumeDay` gives: a filled limit sell `before-close`, close fills `close`). "Edit and book" stores a line's place by `placeOfFill` (the line's `afterClose`); a confirm and "Confirm all" by `placeOfFill` with `judged` the place of the order the row is labelled against when that order was assumed filled.
- `limitFirst` and `rankOf` keep ordering what they store; a line or row whose place is `after-close` is not put first.
- A booked take-profit fill of an existing database has `close` and keeps counting where it counted.

- [ ] **Step 1: Write the failing tests.**
  - `ib-books-place.test.ts`: one day, a buy of 10 at 50 (`close`, id 5) and a sell of 4 at 52 (id 9): with the sell `before-close` the average after the day is that of sell-then-buy; with `close` (ids 5 then 9) buy-then-sell; with `after-close` and id 1, still buy-then-sell (place before id); booked `after-close` id 3 against an assumed `close` fill id 2,000,000,000: the assumed close fill first; every fill `close`: the order is by id (the existing books tests unchanged).
  - `migration-sql-ib-place.test.ts`: `0032_ib_fill_place.sql` pinned whole (one `ALTER TABLE ib_fills ADD day_part …`).
  - `db-ib-fill-place.test.ts`: a fill inserted without `dayPart` reads `close`; with `after-close` reads it; an update changes it.
  - `ib-fill-place.test.ts`: the table of `placeOfFill` (kind take-profit / normal / box off: `before-close`; box on: `after-close`; type `loc`: `close` whatever the box; kind `quarter` with the box: `close`; `judged: 'after-close'` wins; `judged: null` falls through).
  - `http-ib-fills-place.test.ts`: a typed take-profit fill on a `normal` run is `before-close`; with `afterClose: true` `after-close`; on a `loc` run `close`; a typed `main` fill `close`; an edit of the fee keeps `before-close`; an edit of the kind from `quarter` to `take-profit` gives `before-close`; a take-profit fill typed for a day after that day's close fills were booked counts before them (the run detail's average equals sell-then-buy).
  - `http-ib-settle-place.test.ts`: "Filled as assumed" of a day whose take-profit was reached in the regular session stores it `before-close` and the close fills `close`; "Edit and book" with a take-profit line `afterClose: true` stores `after-close` and the fill is stored after the close lines; a confirm of a screenshot take-profit fill stores `before-close`.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement** (`bun run --cwd apps/server db:generate -- --name ib_fill_place` for the migration).
- [ ] **Step 4: The four commands (smoke 1066: no figure of the smoke moves).**
- [ ] **Step 5: Commit** `feat: a fill has a place in its day: before the close, at it, or after it`.

---

### Task 5: The assumption and the labels read the judgement

**Files:**
- Create: `apps/server/src/domain/ib/day-judgement.ts`
- Modify: `apps/server/src/domain/ib/assumed.ts`, `apps/server/src/domain/ib/pending-days.ts`, `apps/server/src/domain/ib/pending-labels.ts` (only if it reads a day's orders itself), `apps/server/src/domain/ib/assumed-views.ts`, `apps/server/src/domain/ib/day-log.ts`, `apps/server/src/domain/ib/settle.ts` (the place of an assumed fill), `packages/strategies/src/ib/explain.ts` (the assumed steps), `packages/telegram/src/ib-assumed.ts`, `packages/telegram/src/i18n-ib-assumed.ts`
- Test: `apps/server/test/ib-day-judgement.test.ts` (new), `apps/server/test/ib-assumed-candles.test.ts` (new), `apps/server/test/ib-assumed-candles-splits.test.ts` (new), `apps/server/test/ib-pending-labels-candles.test.ts` (new), `apps/server/test/http-ib-settle-candles.test.ts` (new), `packages/telegram/test/ib-assumed-candles.test.ts` (new)

**Interfaces:**
- Consumes: Task 1 (`parts.bars`, `IbSentOrders.rows`, `sentForDates`, `barsOn`), Task 3, Task 4.
- Produces:
```ts
// day-judgement.ts
export interface DayJudged { orders: IbOrder[] | null; judgement: IbTakeProfitJudgement | null }
/** The day's orders as judged. `orders` null when the newest row cannot be read. `closeStored` false: candles only. */
export function judgeDay(i: { date: ISODate; rows: readonly IbSentDayRow[]; bars: readonly DayBar[]; stored: Pick<IbStoredClose, 'close' | 'high'> | undefined; priceSplits: readonly IbPriceSplit[] }): DayJudged
```
  It converts each candle's high as `dayPrices` converts the day's high (`ibCloseAt({ date, close: high }, priceSplits, date)`), hands `ibJudgeTakeProfit` the day's `dayPrices(...).high` (null when no close is stored), `regularOpenAt` from the calendar's New York conversion, and returns `ibJudgedOrders`.
  - `IbAssumedDayRow` gains `place: IbDayPlace | null` and `seen: IbSeen | null`; `IbAssumedRowView` (and the plan DTO's assumed rows) gain `place` and `seen` (`{ by: 'candle', at: ISO instant, session } | { by: 'day-high' } | null`).
  - `dayOf` builds its rows from `judgeDay` and `ibAssumeDay(orders, close, high, judgement)`; a day's assumed fills are numbered by place (`before-close`, `close`, `after-close`), each group in the order sent, and carry `place`; `assumedFillOrders` pairs by the same order.
  - `loadDaysExpected` reads `sentForDates` and `barsOn` (its repos gain `priceBarRepo`), builds the day through `judgeDay`, and labels against the judged orders; a day with no stored close keeps `checked: false` and its `orders` are the judged orders (candles only).

**Requirements:**
- A day with `bars` empty and one sent row is judged exactly as today (every existing test of `ib-assumed*`, `ib-pending-labels*`, `http-ib-settle*` unchanged).
- The explain step of an assumed take-profit carries `place` and `seen`; the Telegram block of an assumed day says, for a take-profit seen in a candle, the half hour and the session (`ib-assumed-filled-seen`: "  filled      {side} {type} {shares} @ {price} ({kind}): the price was reached in the half hour from {time} New York ({session})."; after the close the same line ends "…, after the close."), for one seen in the day's high the existing filled line; the two `uncertain` texts are replaced by one: `ib-assumed-uncertain`: "  uncertain   {side} {type} {shares} @ {price} ({kind}): no stored price of the day reached it. If it filled, book it as a take-profit fill." Sessions are worded "pre-market", "regular session", "after hours" (`ib-session-pre`, `-regular`, `-post`).
- "Filled as assumed" stores an assumed fill with its row's place (Task 4's `judged`); a take-profit assumed after the close is stored `after-close`, after the day's close fills.
- The label of a waiting row whose order price is the earlier row's take-profit price (two sent rows) is `as-expected` when that take-profit was judged filled; a booked fill at that price answers the judged order, not a loose mark.

- [ ] **Step 1: Write the failing tests.**
  - `ib-day-judgement.test.ts`: the conversion: a day before a 2-for-1 provider's split recorded later, a stored candle high of 26.05 (adjusted) and a take-profit of 52.10 in the day's basis: reached; an owner's split after the day: the candle's 52.10 against 52.10: reached (no conversion); a day on which the split itself is dated: its candles unconverted; `stored` undefined: `high` null is handed in and a `post` candle still decides.
  - `ib-assumed-candles.test.ts`: (a) a take-profit not reached by the daily high, reached by a `post` candle: the row is filled `after-close`, the day's fills are the close fills then the take-profit, and the books' average is that of buy-then-sell; (b) reached by a `pre` candle: `before-close`, first; (c) two sent rows, the first's price reached before the second was written: the day's rows are the newest row's other orders plus the first row's take-profit order, filled; (d) a booked take-profit fill for the day: the row is `booked`, whatever the candles say; (e) candles stored for the pre-market only and the daily high reaching: filled (day-high); (f) no candles: today's result (`uncertain` with a high below, filled with a high above).
  - `ib-assumed-candles-splits.test.ts`: a day before a recorded provider's 2-for-1 with candles adjusted by `adjustBarsBefore`'s arithmetic (26.05 stored for a traded 52.10): reached at 52.10; a run that denies the split (`none`): the same; a 3-for-2: a traded 52.10 stored as 34.7333 reads back 52.1000 (reached).
  - `ib-pending-labels-candles.test.ts`: a screenshot take-profit row of a day whose take-profit was reached after hours: `as-expected` with the order's `outcome` filled; two sent rows, a waiting row at the first row's take-profit price: `as-expected`, and a fill booked at that price makes it `already-booked` with no loose mark on the day's other rows; a day with no stored close and a candle that reached: `not-checked`, the row names the take-profit order.
  - `http-ib-settle-candles.test.ts`: "Filled as assumed" of a day whose take-profit was reached after the close: the take-profit fill is stored last, `after-close`, and no figure of the run detail moves by the press; the day's line in `GET …/assumed`-style views carries `seen`.
  - `ib-assumed-candles.test.ts` (telegram): the three lines, English and Korean, with a candle at 10:00 regular, a candle at 17:30 post, and the uncertain text; the removed `ib-assumed-uncertain-nohigh` key is gone from both catalogs.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: The four commands** (smoke: 1066; a message of the smoke that quoted the old uncertain text changes to the new one: list each).
- [ ] **Step 5: Commit** `feat: assumed days and the labels of waiting fills judge the take-profit by the candles`.

---

### Task 6: The day itself: an early take-profit

**Files:**
- Modify: `apps/server/src/domain/ib/assumed.ts` (or a new `apps/server/src/domain/ib/assumed-early.ts` when `assumed.ts` would pass ~300 lines), `apps/server/src/domain/ib/slice.ts`, `apps/server/src/domain/ib/cycles.ts` (`endsOnAssumption`), `apps/server/src/domain/ib/view.ts`, `apps/server/src/domain/ib/assumed-views.ts`, `apps/server/src/domain/ib/runs.ts`, `apps/server/src/wire/ib-status.ts` (only if it does not follow `sliceOf`)
- Test: `apps/server/test/ib-assumed-early.test.ts` (new), `apps/server/test/ib-assumed-early-books.test.ts` (new), `apps/server/test/http-ib-early.test.ts` (new), `apps/server/test/ib-cycles-early.test.ts` (new)

**Interfaces:**
- Consumes: Tasks 1, 3, 5 (`judgeDay`).
- Produces:
```ts
export type IbEarlyWhy = 'assumed' | 'misfit' | 'booked'
export interface IbEarlyDay {
  date: ISODate; order: IbOrder; seen: IbSeen; place: 'before-close' | 'after-close'
  /** 'assumed': `fill` counts. 'misfit': the price was reached but the books do not hold with the sale. 'booked': a take-profit fill is booked for the day. */
  why: IbEarlyWhy; fill: IbFill | null
}
export interface IbAssumption { days: IbAssumedDay[]; notCountedYet: ISODate | null; early: IbEarlyDay[] }
```
  - A day is *early* when it is a trading day of the latest cycle with sent orders, not settled, on or after the cycle's start and `assume_from`, and its close is not counted: the order day itself (`parts.assumeBefore`) and the day `notCountedYet`. `early` lists such a day only when `judgeDay` (no stored close: candles only) says the take-profit is `filled`.
  - `fill` is the assumed sale (the order's shares at its price, the cycle's fee, `place`), numbered after the assumed days' fills; `why: 'misfit'` and `fill: null` when the booked entries plus the assumed days' fills plus this fill do not pass the books check (`bookFault`); `why: 'booked'` and `fill: null` when a take-profit fill is booked for that day.
  - `sliceOf` counts the early fills; `openDays`/`pendingCount` do not count an early day; `endsOnAssumption` treats an early fill as an assumed fill before the end morning; `writeSliceOf(now, then, cycle, day)` counts the early fills of days before `day`.
  - `IbPlanView.early: IbEarlyView[]` (`{ date, order (wire form), seen (as in Task 5), place, why }`), on the run detail's plan.

**Requirements (spec, "The day itself"):**
- Nothing else of an early day is judged; the day stays out of `days` (and `notCountedYet` stays as it is).
- A take-profit of type `loc`, or with a range remark, is never early. A run blocked with no sent row has no early day.
- A fill of another kind typed for the day settles it (no early day); a typed take-profit fill gives `why: 'booked'`.
- Once the day's close is stored the day is an ordinary assumed day (Task 5) and no longer early.
- A write that holds only with an early fill is refused with `ib-settle-first`.

- [ ] **Step 1: Write the failing tests.**
  - `ib-assumed-early.test.ts`: today 10:35, orders sent at 04:30, a regular candle at 10:00 reaching the take-profit: `early` has today, `why: 'assumed'`, the fill of the order's shares at its price, `before-close`; no candle reaching: `early` empty; no candle of today at all (a ticker whose candles are stopped): empty; a `pre` candle at 08:00: early (pre-market); the 04:00 candle only: empty; after 16:00 with the close not stored (`notCountedYet` is today): early from a `post` candle, `after-close`; the close stored: `early` empty and the day is in `days`; a `loc` take-profit: empty; a typed take-profit fill dated today: `why: 'booked'`, no fill; a typed `main` fill dated today: empty (settled); `assume_from` after today: empty; a run of two cycles: only the latest.
  - `ib-assumed-early-books.test.ts`: `sliceOf` contains the early fill and the run's shares are the morning's minus the order's; `openDays` is unchanged by it; a take-profit of more shares than the books hold (a sell typed for an earlier day since the orders went out): `why: 'misfit'`, no fill, the books unchanged; `writeSliceOf` for a fill dated today does not count today's early fill; a would-be sell dated tomorrow that holds only with it is `ib-settle-first`.
  - `ib-cycles-early.test.ts`: a take-profit of the whole holding assumed early: the next morning's plan is `unsettled` (no cycle opens on it) and `endsOnAssumption` is true.
  - `http-ib-early.test.ts`: `GET /api/ib/runs/:id` at 10:35: `plan.early` has the day with `why: 'assumed'` and `seen` (candle 10:00, regular), the summary's shares and cash count the sale, `pendingCount` is unchanged, today's `plan.orders` are unchanged and `sent` is `same`; the runs list and `GET /api/dashboard` count the sale; after a typed take-profit fill: `why: 'booked'` and the figures count the booked fill once.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: The four commands (smoke 1066: the smoke stores no candle for an IB ticker yet, so nothing is early).**
- [ ] **Step 5: Commit** `feat: on the day itself a take-profit the candles show reached is assumed filled`.

---

### Task 7: The owner is told once

**Files:**
- Create: `apps/server/src/wire/ib-take-profit-notice.ts`, `apps/server/db/migrations/0033_ib_day_notices.sql` (+ `meta/`, generated), `packages/telegram/src/i18n-ib-take-profit.ts`, `packages/telegram/src/ib-take-profit.ts`
- Modify: `apps/server/src/db/schema-ib.ts` (`ib_day_notices`), `apps/server/src/domain/ib/repo-types.ts`, `apps/server/src/db/repos-ib.ts`, `apps/server/src/pipeline/price-bars.ts` (the call), `apps/server/src/pipeline/day.ts` (deps, if needed), `apps/server/test/ib-fakes.ts`
- Test: `apps/server/test/migration-sql-ib-notices.test.ts` (new), `apps/server/test/db-ib-day-notices.test.ts` (new, DB-gated), `apps/server/test/ib-take-profit-notice.test.ts` (new), `apps/server/test/ib-take-profit-notice-settled.test.ts` (new), `apps/server/test/price-bars-job-take-profit.test.ts` (new), `packages/telegram/test/ib-take-profit.test.ts` (new)

**Interfaces:**
- Consumes: Tasks 5 and 6 (`judgeDay`, `assumption(...).early`, an assumed day's rows with `seen`).
- Produces:
  - Table `ib_day_notices`: `run_id INT`, `trade_date DATE`, `kind ENUM('take-profit','settle-waiting')`, `created_at TIMESTAMP DEFAULT now()`, primary key (`run_id`, `trade_date`, `kind`). `ibDayNoticeRepo.has(runId, tradeDate, kind): Promise<boolean>`, `put(runId, tradeDate, kind): Promise<void>` (insert ignore).
  - `export async function notifyIbTakeProfit(deps: DayDeps): Promise<number>` (lines sent; never throws): for every active or paused IB run with a `morning` or `resend` row dated New York's today and no `take-profit` notice for today, in this order: (a) today is an early day with `why: 'assumed'`, or an assumed day of `days` whose take-profit row is `filled` with `seen` (the close is stored): the assumed line; (b) today is settled and `judgeDay` over today's rows, candles and stored prices says `filled`: the settled line; (c) anything else (`misfit`, `booked`, not reached): nothing. The mark is `put` only when `broadcastNotice` (kind `ib-take-profit`) recorded a copy.
  - `runPriceBars` calls it after `notifySplitDecisions`, in a `try`/`catch` that logs (`[ib-take-profit]`), only for a run of the job that got as far as the tickers and is not superseded.

**Texts (`i18n-ib-take-profit.ts`; English verbatim from the spec):**
- `ib-take-profit-assumed`: "{name} ({ticker}): the take-profit price {price} was reached in the half hour from {time} New York ({session}). {shares} shares are assumed sold at {price}. If it filled otherwise, type the fill on the run's page. If it did not fill, use \"Edit and book\" there once the day's close is counted."
- `ib-take-profit-settled`: "{name} ({ticker}): the take-profit price {price} was reached in the half hour from {time} New York ({session}), but {date} is already settled, so nothing is assumed. If the order filled, book it on the run's page."
- When `seen.by` is `day-high`, both say "was reached in the regular session (the day's high was {high})" in place of "was reached in the half hour from {time} New York ({session})" (`ib-take-profit-assumed-high`, `ib-take-profit-settled-high`).
- `{time}` is the candle's start as `HH:MM` New York; `{session}` the words of Task 5.

- [ ] **Step 1: Write the failing tests.**
  - The migration pinned whole; the repo: `has` false, `put`, `has` true, a second `put` is no error, another kind is separate.
  - `ib-take-profit-notice.test.ts`: reached at 10:00, the step at 10:33: one message with the exact English text (run name, ticker, 52.10, 10:00, "regular session", 10 shares), the mark is written; the step again at 11:03: nothing; with the fake broadcast recording 0: no mark, and the next call sends; a paused run: told; a closed run: not; a `misfit` early day: nothing, no mark; a booked take-profit: nothing; a run with no sent row today (blocked by an expected split): nothing; the after-hours case after the close is stored (an assumed day, post candle 17:30): one message with "after hours"; reached at 10:00 and told, then also a post candle: nothing more; the day-high text when only the stored high reached.
  - `ib-take-profit-notice-settled.test.ts`: a day settled by "Filled as assumed" at 17:10, a post candle at 17:30 reaching: the settled line once, the books unchanged; a day settled by a typed `main` fill at 11:00 and a regular candle at 13:00 reaching: the settled line.
  - `price-bars-job-take-profit.test.ts`: `runPriceBars` calls the step after `notifySplitDecisions`; a step that throws does not change the job's result and is logged once; a `closed` or `busy` run of the job does not call it.
  - `ib-take-profit.test.ts` (telegram): the four texts in English and Korean, placeholders filled.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement** (the step reads without the run lock, as `/status` does; it loads the parts with today's order day by the job's clock).
- [ ] **Step 4: The four commands (smoke 1066).**
- [ ] **Step 5: Commit** `feat: the owner is told once when the candles show a take-profit reached`.

---

### Task 8: A past day that gains candles

**Files:**
- Create: `apps/server/src/wire/ib-after-candles.ts`
- Modify: `apps/server/src/market/price-bars.ts` (`CollectDeps.onGained`), `apps/server/src/pipeline/price-bars.ts` (`PriceBarsCounts.gained`, the call), `apps/server/src/wire/price-bars.ts`, `apps/server/src/domain/ib/resend.ts` (`resendIfChanged` option), `apps/server/src/wire/ib-orders.ts` (`sendChangedOrders` option)
- Test: `apps/server/test/price-bars-collect-gained.test.ts` (new), `apps/server/test/ib-after-candles.test.ts` (new), `apps/server/test/ib-after-candles-waiting.test.ts` (new), `apps/server/test/ib-resend-changed.test.ts` (extend)

**Interfaces:**
- Consumes: Task 7 (`ibDayNoticeRepo`, kind `settle-waiting`), Task 5.
- Produces:
  - `CollectDeps.onGained?: (ticker: string, dates: ISODate[]) => void`: `collectBars` calls it once, after a `store` that answered `stored`, with the distinct trade dates before today of the finished candles of the answer that were not stored before (it has `closesOn` of the answer's starts), when there is at least one.
  - `PriceBarsCounts.gained: Record<string, ISODate[]>` (ticker to dates, 30-minute requests only).
  - `resendIfChanged(run, lang, deps, opts?: { onlyReplace?: boolean })`: with `onlyReplace`, a plan against which nothing was sent (`sentAgainst` `none`) answers null. `sendChangedOrders` passes the option through.
  - `export async function resendAfterCandles(deps: DayDeps, gained: Record<string, ISODate[]>): Promise<number>` (never throws): for every active IB run on a ticker with gained dates: `sendChangedOrders(run, lang, deps, { onlyReplace: true })`; when it sent nothing and the order day's plan is blocked `unsettled` while a sent row exists for the order day and no `settle-waiting` notice does: the message the 07:00 pass sends for a run that waits to be settled (`renderIbWaiting`, with its buttons), marked when recorded.
  - `runPriceBars` calls it after `notifyIbTakeProfit`, in its own `try`/`catch`, with the run's `gained`.

**Requirements:**
- Unchanged orders are not sent; a run with nothing sent for the order day, a blocked plan and a provisional plan send nothing; after 16:00 the order day is the next trading day, for which nothing was sent, so nothing is sent.
- The orders message says that it replaces the earlier ones and explains the assumed days, as after a settle.

- [ ] **Step 1: Write the failing tests.**
  - `price-bars-collect-gained.test.ts`: a `60d` answer that fills two missing candles of 2027-02-03 and one of 2027-02-04 into a ticker stored up to today: `onGained` once with those two dates, ascending; an answer that adds only today's candles: not called; an answer that is `terms-changed` or `gap`: not called; `runPriceBars`'s result has `gained` for that ticker only.
  - `ib-after-candles.test.ts`: yesterday's take-profit was uncertain and today's orders went out on it; yesterday gains a post candle that reached: the orders of today are sent again once, with the "replaces" head, a `resend` row is written; called again with the same gained dates: nothing (they are `same`); a gained day that changes nothing: nothing sent; a run whose orders were not sent today: nothing; a run blocked by an expected split (no sent row): nothing; a provisional plan: nothing; a paused run: nothing; the step called at 05:03 for a run the passes have not served yet: nothing; a throw inside is caught.
  - `ib-after-candles-waiting.test.ts`: yesterday's gained candle shows a take-profit of the whole holding reached: today's plan is `unsettled`, nothing is sent as orders, the waiting message is sent once with its "Filled as assumed" button and marked; a second call: nothing.
  - `ib-resend-changed.test.ts`: `onlyReplace` with nothing sent: null; without the option: as today.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: The four commands (smoke 1066).**
- [ ] **Step 5: Commit** `feat: orders are sent again when a past day gains candles and the day's orders change`.

---

### Task 9: The web

**Files:**
- Modify: `apps/web/src/api.ib.types.ts`, `apps/web/src/api.ib.assumed.types.ts`, `apps/web/src/api.ib.ts`, `apps/web/src/components/ib/IbOrdersPanel.tsx`, `IbOrderTable.tsx`, `IbPendingPanel.tsx`, `IbAssumedLine.tsx`, `ibAssumedText.ts`, `IbAssumedDialog.tsx`, `IbFillDialog.tsx`, `ibFillChecks.ts`, `apps/web/src/i18n/en.json`, `ko.json`, `apps/web/src/testing/ib.ts`, `ibAssumed.ts`
- Create: `apps/web/src/components/ib/ibSeenText.ts` (+ test), tests beside each changed component (`IbOrdersPanelEarly.test.tsx`, `IbPendingPanelEarly.test.tsx`, `IbFillDialogPlace.test.tsx`, `IbAssumedDialogPlace.test.tsx`, `ibAssumedTextSeen.test.ts`)

**Interfaces:**
- Consumes: the server's DTOs as built by Tasks 4 to 6: `plan.early[]` (`{ date, order, seen, place, why }`), the assumed rows' `place` and `seen`, the fill DTO's `dayPart`, the fill bodies' `afterClose`. Write the web types from the server's code, field by field.

**Requirements (spec, "The day itself: Shown", "A fill's place in its day"):**
- **Orders tab.** For an early day dated the plan's day, under the take-profit order's row: `ib.early.assumed` "Price reached in the half hour from {time} ({session}); assumed filled." (`why: 'assumed'`), `ib.early.misfit` "Price reached in the half hour from {time} ({session}); nothing is assumed, because it does not fit this run's fills." (`misfit`), nothing for `booked`. Times by `nyDateTime`'s clock part (HH:MM New York).
- **Pending tab.** For each early day with `why: 'assumed'`, a line of its own above the assumed days: `ib.early.pending` "{date}: take-profit assumed filled (price reached in the half hour from {time}, {session}); the rest is judged at the close." The existing "not counted yet" line, when the day it names is such an early day, reads `ib.assumed.notCountedYetEarly` "The close of {date} is not stored yet, so that day's fills are not counted yet, except its take-profit, which is assumed filled."
- **An assumed day's take-profit row** says where it was seen: `ib.assumed.outcome.filledSeen` "filled (price reached in the half hour from {time}, {session})", with `ib.assumed.outcome.filledAfterClose` "…, after the close" for the place `after-close`; seen in the day's high: the existing "filled". `ib.assumed.outcome.uncertain` becomes "uncertain (no stored price of the day reached it)" and `uncertainNoHigh` is removed.
- **Sessions:** `ib.session.pre` "pre-market", `ib.session.regular` "regular session", `ib.session.post` "after hours".
- **Fill dialog.** For the kind take-profit on a run whose take-profit type is `normal`: a tick-box `ib.fill.afterClose` "Filled after the close", unticked for a new fill, ticked for a fill whose `dayPart` is `after-close`; the body carries `afterClose` only when the box was touched or the fill is new; no box for another kind or a `loc` run.
- **"Edit and book".** A take-profit line (a ticked uncertain row, or a filled one) has the same box, ticked when the row's place is `after-close`; the line's body carries `afterClose`.
- **The fill dialog's warning.** When a fill of another kind is typed for a day that is early with `why: 'assumed'`, the existing warning for that day is followed by `ib.fill.settlesEarly` "The take-profit assumed for that day will no longer count."
- Korean for every key, with the catalog's terms; both catalogs in `localeCompare` order.

- [ ] **Step 1: Write the failing tests** (one per requirement above; each asserts the exact English text with a candle at 10:00 regular and one at 17:30 post, what is posted when the box is ticked and when it is not touched, and that nothing is rendered for `booked` and for a plan with `early: []`).
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: `bun test apps/web`, `bun run typecheck`, then `bun test` whole.**
- [ ] **Step 5: Commit** `feat: the run page says where a take-profit was reached, and a take-profit fill can be marked after the close`.

---

### Task 10: The smoke and the documents

**Files:**
- Create: `scripts/e2e-ib-candles.ts`, `scripts/e2e-ib-candles-more.ts` (and a kit file if either passes ~250 lines), `docs/superpowers/followups/2026-12-01-ib-candles-in-use-followups.md`
- Modify: `scripts/e2e-ib-stories.ts` (one call; `scripts/e2e.ts` is at 300 lines: add no line to it), `scripts/e2e-ib-kit.ts` (candles for the kit's fake provider, a collector run), `AGENTS.md`, `README.md`

**Interfaces:**
- Consumes: everything above, through the real job, collector, repositories and routes. The story runs after the split calendar's Infinite Buying half, on a ticker and days of its own, with the kit's clock; candles are stored by the real `runPriceBars` over a fake provider (as the candle story's kit answers the chart endpoint), never by a direct write except where the step says so and lists it.

**The story (spec, "Left to the builder", the smoke's steps), each asserted through the routes, the log rows and the exact messages:**
1. A day whose take-profit is reached in the 10:00 regular candle: the 10:33 collector run tells once (exact text), the run detail's `plan.early` and figures count the sale, `pendingCount` unchanged, today's orders `same`; the 11:03 run tells nothing; the evening close makes the day an assumed day with the take-profit first; "Filled as assumed" stores it `before-close` and moves no figure.
2. A day reached only in the 17:30 post candle: told once after the close, counted after the close fills, stored `after-close`.
3. A day reached in the 08:00 pre-market candle: early, `before-close`.
4. A typed take-profit fill on a day assumed early: `why: 'booked'`, counted once, no second line.
5. A resend during the day with another take-profit price (a settle of the day before at 11:00): the first row's price reached at 10:00 stays assumed, and a waiting screenshot row at that price is `as-expected`.
6. A day with no candles (the collector not run): judged by the daily high as today.
7. A settled day told but unchanged (the settled line).
8. A past day that gains candles: the changed orders sent once with the "replaces" head; a second run sends nothing; a gained day that changes nothing sends nothing.
9. A reading of the plan at 09:00 with no stored reference taking the 04:00 candle (final, `premarket`), and a morning whose request failed at 04:30 keeping the last close.

**Documents (from the code as built, not from this plan):** `AGENTS.md` (the overview paragraph; the repo map with every new file and test; the migrations paragraph, `0032` and `0033`; new and corrected bullets: `barsOn`, the sent rows and their moments, the judgement and the judged orders, the places and how each path sets one, the early day, the two steps after a collector run, `ib_day_notices`, the reference price's order and the 07:30 rule, the web; "nothing reads them yet" removed; `IB_ENGINE_VERSION` 4), `README.md` for the owner (what is assumed during the day and what the message says, how to correct it, the tick-box, the reference price on a morning made late), and the new followups file (deploy notes: the two migrations, what moves at the first read after the deploy; where the build departs from the spec; the spec's known limits and the build's; deferred items; lines for issues #163, #141 and #195).

- [ ] **Step 1: Write the story; run the smoke; fix what it finds in the story, and report (do not fix) anything it finds in the application.**
- [ ] **Step 2: Write the documents.**
- [ ] **Step 3: The four commands; the smoke twice.**
- [ ] **Step 4: Commit** `test: the smoke drives a take-profit judged by the candles` and `docs: Infinite Buying reads the candles`.
