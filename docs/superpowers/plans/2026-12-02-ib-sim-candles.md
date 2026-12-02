# Candles for sims (IB sim, stage 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A ticker can be collected on demand for a simulation, joins the collected tickers for 60 days, and candles nobody has used for 60 days are removed after a message 7 days before.

**Architecture:** `price_bar_tickers` gains a third source (`sim`) and three dates. `tickerList` adds the sim tickers, so every reader of the collected list follows. A daily job judges each row with one pure function (`barUseStep`) and tells or removes. Two routes beside the status route answer whether a ticker is ready and run the existing collector once for one size.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, croner, React (web), `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-02-ib-sim-design.md`, section "Stage 1: candles for sims" (and its Constraints, Anti-goals and Known limits). Stages 2 (the sim) and 3 (the run page) have plans of their own, written after this one is built.

## Global Constraints

- New York days as `YYYY-MM-DD` strings (`ISODate`), day arithmetic with `addDays` of `@st/calendar`; no float, no `Date` arithmetic on days.
- The numbers of the spec: a sim ticker is collected while `sim_used_on` is less than 60 days before today; the owner is told when the last use is 53 days ago or more; removal needs the telling to be 7 days old or more and the last use 60 days old or more.
- The owner's list (`barTickers`) is never removed and does not count sim tickers; a ticker counts as in use while any IB run on it, of any status, has `pendingCount > 0` or `waitingCount > 0`.
- The daily check must tell "cannot be read" from "none": a failing run list, IB summary or settings read, and a stored `barTickers` that is not a list, stop the check with nothing told and nothing removed.
- The collector (`collectBars`) is used unchanged. Every provider request stays behind the 15-second limit and the injectable `fetch`.
- Stored daily prices (`price_history`), recorded splits and calendar entries are never removed.
- All web copy in `apps/web/src/i18n/en.json` and `ko.json`; Telegram texts in English and Korean (`packages/telegram/src/i18n-price-bars.ts`). The English is fixed below; write the Korean in the style of the neighbouring entries. No Chinese or Russian characters anywhere.
- No source file over about 300 lines; `packages/*` never import `apps/*`.
- The migration is plain `drizzle-kit generate` output, pinned whole in `apps/server/test/migration-sql-price-bars.test.ts`; `0033` and earlier are not edited.
- Commit style `feat|fix|docs|test|refactor|chore:`. Run `bun run typecheck` and `bun test` before each commit; the DB-gated tests with `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test`.

## Review Focus

1. **The ticker's row is removed while a collect request is fetching.** The candles must not be stored with no row (nothing would ever list or remove them): after `stored`, a mark that finds no row makes the row again and marks it. Test in Task 4.
2. **Two collect requests for one new ticker at once** (a double click). One row, both answer 200, neither throws. Tests in Task 1 (database) and Task 4.
3. **The daily check runs twice on one day** (a restart, two servers). No second message, nothing removed early. Test in Task 3.
4. **A ticker told for removal is used again and later falls idle again.** The telling is cleared and the whole 53 + 7 days start over. Test in Task 3.
5. **The ticker in the route's path in lower case or with a character outside the rule** (`soxl`, `BRK/B`, a 17-character name). Lower case is the same row as upper case; anything else is 400 before any row is made or any request sent. Test in Task 4.

---

### Task 1: The columns, the migration and the repository

**Files:**
- Modify: `apps/server/src/db/schema-price-bars.ts`, `apps/server/src/domain/repo-types.ts`, `apps/server/src/db/repos-price-bars.ts`, `apps/server/test/price-bar-fakes.ts`, `apps/server/test/migration-sql-price-bars.test.ts`
- Create: `apps/server/db/migrations/0034_price_bar_use.sql` (+ `meta/`), `apps/server/test/price-bar-use-cases.ts`, `apps/server/test/price-bar-fakes-use.test.ts`, `apps/server/test/db-price-bars-use.test.ts`

**Interfaces:**
- Produces, in `domain/repo-types.ts`:

