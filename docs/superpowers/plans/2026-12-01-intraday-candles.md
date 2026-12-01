# Intraday Candles Collector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app fetches 30-minute candles of the pre-market, the regular session and the after-market for every collected ticker every 30 minutes on trading days, and keeps them.

**Architecture:** A parser and fetch in `packages/market-data` turn one chart answer into grid candles with their session; a shared table `price_bars` holds them; `market/price-bars.ts` stores one ticker's answer behind four split guards; `pipeline/price-bars.ts` runs the tickers one at a time on a cron and reports a ticker that is behind once a day. The split recorder's transaction adjusts stored candles when a provider's split is recorded. Nothing reads the candles in this plan.

**Tech Stack:** Bun, TypeScript, croner, drizzle-orm on MariaDB, Hono, React. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-01-intraday-candles-design.md`

## Global Constraints

- English only in code, comments, commits and docs; no Chinese or Cyrillic characters. User-facing text goes through the en/ko catalogs (`packages/telegram/src/i18n*.ts`, `apps/web/src/i18n/{en,ko}.json`); English texts in this plan are verbatim, the implementer writes the Korean with the catalogs' terms.
- No source or test file over ~300 lines (`packages/market-data/src/yahoo.ts` is at 243, `apps/server/src/db/repos-bars.ts` at 204, `apps/server/src/main.ts` at 173: new code goes in new files). `packages/*` never import `apps/*`.
- Prices are bigint myriadths (`toMyriadths`), volume a bigint; never a float past the parser.
- `fetch` and the clock are injectable everywhere; tests use recorded answers under `packages/market-data/test/fixtures/` and a fake clock. No test makes a network request.
- Schedules in `America/New_York`, on days `dayInfo(date).open` says are trading days.
- **A candle is stored only when it is on the grid and over by the clock**: its start is its session window's start plus a whole number of candle sizes, and its start plus its size (or the window's end when that comes first) is at or before the moment of the request. Nothing else decides it.
- **Today's candles are written again by every run; a candle of a day before today is written only when it is missing.**
- **The split invariant: a stored candle dated before a recorded provider's split is in post-split terms, adjusted exactly once.** Four guards: (1) an answer's splits go to the split recorder before any of its candles is stored, and nothing is stored for the ticker while one is pending; (2) the ticker's recorded provider's splits are read before the request and again inside the storing transaction, and nothing is stored when they differ; (3) when the newest stored candle is older than the range about to be fetched, one daily request with `events=splits` from that candle's date goes to the recorder first; (4) when a stored candle on or before the previous trading day comes back with a close differing by a factor of 1.4 or more either way, nothing is stored for the ticker in that run and its state is `terms-changed`.
- An owner's split changes no stored candle.
- The collector takes no run lock, changes no run, order or stored daily price, and never throws out of a run. One run at a time: a run that is due while another is going is skipped.
- No backfill in a run that starts before 08:00 New York; at most two tickers are backfilled per run.
- Every request to the price provider has a 15-second time limit; one that runs out is `MarketDataError('http')`.
- Migration `0027_price_bars.sql` is plain generated output (`bun run --cwd apps/server db:generate`, with drizzle-kit's `--name price_bars` so the file is named for what it does), pinned whole by a test.
- This branch is stacked on `feat/ib-vision-review` (migration `0026`); it is rebased onto `main` once that branch is merged.
- Commit style `feat|fix|docs|test|refactor|chore:`. From the repo root: `bun test`, `bun run typecheck`, the DB suites (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`), the smoke (`… bun scripts/e2e.ts`). Write no file outside the repository.

## Review Focus

1. **A provider answer that is not what was measured**: no `tradingPeriods`, a day with no rows, nulls in a row's prices, a row outside every window, rows out of order, an empty `timestamp`. Nothing is stored for what cannot be placed, and the run goes on. (Task 1)
2. **Daylight-saving weeks and half days**: the grid and "over by the clock" are worked out from the answer's own session windows (epoch seconds), never from wall-clock arithmetic; the week of a clock change and a 13:00 close store the right candles. (Tasks 1, 3)
3. **A split arriving at each possible moment**: between two runs, in the collector's own answer, during a backfill, between the fetch and the store, and for a ticker that comes back after months. Each ends with every stored candle in one set of terms. (Tasks 2, 3)
4. **The provider failing for hours or days**: timeouts, 429s, HTML error pages. Every other ticker is still served, the next run heals the gap, the owner is told once a day and not 34 times. (Tasks 4, 5)
5. **The first start with many tickers and an empty table**: backfills spread over runs, none before 08:00 New York, the order jobs of the morning are not delayed. (Task 4)

---

### Task 1: Time limits on every provider request, and the candle parser

**Files:**
- Create: `packages/market-data/src/intraday.ts`, `packages/market-data/test/intraday.test.ts`, `packages/market-data/test/timeout.test.ts`, fixtures `packages/market-data/test/fixtures/intraday-30m-5d.json`, `intraday-30m-live.json`, `intraday-1h-halfday.json`
- Modify: `packages/market-data/src/yahoo.ts` (the shared `request`, `fetchPreMarketPrice`), `packages/market-data/src/index.ts` or the package's export list

**Interfaces:**
- Produces:
  - `REQUEST_TIMEOUT_MS = 15_000`; every fetch of the package passes `{ signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }` as the second argument of `fetchImpl`; an abort is `MarketDataError('http')` (for `fetchPreMarketPrice`: null, as for any failure).
  - `type BarSize = '30m' | '1h'`, `type BarSession = 'pre' | 'regular' | 'post'`.
  - `interface IntradayBar { startAt: number /* epoch seconds */; endAt: number /* start + size, capped at the session window's end */; tradeDate: ISODate; session: BarSession; open: bigint; high: bigint; low: bigint; close: bigint; volume: bigint }`.
  - `parseIntradayBars(json: unknown, size: BarSize): IntradayBar[]`: the answer's rows that are on the grid of a listed session window and have all four prices, ascending by `startAt`. `tradeDate` is the New York date of the window's start. A row in no window, off the grid, or with a null price is left out. An answer without `tradingPeriods` gives `[]`.
  - `finishedBars(bars: readonly IntradayBar[], now: Date): IntradayBar[]`: those with `endAt * 1000 <= now.getTime()`.
  - `fetchIntradayBars(ticker: string, size: BarSize, range: '5d' | '60d' | '730d', fetchImpl?: typeof fetch): Promise<{ bars: IntradayBar[]; splits: SplitEvent[] }>` (URL `…/v8/finance/chart/<T>?interval=<30m|1h>&range=<range>&includePrePost=true&events=splits`; errors as `fetchDailyBarsAndSplits` raises them).

- [ ] **Step 1: Fixtures.** Record three real answers with `curl` into the fixtures folder (header `User-Agent: Mozilla/5.0`): 30m/5d for TQQQ; 1h/5d for TQQQ covering 2026-11-27 (a 13:00 close); and build `intraday-30m-live.json` from the first by appending, to its last day, one forming grid row and one live row stamped 437 seconds into that row's window with all four prices equal (the shape the provider sends while a candle forms). Trim each to what the tests read if it is over 200 KB.
- [ ] **Step 2: Failing parser tests** in `intraday.test.ts`: a full day of the 30m fixture gives 11 `pre`, 13 `regular` and the after-market rows the fixture holds, each `endAt - startAt === 1800`; every bar's `startAt` is its window's start plus a multiple of 1800; the live fixture's last row is left out and its forming grid row is in `parseIntradayBars` but not in `finishedBars` for a `now` inside its window, and in for a `now` at its end; the half-day fixture: the regular bar that starts at 12:30 ends at 13:00 (`endAt - startAt === 1800`), the 09:00 pre-market bar of the 1h grid ends at 09:30, and the after-market starts at 13:00; Review Focus 1, one case each, all giving no bar for the bad part and no throw; prices are myriadths (a close of 50.0000 is `500000n`).
- [ ] **Step 3: Failing timeout tests** in `timeout.test.ts`: for each exported fetch of the package, a `fetchImpl` that records its second argument receives a `signal`, and a `fetchImpl` that rejects with a `TimeoutError` gives `MarketDataError` of kind `http` (null for `fetchPreMarketPrice`).
- [ ] **Step 4: Run** both: fail.
- [ ] **Step 5: Implement.**
- [ ] **Step 6: Verify.** `bun test packages/market-data`, `bun test`, `bun run typecheck`.
- [ ] **Step 7: Commit** `feat: intraday candles from the price provider, and a time limit on every request`.

### Task 2: The tables, the repository, and the split adjustment

**Files:**
- Modify: `apps/server/src/db/schema.ts`, `apps/server/db/migrations/0027_price_bars.sql` + `meta/` (generated), `apps/server/src/db/repos-bars.ts` (`priceSplitRepo.record`), `apps/server/src/db/repos.ts` (composition), `apps/server/src/domain/repo-types.ts`, `apps/server/test/price-split-fakes.ts`
- Create: `apps/server/src/db/repos-price-bars.ts`, `apps/server/test/db-price-bars.test.ts`, `apps/server/test/price-bar-fakes.ts`, `apps/server/test/price-bar-fakes.test.ts`, `apps/server/test/migration-sql-price-bars.test.ts`

**Interfaces:**
- Consumes: `IntradayBar`, `BarSize`.
- Produces:
  - Table `price_bars`: `ticker` varchar as `price_history.ticker`, `bar_size` enum(`30m`,`1h`), `start_at` bigint (epoch seconds), `trade_date` date, `session` enum(`pre`,`regular`,`post`), `open`, `high`, `low`, `close` bigint, `volume` bigint, `fetched_at` timestamp; primary key (`ticker`, `bar_size`, `start_at`); index `price_bars_ticker_day_idx` on (`ticker`, `bar_size`, `trade_date`).
  - Table `price_bar_tickers`: `ticker` primary key, `source` enum(`run`,`owner`), `backfilled_30m_at` timestamp null, `backfilled_1h_at` timestamp null, `created_at`.
  - `priceBarRepo`:
    - `store(ticker: string, size: BarSize, bars: readonly IntradayBar[], today: ISODate, expectSplits: string): Promise<'stored' | 'splits-changed'>`: one transaction; reads the ticker's provider splits (`providerSplitsKey` below) and answers `splits-changed` with nothing written when it is not `expectSplits`; otherwise upserts the bars with `tradeDate === today` and inserts the others only where no row exists.
    - `providerSplitsKey(ticker: string): Promise<string>`: the ticker's recorded provider's splits as `"<effectiveOn>:<num>/<den>"` joined by `,`, oldest first.
    - `closesOn(ticker: string, size: BarSize, startAts: readonly number[]): Promise<Map<number, bigint>>`.
    - `newestStart(ticker: string, size: BarSize): Promise<number | null>`.
    - `status(): Promise<{ ticker: string; source: 'run' | 'owner'; count30m: number; count1h: number; oldest30m: number | null; newest30m: number | null; newestTradeDate30m: ISODate | null; backfilled30m: boolean; backfilled1h: boolean }[]>`.
    - `tickers.ensure(ticker: string, source: 'run' | 'owner'): Promise<void>` (an existing row keeps its backfill marks and takes the given source), `tickers.markBackfilled(ticker: string, size: BarSize): Promise<void>`, `tickers.get(ticker): Promise<{ backfilled30m: boolean; backfilled1h: boolean } | null>`.
  - `priceSplitRepo.record`: inside its transaction, when the outcome is `recorded` or `replaced-owner`, every `price_bars` row of the ticker with `trade_date < split.effectiveOn` gets `open`, `high`, `low`, `close` multiplied by `denominator / numerator` (rounded half up to the myriadth) and `volume` multiplied by `numerator / denominator` (rounded down). Outcome `exists` changes nothing.

- [ ] **Step 1: Failing DB tests** in `db-price-bars.test.ts`: `store` upserts today's bar (a second store with another close overwrites it) and leaves an earlier day's bar as it was while inserting a missing one of that day; `splits-changed` writes nothing; `closesOn`, `newestStart`, `status` on two tickers and both sizes; `tickers.ensure` twice keeps a backfill mark; **the split adjustment**: bars on both sides of a 2-for-1 split day, `priceSplitRepo.record` halves the earlier prices and doubles their volume and leaves the split day's own bars; a 1-for-10 reverse split multiplies by 10; recording the same split again (`exists`) changes nothing; a record that replaces an owner's split adjusts once; a record whose transaction fails (force it as the existing rollback test of `record` does) leaves the bars untouched; rounding: a close of `1n` halved is `1n` (half up), of `3n` is `2n`.
- [ ] **Step 2: Run** with `TEST_DATABASE_URL`: fail.
- [ ] **Step 3: Implement** schema, migration (generate with `--name price_bars`), repo, the adjustment, the fake (`price-bar-fakes.ts`, and the same adjustment in the price-split fake's `record` so the unit suites see it).
- [ ] **Step 4: Fake tests** in `price-bar-fakes.test.ts`: the same `store` and adjustment cases on the fake. Pin the migration's whole SQL in `migration-sql-price-bars.test.ts`.
- [ ] **Step 5: Verify.** `bun test`, `bun run typecheck`, the DB suites, the smoke (unchanged count).
- [ ] **Step 6: Commit** `feat: the price_bars table; a recorded split adjusts the stored candles`.

### Task 3: Storing one ticker's answer behind the four guards

**Files:**
- Create: `apps/server/src/market/price-bars.ts`, `apps/server/test/price-bars-collect.test.ts`, `apps/server/test/price-bars-guards.test.ts`

**Interfaces:**
- Consumes: `fetchIntradayBars`, `finishedBars`, `priceBarRepo`, `RecordSplits` (`market/splits.ts`), a daily splits fetch (`fetchDailyBarsAndSplits`).
- Produces:
  - `type CollectOutcome = 'stored' | 'split-pending' | 'splits-changed' | 'terms-changed' | 'failed'`.
  - `interface CollectDeps { fetchIntraday: (ticker: string, size: BarSize, range: '5d' | '60d' | '730d') => Promise<{ bars: IntradayBar[]; splits: SplitEvent[] }>; fetchDailySplits: (ticker: string, from: ISODate, to: ISODate) => Promise<SplitEvent[]>; recordSplits: RecordSplits; repos: { priceBarRepo }; now: () => Date; today: () => ISODate }`.
  - `collectBars(ticker: string, size: BarSize, range: '5d' | '60d' | '730d', deps: CollectDeps): Promise<CollectOutcome>`: in this order: read `providerSplitsKey`; guard 3 (when `newestStart` is older than the range's start: daily splits from that day to today, to the recorder; pending → `split-pending`; then read the key again); fetch; guard 1 (the answer's splits to the recorder; pending → `split-pending`; when it recorded any, read the key again); `finishedBars`; guard 4 against `closesOn` for the answer's bars of `tradeDate <= prevTradingDay(today)`; `store` with the key (guard 2). Any throw is caught, logged with the ticker, and answered `failed`.
  - `termsChanged(stored: ReadonlyMap<number, bigint>, fetched: readonly IntradayBar[]): boolean` (pure): true when any bar present in both has `max(a, b) * 10n >= min(a, b) * 14n`.
  - `rangeStart(range, now): ISODate` helper as needed (5 trading days, 60 calendar days, 730 calendar days back).

- [ ] **Step 1: Failing tests** (`price-bars-guards.test.ts`, on the fakes with a fake split recorder that can be told to record, to be pending, or to record "meanwhile" between two reads), one per row of Review Focus 3, each asserting the stored candles' terms and the outcome:
  - the answer carries a split not yet recorded: recorded first, stored candles adjusted by the record, then the answer's candles stored: every candle before the split day is in post-split terms once;
  - the recorder is pending: `split-pending`, nothing stored;
  - a split recorded by another request between the collector's fetch and its store: `splits-changed`, nothing stored; the next call stores;
  - a ticker whose newest candle is 90 days old, range `5d`, and a split 40 days ago that the 5-day answer does not list: the daily request reports it, it is recorded (old candles adjusted), then the answer is stored;
  - guard 4: a stored candle of the previous day at 100.0000 comes back as 50.0000 with no split in the answer: `terms-changed`, nothing stored; a difference of 2% stores normally; a candle of today differing by 2x is not judged (today's candles are rewritten);
  - a backfill (`60d`) during which the recorder records a split: every candle of the answer is stored in one set of terms.
- [ ] **Step 2: Failing tests** (`price-bars-collect.test.ts`): a forming candle is not stored and is stored by a later call with a later clock; today's candle is overwritten by a second call, yesterday's is not; a fetch that throws answers `failed` and stores nothing; a half-day answer stores the 12:30 bar after 13:00 and not before.
- [ ] **Step 3: Run**: fail. **Step 4: Implement.**
- [ ] **Step 5: Verify.** `bun test`, `bun run typecheck`.
- [ ] **Step 6: Commit** `feat: store a ticker's candles behind the split guards`.

