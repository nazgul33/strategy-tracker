# Candle Holds That End By Themselves Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A held ticker's hold starts only on a real change of terms, ends by itself whenever the stored candles and the provider's prices agree again, shows the owner why, and has a "Start again" button for the rest.

**Architecture:** The hold's evidence is three columns on `price_bar_tickers`. `collectBars` judges a change of terms by the majority of the compared candles and, when a held ticker's answer overlaps nothing stored, by the provider's daily closes. The status route adds `hold` and `why`; a new route restarts a held ticker; the Settings table shows both and the button.

**Tech Stack:** Bun, TypeScript, drizzle-orm on MariaDB, Hono, React, the en/ko catalogs.

**Spec:** `docs/superpowers/specs/2026-12-01-candle-holds-design.md` (read it whole; it follows `docs/superpowers/specs/2026-12-01-intraday-candles-design.md`). `AGENTS.md` describes what is built today, bullet by bullet.

## Global Constraints

- English only in code, comments, commits and docs; no Chinese or Cyrillic characters. User-facing text goes through the en/ko catalogs; the English texts of the spec are verbatim, the implementer writes the Korean with each catalog's terms (Telegram: 종목, 가격 제공처, 캔들, "reports" is 보고; web: 티커, 캔들). Web catalog keys stay in `localeCompare` order with the same keys in both languages.
- No source or test file over ~300 lines (`apps/server/test/price-bars-guards.test.ts` is at 271, `price-bars-notice.test.ts` at 243, `apps/server/src/pipeline/price-bars.ts` at 214: new tests go in new files). `packages/*` never import `apps/*`.
- Prices are bigint myriadths; the factor is integer arithmetic (millionths), never a float in server code.
- `fetch` and the clock are injectable; no test makes a network request.
- **No rule may release a hold without evidence that the stored candles and the provider's current prices agree.** No evidence (nothing compared, a request that fails) leaves the ticker held.
- `collectBars` keeps the order of its checks and never throws; `priceBarRepo.store` stays the only writer of candles; `priceBarRepo.restart` is the only deleter.
- A candle of an earlier day is never overwritten (insert-only), also when the provider revised it.
- Migrations `0027_price_bars.sql` and `0028_price_bar_holds.sql` are not edited or regenerated. `0029_price_bar_hold_evidence.sql` is plain generated output (`bun run --cwd apps/server db:generate` with drizzle-kit's `--name price_bar_hold_evidence`), pinned whole by a test.
- Commit style `feat|fix|docs|test|refactor|chore:`. From the repo root: `bun test`, `bun run typecheck`, the DB suites (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`), the smoke (`… bun scripts/e2e.ts`, 878 assertions before this plan). Write no file outside the repository.

## Review Focus

1. **The edges of "more than half"**: nothing compared, one compared, exactly half differing, a stored close of 0. Nothing compared is no evidence; exactly half is not a change of terms; a stored close of 0 is not compared. (Task 2)
2. **A daily answer that cannot settle it**: no daily bar for the stored dates, a daily request that fails, a pending split in it. The ticker stays held and the outcome says why (`terms-changed`, `failed`, `split-pending`). (Task 2)
3. **The provider's intraday and daily prices in different terms** (one adjusted, the other not yet): a hold is released on the daily prices only when the answer's own candles agree with them too. (Task 2)
4. **"Start again" while a run is in the middle of that ticker**: it ends with nothing stored and the ticker released at the next run, or with candles of one set of terms; never with old candles left. (Tasks 1, 2)
5. **A hold made before this change** (no figures stored) and a ticker with no outcome yet (after a restart of the server): the route and the table show what is known and nothing false. (Task 3)

---

### Task 1: The hold's evidence, the daily-comparison read and the restart in the repository

**Files:**
- Modify: `apps/server/src/db/schema-price-bars.ts`, `apps/server/src/db/repos-price-bars.ts`, `apps/server/src/domain/repo-types.ts`, `apps/server/test/price-bar-fakes.ts`
- Create: `apps/server/db/migrations/0029_price_bar_hold_evidence.sql` (+ `meta/`), `apps/server/test/db-price-bars-hold.test.ts`, `apps/server/test/price-bar-fakes-hold.test.ts`
- Test: also `apps/server/test/migration-sql-price-bars.test.ts`

**Interfaces:**
- Consumes: `priceBarRepo` as it stands (`AGENTS.md`, the `price_bars` and `priceBarRepo.store` bullets).
- Produces, in `domain/repo-types.ts`:

```ts
export interface HoldEvidence { compared: number; differed: number; factorPpm: number | null }
// PriceBarStatusRow gains (held stays):
hold: { at: number; compared: number | null; differed: number | null; factorPpm: number | null } | null // at: epoch ms of held_at
// PriceBarRepo gains:
/** The close of the last regular-session 30-minute candle of each of the newest `days` trade dates that have one, newest date first. */
lastRegularCloses(ticker: string, days: number): Promise<{ tradeDate: ISODate; close: bigint }[]>
/** For a held ticker, one transaction: every candle of the ticker (both sizes) is deleted and held_at, the evidence and both backfill marks are cleared. */
restart(ticker: string): Promise<'restarted' | 'not-held' | 'not-found'>
// tickers.hold becomes:
hold(ticker: string, evidence?: HoldEvidence): Promise<void>
```

Columns on `price_bar_tickers`: `held_compared` (int, nullable), `held_differed` (int, nullable), `held_factor_ppm` (bigint read as a number, nullable).

- [ ] **Step 1: Write the failing DB tests** in `db-price-bars-hold.test.ts` (gated on `TEST_DATABASE_URL` like `db-price-bars.test.ts`):
  - `hold` with evidence `{ compared: 120, differed: 118, factorPpm: 500000 }` stores it; `status()` answers `hold: { at, compared: 120, differed: 118, factorPpm: 500000 }` with `at` within a minute of now, and `held: true`.
  - A second `hold` with other evidence keeps `at` and replaces the three figures; a `hold` with no evidence keeps the figures already there.
  - `release` clears `held_at` and the three figures (`hold: null`).
  - A row held by SQL with the three figures null answers `hold: { at, compared: null, differed: null, factorPpm: null }`.
  - `lastRegularCloses('T', 5)`: with 30-minute candles of seven dates (regular, pre and post candles on each; one date with only pre-market candles; 1-hour candles on every date) it answers the five newest dates that have a regular candle, newest first, each with the close of that date's last regular 30-minute candle; no candle answers `[]`.
  - `restart`: for a held ticker with candles of both sizes and both marks set it answers `restarted`, no candle of the ticker is left, another ticker's candles are untouched, `tickers.get` answers not held and not backfilled, `status()` answers `hold: null`; a ticker that is not held answers `not-held` and loses nothing; an unknown ticker answers `not-found`.
  - `restart` takes the locking read of the ticker's split rows that `store` takes, first (assert by the statement order of a spy on the transaction, or by the two-connection pattern of `db-price-bars-split.test.ts`).
- [ ] **Step 2: Run them and see them fail** (`TEST_DATABASE_URL=… bun test apps/server/test/db-price-bars-hold.test.ts`): the methods and columns do not exist.
- [ ] **Step 3: Add the columns, generate migration `0029`** (name option above), pin it whole in `migration-sql-price-bars.test.ts`.
- [ ] **Step 4: Implement** `hold(ticker, evidence?)`, `release`, `status().hold`, `lastRegularCloses`, `restart` in `repos-price-bars.ts`, and the same behaviour in the fake (`price-bar-fakes.ts`), with `price-bar-fakes-hold.test.ts` asserting the fake against the same cases as Step 1 (no database).
- [ ] **Step 5: Run** `bun test`, `bun run typecheck`, the DB suites. Expected: 0 fail.
- [ ] **Step 6: Commit** `feat: a candle hold keeps what was seen, and a held ticker can be started again`.

### Task 2: The collector judges by the majority and by the daily prices

**Files:**
- Modify: `apps/server/src/market/price-bars.ts`, `apps/server/src/wire/price-bars.ts`, `apps/server/src/pipeline/price-bars.ts`, `apps/server/test/price-bars-collect-fixture.ts`, `apps/server/test/price-bars-job-fixture.ts`; existing tests whose expectation the rules change (`price-bars-guards.test.ts`, `price-bars-hold.test.ts`, `wire-price-bars.test.ts`)
- Create: `apps/server/src/market/price-bar-terms.ts`, `apps/server/test/price-bar-terms.test.ts`, `apps/server/test/price-bars-hold-daily.test.ts`, `apps/server/test/price-bars-hold-majority.test.ts`

**Interfaces:**
- Consumes: Task 1's `HoldEvidence`, `tickers.hold(ticker, evidence)`, `lastRegularCloses`.
- Produces:

```ts
// market/price-bar-terms.ts
export interface TermsComparison { compared: number; differed: number; factorPpm: number | null; first: { key: number | string; stored: bigint; fetched: bigint } | null }
/** Counts the entries present on both sides whose values differ by a factor of 1.4 or more either way; a stored value of 0 or less is not compared. factorPpm: the median of fetched * 1_000_000 / stored among the ones that differ (the lower middle one of an even count), null when none differs. */
export function compareTerms<K extends number | string>(stored: ReadonlyMap<K, bigint>, fetched: ReadonlyMap<K, bigint>): TermsComparison
/** More than half of the compared ones differ. False when nothing was compared. */
export const termsMoved = (c: TermsComparison): boolean => c.differed * 2 > c.compared

// market/price-bars.ts
export type CollectOutcome = 'stored' | 'split-pending' | 'splits-changed' | 'terms-changed' | 'gap' | 'failed' | 'no-data'
// CollectDeps.fetchDailySplits is replaced by:
fetchDaily: (ticker: string, from: ISODate, to: ISODate) => Promise<{ bars: { date: ISODate; close: bigint }[]; splits: SplitEvent[] }>
```

`termsChanged` is removed (its test moves to `price-bar-terms.test.ts`).

The order of `collectBars` after this task (the spec's "The rules"; numbers are the design's guards):
1. Guard 3 as today, through `fetchDaily(...).splits`.
2. Read `held`. A held ticker with no stored candle of either size is released and counts as not held.
3. The clock, the request. A `MarketDataError` of kind `no-data` from the intraday request answers `no-data` (logged once, like `failed`).
4. Guard 1, `finishedBars`, `past`, `storedCloses`, `storedPast` as today.
5. `c = compareTerms(storedPast, past closes)`. `termsMoved(c)`: `tickers.hold(ticker, { compared, differed, factorPpm })`, one log line with the figures and `c.first`, answer `terms-changed`.
6. `c.differed > 0` and not moved: one log line (`revised`: the figures and `c.first`), go on.
7. Held and `storedPast` not empty: release, go on.
8. Held and `storedPast` empty: for a size other than `30m` answer `terms-changed`. Otherwise the daily comparison:
   - `dates = lastRegularCloses(ticker, 5)`; none: `terms-changed`.
   - `daily = fetchDaily(ticker, oldest of dates, today)`. At most one daily request in a call: when the ticker is held, guard 3's request starts at the oldest of those dates and its answer is used here.
   - Its splits go to the recorder: pending answers `split-pending`; when one was recorded, the key and `dates` are read again.
   - `a = compareTerms(stored closes by date, daily closes by date)`. `a.compared === 0` or `termsMoved(a)`: `terms-changed` (the hold's evidence is not rewritten).
   - `b = compareTerms(daily closes by date, the answer's last regular finished candle's close of each of its dates before today)`. `termsMoved(b)`: `terms-changed`. (`b.compared === 0` is allowed: an answer with no earlier regular candle.)
   - Otherwise release and go on.
9. The `gap` rule as today (it also applies after a release).
10. `store` (guard 2).

The job (`pipeline/price-bars.ts`): `failed` in the counts is the outcomes `failed` and `no-data`; nothing else changes.

- [ ] **Step 1: Write `price-bar-terms.test.ts` (failing)**: nothing on both sides `{ compared: 0, differed: 0, factorPpm: null, first: null }` and not moved; one compared and differing is moved; 2 of 4 differing is not moved, 3 of 4 is; a factor of exactly 1.4 either way differs, 1.39 does not; stored 1,000,000 against fetched 500,000 on every entry gives `factorPpm: 500000`; a 1-for-100 reverse split gives `100000000`; the median of three factors; a stored 0 is not compared; `first` is the differing entry with the smallest key.
- [ ] **Step 2: Write `price-bars-hold-majority.test.ts` (failing)**, through `collectBars` on the fakes:
  - 20 stored past candles, one comes back at 60% of its close: outcome `stored`, not held, the stored candle unchanged, one log line that says revised.
  - The same for a held ticker: released and stored.
  - 20 stored, 20 come back at half: `terms-changed`, held with evidence `{ compared: 20, differed: 20, factorPpm: 500000 }`.
  - One stored candle in the `5d` overlap and it differs: held (`1` of `1`); then a `60d` answer that overlaps 40 stored candles of which that one differs: released, stored.
  - Exactly half differing: stored.
- [ ] **Step 3: Write `price-bars-hold-daily.test.ts` (failing)**, through `collectBars` on the fakes, a ticker held with stored candles whose newest date is 70 trading days before today:
  - The split is recorded meanwhile (stored candles adjusted by the fake) and the daily bars agree with the stored closes and with the answer: a `5d` answer answers `gap` and the ticker is released; a `60d` answer is `stored` and released; one daily request in each call.
  - The daily bars disagree with the stored closes (the split never reported): `terms-changed`, still held, the evidence untouched.
  - The daily bars agree with the stored closes but the answer's own candles are at half the daily closes: `terms-changed`, still held.
  - The daily answer has no bar for any stored date: `terms-changed`. The daily request throws: `failed`, still held. The daily answer reports a split the recorder leaves pending: `split-pending`, still held.
  - The daily answer reports the split and the recorder records it (the fake adjusts the stored candles): released in that same call.
  - A held ticker with stored candles and a `1h` `730d` answer with no overlap: `terms-changed`, no daily request.
  - A held ticker with no candle of either size: released, the answer stored (the first fetch).
  - The reviewers' two reproductions as tests: one candle revised from 100 to 60 never holds over 70 trading days of runs; a split reported after the stored candles left the 60-day window ends the hold.
- [ ] **Step 4: Run the three files and see them fail** for the stated reasons (`termsChanged` holds on one candle; a held ticker with no overlap is `terms-changed` for good).
- [ ] **Step 5: Implement** `price-bar-terms.ts`, the new `collectBars`, `fetchDaily` in `wire/price-bars.ts` (the bars' `date` and `close` of `fetchDailyBarsAndSplits`), the `no-data` outcome and the job's count. Keep `collectBars` readable: the daily comparison is its own function in `market/price-bars.ts` or a sibling file.
- [ ] **Step 6: Run** `bun test`, `bun run typecheck`, the DB suites, the smoke. Every existing expectation that changes is changed because one of the rules above changes it; list each with its reason in the report. Expected: 0 fail; the smoke passes (its count may change only where a rule changes a step: say which).
- [ ] **Step 7: Commit** `feat: a candle hold starts on most candles moving and ends on the daily prices`.

### Task 3: What the owner sees: the reason, the hold's figures, "Start again"

**Files:**
- Modify: `apps/server/src/wire/price-bars-notice.ts`, `apps/server/src/http/routes/price-bars.ts`, `packages/telegram/src/i18n-price-bars.ts`, `apps/web/src/api.pricebars.ts`, `apps/web/src/components/PriceBarsStatus.tsx`, `apps/web/src/pages/Settings.tsx` (only if the table's reload needs it), `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Create: `apps/web/src/pricebarhold.ts`, `apps/web/src/pricebarhold.test.ts`, `apps/server/test/http-price-bars-restart.test.ts`, `apps/web/src/components/PriceBarsStatusHold.test.tsx`
- Test: also `apps/server/test/price-bars-state.test.ts`, `http-price-bars.test.ts`, `price-bars-notice.test.ts`, `packages/telegram/test/i18n-price-bars.test.ts`, `apps/web/src/api.pricebars.test.ts`

**Interfaces:**
- Consumes: Task 1's `status().hold` and `restart`; Task 2's outcome `no-data`.
- Produces:

```ts
// wire/price-bars-notice.ts
export type BarWhy = 'unknown-symbol' | 'request-failed' | 'nothing-new' | 'catching-up'
/** Null unless the state is `behind` or `no-candles` and the newest run's outcome is known. */
export function barWhy(state: BarState, outcome: CollectOutcome | undefined): BarWhy | null
// no-data -> unknown-symbol; failed -> request-failed; stored -> nothing-new; gap, split-pending, splits-changed, terms-changed -> catching-up
```

- `barState`: a ticker with no 30-minute candle whose outcome is known (any outcome) is `no-candles`.
- `GET /api/price-bars/status` rows gain `why: BarWhy | null` and `hold: { since: string; compared: number | null; differed: number | null; factorPpm: number | null } | null` (`since` an ISO instant).
- `POST /api/price-bars/:ticker/restart`: 200 `{ ok: true }` (`restarted`), 404 `{ error: 'not-found' }`, 409 `{ error: 'not-held' }`; the ticker is upper-cased; behind the same auth as the status route.
- Web: `PriceBarTickerDto` gains `why` and `hold`; `priceBarsApi.restart(ticker): Promise<void>`; `holdHint(factorPpm: number | null): { kind: 'split' | 'reverse'; n: number } | null` in `pricebarhold.ts` (within 2% of 1/n: split; within 2% of n: reverse; n from 2 to 100) and `factorText(factorPpm): string` (two decimals: `0.50`, `4.00`).
- Texts: the spec's "What the owner sees", verbatim. The reason `nothing-new` shows `settings.bars.why.nothing-usable` under the state `no-candles` and `settings.bars.why.nothing-new` under `behind`.

- [ ] **Step 1: Server tests (failing)**: `barState` (no candle with outcome `stored`: `no-candles`; with no outcome: `backfilling`); `barWhy` for each outcome and null for the states `ok`, `backfilling`, `terms-changed`, `not-collected` and for an unknown outcome; the status route's `why` and `hold` (a held row with figures, a held row with null figures, a row that is not held: `hold: null`); the notice names a ticker with no candle whose outcome was `stored` on the no-candles line; `http-price-bars-restart.test.ts`: the three answers, lower-case ticker in the path, the candles gone and the row unheld after `restarted`, nothing changed after `not-held`; the Telegram text in English verbatim and in Korean (with 보고).
- [ ] **Step 2: Web tests (failing)**: `pricebarhold.test.ts` (500000: split 2; 250000: split 4; 4000000: reverse 4; 666667: null; 510000: split 2; 530000: null; null: null; `factorText`); `PriceBarsStatusHold.test.tsx`: a held row shows the hold line with date, counts and factor and the split line, and a "Start again" button; a held row with null figures shows `Since {date}.` and the button; a row that is not held has no button; the button opens the dialog with the ticker in title and body, Cancel sends nothing, Confirm posts to `/api/price-bars/QID/restart` once and the table is read again; a failed restart shows the error and keeps the dialog; a `behind` row with `why: 'nothing-new'` shows the behind reason, a `no-candles` row with `why: 'nothing-new'` the nothing-usable reason, `why: null` shows no reason line; both languages have every new key.
- [ ] **Step 3: Run and see them fail.**
- [ ] **Step 4: Implement** the server side, then the web (the dialog is the app's `Modal`; every button disabled while the request runs).
- [ ] **Step 5: Run** `bun test`, `bun run typecheck`, the DB suites, the smoke. Expected: 0 fail.
- [ ] **Step 6: Commit** `feat: the Settings table says why a ticker is stopped or behind, and can start a stopped one again`.

### Task 4: The smoke and the documents

**Files:**
- Modify: `scripts/e2e-price-bars-kit.ts`, `scripts/e2e-price-bars-end.ts` (or a new `scripts/e2e-price-bars-holds.ts` called from it, if a file would pass ~200 lines), `AGENTS.md`, `README.md`, `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`

**Interfaces:**
- Consumes: everything above, through the real collector, repositories and routes as the smoke already wires them.

- [ ] **Step 1: Smoke steps**, each asserted through the status route and `price_bars`:
  - A ticker with stored candles gets one past candle revised by the fake provider to 60% of its close: the run stores as usual, the state is not `terms-changed`, the stored candle is unchanged.
  - CNDC (held since the terms-changed step; its hold now carries figures: assert `hold.compared`, `hold.differed`, `hold.factorPpm` on the route) : the clock moves far enough that no 30-minute answer overlaps its stored candles; a run leaves it held (the daily closes disagree); the fake provider then reports the split: the next run records it and releases the hold through the daily prices, and a run from 08:00 stores its `60d` answer; every stored candle of CNDC is in one set of terms.
  - Another ticker is held again by the fake and `POST /api/price-bars/<ticker>/restart` answers 200: no candle of it is left, the row is not held; a second POST answers 409 `not-held`; the next run stores its `5d` candles and a run from 08:00 backfills it.
  - The unknown symbol of the existing step reads `why: 'unknown-symbol'`.
  Existing assertions change only where the rules change them (list each). Give the new count.
- [ ] **Step 2: Run the smoke twice.** Expected: `e2e OK — <new count> assertions passed` both times.
- [ ] **Step 3: Documents**, each sentence written from the code and checked against it: `AGENTS.md` (the `price_bar_tickers` columns and repository methods, `collectBars`' order and seven outcomes, the job's count, `barState` and `barWhy`, the status route's fields and the restart route, the migrations paragraph and list through `0029`, the repo map for every new file, the smoke's description); `README.md` "Price candles" (the states and reasons as the owner reads them, what a hold is and how it ends, "Start again" and what it loses, the changed Telegram line); the followups file (the known limit "a hold can become permanent" rewritten to what remains: a provider that never reports a split, answered by "Start again"; the by-hand database steps removed; the three code follow-ups this plan builds removed; added: the spec's non-goals, and anything this build leaves open).
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the DB suites. Expected: 0 fail.
- [ ] **Step 5: Commit** `test: the candle smoke covers a revised candle, a hold ended by the daily prices and a restart` and `docs: candle holds that end by themselves`.