```ts
export type BarSource = 'run' | 'owner' | 'sim'
// PriceBarStatusRow: `source: BarSource`, and four new fields
//   backfilled30mAt: number | null   // epoch ms of the 30-minute mark, read by the database as unix_timestamp * 1000
//   simUsedOn: ISODate | null; usedOn: ISODate | null; removalToldOn: ISODate | null
// PriceBarRepo:
remove(ticker: string): Promise<boolean>
// PriceBarRepo.tickers:
ensure(ticker: string, source: BarSource): Promise<void>
useForSim(ticker: string, today: ISODate): Promise<'made' | 'existed'>
dropIfEmpty(ticker: string): Promise<boolean>
simTickers(from: ISODate): Promise<string[]>
setUse(ticker: string, use: { usedOn?: ISODate; removalToldOn?: ISODate | null }): Promise<void>
```

- [ ] **Step 1: Schema.** In `priceBarTickers`: `source` becomes `mysqlEnum('source', ['run', 'owner', 'sim'])`; after `askedAt` add `simUsedOn: date('sim_used_on', { mode: 'string' })`, `usedOn: date('used_on', { mode: 'string' })`, `removalToldOn: date('removal_told_on', { mode: 'string' })`, each with a one-line comment saying what it holds.

- [ ] **Step 2: Generate.** Run `bun run --cwd apps/server db:generate --name price_bar_use`. Expected: `0034_price_bar_use.sql` with exactly four statements, one `MODIFY COLUMN` of `source` to `enum('run','owner','sim') NOT NULL` and three `ADD` of a nullable `date`.

- [ ] **Step 3: Pin it.** Add a test `0034 adds the sim source and the three use dates, and nothing else` to `migration-sql-price-bars.test.ts` in the form of the tests above it: the one file name, and `stmts` `toEqual` the four generated statements. Run `bun test apps/server/test/migration-sql-price-bars.test.ts`; expected PASS.

- [ ] **Step 4: The cases, written once for the fake and the database.** `price-bar-use-cases.ts` exports `useCases(make: () => Promise<{ repo: PriceBarRepo; seedBar(ticker: string, size: BarSize, tradeDate: ISODate): Promise<void> }>)`, which registers these tests:

```ts
test('useForSim on a new ticker makes a sim row', ...)
// 'made'; status row: source 'sim', simUsedOn '2027-03-01', usedOn null, removalToldOn null, backfilled30m false
test('useForSim on an existing row keeps its source, stamps the day and clears the telling', ...)
// ensure('QQQ','owner'); setUse('QQQ',{ removalToldOn: '2027-02-20' }); useForSim('qqq','2027-03-01') -> 'existed'
// status row: source 'owner', simUsedOn '2027-03-01', removalToldOn null
test('a second useForSim on the same day answers existed and changes nothing', ...)
// useForSim('NEW','2027-03-01') -> 'made'; again with the same day -> 'existed' (the update then changes no column)
test('two useForSim calls at once leave one row and do not throw', ...)
// Promise.all of two calls for 'NEW'; one status row for NEW
test('simTickers lists the rows used on or after the day, ascending, whatever their source', ...)
// A sim 2027-01-01, B sim 2027-01-02, C owner + useForSim 2027-01-03, D never; simTickers('2027-01-02') -> ['B','C']
test('setUse writes what it is given and leaves the rest', ...)
// setUse(t,{ usedOn:'2027-03-01' }) leaves removalToldOn; setUse(t,{ removalToldOn:null }) leaves usedOn
test('dropIfEmpty removes a row with no candle and keeps one that has a candle', ...)
// true and no status row; false and the row stays (seedBar first)
test('remove deletes the candles of both sizes and the row, and nothing of another ticker', ...)
// seedBar 30m and 1h for X and for Y; remove('x') -> true; newestStart(X, both) null; no status row for X; Y untouched; remove('X') again -> false
test('status carries the time of the 30-minute mark', ...)
// null before markBackfilled; a number after
```

- [ ] **Step 5: Run them against the fake; they fail.** `price-bar-fakes-use.test.ts` calls `useCases` with `makePriceBarFakes()`. Run `bun test apps/server/test/price-bar-fakes-use.test.ts`; expected FAIL (the methods do not exist).

- [ ] **Step 6: Types and fake.** Add the interface above to `repo-types.ts` (the doc comment of `restart` no longer says "The only deleter of candles": `remove` is the second) and implement the methods in `price-bar-fakes.ts`. Run the fake test; expected PASS.