### Task 4: The job and its schedule

**Files:**
- Create: `apps/server/src/pipeline/price-bars.ts`, `apps/server/test/price-bars-job.test.ts`
- Modify: `apps/server/src/pipeline/wire.ts`, `apps/server/src/main.ts` (deps), `apps/server/src/pipeline/day.ts` (`DayDeps`: one optional member), `apps/server/test/pipeline-jobs.test.ts`

**Interfaces:**
- Consumes: `collectBars`, `liveTickers` (`pipeline/close-catchup.ts`), `priceBarRepo`, `settingsRepo` (key `barTickers`, read as Task 6 writes it: upper-case tickers joined by `,`).
- Produces:
  - `DayDeps.priceBars?: { collect: (ticker, size, range) => Promise<CollectOutcome>; repo: PriceBarRepo; ownerTickers: () => Promise<string[]> }`.
  - `runPriceBars(deps: DayDeps): Promise<PriceBarsResult>` where `PriceBarsResult = 'closed' | 'busy' | 'off' | { tickers: number; stored: number; failed: number; held: number; backfilled: number; outcomes: Record<string, CollectOutcome> }` (`off`: `deps.priceBars` absent; `held`: `split-pending`, `splits-changed` or `terms-changed`).
  - Per ticker, in the order live tickers first then the owner's: `tickers.ensure`; when `backfilled30m` is false, or the newest 30m candle is more than 5 days old: range `60d` (a backfill); else `5d`. A ticker with `backfilled1h` false also gets `collectBars(t, '1h', '730d')` (a backfill). A backfill is made only when the run started at or after 08:00 New York and fewer than two tickers were backfilled in this run; a ticker whose 30m backfill has to wait gets the plain `5d` fetch meanwhile. `markBackfilled` after a backfill that answered `stored`.
  - Crons in `startJobs`: `'33 4 * * 1-5'`, `'3,33 5-19 * * 1-5'`, `'3,33 20 * * 1-5'`, `'3 21 * * 1-5'`, timezone `America/New_York`, each logging one line (`price bars: <tickers> tickers, <stored> stored, <held> held, <failed> failed, <backfilled> backfilled`).

