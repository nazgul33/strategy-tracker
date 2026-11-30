# IB Splits and Stored Prices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record stock splits from the price provider together with a refresh of the stored prices, let every Infinite Buying run assume a recorded split until the owner answers it, and keep closed cycles independent of stored prices.

**Architecture:** The provider's split events ride along with every price request. A recorder writes a split and the refreshed bars in one transaction (`price_splits` + `price_history`). The IB engine reads stored closes through one conversion function fed with the ticker's recorded splits; an unanswered split enters the books as a computed (never stored) split correction. Answers are ordinary `ib_corrections` rows dated the split day, and an answer can be deleted.

**Tech Stack:** Bun, TypeScript, Drizzle + MariaDB, Hono, grammY, React, `bun test`.

**Spec:** `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md`, Part 4 ("Splits and stored prices"). This is plan 1 of 3; Parts 1 to 3 are later plans. Piece 1's design is `docs/superpowers/specs/2026-11-28-ib-core-design.md`.

## Global Constraints

- English only in code, comments, commits and docs. No Chinese or Cyrillic characters anywhere. User-facing strings go through the en/ko catalogs (`packages/telegram/src/i18n*.ts`, `apps/web/src/i18n/{en,ko}.json`); Korean is allowed there only.
- The web catalogs list keys in `localeCompare` order and must have the same keys and placeholders in both languages (`apps/web/src/i18n/catalog.test.ts`).
- No source file over ~300 lines; split by responsibility. `packages/*` never import `apps/*`.
- Money is bigint myriadths (`@st/core/money`), amounts integer cents; never a float.
- `fetch` is always injectable. Schedules are in `America/New_York`.
- Shared tables have no prefix; `price_splits` is shared. IB tables keep `ib_`.
- Migrations come from `bun run --cwd apps/server db:generate`; the journal's `when` must keep increasing (`apps/server/test/migration-sql.test.ts`).
- **The rule:** the stored prices of a ticker are adjusted for exactly the splits recorded for it with source `provider`. That record and the prices are always written together. A split with source `owner` (entered by hand) never changes a stored price.
- **The conversion,** for a morning d, a stored close dated c and each recorded split (day E, ratio r):
  - a provider's split: multiply the close by r when c is before E and either d is before E or the run denies the split;
  - an owner's split: divide the close by r when c is before E, d is on or after E, and the run does not deny the split.
- A split correction is always the answer to a recorded split. The owner's ratio entry records an owner's split first.
- A split rounds a fraction of a share down (integer division, as `ibBooks` does today); the owner corrects the result with "fix shares and price".
- An assumed split is computed, never stored.
- Commit style `feat|fix|docs|test|refactor|chore:`. Run everything from the repo root. Unit suite: `bun test`. Types: `bun run typecheck`. DB suites need `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test`.

## Plan decisions (not in the spec)