- [ ] **Step 7: The real repository.** In `repos-price-bars.ts`:
  - `useForSim`: one statement, `INSERT ... (ticker, source, sim_used_on) VALUES (t, 'sim', today) ON DUPLICATE KEY UPDATE sim_used_on = VALUES(sim_used_on), removal_told_on = NULL` (the source is not in the update); `'made'` when the statement inserted. The connection counts matched rows (see the comment in `markBackfilled`), so an update that changes no column reports the same affected-rows figure as an insert: tell the two apart another way (an `INSERT IGNORE` of the bare row first, whose affected rows say whether it inserted, then the update; or a locking read in one transaction).
  - `remove`: one transaction under `retryDeadlocks`, in `restart`'s lock order (`lockSplits`, then the ticker's row `FOR UPDATE`), deleting the ticker's `price_bars` rows and then its `price_bar_tickers` row; false when there was no row.
  - `dropIfEmpty`: one transaction with the same locks; deletes the row only when the ticker has no `price_bars` row.
  - `status()` returns the four new fields.

- [ ] **Step 8: The database test.** `db-price-bars-use.test.ts` is gated and set up like `db-price-bars-restarted.test.ts` and calls `useCases` with the real repository. Run `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-price-bars-use.test.ts`; expected PASS.

- [ ] **Step 9: Commit.** `bun run typecheck && bun test`, then `git commit -m "feat: price_bar_tickers keeps who used a ticker's candles and when (sim source, use dates)"`.

---

### Task 2: Sim tickers in the collected list

**Files:**
- Modify: `apps/server/src/domain/bar-tickers.ts`, `apps/server/src/pipeline/price-bars.ts`, `apps/server/src/http/routes/price-bars.ts`, `apps/server/src/http/routes/split-calendar.ts`, `apps/server/src/wire/split-decisions-notice.ts`, `apps/server/src/wire/split-calendar-notice.ts`, `apps/server/src/http/app.ts` (the `Pick` of `priceBarRepo` gains `tickers`)
- Test: `apps/server/test/price-bars-job-sim.test.ts` (new), `apps/server/test/bar-tickers.test.ts`

**Interfaces:**
- Consumes: `PriceBarRepo.tickers.simTickers`, `BarSource` (Task 1).
- Produces:

```ts
// domain/bar-tickers.ts
export const SIM_COLLECT_DAYS = 60
/** The tickers a sim used less than 60 days before `today`: simTickers(addDays(today, -(SIM_COLLECT_DAYS - 1))). */
export function simBarTickers(repo: { tickers: Pick<PriceBarRepo['tickers'], 'simTickers'> }, today: ISODate): Promise<string[]>
// pipeline/price-bars.ts: a third, required argument; a throw of it is logged like the owner's list and counts as none
export async function tickerList(
  deps: { repos: LiveRepos }, ownerTickers: () => Promise<string[]>, simTickers: () => Promise<string[]>,
): Promise<{ ticker: string; source: BarSource }[]>
```

- [ ] **Step 1: Failing tests.**

```ts
// bar-tickers.test.ts
test('simBarTickers asks for the days from 59 days before today', ...)
// today '2027-03-01' -> simTickers called with '2027-01-01'
// price-bars-job-sim.test.ts (the job fixture of price-bars-job-fixture.ts)
test('the list is the runs, then the owner list, then the sim tickers, each once, the first source winning', ...)
// run AAA; owner ['BBB','AAA']; sim ['CCC','BBB'] -> [AAA run, BBB owner, CCC sim]
test('a sim list that throws is logged and counts as none', ...)
test('a run of the job serves a sim ticker like any other: ensure with source sim, a 5d fetch', ...)
test('the status route says not-collected for a sim ticker whose last sim is 60 days old, and collected for one 59 days old', ...)
```

- [ ] **Step 2:** Run `bun test apps/server/test/price-bars-job-sim.test.ts apps/server/test/bar-tickers.test.ts`; expected FAIL.

- [ ] **Step 3: Implement.** `simBarTickers`; the third argument of `tickerList` (`serveTicker`'s `source` becomes `BarSource`). The five callers pass it: the job `() => simBarTickers(priceBars.repo, today)` (the run's New York today); the status route and the split calendar route `() => simBarTickers(deps.repos.priceBarRepo, deps.today())`; the two notices `() => (deps.priceBars ? simBarTickers(deps.priceBars.repo, today) : Promise.resolve([]))`.