- [ ] **Step 1: Failing tests** in `price-bars-job.test.ts`: a closed day answers `closed` and fetches nothing; a second call while the first is awaiting a fetch answers `busy`; one ticker failing does not stop the next (Review Focus 4); the ticker list is the live tickers plus the owner's, without duplicates; Review Focus 5: ten new tickers at 09:03 backfill two (30m and 1h each) and fetch `5d` for the other eight, the next run backfills two more; the same at 04:33 backfills none; a ticker whose newest candle is 6 days old gets `60d` again; `markBackfilled` only after `stored`; a throw from `liveTickers` or the repo is caught (the function never rejects).
- [ ] **Step 2: Failing schedule test** in `pipeline-jobs.test.ts`: the four patterns exist with the New York timezone and fire 34 times on a weekday (croner's `nextRuns` over one day), the first at 04:33 and the last at 21:03, never at a minute another job of `startJobs` uses.
- [ ] **Step 3: Run**: fail. **Step 4: Implement**, and wire `main.ts`: `collect` built from `fetchIntradayBars`, `fetchDailyBarsAndSplits` (its `splits`), the existing `recordSplits`, the real repo and clock.
- [ ] **Step 5: Verify.** `bun test`, `bun run typecheck`, the DB suites, the smoke.
- [ ] **Step 6: Commit** `feat: collect intraday candles every 30 minutes on trading days`.

### Task 5: Telling the owner once a day

**Files:**
- Create: `apps/server/src/wire/price-bars-notice.ts`, `apps/server/test/price-bars-notice.test.ts`, `packages/telegram/src/i18n-price-bars.ts` (+ its test)
- Modify: `apps/server/src/pipeline/price-bars.ts` (calls it after a run's fetches), `packages/telegram/src/i18n.ts` (registers the texts)

**Interfaces:**
- Consumes: `PriceBarsResult`, `priceBarRepo.status`, `broadcastNotice` (`wire/broadcast.ts`), `settingsRepo`.
- Produces:
  - `barState(row: status row, lastFinishedDay: ISODate, held: CollectOutcome | undefined): 'ok' | 'backfilling' | 'behind' | 'terms-changed'` (pure): `backfilling` while `backfilled30m` is false; `terms-changed` when this run's outcome for the ticker was that; `behind` when `newestTradeDate30m` is null or before `lastFinishedDay` (`prevTradingDay(today)`); else `ok`.
  - `notifyPriceBars(deps, result): Promise<void>`: after the first run of a New York day whose result is an object: when any ticker is `behind` or `terms-changed` and the settings key `barNoticeDay` is not today, one `broadcastNotice` (run id null) and `barNoticeDay` set to today only when the broadcast recorded at least one row. Never throws.
  - Texts, English verbatim: `bars-behind`: `Price candles are behind for {tickers}: nothing new was stored for the last trading day. The app tries again every 30 minutes.`; `bars-terms-changed`: `Price candles for {tickers} are not being stored: the provider's prices changed like a stock split that is not recorded. Check the ticker for a split.` The message is the lines that apply, joined by a line break.

- [ ] **Step 1: Failing tests**: `barState` each case; one message on the first run with a ticker behind, none on the next 33 runs of that day, one again the next day while it lasts; none when every ticker is `ok` or `backfilling`; a broadcast that recorded nothing does not set the day (the next run tries again); both lines when both states occur; the texts in both languages with the tickers joined by `, `.
- [ ] **Step 2: Run**: fail. **Step 3: Implement.**
- [ ] **Step 4: Verify.** `bun test`, `bun run typecheck`, the smoke.
- [ ] **Step 5: Commit** `feat: tell the owner once a day when price candles fall behind`.

### Task 6: The owner's ticker list and the status view

**Files:**
- Create: `apps/server/src/http/routes/price-bars.ts`, `apps/server/test/http-price-bars.test.ts`, `apps/web/src/api.pricebars.ts`, `apps/web/src/components/PriceBarsStatus.tsx` (+ test)
- Modify: `apps/server/src/http/routes/settings.ts`, `apps/server/src/http/app.ts`, `apps/web/src/pages/Settings.tsx`, `apps/web/src/pages/Settings.test.tsx`, `apps/web/src/api.ts`/`api.types.ts` (settings DTO), `apps/web/src/i18n/en.json`, `ko.json`

**Interfaces:**
- Produces:
  - `parseBarTickers(raw: unknown): string[] | null` (server): a string of tickers separated by commas, spaces or line breaks; each trimmed, upper-cased, 1 to 10 characters of `A-Z 0-9 . -`; duplicates dropped; at most 20; null for anything else. `PUT /api/settings` accepts `barTickers` (400 `invalid barTickers` on null) and stores them joined by `,`; `GET /api/settings` answers `barTickers: string[]`.
  - `GET /api/price-bars/status` → `{ tickers: [{ ticker, source, count30m, count1h, oldest30m, newest30m, state }] }`, `oldest30m` / `newest30m` as ISO instants or null, `state` from `barState` (no run outcome: never `terms-changed` here unless the last run's outcomes are kept in memory by the job: keep the last result's `outcomes` in the job module and read it).
  - Web: a field `Extra tickers for price candles` (`settings.barTickers`), hint `Up to 20 tickers, separated by commas. Tickers of active and paused runs are collected anyway.` (`settings.barTickersHint`), and under it a table (`settings.bars.*`: columns `Ticker`, `Source` (`run` → `Run`, `owner` → `Listed`), `30-minute candles`, `1-hour candles`, `Oldest`, `Newest`, `State` (`ok` → `Up to date`, `backfilling` → `Filling in history`, `behind` → `Behind`, `terms-changed` → `Stopped: prices changed like a split`)), with an empty note `No ticker is collected yet.` (`settings.bars.empty`).

- [ ] **Step 1: Failing tests**: `parseBarTickers` (lower case, mixed separators, a duplicate, 21 tickers, an 11-character ticker, `"TQ QQ$"`, an empty string → `[]`); the settings route round trip; the status route's shape and states on the fakes; the web field saves and shows the list, a 400 is worded, the table renders one row per state and the empty note.
- [ ] **Step 2: Run**: fail. **Step 3: Implement.**
- [ ] **Step 4: Verify.** `bun test`, `bun run typecheck`, the DB suites, the smoke.
- [ ] **Step 5: Commit** `feat: list extra tickers for price candles and see what is stored`.

### Task 7: Smoke, documents

**Files:**
- Create: `scripts/e2e-price-bars.ts`, `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`
- Modify: `scripts/e2e.ts` (the call only; it is at 300 lines: fold an existing call sequence into a stories module if needed, dropping nothing), `scripts/e2e-ctx.ts`, `AGENTS.md`, `README.md`

- [ ] **Step 1: Smoke step** on the scratch database with a fake provider answering candles and the story's own clock: a run at 10:03 stores the finished candles and leaves the forming one; a run at 10:33 stores it and overwrites the 09:30 candle with a later print; yesterday's candle is not overwritten; a ticker from `barTickers` is collected next to a run's ticker; a provider's 2-for-1 split reported in an answer is recorded and the stored candles of earlier days are halved once; a candle that comes back doubled with no split gives `terms-changed` and one message; the status route shows each state; a closed day does nothing. Break one expectation to see it fail, then restore.
- [ ] **Step 2: Documents**, each sentence written from the code with its file and line in the report. `AGENTS.md`: the overview (candles are collected; nothing reads them yet; the next plan), the repo map, the migrations paragraph (`0027`), `price_bars` and `price_bar_tickers` among the shared tables, and new convention bullets: what is stored and when, the two write rules, the job's schedule and limits, the four guards and the adjustment in `priceSplitRepo.record`, the daily notice, the setting and the status route, the time limit. `README.md`: what the owner sees on the Settings page, the daily message, and that candles older than 60 days cannot be fetched later. The followups file: departures, known limits (the spec's list), what is left open; and a comment for #132 and #141 for the controller to post.
- [ ] **Step 3: Verify.** The smoke twice, `bun test`, `bun run typecheck`, the DB suites.
- [ ] **Step 4: Commits** `test: intraday candles in the operator smoke`, `docs: intraday candles in AGENTS.md, the README and the followups`.