- `IB_ENGINE_VERSION` goes to 2 here, because the replay reads closes differently. The spec gives 2 to the assumed-fills change; that plan takes 3.
- A provider ratio is written as two whole numbers in lowest terms, scaling a fraction by up to six decimal places (1.5 and 1 become 3 and 2). It is usable when both are from 1 to 1,000,000 and they differ; anything else is logged and ignored (the safety-net hold then covers it, and the owner can enter the split by hand).
- Entering a split by hand writes the `price_splits` row and then the correction; if the correction cannot be stored, the row is removed again.
- When a reported split cannot be recorded, `fetchClose` answers null (the close counts as missing, so each caller's own retry applies) and the bar cache throws `MarketDataError('http')`.
- The 04:30 job asks for split events once per ticker of an active IB run on every pass (04:30, 05:00, 06:00, 07:00).
- The plan state `blocked: 'unsettled'` ("waiting to be settled") is introduced here for an unanswered split; the assumed-fills plan reuses it.
- Telegram buttons of IB use the callback prefix `ib:`; the split answer is `ib:s:<runId>:<YYYY-MM-DD>`.

## Review Focus

1. **A fractional or odd ratio:** 1.5-for-1 is recorded as 3-for-2 and 1281-for-1000 as it is; a ratio that cannot be written with whole numbers up to 1,000,000 is skipped with a warning; nothing throws. A holding that does not divide evenly (5 shares, 3-for-2) is rounded down to 7. Tests in Tasks 1 and 5.
2. **The provider fails right after it reported a split:** nothing dated before the split is stored, the close counts as missing, the next request records it. Tests in Task 3.
3. **The same split reported twice at once** (evening job and bar cache): the second `record` writes nothing and answers false. Test in Task 2.
4. **A split while the run holds no shares, or on the cycle's first day:** it is assumed with 0 shares, the message uses the "holds no shares" line, and the three answers work. Tests in Tasks 5 and 9.
5. **"No split" after fills were booked on the assumed share count:** refused with `ib-negative-shares` when the old share count cannot carry a later sell; the books are never left inconsistent. Test in Task 6.

---

### Task 1: Split events from the price provider

**Files:**
- Modify: `packages/market-data/src/yahoo.ts`
- Create: `packages/market-data/test/fixtures/chart-1d-splits.json`
- Create: `packages/market-data/test/splits.test.ts`
- Modify: `packages/market-data/test/yahoo.test.ts` (URL assertions that now carry `events=splits`)

**Interfaces:**
- Produces:
  ```ts
  export interface SplitEvent { date: ISODate; numerator: number; denominator: number }
  export const MAX_SPLIT_PART = 1_000_000
  /** Two whole numbers in lowest terms for a ratio whose parts may be fractions; null when it cannot be written within MAX_SPLIT_PART or the parts are equal. */
  export function normalizeSplitRatio(numerator: number, denominator: number): { numerator: number; denominator: number } | null
  export async function fetchDailyBarsAndSplits(ticker: string, from: ISODate, to: ISODate, fetchImpl?: typeof fetch): Promise<{ bars: OHLCBar[]; splits: SplitEvent[] }>
  export async function fetchDailyBars(ticker: string, from: ISODate, to: ISODate, fetchImpl?: typeof fetch): Promise<OHLCBar[]>   // unchanged: the bars of the function above
  export async function fetchLastClose(ticker: string, fetchImpl?: typeof fetch): Promise<{ date: ISODate; close: bigint; splits: SplitEvent[] }>
  ```

- [ ] **Step 1: Write the fixture** `packages/market-data/test/fixtures/chart-1d-splits.json` (Yahoo's answer for NVDA around its split of 2024-06-10, trimmed):

```json
{"chart":{"result":[{"meta":{"symbol":"NVDA"},"timestamp":[1717767000,1718026200,1718112600,1718199000],"events":{"splits":{"1718026200":{"date":1718026200,"numerator":10.0,"denominator":1.0,"splitRatio":"10:1"}}},"indicators":{"quote":[{"high":[121.692,123.1,122.87,126.88],"low":[118.022,117.01,118.74,122.57],"close":[120.888,121.79,120.91,125.2],"open":[119.77,120.37,121.77,123.06],"volume":[412386000,313434100,222551200,299595000]}]}}],"error":null}}
```

- [ ] **Step 2: Write the failing tests** in `splits.test.ts` (stub fetch as `yahoo.test.ts` does: a function returning `new Response(JSON.stringify(body))`, capturing the URL):

```ts
it('returns the bars and the split of the fixture', async () => {
  const r = await fetchDailyBarsAndSplits('NVDA', '2024-06-07', '2024-06-12', stub(fixture))
  expect(r.bars.map((b) => b.date)).toEqual(['2024-06-07', '2024-06-10', '2024-06-11', '2024-06-12'])
  expect(r.splits).toEqual([{ date: '2024-06-10', numerator: 10, denominator: 1 }])
})
it('asks for split events', ...)            // both URLs contain '&events=splits'
it('fetchLastClose carries the splits', ...) // { date: '2024-06-12', close: 1_252_000n, splits: [{ date: '2024-06-10', numerator: 10, denominator: 1 }] }
it('no events block means no splits', ...)   // splits: []
it('fetchDailyBars still returns only bars', ...)
it('normalizeSplitRatio writes a fraction as whole numbers in lowest terms', () => {
  expect(normalizeSplitRatio(1.5, 1)).toEqual({ numerator: 3, denominator: 2 })
  expect(normalizeSplitRatio(10, 1)).toEqual({ numerator: 10, denominator: 1 })
  expect(normalizeSplitRatio(0.125, 1)).toEqual({ numerator: 1, denominator: 8 })
  expect(normalizeSplitRatio(1.281, 1)).toEqual({ numerator: 1281, denominator: 1000 })
  expect(normalizeSplitRatio(4, 6)).toEqual({ numerator: 2, denominator: 3 })
})
it('normalizeSplitRatio refuses what it cannot write', () => {
  for (const [n, d] of [[0, 1], [1, 0], [-2, 1], [NaN, 1], [Infinity, 1], [2, 2], [1.0000001, 1], [1_000_001, 1]]) expect(normalizeSplitRatio(n!, d!)).toBeNull()
})
it('a fractional split event is returned as whole numbers, events sorted by day', ...)   // 1.5:1 on a later day and 1:4 on an earlier day -> [{..., numerator: 1, denominator: 4}, {..., numerator: 3, denominator: 2}]
it('skips an event whose ratio cannot be written, with a warning', ...)                  // 2:2 and 1000001:1 -> splits: [], console.warn called once per event
```

- [ ] **Step 3: Run** `bun test packages/market-data/test/splits.test.ts`. Expected: FAIL (`fetchDailyBarsAndSplits` is not exported).
- [ ] **Step 4: Implement.** Append `&events=splits` to the daily and the `range=10d` URLs. Read `chart.result[0].events?.splits` (an object keyed by epoch); the day is `epochToEtDate(ev.date)`; the ratio goes through `normalizeSplitRatio`, which scales both parts by the smallest power of ten up to 10^6 that makes them whole (comparing with `Math.round` within 1e-9) and divides by their greatest common divisor. Keep `fetchPreMarketPrice` untouched.
- [ ] **Step 5: Run** `bun test packages/market-data`. Expected: PASS, including the adjusted URL assertions of `yahoo.test.ts`.
- [ ] **Step 6: Commit** `feat: read split events with daily prices from the provider`.

---

### Task 2: The `price_splits` table and its repository

**Files:**
- Modify: `apps/server/src/db/schema.ts` (next to `priceHistory`)
- Create: `apps/server/db/migrations/0022_*.sql` and `meta/` (generated)
- Modify: `apps/server/src/db/repos-bars.ts`, `apps/server/src/db/repos.ts`
- Modify: `apps/server/src/domain/repo-types.ts`, `apps/server/src/http/app.ts` (`HttpRepoSurface`)
- Modify: `apps/server/test/http-fakes.ts`, `apps/server/test/day-fakes.ts`, `apps/server/test/repo-surface-types.test.ts`, `apps/server/test/migration-sql.test.ts`
- Create: `apps/server/test/db-price-splits.test.ts` (DB-gated, as `bars-db.test.ts`), `apps/server/test/price-split-fakes.test.ts`

**Interfaces:**
- Produces, in `domain/repo-types.ts`:
  ```ts
  export interface PriceSplitRow { ticker: string; effectiveOn: ISODate; numerator: number; denominator: number; source: 'provider' | 'owner'; recordedAt: string }
  export interface NewPriceSplit { ticker: string; effectiveOn: ISODate; numerator: number; denominator: number }
  export interface PriceSplitRepo {
    /** Ascending effectiveOn. */
    listForTicker(ticker: string): Promise<PriceSplitRow[]>
    /**
     * A provider's split. One transaction: the split row with source `provider`, the bars (overwriting stored ones), and, when
     * `lastCloseRef` is given, the price of the ticker's `ib_reference_prices` row for that day with source `last-close`.
     * 'exists', with nothing written, when a provider's row is already there. 'replaced-owner' when an owner's row for that
     * ticker and day was replaced (ratio and source) in the same transaction.
     */
    record(split: NewPriceSplit, bars: BarRow[], lastCloseRef: { tradeDate: ISODate; price: bigint } | null): Promise<'recorded' | 'replaced-owner' | 'exists'>
    /** An owner's split: the row with source `owner`, no price touched. False when any row exists for that ticker and day. */
    recordOwner(split: NewPriceSplit): Promise<boolean>
    /** Deletes the row when its source is `owner`; false otherwise. */
    removeOwner(ticker: string, effectiveOn: ISODate): Promise<boolean>
  }
  ```
- Produces, on `priceHistoryRepo`: `oldestDate(ticker: string): Promise<string | null>`.
- `getRepos(db)` returns `priceSplitRepo`; `HttpRepoSurface` gains `priceSplitRepo: PriceSplitRepo` and `priceHistoryRepo.oldestDate`; `DayRepoSurface` gains `priceSplitRepo: PriceSplitRepo` and `priceHistoryRepo.oldestDate`.
- Fakes: `makeFakes()` (http-fakes) exposes a `priceSplits` array and a `priceSplitRepo` that `satisfies PriceSplitRepo`; `makeRepos()` (day-fakes) likewise.

- [ ] **Step 1: Add the table** to `schema.ts`:

```ts
// Recorded splits of a ticker. price_history is adjusted for exactly the ones with source 'provider'.
export const priceSplits = mysqlTable('price_splits', {
  ticker: varchar('ticker', { length: 16 }).notNull(),
  effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
  numerator: int('numerator').notNull(),
  denominator: int('denominator').notNull(),
  source: mysqlEnum('source', ['provider', 'owner']).notNull(),
  recordedAt: timestamp('recorded_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.ticker, t.effectiveOn] }),
}))
```

- [ ] **Step 2: Generate** `bun run --cwd apps/server db:generate`, rename nothing by hand, and pin it in `migration-sql.test.ts`: one file `0022_*.sql`, exactly one `CREATE TABLE` (`price_splits`), no ALTER/DROP/RENAME, `journal.entries[22].tag` equals the file name.
- [ ] **Step 3: Write the failing tests.**
  - `price-split-fakes.test.ts` (no DB), against `makeFakes()`:
    ```ts
    it('records a split with its bars and rewrites the last-close reference price', ...)
    // seed price_history AAA 2026-12-14 close 300_000n, 2026-12-15 close 152_000n; ib ref (AAA, 2026-12-15, 300_000n, 'last-close')
    // record({ ticker: 'aaa', effectiveOn: '2026-12-15', numerator: 2, denominator: 1 }, [bar('2026-12-14', 150_000n)], { tradeDate: '2026-12-15', price: 150_000n }) -> 'recorded'
    // listForTicker('AAA') -> one row, ticker 'AAA', source 'provider'; stored close of 2026-12-14 is 150_000n; the ref price is 150_000n, source still 'last-close'
    it('leaves a premarket reference price alone', ...)
    it('a second record of the same split writes nothing and answers exists', ...)  // bars differ in the second call; stored closes keep the first call's values
    it('recordOwner stores an owner row and touches no price; a second one for the day answers false', ...)
    it('record replaces an owner row: provider ratio and source, bars written, answers replaced-owner', ...)  // owner 3-for-2, provider 2-for-1 -> row 2, 1, 'provider'
    it('removeOwner deletes an owner row and refuses a provider row', ...)
    it('oldestDate is the first stored day, null for none', ...)
    ```
  - `db-price-splits.test.ts`: the same cases against the real repos, plus "upserts 1,200 bars in one record call".
- [ ] **Step 4: Run** `bun test apps/server/test/price-split-fakes.test.ts`. Expected: FAIL.
- [ ] **Step 5: Implement** `priceSplitRepo` and `oldestDate` in `repos-bars.ts` (tickers through `normTicker`; `record` reads the row of that ticker and day `FOR UPDATE` inside its transaction to tell the three outcomes apart; bars are upserted in chunks of 500 rows inside the transaction), the fakes, and the type surfaces.
- [ ] **Step 6: Run** `bun test apps/server/test` and `bun run typecheck`, then `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-price-splits.test.ts apps/server/test/migration-sql.test.ts`. Expected: PASS.
- [ ] **Step 7: Commit** `feat: price_splits table, recorded together with refreshed prices`.

---

### Task 3: The split recorder, and every price request feeding it

**Files:**
- Create: `apps/server/src/market/splits.ts`
- Modify: `apps/server/src/market/bars.ts`, `apps/server/src/pipeline/day.ts` (`DayDeps`), `apps/server/src/pipeline/close.ts`, `apps/server/src/main.ts`
- Modify: `apps/server/test/bars-fakes.ts`, `scripts/e2e.ts` (the bar source's new answer shape)
- Create: `apps/server/test/split-recorder.test.ts`, `apps/server/test/close-splits.test.ts`
- Modify: `apps/server/test/bars.test.ts`

**Interfaces:**
- Consumes: `SplitEvent`, `fetchDailyBarsAndSplits` (Task 1); `PriceSplitRepo`, `NewPriceSplit`, `oldestDate` (Task 2).
- Produces, in `market/splits.ts`:
  ```ts
  export type RecordSplits = (ticker: string, reported: readonly SplitEvent[]) => Promise<{ recorded: number; pending: number }>
  export interface SplitRecorderDeps {
    fetchBars: (ticker: string, from: ISODate, to: ISODate) => Promise<{ bars: OHLCBar[]; splits: SplitEvent[] }>
    repos: { priceHistoryRepo: { oldestDate(ticker: string): Promise<string | null>; listForTicker(ticker: string): Promise<{ tradeDate: string; close: bigint }[]> }; priceSplitRepo: PriceSplitRepo }
    today: () => ISODate
    /** `replacedOwner`: the provider's record replaced a split the owner had entered by hand. */
    onRecorded?: (split: NewPriceSplit, replacedOwner: boolean) => Promise<void>
  }
  export function makeSplitRecorder(deps: SplitRecorderDeps): RecordSplits
  ```
- Produces, in `DayDeps`: `fetchLastClose: (ticker: string) => Promise<{ date: ISODate; close: bigint; splits?: SplitEvent[] }>` and `recordSplits?: RecordSplits`.
- Changes `makeCachedBarReader` deps: `upstream: (ticker, from, to) => Promise<{ bars: OHLCBar[]; splits: SplitEvent[] }>` and optional `recordSplits?: RecordSplits`. The reader's own return type stays `Promise<OHLCBar[]>`.

Recorder rules:
- A reported split is ignored when it is already recorded with source `provider` (an owner's row for that day does not count: the provider's record replaces it), or when its day is after `today()`.
- For each remaining split, oldest first:
  - when a stored price of the ticker is dated before the split day: fetch bars from the oldest stored day through `prevTradingDay(today())`; `lastCloseRef` is `{ tradeDate: split day, price: close of the fetched bar dated prevTradingDay(split day) }`, or null without that bar; call `priceSplitRepo.record`; then `onRecorded`;
  - when none is (no stored price at all, or all of them on or after the split day): call `priceSplitRepo.record` with no bars and no `lastCloseRef`, without a fetch. Every price stored later comes adjusted from the provider, so the record keeps the rule true. `onRecorded` is not called for such a record (nothing the owner holds changed), unless it replaced an owner's split.
- After a refresh, stored days before the split that the answer did not cover are named in one warning (ticker, split day, how many); the split is still recorded.
- The cached bar reader asks newest first throughout: the uncached tail (today's unfinished prices) before the gaps, then the pieces of the gaps newest calendar year first, so that a later split is recorded before any older price of the same read is stored.
- The recorder never throws. A failed fetch or write is logged and counted in `pending`; a throw from `onRecorded` is logged and the split still counts as recorded.

- [ ] **Step 1: Write the failing recorder tests** in `split-recorder.test.ts` (over `makeFakes()`, with a fake `fetchBars` that records its calls):

```ts
it('records a new split with one refresh from the oldest stored day', ...)
// stored AAA 2026-12-01..2026-12-15, today '2026-12-16', reported [{ date: '2026-12-15', numerator: 2, denominator: 1 }]
// -> { recorded: 1, pending: 0 }; fetchBars called once with ('AAA', '2026-12-01', '2026-12-15'); onRecorded called with the split
it('ignores a split already recorded as the provider\'s and a future split', ...)   // each -> { recorded: 0, pending: 0 }, no fetch
it('records without a fetch when no stored price is dated before the split', ...) // a ticker with no prices; a split before the oldest stored day; a split on the oldest stored day -> { recorded: 1, pending: 0 }, no fetch, record called with [] and null
it('warns once when the refresh does not cover a stored day before the split, and still records', ...)
it('rewrites the last-close reference price of the split day from the refreshed close of the day before', ...)
it('a failed refresh records nothing and counts as pending', ...)   // fetchBars throws -> { recorded: 0, pending: 1 }, priceSplits empty, stored closes unchanged
it('a failed write counts as pending', ...)
it('a throwing onRecorded does not undo the record', ...)
it('two new splits are recorded oldest first', ...)
it('a split the owner entered is replaced by the provider\'s, and onRecorded is told', ...)   // onRecorded(split, true)
```

- [ ] **Step 2: Run** `bun test apps/server/test/split-recorder.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `makeSplitRecorder`.
- [ ] **Step 4: Write the failing caller tests.**
  - `close-splits.test.ts`, on `fetchClose(deps, ticker, today)`:
    ```ts
    it('hands the reported splits to the recorder before storing the close', ...)     // call order: recordSplits, then persistClose
    it('answers null and stores nothing while a reported split is pending', ...)      // recordSplits -> { recorded: 0, pending: 1 }
    it('a throwing recorder counts as pending', ...)
    it('works as before without splits and without a recorder', ...)
    ```
  - In `bars.test.ts` (update `makeUpstream` in `bars-fakes.ts` to answer `{ bars, splits }`, with `state.splits: SplitEvent[]`):
    ```ts
    it('hands a gap answer\'s splits to the recorder before storing its bars', ...)
    it('throws MarketDataError http and stores nothing from the answer while a split is pending', ...)
    it('records splits reported by the uncached tail request too', ...)
    ```
- [ ] **Step 5: Run** both files. Expected: FAIL.
- [ ] **Step 6: Implement** the two callers, and wire `main.ts`: one `recordSplits = makeSplitRecorder({ fetchBars: fetchDailyBarsAndSplits, repos, today: todayEt })` handed to `dayDeps.recordSplits` and to `makeCachedBarReader({ upstream: fetchDailyBarsAndSplits, recordSplits, ... })`. Update `scripts/e2e.ts` so its bar source answers `{ bars, splits: [] }`.
- [ ] **Step 7: Run** `bun test apps/server/test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 8: Commit** `feat: record a reported split with a refresh of the stored prices`.

---

### Task 4: The engine reads closes through the recorded splits

**Files:**
- Modify: `packages/strategies/src/ib/types.ts`, `packages/strategies/src/ib/replay.ts`, `packages/strategies/src/infinite-buying.ts`
- Modify: `packages/strategies/test/ib-replay.test.ts`
- Create: `packages/strategies/test/ib-close-at.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const IB_ENGINE_VERSION = 2
  /**
   * A recorded split of the ticker. `adjusted`: the stored closes are adjusted for it (a provider's split); false for a split
   * the owner entered, whose closes are stored as traded. `denied`: the run says it did not happen.
   */
  export interface IbPriceSplit { effectiveOn: ISODate; ratioNum: number; ratioDen: number; adjusted: boolean; denied: boolean }
  export function ibCloseAt(close: IbClose, priceSplits: readonly IbPriceSplit[], morning: ISODate): bigint
  export function ibReplay(i: { cycle: IbCycleParams; fills: readonly IbFill[]; corrections: readonly IbCorrection[]; holds: readonly IbHold[]; closes: readonly IbClose[]; priceSplits?: readonly IbPriceSplit[]; target: ISODate }): IbMorning
  ```
- `ibCloseAt`, for every split with `close.date < effectiveOn`: an `adjusted` split multiplies by `ratioNum / ratioDen` when `denied || morning < effectiveOn`; a split that is not `adjusted` multiplies by `ratioDen / ratioNum` when `!denied && morning >= effectiveOn`. All applicable ratios are combined in one `roundDiv`.
- With `priceSplits` given, the replay reads every close through `ibCloseAt` and split corrections convert no close. With `priceSplits` absent it converts as before, through the private `adjusted`. That fallback only keeps the server green until Task 5, which makes the field required and deletes `adjusted`.

- [ ] **Step 1: Write the failing tests.**

```ts
// ib-close-at.test.ts
const split = (denied = false, adjusted = true): IbPriceSplit => ({ effectiveOn: '2026-12-09', ratioNum: 2, ratioDen: 1, adjusted, denied })
it('a morning before the split sees the close in its own basis', () => {
  expect(ibCloseAt({ date: '2026-12-07', close: 50_000n }, [split()], '2026-12-08')).toBe(100_000n)
})
it('a morning on or after the split sees the close as stored', () => {
  expect(ibCloseAt({ date: '2026-12-07', close: 50_000n }, [split()], '2026-12-09')).toBe(50_000n)
  expect(ibCloseAt({ date: '2026-12-09', close: 53_000n }, [split()], '2026-12-10')).toBe(53_000n)
})
it('a denied split is read through on every morning, for closes before it only', () => {
  expect(ibCloseAt({ date: '2026-12-07', close: 50_000n }, [split(true)], '2026-12-10')).toBe(100_000n)
  expect(ibCloseAt({ date: '2026-12-09', close: 53_000n }, [split(true)], '2026-12-10')).toBe(53_000n)
})
it('an owner\'s split divides the earlier closes for the mornings from the split day on', () => {
  expect(ibCloseAt({ date: '2026-12-07', close: 100_000n }, [split(false, false)], '2026-12-08')).toBe(100_000n)
  expect(ibCloseAt({ date: '2026-12-07', close: 100_000n }, [split(false, false)], '2026-12-09')).toBe(50_000n)
  expect(ibCloseAt({ date: '2026-12-09', close: 53_000n }, [split(false, false)], '2026-12-10')).toBe(53_000n)
})
it('a denied owner\'s split converts nothing', () => {
  expect(ibCloseAt({ date: '2026-12-07', close: 100_000n }, [split(true, false)], '2026-12-10')).toBe(100_000n)
})
it('a 3-for-2 split converts by the fraction', ...)               // adjusted, close 40_000n, morning before -> 60_000n
it('a reverse split divides, rounding half up', ...)              // 1-for-4, close 30_001n -> 7_500n
it('two splits combine in one rounding', ...)
```

In `ib-replay.test.ts`: add `priceSplits?: IbPriceSplit[]` to `Opts` (passed through as given, so the existing test "a split adjusts the books and the stored closes as of the day" still exercises the fallback), and add:

```ts
it('over a split, modes and closes equal the same cycle on never-adjusted closes', ...)
// stored (adjusted) closes 12-07 50_000n, 12-08 52_000n, 12-09 53_000n; split correction 2-for-1 on 2026-12-09 and the matching price split.
// morning 2026-12-08: lastClose 100_000n. morning 2026-12-10: lastClose 53_000n, prevCloses [50_000n, 52_000n, 53_000n], books.shares doubled.
// The whole IbMorning of 2026-12-10 equals a run with pre-split fills entered already split and no correction.
it('a denied split leaves the books alone and reads the earlier closes unadjusted', ...) // morning 2026-12-10: prevCloses [100_000n, 104_000n, 53_000n]
it('an owner\'s split gives the same mornings on as-traded closes as a provider\'s split on adjusted closes', ...)
it('a split correction with an empty priceSplits list converts no close', ...)
```

- [ ] **Step 2: Run** `bun test packages/strategies/test/ib-close-at.test.ts packages/strategies/test/ib-replay.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Export `ibCloseAt` and `IbPriceSplit` from `infinite-buying.ts`.
- [ ] **Step 4: Run** `bun test packages/strategies`. Expected: PASS.
- [ ] **Step 5: Run** `bun test` and `bun run typecheck`. Expected: PASS (the server still uses the fallback).
- [ ] **Step 6: Commit** `feat: the IB replay reads stored closes through the recorded splits`.

---

### Task 5: An assumed split in the run's books

**Files:**
- Create: `apps/server/src/domain/ib/splits.ts`
- Modify: `apps/server/src/domain/ib/load.ts`, `entry.ts`, `view.ts`, `split-check.ts`, `apps/server/src/domain/dashboard.ts`, `apps/server/src/wire/ib-status.ts`, `apps/server/src/pipeline/ib-day.ts` (the `splitSuspected` call only)
- Modify: `packages/strategies/src/ib/replay.ts`, `packages/strategies/test/ib-replay.test.ts` (Step 4)
- Create: `apps/server/test/ib-splits.test.ts`
- Modify: `apps/server/test/ib-view.test.ts`, `dashboard.test.ts`, `wire-ib-status.test.ts`, `ib-day-split.test.ts`, `ib-fakes.ts` if a helper needs `priceSplits`

**Interfaces:**
- Consumes: `IbPriceSplit`, `ibCloseAt` (Task 4); `PriceSplitRow`, `PriceSplitRepo` (Task 2).
- Produces, in `load.ts`:
  ```ts
  export interface IbParts { run: IbRunRow; cycles: IbCycleRow[]; fills: IbFillRow[]; corrections: IbCorrectionRow[]; holds: IbHoldRow[]; closes: IbClose[]; priceSplits: PriceSplitRow[] }
  export interface IbLoadRepos extends Pick<IbRepos, ...as today> { priceHistoryRepo: ...as today; priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'> }
  export interface IbSlice { cycle: IbCycleParams; fills: IbFill[]; corrections: IbCorrection[]; holds: IbHold[]; closes: IbClose[]; priceSplits: IbPriceSplit[] }
  /** `corrections`: the run's correction rows to read, for a would-be write; the stored ones by default. */
  export function sliceOf(parts: IbParts, cycle: IbCycleRow, corrections?: readonly IbCorrectionRow[]): IbSlice
  ```
- Produces, in `splits.ts`:
  ```ts
  export interface IbSplitState { effectiveOn: ISODate; ratioNum: number; ratioDen: number; source: 'provider' | 'owner'; answer: 'split' | 'manual' | 'none' | null; correctionId: number | null }
  /** The recorded splits of the ticker dated on or after the latest cycle's start, oldest first, each with the run's answer. */
  export function splitStates(parts: Pick<IbParts, 'cycles' | 'priceSplits'>, corrections: readonly IbCorrectionRow[]): IbSplitState[]
  /** One computed split correction per unanswered state. Ids are negative and unique, so they never meet a stored id. */
  export function assumedCorrections(states: readonly IbSplitState[]): IbCorrection[]
  /** Every recorded split of the ticker; `adjusted` for a provider's; denied when the run has a `none` correction dated that day. */
  export function priceSplitsOf(priceSplits: readonly PriceSplitRow[], corrections: readonly IbCorrectionRow[]): IbPriceSplit[]
  ```
- `splitSuspected` gains `recorded: readonly { effectiveOn: string }[]` and answers false when a recorded split is dated after `prev2`.

Rules:
- A split is **answered** by the run's correction of kind `split`, `manual` or `none` dated exactly that day; with several, the one with the highest id.
- `sliceOf` for the **latest** cycle returns the cycle's stored corrections plus `assumedCorrections`; for an earlier cycle, the stored ones only. `priceSplits` is `priceSplitsOf` in both cases.
- `loadIbParts` loads `priceSplits` with the other lists. `checkCycleEnd` passes `slice.priceSplits` to `ibReplay`.
- `view.ts`: `inCurrentShares` is removed; the holding is valued at `ibCloseAt(newest close, slice.priceSplits, morning.date)`.
- Dashboard and `/status` build their parts with the ticker's recorded splits, so their books and (dashboard) close match the run page.

- [ ] **Step 1: Write the failing tests** in `ib-splits.test.ts` (fixtures as `ib-view.test.ts`; a run on TQQQ, cycle from 2026-12-01, a buy of 10 at 100.0000 on 2026-12-02, a recorded 2-for-1 split on 2026-12-08):

```ts
it('an unanswered split is assumed: 20 shares at 50.0000 from the split day', ...)   // ibBooks(slice...) -> shares 20, avg 500_000n; books as of morning 2026-12-07 still 10 at 1_000_000n
it('a split answer gives the same books and is no longer assumed', ...)              // splitStates -> answer 'split', correctionId set; slice.corrections has no negative id
it('a manual answer replaces the assumption with its numbers', ...)                  // manual 2026-12-08, 21 shares at 480_000n
it('a none answer denies it: books unchanged, price split denied', ...)             // shares 10; slice.priceSplits[0].denied === true
it('the newest of two answers on the day counts', ...)
it('a split before the latest cycle\'s start is neither assumed nor listed', ...)
it('a split on the cycle\'s first day with no shares is assumed and harmless', ...)  // shares 0, avg 0n, no throw
it('an earlier cycle is never given an assumed split', ...)
it('a 3-for-2 split of 5 shares is assumed as 7 shares', ...)                          // 5 at 90.0000 -> 7 shares, avg 600_000n
it('an owner\'s split is assumed like a provider\'s, and its price split is not adjusted', ...)
```

Add to the existing suites:
- `ib-view.test.ts`: "values the holding at the stored close after an assumed split" (20 shares x newest close); "a denied split values the old share count at the close read through the adjustment" (newest close dated before the split day).
- `dashboard.test.ts`: an IB run with an assumed split shows the doubled share count.
- `wire-ib-status.test.ts`: `/status` shows the doubled share count.
- `ib-day-split.test.ts`: "does not hold a run for a jump that a recorded split explains"; the existing band tests keep passing with `recorded: []`.

- [ ] **Step 2: Run** `bun test apps/server/test/ib-splits.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Follow the type errors from `bun run typecheck` through every hand-built `IbParts` (dashboard, ib-status, tests).
- [ ] **Step 4: Remove the fallback of Task 4:** make `priceSplits` required on `ibReplay`, delete the private `adjusted` in `packages/strategies/src/ib/replay.ts`, and delete the replay test "a split adjusts the books and the stored closes as of the day". Server tests that seeded unadjusted closes around a split correction now seed the adjusted closes and the recorded split.
- [ ] **Step 5: Run** `bun test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `feat: an IB run assumes a recorded split until it is answered`.

---

### Task 6: The three answers, and taking one back

**Files:**
- Modify: `apps/server/src/domain/ib/corrections.ts`, `entry-views.ts`, `repo-types.ts` (`IbCorrectionRepo`), `apps/server/src/db/repos-ib.ts`, `apps/server/src/http/routes/ib-entries.ts`
- Modify: `apps/server/test/ib-fakes.ts`, `http-ib-corrections.test.ts`, `db-ib.test.ts`
- Create: `apps/server/test/http-ib-split-answers.test.ts`

**Interfaces:**
- Consumes: `splitStates`, `sliceOf(parts, cycle, corrections)` (Task 5).
- Produces:
  ```ts
  // repo-types.ts
  export interface IbCorrectionRepo { listForRun(...); insert(...); deleteById(runId: number, id: number): Promise<void> }
  // corrections.ts
  export function removeIbSplitAnswer(run: IbRunRow, correctionId: number, deps: IbReadDeps): Promise<void>
  // entry-views.ts
  export interface IbCorrectionDto { ...as today; answersSplit: boolean }
  export function correctionDto(c: IbCorrectionRow, cycles: readonly IbCycleRow[], states: readonly IbSplitState[]): IbCorrectionDto
  ```
- Route: `DELETE /api/ib/runs/:id/corrections/:corrId` answers 204.
- `POST /api/ib/runs/:id/corrections` with `kind: 'split'` takes `{ kind, effectiveOn, note? }`; `ratioNum` and `ratioDen` are optional and, when given, must equal the recorded ones.

Rules for `addIbCorrection`:

| Body | Condition | Result |
| --- | --- | --- |
| `split` | no recorded split of the latest cycle on `effectiveOn` | 422 `ib-no-recorded-split` |
| `split`, `manual` or `none` dated a recorded split's day | that split already has an answer | 422 `ib-split-answered` |
| `split` | a ratio in the body differs from the record | 422 `ib-split-mismatch` |
| `split` | otherwise | booked with the recorded ratio |
| `none` with `effectiveOn` on an unanswered recorded split | | booked (the split is denied) |
| `none` otherwise | run not on split hold | 422 `ib-no-split-hold` (as today) |

- Every kind except a `none` that names no recorded split is checked: build the would-be rows, take `sliceOf(parts, cycle, wouldBe)`, then `checkBooks(slice, slice.fills, slice.corrections)` and `checkCycleEnd(...)`. The 1-to-1000 limit on ratio parts is dropped for `split` (the ratio comes from the record).
- The split hold is released as today.
- `removeIbSplitAnswer`, under the run lock: unknown id is `IbNotFoundError`; a correction that is not the current answer to a recorded split of the latest cycle is `DomainError('ib-correction-not-removable')`; the books without it (the split assumed again) pass the same two checks; then `deleteById` and `endWrite`.
- `answersSplit` is true for exactly the corrections `removeIbSplitAnswer` would accept.

- [ ] **Step 1: Write the failing tests** in `http-ib-split-answers.test.ts` (fixture: `ibSetup`, a run with 10 shares at 100.0000 bought 2026-12-02, `s.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1, recordedAt: '' })`, now Tuesday 2026-12-08 morning):

```ts
it('split as assumed books the recorded ratio and changes no figure', ...)
// GET detail before and after: books.shares 20 both times; POST { kind: 'split', effectiveOn: '2026-12-08' } -> 201; stored row ratioNum 2, ratioDen 1
it('refuses a split on a day with no recorded split', ...)            // 422 ib-no-recorded-split
it('refuses a ratio that differs from the record', ...)               // { ratioNum: 3, ratioDen: 1 } -> 422 ib-split-mismatch
it('no split denies it: the books go back to 10 shares', ...)         // POST { kind: 'none', effectiveOn: '2026-12-08' } -> 201; books.shares 10
it('fix shares and price answers it with the owner\'s numbers', ...)   // manual 21 @ '48.00' -> books.shares 21
it('refuses a second answer', ...)                                    // each kind -> 422 ib-split-answered
it('refuses no split when a later sell needs the assumed shares', ...) // sell 15 on 2026-12-09, then none on 2026-12-08 -> 422 ib-negative-shares; nothing stored
it('takes an answer back: the split is assumed again', ...)           // DELETE -> 204; corrections list no longer has it; books.shares 20
it('taking back a none answer is checked like a write', ...)
it('refuses to take back a cash correction, a hold answer, an unknown id', ...) // 422 ib-correction-not-removable, same, 404
it('lists answersSplit true only for the current answer', ...)
it('a none answer with no date still answers a split hold', ...)      // as today
```

Update `http-ib-corrections.test.ts`: every case that posts a free `split` now seeds the recorded split first or expects `ib-no-recorded-split`; the "no edit or delete" case becomes "no edit". Add `deleteById` to `ib-fakes.ts` and a `db-ib.test.ts` case for it.

- [ ] **Step 2: Run** the new file. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test apps/server/test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: answer an assumed split, and take the answer back`.

---

### Task 7: A split entered by hand

**Files:**
- Create: `apps/server/src/domain/ib/owner-split.ts`, `apps/server/test/http-ib-owner-split.test.ts`
- Modify: `apps/server/src/http/routes/ib-entries.ts`

**Interfaces:**
- Consumes: `PriceSplitRepo.recordOwner` / `removeOwner` (Task 2); `splitStates`, `sliceOf(parts, cycle, corrections)` (Task 5); the checks and the hold release of `addIbCorrection` (Task 6).
- Produces:
  ```ts
  export interface IbSplitDeps { repos: IbLoadRepos & { priceSplitRepo: PriceSplitRepo; ibRunRepo: IbRunRepo; ibCorrectionRepo: IbCorrectionRepo }; now: NyNow }
  /** Records the owner's split for the run's ticker and answers it for this run with a split correction; the correction id. */
  export function enterIbSplit(run: IbRunRow, body: unknown, deps: IbSplitDeps): Promise<number>
  /** Removes an owner's split that no IB run has answered. */
  export function removeIbOwnerSplit(run: IbRunRow, effectiveOn: string, deps: IbSplitDeps): Promise<void>
  ```
- Routes: `POST /api/ib/runs/:id/splits` with `{ effectiveOn, ratioNum, ratioDen, note? }` answers 201 `{ id }`; `DELETE /api/ib/runs/:id/splits/:date` answers 204. Errors map as the other entry routes do (422 with the code).

Rules for `enterIbSplit`, under the run lock:

| Condition | Result |
| --- | --- |
| `effectiveOn` is not a date, or after today | `invalid-date`, `correction-date-in-future` |
| a ratio part is not a whole number from 1 to 1,000,000, or the parts are equal | `invalid-ratio` |
| a split is already recorded for the ticker on that day (either source) | `ib-split-recorded` |
| the day is before the latest cycle's start | `ib-cycle-closed` |
| the books with the split fail `checkBooks` or `checkCycleEnd` | the code those checks throw; nothing is written |
| otherwise | the ratio is reduced to lowest terms; `recordOwner`, then the split correction; a split hold is released as a correction releases it |

- If the correction cannot be stored after `recordOwner` succeeded, `removeOwner` is called and the error is thrown on.

Rules for `removeIbOwnerSplit`, under the run lock:

| Condition | Result |
| --- | --- |
| no split recorded for the ticker on that day | `IbNotFoundError` (404) |
| the split's source is `provider` | `ib-split-not-removable` |
| any IB run on the ticker has a correction of kind `split`, `manual` or `none` dated that day | `ib-split-answered` |
| for this run, or any other active or paused IB run on the ticker, the books without the split fail `checkBooks` | `ib-split-in-use` |
| otherwise | `removeOwner` |

- [ ] **Step 1: Write the failing tests** in `http-ib-owner-split.test.ts` (fixture: `ibSetup`, a run with 10 shares at 90.0000 bought 2026-12-02, now Tuesday 2026-12-08 morning):

```ts
it('records the owner\'s split and answers it for the run', ...)
// POST /splits { effectiveOn: '2026-12-08', ratioNum: 3, ratioDen: 2 } -> 201; f.priceSplits = [{ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 3, denominator: 2, source: 'owner', ... }]
// the corrections list has a split 3-for-2 with answersSplit true; books.shares 15, avg 600_000n; no stored close changed
it('reduces the ratio to lowest terms', ...)                       // 6 and 4 -> 3 and 2 in both rows
it('a 3-for-2 split of 5 shares gives 7; fix shares and price then sets 8', ...)   // take the answer back, POST corrections manual 8 @ '56.25' -> books.shares 8
it('reads the closes before the split divided, for the mornings after it', ...)    // stored close 2026-12-07 900_000n; plan for 2026-12-08: lastClose 600_000n
it('releases a split hold', ...)                                   // paused with holdReason split-suspected -> active, hold closed
it('refuses a day that already has a recorded split', ...)         // provider row seeded -> 422 ib-split-recorded
it('refuses bad input', ...)                                       // ratio 0, 1.5, equal parts, 1_000_001; a future day; a malformed day
it('refuses a split that the books cannot carry, and records nothing', ...)
it('another IB run on the ticker assumes the owner\'s split', ...)
it('removes an owner\'s split once its answer is taken back', ...)   // DELETE corrections/:id, then DELETE /splits/2026-12-08 -> 204; f.priceSplits empty; books.shares 10
it('refuses to remove an answered split, a provider\'s split, an unknown day', ...) // 422 ib-split-answered, 422 ib-split-not-removable, 404
it('refuses to remove a split another run\'s books need', ...)     // the other run sold on the assumed share count -> 422 ib-split-in-use
it('the provider reporting it later replaces it', ...)             // recorder with the same day, 2-for-1 -> row source 'provider', ratio 2 and 1; the run's correction keeps 3-for-2
```

- [ ] **Step 2: Run** the new file. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test apps/server/test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: enter a split or reverse split by hand`.

---

### Task 8: An unanswered split blocks the next cycle

**Files:**
- Modify: `apps/server/src/domain/ib/cycles.ts`, `view.ts`, `runs.ts`, `resend.ts`, `apps/server/src/pipeline/ib-day.ts`, `packages/telegram/src/ib.ts`, `packages/telegram/src/i18n-ib.ts`
- Modify: `apps/server/test/ib-cycles.test.ts`, `ib-view.test.ts`, `ib-day-retry.test.ts`, `packages/telegram/test` (the IB rendering test file)

**Interfaces:**
- Produces:
  ```ts
  // cycles.ts
  export async function ensureCycle(run: IbRunRow, repos: IbLoadRepos, target: ISODate): Promise<{ parts: IbParts; cycle: IbCycleRow; morning: IbMorning; waiting: boolean }>
  // view.ts
  export interface IbPlanView { ...; blocked: 'paused' | 'no-close' | 'no-funds' | 'unsettled' | null }
  export function planView(i: { run: IbRunRow; cycle: IbCycleRow; morning: IbMorning; storedRef: IbRefPriceRow | null; date?: ISODate; waiting?: boolean }): IbPlanView
  // packages/telegram/src/ib.ts
  export function renderIbSkipped(v: { runId: number; name: string; ticker: string; date: string; reason?: 'no-data' | 'no-funds' | 'unsettled' }, lang: Lang): string
  ```
- `waiting` is true when the replay finds the latest cycle ended while that cycle has an unanswered split; no cycle is opened then. `planView` maps `cycle-ended` to `'unsettled'` when `waiting`, else `'no-funds'`. Every caller of `ensureCycle` / `readLocked` passes `waiting` on to `planView` and `buildIbDetail`.
- The 04:30 job, for a plan blocked `'unsettled'`: on a pass that is not the last, the run counts as `failed` (it is tried again) and nothing is logged or sent; on the last pass it gets a `skipped` log row, no hold, and the message below.
- New catalog key `ib-skipped-unsettled`:
  - en: `{name}  {ticker} — No orders today ({date}): the cycle looks finished, but a split is still assumed. Answer it on the run page to start the next cycle.`
  - ko: `{name}  {ticker} — 오늘({date}) 주문이 없습니다: 사이클이 끝난 것으로 보이지만 분할이 아직 가정 상태입니다. 런 페이지에서 답하면 다음 사이클이 시작됩니다.`

- [ ] **Step 1: Write the failing tests.**
  - `ib-cycles.test.ts`: "a sold-out cycle with an unanswered split opens no cycle and is waiting" (buy 10 on 12-02, recorded split 2-for-1 on 12-03, sell 20 on 12-04; `ensureCycle` for 12-07 -> `waiting: true`, one cycle row); "answering the split lets the next cycle open with the pool from the booked fills"; "a 1-for-20 reverse split that floors 10 shares to 0 after a sell is waiting, not ended".
  - `ib-view.test.ts`: `planView` gives `blocked: 'unsettled'` with `waiting`, `'no-funds'` without.
  - `ib-day-retry.test.ts`: "a waiting run is retried without a row or a message" (`{ sent: 0, paused: 0, skipped: 0, failed: 1 }`, no log row); "the last pass skips it with the unsettled message and no hold" (`skipped: 1`, one `skipped` row, `f.ib.holds` empty, the sent text is the en line above).
  - Telegram: `renderIbSkipped` with `reason: 'unsettled'` in en and ko.
- [ ] **Step 2: Run** those files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test apps/server/test packages/telegram` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: an unanswered split holds the next IB cycle`.

---

### Task 9: The 04:30 job asks for splits and explains an assumed one

**Files:**
- Modify: `apps/server/src/domain/ib/splits.ts`, `view.ts`, `day-log.ts`, `runs.ts`, `resend.ts`, `apps/server/src/pipeline/ib-day.ts`, `packages/telegram/src/ib.ts`, `packages/telegram/src/i18n-ib.ts`
- Modify: `apps/server/test/ib-day-fixture.ts`, `ib-day.test.ts`, `ib-day-split.test.ts`, `ib-view.test.ts`, the Telegram IB rendering test
- Create: `apps/server/test/ib-day-assumed-split.test.ts`

**Interfaces:**
- Consumes: `fetchClose` handing splits to `deps.recordSplits` (Task 3); `splitStates`, `sliceOf` (Task 5).
- Produces:
  ```ts
  // splits.ts
  export interface IbAssumedSplitView { effectiveOn: ISODate; ratioNum: number; ratioDen: number; source: 'provider' | 'owner'; sharesBefore: number; avgBefore: bigint | null; shares: number; avg: bigint | null }
  /** The unanswered splits of the latest cycle with the books of the split morning without and with each. */
  export function assumedSplitViews(parts: IbParts, cycle: IbCycleRow): IbAssumedSplitView[]
  // view.ts
  export interface IbPlanView { ...; assumedSplits: IbAssumedSplitView[] }
  export function planView(i: { ...as Task 8; assumedSplits?: IbAssumedSplitView[] }): IbPlanView    // [] by default, kept on every blocked plan too
  // packages/telegram/src/ib.ts
  export interface IbOrdersView { ...; assumedSplits: { effectiveOn: string; ratioNum: number; ratioDen: number; source: 'provider' | 'owner'; sharesBefore: number; avgBefore: bigint | null; shares: number; avg: bigint | null }[] }
  ```
- `avg` and `avgBefore` are null when the share count is 0. Because the plan's state is logged whole, each `ib_day_logs.state_json` now carries `assumedSplits`.
- `ibDaySetup` (fixture) gains `splits?: SplitEvent[]` (what `fetchLastClose` reports) and builds `deps.recordSplits` from the real `makeSplitRecorder` over the fakes, with `refreshed?: OHLCBar[]` as the bars its `fetchBars` answers.

Rules:
- At the start of every pass, before any run is planned, the job calls `fetchClose(deps, ticker, today)` once for each distinct ticker of the **active** IB runs. It never throws; its result is not used here (the per-run fetch of a missing close stays as it is).
- `renderIbOrders` puts, right after the head line, for each assumed split:
  - `ib-assumed-split` when it holds shares — en: `The provider reports a {num}-for-{den} split on {date}. Assumed until you answer: {shares} shares at {avg}, was {sharesBefore} at {avgBefore}.` ko: `가격 제공처가 {date}에 {num}대 {den} 분할을 보고했습니다. 답하기 전까지 가정합니다: {shares}주, 평단 {avg} (이전 {sharesBefore}주, {avgBefore}).`
  - `ib-assumed-split-flat` otherwise — en: `The provider reports a {num}-for-{den} split on {date}. Assumed until you answer; the run holds no shares.` ko: `가격 제공처가 {date}에 {num}대 {den} 분할을 보고했습니다. 답하기 전까지 가정합니다. 보유 주식은 없습니다.`
  - for a split with source `owner` (entered by hand on another run of the ticker), the same two lines start differently: `ib-assumed-split-owner` — en: `A {num}-for-{den} split on {date} was entered by hand. Assumed until you answer: {shares} shares at {avg}, was {sharesBefore} at {avgBefore}.` ko: `{date}의 {num}대 {den} 분할이 직접 입력되었습니다. 답하기 전까지 가정합니다: {shares}주, 평단 {avg} (이전 {sharesBefore}주, {avgBefore}).` and `ib-assumed-split-owner-flat` — en: `A {num}-for-{den} split on {date} was entered by hand. Assumed until you answer; the run holds no shares.` ko: `{date}의 {num}대 {den} 분할이 직접 입력되었습니다. 답하기 전까지 가정합니다. 보유 주식은 없습니다.`
  - then once, `ib-assumed-split-how` — en: `Answer with the button, or on the run page: split as assumed, fix shares and price, or no split.` ko: `버튼으로 답하거나 런 페이지에서 답하세요: 가정대로 분할, 주식 수와 평단 수정, 분할 없음.`
- The safety-net hold message changes its wording, since it now means the provider reports no split. `ib-split-head` — en: `⚠️ {name}  {ticker} — prices moved like a stock split, and the provider reports none. The run is paused.` ko: `⚠️ {name}  {ticker} — 가격이 주식 분할처럼 움직였지만 가격 제공처는 분할을 보고하지 않았습니다. 런을 일시정지했습니다.` Reword `ib-split-answer` in both languages so it names the three answers: enter the split by hand, fix shares and price, or no split.

- [ ] **Step 1: Write the failing tests** in `ib-day-assumed-split.test.ts`:

```ts
it('a split reported that morning is recorded, assumed and explained in that morning\'s orders', ...)
// run TQQQ with 10 shares at 100.0000 bought 2026-12-04; stored closes 12-04 1_000_000n, 12-07 1_000_000n;
// ibDaySetup({}, { splits: [{ date: '2026-12-08', numerator: 2, denominator: 1 }], refreshed: bars 12-04 and 12-07 at close 500_000n, close: { date: '2026-12-07', close: 500_000n }, premarket: 505_000n })
// -> { sent: 1, ... }; f.priceSplits has the split; the message contains
//    'The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer: 20 shares at $50.00, was 10 at $100.00.'
// the morning log row's state has shares 20 and assumedSplits[0] = { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, sharesBefore: 10, shares: 20, ... }
it('asks once per ticker of the active runs on every pass', ...)       // two runs on TQQQ, one on SOXL, one paused on UPRO -> fetched = ['TQQQ', 'SOXL'] before any plan
it('a flat run gets the holds-no-shares line', ...)
it('an answered split is not explained', ...)
it('an owner\'s split assumed by another run uses the entered-by-hand line', ...)
it('a pending split leaves the close missing, so the run is retried', ...)   // refresh throws -> { failed: 1 }, nothing sent
it('the safety net still holds a run when the provider reports nothing', ...) // existing split-hold case, with the reworded head line
```

Plus: `ib-view.test.ts` "the plan carries the assumed splits, also when blocked"; Telegram rendering of the three lines in en and ko.

- [ ] **Step 2: Run** the new file. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test apps/server/test packages/telegram` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the IB morning job records a reported split and explains the assumption`.

---

### Task 10: The "Split as assumed" button

**Files:**
- Modify: `apps/server/src/wire/broadcast.ts`, `apps/server/src/pipeline/day.ts` (`DayDeps.send`), `apps/server/src/http/app.ts` (`HttpDeps.send`), `apps/server/src/pipeline/ib-day.ts`, `apps/server/src/domain/ib/resend.ts`, `apps/server/src/http/routes/ib-log.ts`, `apps/server/src/main.ts`
- Modify: `packages/telegram/src/bot.ts`, `packages/telegram/src/i18n-ib.ts`
- Create: `apps/server/src/wire/ib-actions.ts`, `apps/server/test/wire-ib-actions.test.ts`
- Modify: `apps/server/test/broadcast.test.ts`, `ib-day-assumed-split.test.ts`, `http-ib-log.test.ts`, the bot test in `packages/telegram/test`

**Interfaces:**
- Consumes: `addIbCorrection` with `{ kind: 'split', effectiveOn }` (Task 6); `IbPlanView.assumedSplits` (Task 9).
- Produces:
  ```ts
  // wire/broadcast.ts
  export type NoticeText = string | { record: string; send: string[]; extra?: Record<string, unknown> }   // `extra` goes with the last chunk only
  // BroadcastDeps.send, DayDeps.send, HttpDeps.send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  // packages/telegram/src/bot.ts
  export function buildIbSplitKeyboard(runId: number, splits: { effectiveOn: string; label: string }[])
  //   -> { inline_keyboard: one row per split: [{ text: label, callback_data: `ib:s:${runId}:${effectiveOn}` }] }
  export interface BotDeps { ...; onIbAction(chatId: string, cbData: string): Promise<void> | void }
  // wire/ib-actions.ts
  export interface IbActionDeps { repos: IbLoadRepos; send: (chatId: string, text: string) => Promise<void>; lang: Lang; today: () => string; now?: () => Date }
  export function makeIbActions(deps: IbActionDeps): { onIbAction(chatId: string, cbData: string): Promise<void> }
  // domain/ib/resend.ts
  export function logIbPlan(...): Promise<'blocked' | { logId: number; chunks: string[]; assumedSplits: IbAssumedSplitView[] }>
  ```

Rules:
- The bot hands every callback whose data starts with `ib:` to `onIbAction`, unless the chat is blocked by a parked photo (`deps.blocked`), exactly as other presses are held back. `cs:` and `yes:`/`no:` presses reach their handlers unchanged.
- The morning message and a resend carry the keyboard when the plan has assumed splits. Button label: `ib-btn-split-assumed` (en `Split as assumed`, ko `가정대로 분할`) for one split; `ib-btn-split-assumed-dated` (en `Split as assumed ({date})`, ko `가정대로 분할 ({date})`) when there are several.
- `onIbAction` accepts `/^ib:s:(\d+):(\d{4}-\d{2}-\d{2})$/` and books the answer through `addIbCorrection`. Replies:

  | Outcome | Key | en | ko |
  | --- | --- | --- | --- |
  | booked | `ib-split-confirmed` | `{name}  {ticker} — The {num}-for-{den} split of {date} is booked as assumed. No figure changes.` | `{name}  {ticker} — {date}의 {num}대 {den} 분할을 가정대로 기록했습니다. 수치는 바뀌지 않습니다.` |
  | `ib-split-answered` | `ib-split-already` | `That split is already answered.` | `이미 답한 분할입니다.` |
  | unknown run, or `ib-no-recorded-split` | `ib-split-gone` | `There is no such split to answer any more.` | `답할 분할이 더 이상 없습니다.` |
  | any other failure, or unreadable data | `ib-action-failed` | `That did not work. Answer on the run page.` | `처리하지 못했습니다. 런 페이지에서 답하세요.` |

- [ ] **Step 1: Write the failing tests.**
  - `broadcast.test.ts`: "sends `extra` with the last chunk only"; "a plain string notice sends no extra".
  - Bot test: "an `ib:` press reaches onIbAction"; "an `ib:` press in a blocked chat reaches nothing"; "yes/no and cs presses are routed as before".
  - `wire-ib-actions.test.ts`: one case per row of the table (the booked case asserts the stored correction has ratio 2 and 1 and the reply in en and ko), plus "`ib:s:5:2026-13-40` and `ib:x:1` answer ib-action-failed".
  - `ib-day-assumed-split.test.ts`: the morning message's last chunk is sent with `reply_markup` equal to `buildIbSplitKeyboard(runId, [{ effectiveOn: '2026-12-08', label: 'Split as assumed' }])`; a morning without an assumed split is sent with no extra.
  - `http-ib-log.test.ts`: a resend with an assumed split carries the same keyboard.
- [ ] **Step 2: Run** those files. Expected: FAIL.
- [ ] **Step 3: Implement,** and wire `onIbAction` into `createBot` in `main.ts`.
- [ ] **Step 4: Run** `bun test apps/server/test packages/telegram` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: answer an assumed split from the Telegram message`.

---

### Task 11: The owner is told about every recorded split

**Files:**
- Create: `apps/server/src/wire/split-notice.ts`, `apps/server/test/split-notice.test.ts`
- Modify: `packages/telegram/src/i18n.ts`, `packages/telegram/src/digest.ts` or a new `packages/telegram/src/splits.ts` (the renderer; pick the file that keeps both under ~300 lines), `apps/server/src/main.ts`
- Create or modify: the matching Telegram rendering test

**Interfaces:**
- Consumes: `SplitRecorderDeps.onRecorded` (Task 3), `broadcastNotice`.
- Produces:
  ```ts
  // packages/telegram
  export interface SplitRecordedView { ticker: string; effectiveOn: string; numerator: number; denominator: number; replacedOwner: boolean; ib: { id: number; name: string }[]; other: { id: number; name: string }[] }
  export function renderSplitRecorded(v: SplitRecordedView, lang: Lang): string
  // wire/split-notice.ts
  export function makeSplitNotice(deps: {
    repos: { runRepo: { list(): Promise<{ id: number; name: string; ticker: string; status: string }[]> }; vrRunRepo: { list(): ...same }; ibRunRepo: { list(): ...same }; notificationRepo: BroadcastDeps<null>['notificationRepo'] }
    allowedChatIds: string[]; send: (chatId: string, text: string) => Promise<void>; lang: Lang
  }): (split: NewPriceSplit, replacedOwner: boolean) => Promise<void>
  ```
- The notice is a system notice (`runId` null) of kind `price-split`. Runs listed are the active and paused ones on that ticker, as `#<id> <name>`, comma separated.
- Lines:

  | Key | en | ko |
  | --- | --- | --- |
  | `split-recorded-head` | `{ticker}: the provider reports a {num}-for-{den} split on {date}. The stored prices were refreshed.` | `{ticker}: 가격 제공처가 {date}에 {num}대 {den} 분할을 보고했습니다. 저장된 가격을 새로 받았습니다.` |
  | `split-recorded-head-replaced` (instead of the head, when `replacedOwner`) | `{ticker}: the provider now reports a {num}-for-{den} split on {date}. It replaces the split entered by hand. The stored prices were refreshed.` | `{ticker}: 가격 제공처가 이제 {date}의 {num}대 {den} 분할을 보고합니다. 직접 입력한 분할을 대체했고, 저장된 가격을 새로 받았습니다.` |
  | `split-recorded-ib` (when any) | `IB runs assume it until you answer: {list}.` | `IB 런은 답하기 전까지 분할을 가정합니다: {list}.` |
  | `split-recorded-other` (when any) | `MR and VR runs are not adjusted for splits; check their books: {list}.` | `MR과 VR 런은 분할을 반영하지 않습니다. 장부를 확인하세요: {list}.` |
  | `split-recorded-none` (when no run) | `No active or paused run trades it.` | `이 종목을 거래하는 활성 또는 일시정지 런이 없습니다.` |

- [ ] **Step 1: Write the failing tests:** rendering of each combination in en and ko, the replaced-owner head included; `split-notice.test.ts`: "names the IB runs and the MR and VR runs of the ticker, active and paused only", "a ticker nobody trades gets the none line", "stores one notification of kind price-split with no run".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement,** and pass `onRecorded: makeSplitNotice(...)` to the recorder in `main.ts`.
- [ ] **Step 4: Run** `bun test apps/server/test packages/telegram` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: tell the owner when a split is recorded`.

---

### Task 12: Closed cycles stand on their own records

**Files:**
- Modify: `apps/server/src/domain/ib/view.ts`, `day-log.ts`, `apps/server/src/http/routes/ib-log.ts`
- Modify: `apps/server/test/ib-view.test.ts`, `http-ib-log.test.ts`, `ib-log-check.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface IbLaterSplit { effectiveOn: ISODate; ratioNum: number; ratioDen: number }
  export interface IbCycleView { ...; laterSplits: IbLaterSplit[] }       // recorded splits dated after endDate; [] for the open cycle
  export interface IbLogDto { ...; checkable: boolean; laterSplits: IbLaterSplit[] }
  export function logDto(r: IbDayLogRow, ctx: { cycles: readonly IbCycleView[]; runClosed: boolean }): IbLogDto
  ```
- A log row belongs to the last cycle whose start date is on or before its trade date (the rule `checkLog` uses today). `checkable` is true when that cycle is the latest one and the run is not closed.
- `GET /api/ib/runs/:id/log/:logId/check` answers 409 `{ error: 'ib-log-not-checkable' }` for a row that is not checkable.

- [ ] **Step 1: Write the failing tests.**
  - `ib-view.test.ts`: "an ended cycle lists the splits recorded after its last fill; the open cycle lists none"; "an ended cycle's view is the same whatever closes are stored" (`cycleViews` with `closes: []` equals `cycleViews` with seeded closes, for the ended cycle).
  - `http-ib-log.test.ts`: "a row of an earlier cycle is not checkable and carries the later split"; "the check route answers 409 for it"; "a row of the latest cycle of an active run is checkable"; "no row of a closed run is checkable".
  - `ib-log-check.test.ts`: the case "cycle 1 row while cycle 2 is current" moves to the route test as a refusal; keep `checkLog` itself unchanged.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The list handler loads the run's parts once per request.
- [ ] **Step 4: Run** `bun test apps/server/test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: closed IB cycles are not re-checked against stored prices`.

---

### Task 13: Web — the assumed-split banner and the answers

**Files:**
- Create: `apps/web/src/components/ib/IbSplitBanner.tsx`, `IbSplitBanner.test.tsx`
- Modify: `apps/web/src/components/ib/IbSplitDialog.tsx`, `IbHoldBanner.tsx`, `IbHoldBanner.test.tsx`, `IbManualDialog.tsx`, `IbCorrectionsPanel.tsx`, `IbCorrectionsPanel.test.tsx`, `apps/web/src/pages/IbRun.tsx`, `IbRun.test.tsx`
- Modify: `apps/web/src/api.ib.ts`, `api.ib.types.ts`, `api.ib.test.ts`, `apps/web/src/testing/ib.ts`, `testing/ibEntries.ts`, `apps/web/src/i18n/en.json`, `ko.json`

**Interfaces:**
- Consumes: `plan.assumedSplits` in the run detail (Task 9), `answersSplit` and the DELETE route (Task 6), the `/splits` routes (Task 7).
- Produces:
  ```ts
  // api.ib.types.ts
  export interface IbAssumedSplitDto { effectiveOn: string; ratioNum: number; ratioDen: number; source: 'provider' | 'owner'; sharesBefore: number; avgBefore: string | null; shares: number; avg: string | null }
  // IbPlanDto gains assumedSplits: IbAssumedSplitDto[]; IbCorrectionDto gains answersSplit: boolean
  export type IbCorrectionInput = | { kind: 'split'; effectiveOn: string; note?: string } | ...the other three as today
  // api.ib.ts
  removeCorrection(id: number, correctionId: number): Promise<void>      // DELETE /api/ib/runs/:id/corrections/:correctionId
  enterSplit(id: number, s: { effectiveOn: string; ratioNum: number; ratioDen: number }): Promise<{ id: number }>   // POST /api/ib/runs/:id/splits
  removeSplit(id: number, effectiveOn: string): Promise<void>            // DELETE /api/ib/runs/:id/splits/:effectiveOn
  // IbSplitBanner.tsx
  export function IbSplitBanner(props: { runId: number; splits: IbAssumedSplitDto[]; today: string; onChanged: () => void })
  // IbManualDialog gains an optional prop fixedDate?: string (the date field shows it read-only)
  ```

Behaviour:
- `IbSplitBanner` renders nothing for no splits. Per split it shows the text and three buttons with test ids `ibSplitAsAssumed-<date>`, `ibSplitFix-<date>`, `ibSplitNo-<date>`:
  - **Split as assumed** posts `{ kind: 'split', effectiveOn }`.
  - **Fix shares and price** opens `IbManualDialog` with `fixedDate`.
  - **No split** asks for confirmation, then posts `{ kind: 'none', effectiveOn }`.
  A split with source `owner` uses the `textOwner` wording and has a fourth button, **Remove this split** (`ibSplitRemove-<date>`), which asks for confirmation and calls `removeSplit`.
  Each success calls `onChanged`; errors show through `errorText(err, t, 'ibErr')`.
- `IbRunPage` renders it directly under the hold banner with `data.plan.assumedSplits`.
- `IbSplitDialog` stays where it is today (the hold banner's "Enter split ratio" and the Corrections tab's "Split" button) but saves through `enterSplit` instead of `addCorrection`; its ratio fields accept whole numbers from 1 to 1,000,000.
- `IbCorrectionsPanel` gains a "Take back" button (`ibCorrTakeBack-<id>`) on rows with `answersSplit`, which confirms, calls `removeCorrection`, reloads and calls `onChanged`.
- Catalog changes (slot each key in `localeCompare` order, both files):

  | Key | en | ko |
  | --- | --- | --- |
  | `ib.corrAppendOnly` (reworded) | `Corrections cannot be edited. An answer to a split can be taken back; to fix any other correction, add another.` | `정정은 수정할 수 없습니다. 분할에 대한 답은 취소할 수 있고, 다른 정정은 새 정정을 추가해 바로잡습니다.` |
  | `ib.corrTakeBack` | `Take back` | `답 취소` |
  | `ib.corrTakeBackConfirm` | `Take this answer back? The split is assumed again until you answer.` | `이 답을 취소할까요? 다시 답할 때까지 분할을 가정합니다.` |
  | `ib.hold.text` (reworded) | `This run is paused because prices moved like a stock split and the price provider reports none. Enter the split, fix the shares and average price, or say there was no split, before it can run again.` | `가격이 주식 분할처럼 움직였지만 가격 제공처가 분할을 보고하지 않아 런을 일시정지했습니다. 분할을 입력하거나, 주식 수와 평단을 고치거나, 분할이 없었다고 답해야 다시 실행됩니다.` |
  | `ib.split.hint` (reworded) | `A 2-for-1 split is 2 new shares for 1 old; a 1-for-4 reverse split is 1 new for 4 old. Use whole numbers: a 1.5-for-1 split is 3 new for 2 old. If your broker's result is not what the ratio gives, use Fix shares and price afterwards.` | `2대 1 분할은 기존 1주가 새 2주, 1대 4 병합은 기존 4주가 새 1주입니다. 정수로 입력하세요: 1.5대 1 분할은 기존 2주가 새 3주입니다. 증권사 결과가 비율과 다르면 이후에 주식 수와 평단 수정을 사용하세요.` |
  | `ib.splitAssumed.remove` | `Remove this split` | `이 분할 삭제` |
  | `ib.splitAssumed.removeConfirm` | `Remove the split you entered? Prices and share counts are read as if it had never been entered.` | `직접 입력한 분할을 삭제할까요? 가격과 주식 수는 입력하지 않았던 것처럼 읽습니다.` |
  | `ib.splitAssumed.textOwner` | `A {num}-for-{den} split on {date} was entered by hand. Until you answer, the run assumes it: {shares} shares at {avg}, was {sharesBefore} at {avgBefore}.` | `{date}의 {num}대 {den} 분할이 직접 입력되었습니다. 답하기 전까지 분할이 있었다고 가정합니다: {shares}주, 평단 {avg} (이전 {sharesBefore}주, {avgBefore}).` |
  | `ib.splitAssumed.textOwnerFlat` | `A {num}-for-{den} split on {date} was entered by hand. Until you answer, the run assumes it; it holds no shares.` | `{date}의 {num}대 {den} 분할이 직접 입력되었습니다. 답하기 전까지 분할이 있었다고 가정합니다. 보유 주식은 없습니다.` |
  | `ibErr.ib-split-in-use` | `A run's books need this split. Correct that run first.` | `이 분할이 필요한 런이 있습니다. 그 런을 먼저 바로잡으세요.` |
  | `ibErr.ib-split-not-removable` | `Only a split entered by hand can be removed.` | `직접 입력한 분할만 삭제할 수 있습니다.` |
  | `ibErr.ib-split-recorded` | `A split is already recorded for that day. Answer that one.` | `그날에는 이미 분할이 기록되어 있습니다. 그 분할에 답하세요.` |
  | `ib.splitAssumed.confirm` | `Split as assumed` | `가정대로 분할` |
  | `ib.splitAssumed.noSplitConfirm` | `Say there was no split? The run goes back to its old share count and reads prices as if they had not been adjusted.` | `분할이 없었다고 답할까요? 런은 이전 주식 수로 돌아가고 가격은 조정되지 않은 것으로 읽습니다.` |
  | `ib.splitAssumed.text` | `The price provider reports a {num}-for-{den} split on {date}. Until you answer, the run assumes it: {shares} shares at {avg}, was {sharesBefore} at {avgBefore}.` | `가격 제공처가 {date}에 {num}대 {den} 분할을 보고했습니다. 답하기 전까지 분할이 있었다고 가정합니다: {shares}주, 평단 {avg} (이전 {sharesBefore}주, {avgBefore}).` |
  | `ib.splitAssumed.textFlat` | `The price provider reports a {num}-for-{den} split on {date}. Until you answer, the run assumes it; it holds no shares.` | `가격 제공처가 {date}에 {num}대 {den} 분할을 보고했습니다. 답하기 전까지 분할이 있었다고 가정합니다. 보유 주식은 없습니다.` |
  | `ib.splitAssumed.title` | `A split is assumed` | `분할을 가정하고 있습니다` |
  | `ibErr.ib-correction-not-removable` | `Only an answer to a reported split can be taken back.` | `보고된 분할에 대한 답만 취소할 수 있습니다.` |
  | `ibErr.ib-no-recorded-split` | `The price provider reports no split on that day.` | `가격 제공처가 그날 분할을 보고하지 않았습니다.` |
  | `ibErr.ib-split-answered` | `That split is already answered. Take the answer back first.` | `이미 답한 분할입니다. 먼저 답을 취소하세요.` |
  | `ibErr.ib-split-mismatch` | `The ratio does not match the split the price provider reports.` | `비율이 가격 제공처가 보고한 분할과 다릅니다.` |

  No key is removed.

- [ ] **Step 1: Write the failing tests.**
  - `IbSplitBanner.test.tsx`: "renders nothing without splits"; "shows the assumed figures" (`2-for-1`, `20 shares at $50.00, was 10 at $100.00`); "Split as assumed posts the answer and reloads" (`{ kind: 'split', effectiveOn: '2026-12-08' }`); "No split asks first, then posts none with the date"; "Fix shares and price opens the dialog with the date fixed and posts manual"; "shows a refusal" (422 `ib-split-answered`); "a flat run shows the no-shares text".
  - `IbSplitBanner.test.tsx`, for a split with source `owner`: the entered-by-hand text; "Remove this split asks first, then deletes and reloads" (`DELETE /api/ib/runs/5/splits/2026-12-08`); a provider's split has no remove button.
  - `IbHoldBanner.test.tsx`: "Enter split ratio" now posts `{ effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1 }` to `/api/ib/runs/5/splits`; "accepts 3 for 2"; the other two answers as before.
  - `IbCorrectionsPanel.test.tsx`: "only an answer to a split has a Take back button"; "Take back confirms, deletes and reloads"; the "Split" add button saves through `/splits`. Replace the test that pinned zero row buttons.
  - `IbRun.test.tsx`: the banner appears for a detail with `plan.assumedSplits`.
  - `api.ib.test.ts`: `removeCorrection` hits `DELETE /api/ib/runs/5/corrections/9`; `enterSplit` and `removeSplit` hit their routes.
- [ ] **Step 2: Run** `bun test apps/web`. Expected: FAIL in the new cases.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test apps/web` and `bun run typecheck`. Expected: PASS, including `catalog.test.ts`.
- [ ] **Step 5: Commit** `feat: answer an assumed split on the IB run page`.

---

### Task 14: Web — remarks on closed cycles, the check button, the waiting state

**Files:**
- Modify: `apps/web/src/components/ib/IbCyclesPanel.tsx`, `IbLogEntry.tsx`, and their tests; the component that words a blocked plan (search for the text of `no-funds` in `components/ib/`), `apps/web/src/api.ib.types.ts`, `apps/web/src/testing/ib.ts`, `testing/ibEntries.ts`, `apps/web/src/i18n/en.json`, `ko.json`

**Interfaces:**
- Consumes: `laterSplits` on cycles and log entries, `checkable` (Task 12); `blocked: 'unsettled'` (Task 8).
- Produces: `IbCycleDto.laterSplits: { effectiveOn: string; ratioNum: number; ratioDen: number }[]`; `IbLogDto.checkable: boolean` and `laterSplits`; `IbBlocked` gains `'unsettled'`.
- Catalog:

  | Key | en | ko |
  | --- | --- | --- |
  | `ib.laterSplit` | `The stock split {num}-for-{den} on {date}, after this cycle. Prices and share counts here are as they were then.` | `이 사이클 이후 {date}에 {num}대 {den} 분할이 있었습니다. 여기의 가격과 주식 수는 당시 기준입니다.` |
  | `ib.logNotCheckable` | `This row belongs to an earlier cycle or a closed run and cannot be re-checked.` | `이전 사이클이나 종료된 런의 기록이라 다시 확인할 수 없습니다.` |
  | `ibErr.ib-log-not-checkable` | same as `ib.logNotCheckable` | same |
  | the blocked text for `unsettled`, named like the existing one for `no-funds` | `The cycle looks finished, but a split is still assumed. Answer it to start the next cycle.` | `사이클이 끝난 것으로 보이지만 분할이 아직 가정 상태입니다. 답하면 다음 사이클이 시작됩니다.` |

- [ ] **Step 1: Write the failing tests:** `IbCyclesPanel` "an ended cycle with a later split shows the remark under its row; the open cycle shows none"; `IbLogEntry` "a checkable entry has the check button", "an entry that is not checkable shows the note and no button", "an entry with a later split shows the remark"; the blocked-plan component "words the waiting state".
- [ ] **Step 2: Run** `bun test apps/web`. Expected: FAIL in the new cases.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test apps/web` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: remarks for IB cycles that a later split follows`.

---

### Task 15: Upgrade step for runs that already have a split correction

**Files:**
- Create: `apps/server/src/market/known-splits.ts`, `apps/server/test/known-splits.test.ts`
- Modify: `apps/server/src/main.ts`

**Interfaces:**
- Consumes: `RecordSplits` (Task 3), `fetchDailyBarsAndSplits` (Task 1).
- Produces:
  ```ts
  export function recordKnownSplits(deps: {
    repos: { ibRunRepo: Pick<IbRunRepo, 'list'>; ibCorrectionRepo: Pick<IbCorrectionRepo, 'listForRun'>; priceHistoryRepo: { oldestDate(ticker: string): Promise<string | null> }; priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker' | 'recordOwner'> }
    fetchBars: SplitRecorderDeps['fetchBars']; recordSplits: RecordSplits; today: () => ISODate; warn: (line: string) => void
  }): Promise<void>
  ```
- For each ticker where an IB run has a `split` correction with no recorded split on that day: fetch from the oldest stored day through `prevTradingDay(today())` and hand the reported splits to `recordSplits`. Each such correction still without a recorded split afterwards (the provider does not report it, or the fetch failed) is recorded as the owner's split with the correction's ratio (`priceSplitRepo.recordOwner`): piece 1 read the closes around such a correction exactly as the owner's-split rule does, so the run's figures do not change. One `warn` line names the run id, ticker and day of each. It never throws.
- `main.ts` starts it after `startJobs`, not awaited: `void recordKnownSplits({ ..., warn: (l) => console.warn(`[splits] ${l}`) })`.

- [ ] **Step 1: Write the failing tests:** "records the provider's split for a run that has the correction"; "does nothing when every split correction has its record" (no fetch); "records the owner's split, with a warning, when the provider reports no split on that day"; "a failing fetch records the owner's split and does not throw"; "the replay of such a run gives the same morning before and after the step"; "one fetch per ticker, whatever the number of runs".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test apps/server/test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: record the splits of existing IB split corrections at start`.

---

### Task 16: End-to-end smoke and the project documents

**Files:**
- Modify: `scripts/e2e-ib-kit.ts`, `scripts/e2e-ib.ts` (and `scripts/e2e-ib-end.ts` if the split step lives there), `scripts/e2e.ts`
- Modify: `AGENTS.md`, `README.md` (only where it describes the split hold or stored closes)
- Create: `docs/superpowers/followups/2026-11-29-ib-splits-followups.md`

**Interfaces:**
- Consumes: everything above. The kit gets a `SPLITS: Record<string, { numerator: number; denominator: number }>` table next to `CLOSE` and `PRE`; its `fetchLastClose` reports them, and its `deps(day)` carries a `recordSplits` built from `makeSplitRecorder` whose `fetchBars` answers the `CLOSE` table divided by the ratio for the days before the split.

- [ ] **Step 1: Replace the old split step** ("a split hold answered by a correction") in the IB smoke with:
  1. the provider reports a 2-for-1 split on a morning: `price_splits` has the row, the stored closes before it are halved, the morning message carries the assumption line and the button, the run is still active, and the run detail shows the doubled share count;
  2. the dashboard's IB value equals doubled shares times the newest close plus cash;
  3. "Split as assumed" through the route changes no figure;
  4. the answer is taken back, then "no split" is posted: the share count is the old one and the plan's closes are the unadjusted ones;
  5. that answer is taken back and the split answered as assumed again, so the rest of the smoke runs on the split books;
  6. a safety-net hold: a close at two thirds with no reported split pauses the run; the owner enters a 3-for-2 split by hand: the run resumes, `price_splits` has the owner's row, no stored close changed, the plan reads the earlier closes divided, and a holding that does not divide evenly is rounded down and then set with "fix shares and price";
  6a. a second hold answered "no split" resumes the run with its books unchanged;
  7. after cycle 2 exists, the log of cycle 1 is not checkable and its cycle row lists the later split.
- [ ] **Step 2: Run** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. Expected: every step `ok`, exit code 0.
- [ ] **Step 3: Update `AGENTS.md`:** the overview sentence on IB; the repo map (`market/splits.ts`, `market/known-splits.ts`, `domain/ib/splits.ts`, `domain/ib/owner-split.ts`, `wire/ib-actions.ts`, `wire/split-notice.ts`, migration `0022`, the new test files, the web components added and removed); the Commands paragraph on migrations (`0022`); and these conventions, replacing the ones they contradict:
  - `price_splits` is a shared table. `price_history` holds the provider's split-adjusted figures and is adjusted for exactly the splits in `price_splits`; the two are written together (`market/splits.ts`), from every price request.
  - The IB replay reads a stored close through `ibCloseAt` with the ticker's recorded splits; a run denies a split with a `none` correction dated that day.
  - A recorded split of a run's latest cycle with no `split`, `manual` or `none` correction dated that day is assumed: computed, never stored. A `split` correction is only ever the answer to a recorded split, and an answer can be deleted.
  - The owner can enter a split by hand (`domain/ib/owner-split.ts`): it is recorded with source `owner`, no stored price changes, and the replay divides the closes before it for the mornings after it. A provider's later report of the same day replaces it.
  - The safety-net split hold of the 04:30 job trips only when no split is recorded for the two days.
  - Nothing shown for a closed IB cycle reads `price_history`; a log row is re-checked only in the latest cycle of a run that is not closed.
- [ ] **Step 4: Write the followups file** with: what the branch does; which points of issues #140 and #138 it settles and which stay open (the table of the spec's "What this settles"); the limits of the spec's "Limits that remain"; and a deploy note: "deploy the web build and the server together: the run detail's plan gains `assumedSplits`, and the corrections route no longer accepts a free split ratio".
- [ ] **Step 5: Run** `bun test`, `bun run typecheck`, and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. Expected: PASS, 0 fail.
- [ ] **Step 6: Commit** `docs: IB splits in the smoke, AGENTS.md and the followups`.