- [ ] **Step 4:** Run the two test files and the suites that call `tickerList` (`bun test apps/server/test`); expected PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat: tickers a simulation used are collected for 60 days"`.

---

### Task 3: The daily check, its message and its job

**Files:**
- Create: `apps/server/src/domain/bar-use.ts`, `apps/server/src/pipeline/bar-removal.ts`, `apps/server/src/wire/bar-removal-notice.ts`, `apps/server/test/bar-use.test.ts`, `apps/server/test/bar-removal.test.ts`
- Modify: `packages/telegram/src/i18n-price-bars.ts`, `apps/server/src/pipeline/wire.ts`, `apps/server/test/pipeline-jobs.test.ts`

**Interfaces:**
- Consumes: `PriceBarRepo.status`, `remove`, `tickers.setUse` (Task 1); `loadIbSummaries` (`domain/ib/runs.ts`), `parseBarTickers`, `broadcastNotice`, `nyNow` (`pipeline/evening-closes.ts`).
- Produces:

```ts
// domain/bar-use.ts
export const TELL_AFTER_DAYS = 53
export const TELL_AHEAD_DAYS = 7
export const REMOVE_AFTER_DAYS = 60
export interface BarUse { simUsedOn: ISODate | null; usedOn: ISODate | null; removalToldOn: ISODate | null }
export type BarUseStep =
  | { do: 'in-use' } | { do: 'start' } | { do: 'wait' }
  | { do: 'tell'; lastUse: ISODate; removeOn: ISODate } | { do: 'remove'; lastUse: ISODate }
export function barUseStep(row: BarUse, inUse: boolean, today: ISODate): BarUseStep
/** The day a told row is removed: the later of lastUse + 60 and removalToldOn + 7; null for a row that is not told. Task 5 shows it. */
export function removeOn(row: BarUse): ISODate | null
/** Throws when a run list, the IB summaries or the settings cannot be read, or the stored barTickers is not a list. */
export async function tickersInUse(deps: DayDeps): Promise<Set<string>>
// pipeline/bar-removal.ts
export type BarRemovalResult = 'off' | 'failed' | { inUse: number; told: number; removed: number }
export async function runBarRemoval(deps: DayDeps): Promise<BarRemovalResult>
// wire/bar-removal-notice.ts: true when the broadcast recorded a copy
export async function tellBarRemoval(deps: DayDeps, m: { ticker: string; lastUse: ISODate; removeOn: ISODate }): Promise<boolean>
```

- [ ] **Step 1: The failing table** (`bar-use.test.ts`), `today = '2027-03-01'`:

```ts
const cases: [string, BarUse, boolean, BarUseStep][] = [
  ['in use', { simUsedOn: null, usedOn: '2026-01-01', removalToldOn: '2027-02-01' }, true, { do: 'in-use' }],
  ['never stamped', { simUsedOn: null, usedOn: null, removalToldOn: null }, false, { do: 'start' }],
  ['52 days', { simUsedOn: null, usedOn: '2027-01-08', removalToldOn: null }, false, { do: 'wait' }],
  ['53 days', { simUsedOn: null, usedOn: '2027-01-07', removalToldOn: null }, false, { do: 'tell', lastUse: '2027-01-07', removeOn: '2027-03-08' }],
  ['90 days, not told', { simUsedOn: null, usedOn: '2026-12-01', removalToldOn: null }, false, { do: 'tell', lastUse: '2026-12-01', removeOn: '2027-03-08' }],
  ['the later of the two days', { simUsedOn: '2027-02-20', usedOn: '2026-12-01', removalToldOn: null }, false, { do: 'wait' }],
  ['a sim day alone', { simUsedOn: '2027-01-07', usedOn: null, removalToldOn: null }, false, { do: 'tell', lastUse: '2027-01-07', removeOn: '2027-03-08' }],
  ['told 7 days ago, 60 days', { simUsedOn: null, usedOn: '2026-12-31', removalToldOn: '2027-02-22' }, false, { do: 'remove', lastUse: '2026-12-31' }],
  ['told 6 days ago', { simUsedOn: null, usedOn: '2026-12-31', removalToldOn: '2027-02-23' }, false, { do: 'wait' }],
  ['told, 59 days', { simUsedOn: null, usedOn: '2027-01-01', removalToldOn: '2027-02-20' }, false, { do: 'wait' }],
  ['told today', { simUsedOn: null, usedOn: '2027-01-07', removalToldOn: '2027-03-01' }, false, { do: 'wait' }],
]
test('removeOn is the later of last use + 60 and the telling + 7', ...)
// usedOn '2027-01-07', told '2027-03-01' -> '2027-03-08'; usedOn '2026-12-01', told '2027-03-01' -> '2027-03-08';
// usedOn '2027-01-20', told '2027-03-16' -> '2027-03-23' (last use + 60 is 2027-03-21); not told -> null
```

- [ ] **Step 2:** Run `bun test apps/server/test/bar-use.test.ts`; expected FAIL. Implement `barUseStep` and `removeOn`; expected PASS.

- [ ] **Step 3: The failing job tests** (`bar-removal.test.ts`, on `makePriceBarFakes`, the run fakes of `day-fakes.ts` and a recording `send`; the clock is `deps.now`):

```ts
test('a ticker in use is stamped today and its telling is cleared', ...)        // an active MR run; a paused VR run; the owner list; each
test('an IB run of any status with days to settle or waiting rows keeps its ticker in use', ...) // a closed run with pendingCount 1; a closed run with waitingCount 1; a closed run with neither is not in use
test('a row never stamped gets today and nothing else happens', ...)
test('53 days idle: one message with the exact text, and removal_told_on is written', ...)
// en: 'Price candles for SOXL will be removed on 2027-03-08: no run or simulation has used them since 2027-01-07. To keep them, run a simulation on SOXL or add it to the list on the Settings page.'
// broadcast kind 'price-bars-removal'; filed in the notices feed
test('a message that reached nobody leaves the row untold, and the next run tells again', ...)
test('a second run on the same day tells nothing more and removes nothing', ...)
test('7 days after the telling and 60 days idle: the candles and the row are gone, one log line, no message', ...)
// console.log '[price-bars] removed SOXL: unused since 2027-01-07'
test('told, then in use again, then idle again: told again 53 days after the new last use', ...)
test('a run list that throws: failed, nothing stamped, told or removed', ...)   // also: the IB summaries throw; settings.getAll throws; barTickers stored as '###'
test('a ticker whose removal throws is logged and the others go on', ...)
test('without priceBars the answer is off', ...)
```

- [ ] **Step 4:** Run `bun test apps/server/test/bar-removal.test.ts`; expected FAIL.

- [ ] **Step 5: Implement.**
  - `tickersInUse`: the active and paused runs of `runRepo`, `vrRunRepo` and `ibRunRepo` (their `list()` called directly, not through `liveTickers`, which swallows a failure); the stored `barTickers` through `parseBarTickers` (absent: none; null: throw); the tickers of `loadIbSummaries({ repos: deps.repos, now: nyNowOf(deps) })` whose `pendingCount > 0 || waitingCount > 0`. Upper-cased.
  - `runBarRemoval`: `'off'` without `deps.priceBars`; `tickersInUse` first (a throw is logged with `[price-bars] removal check failed:` and answers `'failed'`); then each `status()` row by `barUseStep`, each in its own try: `in-use` writes `setUse({ usedOn: today, removalToldOn: null })`, `start` writes `setUse({ usedOn: today })`, `tell` calls `tellBarRemoval` and writes `setUse({ removalToldOn: today })` only when it answers true, `remove` calls `repo.remove` and logs the line of the test. Never throws.
  - The catalog entry `bars-removal`, English: `Price candles for {ticker} will be removed on {date}: no run or simulation has used them since {lastUse}. To keep them, run a simulation on {ticker} or add it to the list on the Settings page.`
  - The cron in `pipeline/wire.ts`: `'45 9 * * *'`, New York, every day (clear of the candle runs at minutes 3 and 33, the calendar reads at :15 and the jobs on the hour and at :30), logging `bar removal: <result>`; `pipeline-jobs.test.ts` expects the pattern.

- [ ] **Step 6:** Run `bun test apps/server/test/bar-removal.test.ts apps/server/test/pipeline-jobs.test.ts packages/telegram`; expected PASS.

- [ ] **Step 7: Commit.** `git commit -m "feat: candles nobody used for 60 days are removed, with a message 7 days before"`.

---

### Task 4: The ready and collect routes

**Files:**
- Create: `apps/server/src/domain/bar-ready.ts`, `apps/server/src/http/routes/price-bars-collect.ts`, `apps/server/test/bar-ready.test.ts`, `apps/server/test/http-price-bars-ready.test.ts`, `apps/server/test/http-price-bars-collect.test.ts`
- Modify: `apps/server/src/http/app.ts` (two optional deps, the router mounted next to `priceBarsRouter`), `apps/server/src/main.ts` (`collectBars: dayDeps.priceBars!.collect`), `apps/server/test/http-fakes.ts` (a recording `collectBars` whose outcome and side effect a test sets)

**Interfaces:**
- Consumes: Task 1's repository; `CollectOutcome`, `CollectRange` (`market/price-bars.ts`); `ibMorningIdle` (`pipeline/ib-day.ts`); `parseBarTickers`.
- Produces:

```ts
// domain/bar-ready.ts — stage 2's POST /api/ib/sims calls it too
export interface BarReady { bars30m: 'done' | 'needed'; bars1h: 'done' | 'needed'; held: boolean }
export function barReady(
  row: Pick<PriceBarStatusRow, 'backfilled30m' | 'backfilled30mAt' | 'backfilled1h' | 'newestTradeDate30m' | 'held'> | undefined,
  lastFinishedDay: ISODate, today: ISODate,
): BarReady
/** The one ticker of a path or a body, upper-cased; null when it is not one ticker by the owner list's rule. */
export function oneBarTicker(raw: unknown): string | null
// HttpDeps
collectBars?: (ticker: string, size: BarSize, range: CollectRange) => Promise<CollectOutcome>
/** resolves when no pass of the 04:30 job is running; `ibMorningIdle` when absent */
morningIdle?: () => Promise<void>
// routes: GET /api/price-bars/:ticker/ready -> BarReady; POST /api/price-bars/:ticker/collect { size } -> { ok: true, count }
```

- [ ] **Step 1: Failing unit tests** (`bar-ready.test.ts`), `lastFinishedDay = '2027-02-26'`, `today = '2027-03-01'`:

```ts
// no row -> { bars30m: 'needed', bars1h: 'needed', held: false }
// marked, newest '2027-02-26', 1h marked -> done / done
// marked, newest '2027-03-01' -> done
// marked on 2027-03-01 New York (backfilled30mAt = 2027-03-01T15:00Z), newest '2027-02-20' -> done
// marked on 2027-02-28 New York, newest '2027-02-20' -> needed
// marked at 2027-03-01T03:00Z (still 2027-02-28 in New York), newest '2027-02-20' -> needed
// marked today, no candle at all (newest null) -> done
// not marked, newest '2027-02-26' -> needed
// 1h not marked -> bars1h 'needed'; held row -> held true
// oneBarTicker: 'soxl' -> 'SOXL'; 'BRK.B' -> 'BRK.B'; 'BRK/B', '', 'A B', 'A,B', a 17-character name, 42 -> null
```

- [ ] **Step 2:** Run it; expected FAIL. Implement `barReady` (the mark's New York day by `todayEt(new Date(backfilled30mAt))` of `wire/deps`) and `oneBarTicker`; expected PASS.

- [ ] **Step 3: Failing route tests.**

```ts
// http-price-bars-ready.test.ts
test('a ticker with no row needs both steps', ...)                 // 200 { bars30m:'needed', bars1h:'needed', held:false }
test('a backfilled, current ticker is ready; lower case in the path is the same ticker', ...)
test('a ticker that is not one ticker is 400 invalid-ticker', ...)  // 'BRK%2FB', a 17-character name
test('no session: 401', ...)
// http-price-bars-collect.test.ts
test('30m on a new ticker: the row is made with source sim and today, the collector is asked 60d, the mark is written, 200 with the count', ...)
// collectBars called once with ('SOXL','30m','60d'); answer { ok:true, count: <the 30m rows the fake side effect stored> }
test('1h after the 30-minute backfill: 730d, the 1-hour mark, the count of 1-hour candles', ...)
test('1h before the 30-minute backfill is marked: 409 bars-30m-first, no row made, the collector not asked', ...)
test('an existing owner row keeps its source; sim_used_on is today and a telling is cleared', ...)
test('a marked ticker is marked again with the present time', ...)
test('terms-changed: 409 ticker-held', ...)
test('no-data on a ticker this call made: 404 unknown-symbol and the row is gone', ...)
test('no-data on a ticker that has candles: 404 unknown-symbol and the row stays', ...)
test('failed, split-pending and splits-changed: 502 try-again, no mark written', ...)
test('the collector is not asked while a pass of the 04:30 job runs', ...)        // morningIdle unresolved -> no call; resolved -> called
test('the row removed during the fetch: after stored it exists again, marked, with source sim', ...) // the side effect calls repo.remove
test('two requests for one new ticker at once: both 200, one row', ...)
test('a size that is not 30m or 1h, or no body: 400 invalid-body; a bad ticker: 400 invalid-ticker; nothing made, nothing asked', ...)
test('without collectBars: 503 off', ...)
test('no session: 401', ...)
```

- [ ] **Step 4:** Run both files; expected FAIL.

- [ ] **Step 5: Implement `priceBarsCollectRouter(deps)`** in `price-bars-collect.ts`. The order of `collect`: the ticker and the body are checked; for `1h` the status row must have `backfilled30m` (else 409, before any write); `useForSim(ticker, deps.today())` (remember `'made'`); `await (deps.morningIdle ?? ibMorningIdle)()`; `collectBars(ticker, size, size === '30m' ? '60d' : '730d')`; then by outcome: `stored` writes the mark with `markBackfilled`, and when that answers false calls `useForSim` again and marks again, then answers the size's count from `status()`; `terms-changed` 409 `ticker-held`; `no-data` 404 `unknown-symbol` after `dropIfEmpty` when this call made the row; any other outcome 502 `try-again`. The route never throws: a throw is logged and answers 502 `try-again`.

- [ ] **Step 6:** Run both files and `bun run typecheck`; expected PASS.

- [ ] **Step 7: Commit.** `git commit -m "feat: a ticker's candles can be collected on demand, one size a request"`.

---

### Task 5: The Settings table

**Files:**
- Modify: `apps/server/src/http/routes/price-bars.ts`, `apps/server/test/http-price-bars.test.ts`, `apps/web/src/api.pricebars.ts`, `apps/web/src/components/PriceBarHold.tsx`, `apps/web/src/components/PriceBarsStatus.test.tsx`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`

**Interfaces:**
- Consumes: `removeOn` (Task 3), `BarSource` (Task 1).
- Produces: the status route's ticker gains `removeOn: string | null` and may carry `source: 'sim'`; `PriceBarTickerDto.source: 'run' | 'owner' | 'sim'` and `removeOn: string | null`.

- [ ] **Step 1: Failing tests.**

```ts
// http-price-bars.test.ts
test('a sim ticker reads source sim; a told row carries the day it is removed, any other row null', ...)
// usedOn '2027-01-07', removalToldOn '2027-03-01' -> removeOn '2027-03-08'
// PriceBarsStatus.test.tsx
test('a sim ticker shows "Simulation" as its source', ...)
test('a row with removeOn shows "Will be removed on 2027-03-08" under its state; a row without shows no such line', ...)
```

- [ ] **Step 2:** Run them; expected FAIL.

- [ ] **Step 3: Implement.** The route adds `removeOn: removeOn(row)`. The web types; `PriceBarStateCell` renders the line under whatever the state shows; the catalog keys `settings.bars.source.sim` ("Simulation") and `settings.bars.removeOn` ("Will be removed on {date}"), in both languages.

- [ ] **Step 4:** Run `bun test apps/server/test/http-price-bars.test.ts apps/web/src/components` and `bun run typecheck`; expected PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat: the Settings table names sim tickers and the day a ticker's candles are removed"`.

---

### Task 6: How long the 1-hour history takes

The spec assumes the `730d` step takes a few seconds and asks for a measurement before stage 2 builds its popup on it. This task needs the real provider (network) and the test database.

**Files:**
- Create: `scripts/measure-bar-backfill.ts`, `docs/superpowers/followups/2026-12-02-ib-sim-candles-followups.md`

- [ ] **Step 1: The script.** `bun scripts/measure-bar-backfill.ts [ticker]` (default `SOXL`), run from the repo root with `TEST_DATABASE_URL`: it creates a scratch database `st_measure_*` as `scripts/e2e.ts` creates its own, applies the migrations, and for `('30m','60d')` and `('1h','730d')` times `fetchIntradayBars` and `priceBarRepo.store` apart (the splits key read before, as `collectBars` does), prints the rows and the milliseconds of each, and drops the database, also on failure. It is listed in `scripts/tsconfig.json`'s scope like the other scripts and is not part of the smoke.

- [ ] **Step 2: Run it three times** for `SOXL` and once for `TQQQ`. Expected: four lines per run, each with a row count above 0.

- [ ] **Step 3: Record.** Write the figures (rows, fetch ms, store ms, per size and ticker) under "Measured" in the followups file. **If any step's fetch plus store is above 60 seconds, stop and report to the controller**: the spec then wants the step split, which is a design change.

- [ ] **Step 4: Commit.** `git commit -m "chore: measure the candle backfill a simulation waits for"`.

---

### Task 7: The smoke, the documents

**Files:**
- Create: `scripts/e2e-bar-use.ts`
- Modify: the candle story's last module so that it calls the new step last (today `scripts/e2e-split-calendar.ts` is the last step of the candle story), `scripts/e2e-price-bars-kit.ts` only if the fake provider needs more days or a symbol, `AGENTS.md`, `docs/superpowers/followups/2026-12-02-ib-sim-candles-followups.md`

**Interfaces:**
- Consumes: everything above, through the real app, the real repository, the real `runPriceBars`, `runBarRemoval` and `broadcastNotice`, on the candle story's clock and fake provider.

- [ ] **Step 1: The step**, on tickers of its own (`SIMA`, `SIMB`) and the days after the split calendar story's, in this order of the clock, each line an assert. `D` is the day of the first collect, `U` = `D` + 53 days. The fake provider's 130 trading days do not reach `U` + 60: extend them in the kit as far as the step needs, as they were extended before.
  1. Day `D`: `GET /api/price-bars/sima/ready` says both steps are needed; `POST .../sima/collect` with `30m` answers 200 with the count `price_bars` holds, then `1h` likewise; `ready` says both done; the status route lists `SIMA` with source `sim`. `SIMB` is collected the same way and then put on the owner's list through `PUT /api/settings`.
  2. Day `D`: `POST .../zzzx/collect` (the fake's unknown symbol) answers 404 `unknown-symbol` and no row of `ZZZX` is left.
  3. The next run of the job serves `SIMA` (its 30-minute outcome is in the run's outcomes) with no run on it and the owner's list without it.
  4. Day `U`: `runBarRemoval` sends one message, about `SIMA`, whose text is checked whole against the catalog; the status route carries `removeOn` for `SIMA` and null for `SIMB`; a second call that day sends nothing.
  5. Day `U`: a `collect` of `30m` for `SIMA` clears `removeOn`.
  6. Day `U` + 53: `runBarRemoval` tells of `SIMA` again, once.
  7. The first trading day on or after `U` + 60: a run of the job does not serve `SIMA`, its status reads `not-collected`, and `runBarRemoval` leaves no candle and no row of `SIMA` and sends nothing; the candles of `SIMB` are as they were and `SIMB` was never told.

- [ ] **Step 2: Run the smoke.** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`; expected: every earlier step passes unchanged and the new one passes. No existing assert is changed; if one has to be, say which and why in the followups file.

- [ ] **Step 3: `AGENTS.md`.** The overview (one sentence naming this stage, the spec, this plan and the followups file); the repo map (the new files and tests); the Commands paragraph (migration `0034_price_bar_use.sql`, pinned whole); the conventions: the `price_bars` bullets (the source `sim`, the three dates, `useForSim`, `dropIfEmpty`, `simTickers`, `setUse`, `remove` as the second deleter, the status row's new fields), the candle job bullet (`tickerList`'s third source and its five callers), a new bullet for the daily check (`tickersInUse`, `barUseStep`, the cron, the message, what is never removed), and the status-route bullet (the two new routes with every answer, `removeOn`, the Settings line).

- [ ] **Step 4: The followups file**: deploy notes (the first check after the deploy stamps every stored ticker, so none is removed before 60 days), where the build departs from the design, known limits, what is left open, and the measured figures of Task 6.

- [ ] **Step 5: Commit.** `bun run typecheck && bun test`, then `git commit -m "test: the smoke collects a ticker on demand and removes one nobody used; docs"`.
