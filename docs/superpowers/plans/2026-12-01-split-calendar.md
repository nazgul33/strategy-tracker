# Split Calendar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app keeps a calendar of announced US splits, uses it to tell the owner ahead, to look for a split's factor in the candles, to say what a hold waits for and to block Infinite Buying orders on a split morning, and lists every inconsistency it does not settle on the web for the owner to decide.

**Architecture:** A new table `split_calendar` is filled three times a day from Nasdaq.com's list. The calendar never records a split: the provider's report does, through the unchanged recorder. `collectBars` gains the calendar's factor and loses the daily-price judgement. Decisions are worked out at each request from the holds, the calendar and the recorded splits; the Infinite Buying plan gains a blocked state read from the calendar.

**Tech Stack:** Bun, TypeScript, drizzle-orm on MariaDB, Hono, croner, React, the en/ko catalogs.

**Spec:** `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (read it whole). `AGENTS.md` describes what is built today, bullet by bullet.

## Global Constraints

- English only in code, comments, commits and docs; no Chinese or Cyrillic characters. User-facing text goes through the en/ko catalogs; where this plan or the spec gives English text it is verbatim, other texts are the implementer's in the catalogs' style; the implementer writes the Korean with each catalog's terms (Telegram: 종목, 가격 제공처, 캔들, "reports" is 보고; web: 티커, 캔들). Web catalog keys stay in `localeCompare` order with the same keys in both languages.
- No source or test file over ~300 lines. `packages/*` never import `apps/*`.
- Money is bigint myriadths; ratios and factors are integer arithmetic (millionths), never a float in server code.
- `fetch` and the clock are injectable; no test makes a network request.
- **The calendar never records a split.** `market/splits.ts`, `priceSplitRepo.record` and `adjustBarsBefore` do not change.
- **An entry is *gone*** when `missed >= 2`; a gone or dismissed entry is ignored by every rule. **An entry is *recorded*** when a `price_splits` row of the ticker with source `provider` is dated within three trading days of its day (either direction), whatever the ratio; ***answered*** when a row of either source is.
- **A hold ends only on agreement:** more than half of the compared candles of the held days within 2% of the stored close.
- `collectBars` and the calendar job never throw.
- Every Telegram text that asks for a decision ends by saying where to make it: the Settings page, "Needs your decision", or the run's page for an Infinite Buying run.
- Migrations up to `0030` are not edited. The new one is plain generated output (`bun run --cwd apps/server db:generate -- --name split_calendar`), pinned whole by a test.
- Commit style `feat|fix|docs|test|refactor|chore:`. From the repo root: `bun test`, `bun run typecheck`, the DB suites (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`), the smoke (`… bun scripts/e2e.ts`, 939 assertions before this plan). Write no file outside the repository.

## Review Focus

1. **A calendar answer that is not what was measured**: an HTML page, an empty row list, a row with no symbol or date, a ratio text of a new form, a ratio part over 1,000,000. Nothing is stored from an incomplete answer and no entry turns gone on it; a row that cannot be read is stored with a null ratio or left out, and the others go on. (Tasks 1, 2)
2. **A factor near the edges**: a ratio exactly 3% from 1, candles that came back 1% and 1.1% from the expected value, exactly half of the compared candles matching, one compared candle, a stored close of 0. (Task 4)
3. **A hold that must not end**: a small-factor hold whose entry was dismissed or is gone, a held ticker whose answer overlaps nothing of the held days, at any range. (Task 4)
4. **Orders during a block**: the 04:30 to 07:00 passes, "Resend", the send after a settle and the send after a recorded split, each while the run is blocked by an expected split and each after it is answered; none sends twice. (Task 6)
5. **Asked once, told where**: an item is announced once, its daily line repeats while it is open, a decided item never comes back (dismissed, acknowledged, watched until its day), and a run's correction does not hide the entry from the Settings list. (Tasks 5, 7)

---

### Task 1: Read Nasdaq.com's split list

**Files:**
- Create: `packages/market-data/src/split-calendar.ts`, `packages/market-data/test/split-calendar.test.ts`, `packages/market-data/test/fixtures/split-calendar-nasdaq.json` (a recorded answer, fetched once, read-only, from `https://api.nasdaq.com/api/calendar/splits?date=<a day two weeks back>` with the headers below; trimmed to about 40 rows that keep every ratio form it has)
- Modify: `packages/market-data/package.json` (the subpath export, as `./intraday` has), `packages/market-data/src/index.ts` if the package re-exports

**Interfaces:**
- Consumes: `request`, `readJson`, `MarketDataError` of `provider.ts` (the 15-second limit).
- Produces:

```ts
export interface CalendarSplit { symbol: string; effectiveOn: ISODate; numerator: number | null; denominator: number | null; ratioText: string }
/** New shares for old ones in lowest terms; null for a text of another form or a part outside 1..1_000_000. */
export function parseSplitRatio(text: string): { numerator: number; denominator: number } | null
/** The rows of a complete answer; null when the body is not the list's JSON with at least one row. */
export function parseSplitCalendar(json: unknown): CalendarSplit[] | null
/** Every split with an effective date on or after `from`. Throws MarketDataError('http') for anything but a complete answer. */
export function fetchSplitCalendar(from: ISODate, fetchImpl?: typeof fetch): Promise<CalendarSplit[]>
```

The request: `GET https://api.nasdaq.com/api/calendar/splits?date=<from>` with `User-Agent` (a desktop browser's), `Accept: application/json, text/plain, */*`, `Accept-Language: en-US,en;q=0.9`, `Origin: https://www.nasdaq.com`, `Referer: https://www.nasdaq.com/`. The answer: `{ data: { rows: [{ symbol, name, ratio, executionDate }] }, status: { rCode: 200 } }`; `executionDate` is `M/D/YYYY`.

- [ ] **Step 1: Write the failing tests.** `parseSplitRatio`: `1 : 4` is 1/4; `3:1` is 3/1; `1:100`; `2 : 15`; `10 : 5` is 2/1; `1 : 7.99` is 100/799; `5%` is 21/20; `0.5%` is 201/200; `abc`, an empty text, `0 : 1`, `1 : 0`, `-1 : 2`, `1 : 2000000` and `1 : 2 : 3` are null. `parseSplitCalendar` on the fixture: every row has an upper-cased symbol and an ISO `effectiveOn` (`12/1/2026` and `12/01/2026` are both `2026-12-01`), a `5%` row is 21/20, an unreadable ratio keeps its text with both parts null, a row with no symbol or an unreadable date is left out; `{}`, an HTML string, `{ data: { rows: [] } }` and a body whose `status.rCode` is not 200 are null. `fetchSplitCalendar` with a fake `fetch`: the URL and the five headers; a 403, a body that is not JSON, an empty list and a fetch that hangs past the limit (as `timeout.test.ts` does it) each throw `MarketDataError('http')`.
- [ ] **Step 2: Run them and see them fail** (the module does not exist).
- [ ] **Step 3: Implement** with integer arithmetic only (a decimal part is scaled by its number of decimals; no `parseFloat` on a ratio).
- [ ] **Step 4: Run** `bun test packages/market-data` and `bun run typecheck`. Expected: 0 fail.
- [ ] **Step 5: Commit** `feat: read Nasdaq.com's stock split list`.

### Task 2: The calendar table and its repository

**Files:**
- Create: `apps/server/src/db/schema-split-calendar.ts` (re-exported from `schema.ts`), `apps/server/src/db/repos-split-calendar.ts`, `apps/server/db/migrations/0031_split_calendar.sql` (+ `meta/`), `apps/server/src/domain/split-calendar.ts`, `apps/server/test/db-split-calendar.test.ts`, `apps/server/test/split-calendar-fakes.ts`, `apps/server/test/split-calendar-fakes.test.ts`, `apps/server/test/split-calendar-rules.test.ts`, `apps/server/test/migration-sql-split-calendar.test.ts`
- Modify: `apps/server/src/db/schema-price-bars.ts` (`asked_at` on `price_bar_tickers`), `apps/server/src/db/repos-price-bars.ts`, `apps/server/src/db/repos.ts` (the repo joins `getRepos`), `apps/server/src/domain/repo-types.ts`, `apps/server/test/price-bar-fakes.ts`

**Interfaces:**
- Consumes: `CalendarSplit` (Task 1).
- Produces:

```ts
// domain/repo-types.ts
export interface SplitCalendarRow {
  id: number; ticker: string; effectiveOn: ISODate; numerator: number | null; denominator: number | null; ratioText: string
  source: 'nasdaq'; firstSeenAt: number; lastSeenAt: number; missed: number                    // instants in epoch ms
  dismissedAt: number | null; askAfter: ISODate | null; acknowledgedAt: number | null          // the owner's decisions
  announcedAt: number | null; goneToldAt: number | null; askedAt: number | null                // what was told
}
export interface SplitCalendarRepo {
  /** One transaction: every row inserted or updated (ratio, text, last_seen_at, missed = 0); every stored row of the source dated on or after `from` that the answer lacks gets missed + 1. */
  applyAnswer(source: 'nasdaq', from: ISODate, rows: readonly CalendarSplit[]): Promise<void>
  isEmpty(): Promise<boolean>
  get(id: number): Promise<SplitCalendarRow | null>
  /** Ascending effectiveOn, then id. */
  listForTicker(ticker: string): Promise<SplitCalendarRow[]>
  listForTickers(tickers: readonly string[], from: ISODate): Promise<SplitCalendarRow[]>
  dismiss(id: number): Promise<void>            // dismissed_at = now
  restore(id: number): Promise<void>            // dismissed_at = null
  watch(id: number, askAfter: ISODate): Promise<void>
  acknowledge(id: number): Promise<void>
  mark(id: number, what: 'announced' | 'goneTold' | 'asked'): Promise<void>
}
// PriceBarRepo.tickers gains: markAsked(ticker): Promise<void>; `status()` rows and `tickers.get` gain `askedAt: number | null`, `restartedOn: ISODate | null`.
// `tickers.release` and `restart` clear `asked_at`; a `hold` on a ticker that is not held clears it.

// domain/split-calendar.ts (pure, calendar from '@st/calendar')
export const isGone = (r: Pick<SplitCalendarRow, 'missed'>): boolean => r.missed >= 2
export const isOpen = (r: SplitCalendarRow): boolean => !isGone(r) && r.dismissedAt === null
/** The number of trading days from a to b (0 for the same day, negative when b is before a). */
export function tradingDaysBetween(a: ISODate, b: ISODate): number
export function addTradingDays(day: ISODate, n: number): ISODate
export const near = (a: ISODate, b: ISODate): boolean => Math.abs(tradingDaysBetween(a, b)) <= 3
export function recordedBy(entry: Pick<SplitCalendarRow, 'effectiveOn'>, splits: readonly PriceSplitRow[]): PriceSplitRow | null   // source provider, near
export function answeredBy(entry: Pick<SplitCalendarRow, 'effectiveOn'>, splits: readonly PriceSplitRow[]): PriceSplitRow | null   // either source, near
/** n/d against m/e within `ppm` millionths of each other. */
export function sameRatio(a: { numerator: number; denominator: number }, b: { numerator: number; denominator: number }, ppm: number): boolean
```

Table `split_calendar`: `id` (auto), `ticker` varchar(16), `effective_on` date, `numerator` int null, `denominator` int null, `ratio_text` varchar(32), `source` enum(`nasdaq`), `first_seen_at`, `last_seen_at` timestamps, `missed` int default 0, `dismissed_at` timestamp null, `ask_after` date null, `acknowledged_at`, `announced_at`, `gone_told_at`, `asked_at` timestamps null; unique (`source`, `ticker`, `effective_on`); index on `ticker`.

- [ ] **Step 1: Write the failing DB tests** (gated on `TEST_DATABASE_URL`, cleaning their own rows): `applyAnswer` inserts new rows with `missed` 0 and equal first and last seen; a second answer with the same row updates its ratio and text and `last_seen_at` and keeps `first_seen_at` and every decision column; a stored row dated on or after `from` that the second answer lacks has `missed` 1, after a third 2, and 0 again when a later answer has it; a stored row dated before `from` is untouched; a row with a null ratio is stored; an empty `rows` changes nothing (the caller never passes one, pinned all the same); `dismiss`, `restore`, `watch`, `acknowledge` and each `mark`; `listForTickers` filters by ticker and day, ascending; `isEmpty`. Price bars: `markAsked` stamps, `release` and `restart` clear it, a `hold` on an un-held ticker clears an old `asked_at`, `status()` and `tickers.get` answer `askedAt` and `restartedOn`.
- [ ] **Step 2: Write `split-calendar-rules.test.ts`** (no database): `tradingDaysBetween` across a weekend and a holiday of 2026/2027 and backwards; `addTradingDays`; `near` at 3 and 4 trading days each way; `recordedBy` ignores an owner's row and a provider's row 4 trading days off, `answeredBy` takes the owner's; `sameRatio(100/799, 1/8, 20000)` is true and `sameRatio(1/4, 1/5, 20000)` false.
- [ ] **Step 3: Run them and see them fail.**
- [ ] **Step 4: Add the schema, generate migration `0031`**, pin it whole (`migration-sql-split-calendar.test.ts`, as `migration-sql-price-bars.test.ts` pins its files).
- [ ] **Step 5: Implement** the repository, the fake (`split-calendar-fakes.ts`, with its own test against the same cases) and the pure rules; add the price-bar columns and methods to the real repository and its fake.
- [ ] **Step 6: Run** the four commands. Expected: 0 fail; the smoke still 939.
- [ ] **Step 7: Commit** `feat: the split calendar's table, repository and rules`.

### Task 3: The calendar job and the advance notice

**Files:**
- Create: `apps/server/src/pipeline/split-calendar.ts`, `apps/server/src/wire/split-calendar-notice.ts`, `packages/telegram/src/i18n-split-calendar.ts`, `apps/server/test/split-calendar-job.test.ts`, `apps/server/test/split-calendar-notice.test.ts`, `packages/telegram/test/i18n-split-calendar.test.ts`
- Modify: `apps/server/src/pipeline/wire.ts` (the cron), `apps/server/src/pipeline/day.ts` (`DayDeps.splitCalendar`), `apps/server/src/main.ts`, `apps/server/test/pipeline-jobs.test.ts`, `packages/telegram/src/i18n.ts` (the catalog joins `t`, as `i18n-price-bars.ts` does)

**Interfaces:**
- Consumes: `fetchSplitCalendar` (Task 1), `SplitCalendarRepo`, `isGone` (Task 2), `tickerList` of `pipeline/price-bars.ts`, `broadcastNotice`, `liveTickers`.
- Produces:

```ts
// pipeline/split-calendar.ts
export const SPLIT_CALENDAR_READ_AT = 'splitCalendarReadAt'   // settings key: the ISO instant of the last complete read
export interface SplitCalendarDeps { fetch: (from: ISODate) => Promise<CalendarSplit[]>; repo: SplitCalendarRepo; settings: { getAll(): Promise<Record<string, string>>; set(k: string, v: string): Promise<void> } }
export type SplitCalendarResult = 'off' | 'failed' | { rows: number; announced: number }
/** Asks from 14 calendar days back (180 while the table is empty), applies the answer, stores the read time, then tells. Never throws. */
export function runSplitCalendar(deps: DayDeps): Promise<SplitCalendarResult>
/** True when the last complete read is more than two days old or there was none. */
export function calendarStale(readAt: string | undefined, now: Date): boolean
```

Cron: `15 4,12,20 * * *` in `America/New_York` (every day). Nothing runs at start-up.

The notice (`wire/split-calendar-notice.ts`, kind `split-calendar`): for every tracked ticker (the job's own `tickerList`), each entry that is not gone, dated today or later, with `announcedAt` null: one message and `mark(id, 'announced')` when at least one copy was recorded; each gone entry with `announcedAt` set and `goneToldAt` null: one message and `mark(id, 'goneTold')`. Texts (English; `{runs}` is the list of runs on the ticker worded as the split notice words it, or the "no run" wording when it is only on the owner's list):
- `calendar-split`: `Split calendar: {ticker} {numerator}-for-{denominator} on {date}. {runs}`
- `calendar-split-unread`: `Split calendar: {ticker} lists a split on {date} whose ratio could not be read ("{text}"). {runs}`
- `calendar-split-gone`: `Split calendar: the split of {ticker} listed for {date} is no longer on the list.`

- [ ] **Step 1: Write the failing tests.** Job: the first run asks from 180 days back, a later one from 14; a complete answer is applied and the read time stored; a fetch that throws answers `failed`, applies nothing and stores no read time; without `DayDeps.splitCalendar` it answers `off`; a repository that throws is caught. `calendarStale` at 47 and 49 hours and with no value. Notice: an upcoming entry of a run's ticker is told once (a second run tells nothing); an entry of a ticker that is not tracked is not told; an entry dated yesterday is not told; an unreadable ratio uses its own text with the raw text; a gone entry that was announced is told gone once, one that was never announced is not; a broadcast that recorded nothing leaves the mark unset; both languages have every key with the same placeholders. Cron: the pattern fires at 04:15, 12:15 and 20:15 New York on a Saturday too (`pipeline-jobs.test.ts`).
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement**; wire `splitCalendar` in `main.ts` (`fetch: (from) => fetchSplitCalendar(from)`).
- [ ] **Step 4: Run** the four commands. Expected: 0 fail; the smoke still 939.
- [ ] **Step 5: Commit** `feat: the split calendar is read three times a day and tells of a split ahead`.

### Task 4: The collector looks for the calendar's factor, and a hold ends only on agreement

**Files:**
- Modify: `apps/server/src/market/price-bars.ts`, `apps/server/src/market/price-bar-terms.ts`, `apps/server/src/wire/price-bars.ts`, `apps/server/src/db/repos-price-bars.ts`, `apps/server/src/domain/repo-types.ts`, `apps/server/test/price-bar-fakes.ts`, `apps/server/test/price-bars-collect-fixture.ts`, `apps/server/test/price-bars-seq-fixture.ts`, the existing hold tests whose expectation the rules change
- Delete: `apps/server/src/market/price-bar-daily.ts`, `apps/server/test/price-bars-hold-daily.test.ts`, `price-bars-hold-series.test.ts`, the cases of `price-bars-hold-compared.test.ts`, `price-bars-hold-repro.test.ts`, `price-bars-hold-through.test.ts` and `price-bars-hold-sequence.test.ts` that test the daily judgement (their other cases stay, reworked to the new rules)
- Create: `apps/server/test/price-bars-calendar-factor.test.ts`, `apps/server/test/price-bars-hold-agree.test.ts`

**Interfaces:**
- Consumes: `SplitCalendarRepo`, `isOpen`, `recordedBy`, `tradingDaysBetween` (Task 2).
- Produces:

```ts
// market/price-bar-terms.ts
/** a within `ppm` millionths of b, either way. */
export const within = (a: bigint, b: bigint, ppm: bigint): boolean
/** Of the entries present on both sides with a stored value above 0: how many, and how many came back within 2% of the stored value. */
export function agreement<K extends number | string>(stored: ReadonlyMap<K, bigint>, fetched: ReadonlyMap<K, bigint>): { compared: number; agreed: number }
/** More than half agree. False when nothing was compared. */
export const termsAgree = (a: { compared: number; agreed: number }): boolean => a.agreed * 2 > a.compared
export interface CalendarFactor { effectiveOn: ISODate; numerator: number; denominator: number }
/** Over the entries dated before the entry's day: how many are compared and how many came back within 1% of stored * denominator / numerator; the median factor of the matching ones in millionths and the day of the newest matching one. */
export function calendarShown<K extends number | string>(
  stored: ReadonlyMap<K, bigint>, fetched: ReadonlyMap<K, bigint>, dayOf: (key: K) => ISODate, entry: CalendarFactor,
): { compared: number; matched: number; factorPpm: number | null; through: ISODate | null }

// market/price-bars.ts: CollectDeps gains
/** The ticker's calendar entries the collector looks for: with a ratio whose d/n is at least 3% from 1, open, not recorded, dated from 60 trading days before today to 3 trading days after it; oldest first. */
calendarFactors: (ticker: string, today: ISODate) => Promise<CalendarFactor[]>
```

`collectBars` after this task, where it differs from today:
1. Guard 3 asks its daily request from the newest stored candle's date only; a held ticker's `5d` call makes none, as today. `lastRegularCloses` and `DAILY_DATES` are gone from the repository, the fake, the types and their tests.
2. After guard 1 and `finishedBars`, with `storedPast`, `fetchedPast` and `dayOf` as today, and before `compareTerms`: for each of `calendarFactors(ticker, today)`, `s = calendarShown(storedPast, fetchedPast, dayOf, entry)`; the first with `s.compared >= 1` and `s.matched * 2 > s.compared` holds the ticker (`tickers.hold(ticker, { compared: s.compared, differed: s.matched, factorPpm: s.factorPpm, through: s.through })`), logs one `[price-bars] terms changed as the split calendar lists, ticker held:` line with the ticker, size, range, the entry's day and ratio and the figures, and answers `terms-changed`.
3. `compareTerms` / `termsMoved` hold as today.
4. Held, with `T` and the candles up to `T` as today (`cT`'s maps): `a = agreement(upTo(storedPast), upTo(fetchedPast))`. `a.compared === 0`: `terms-changed` for every range, with the `hold kept` log line (no daily request, no `judgeByDaily`). `!termsAgree(a)`: `terms-changed` with a `hold kept, answer against stored candles` line carrying `a`'s figures. Otherwise release.
5. The rest (the `gap` rule, `store`) as today.

`wire/price-bars.ts` builds `calendarFactors` from `splitCalendarRepo.listForTicker` and `priceSplitRepo.listForTicker`; the integer test for "at least 3% from 1" is `|d - n| * 100 >= 3 * n`.

- [ ] **Step 1: Write `price-bar-terms` tests (failing)** for `within` (exactly 2% is within, a millionth more is not, either direction, a zero), `agreement` / `termsAgree` (nothing compared; one of one; two of four is not agreement, three of four is; a stored 0 is not compared), `calendarShown` (2-for-1 with every earlier candle at half: all match, `factorPpm` 500000, `through` the newest matching day; candles on and after the entry's day are not compared; a candle 1% from the expected value matches and one 1.1% away does not; unchanged candles do not match a 21-for-20 entry; a 5-for-4 entry with candles at 0.8 matches).
- [ ] **Step 2: Write `price-bars-calendar-factor.test.ts` (failing)**, through `collectBars` on the fakes: a 5-for-4 entry dated today, 20 stored candles of earlier days come back at 0.8: `terms-changed`, held with `{ compared: 20, differed: 20, factorPpm: 800000, through: <the day before> }`, nothing stored; the same answer with no entry (`calendarFactors` answers none): `stored`, not held (the 1.4 line does not see it); the entry dated three trading days ahead with the candles changed: held; exactly half matching: not held by it; one compared and matching: held; the entry's ratio 2-for-1 with candles at half: held with the calendar's log line, not the 1.4 one; then the fake provider reports the split (the recorder records it, the fake adjusts the stored candles) and `calendarFactors` no longer lists it: the next call agrees, releases and stores.
- [ ] **Step 3: Write `price-bars-hold-agree.test.ts` (failing)**: a ticker held on a factor of 0.8 whose candles of the held days still come back at 0.8, with no entry any more (dismissed): `terms-changed`, still held (today's rule would release it: see it fail for that reason); the same candles coming back equal: released and stored; one of twenty of the held days' candles off by 30%: released (a revision); a held ticker with nothing of the held days in a `5d`, a `60d` and a `730d` answer: `terms-changed` each, no daily request; a held ticker with no candle of either size: released, the answer stored (unchanged rule); a call that read `held` and finds the ticker restarted (nothing stored) answers `terms-changed` and leaves it not held.
- [ ] **Step 4: Run and see them fail** for the stated reasons.
- [ ] **Step 5: Implement**; delete `price-bar-daily.ts` and what only it used; rework the existing hold tests. List every existing expectation that changed with the rule that changes it (the cases that pinned a release by the daily prices become `terms-changed`).
- [ ] **Step 6: Run** the four commands. The smoke's holds step (`scripts/e2e-price-bars-holds.ts`) has a far-clock part that pins the release by the daily prices: change it minimally so that the smoke passes on the new rules (CNDC stays held at the `60d` with nothing compared; when the fake reports the split late it is recorded and CNDC stays held; say what the step asserts now) and give the new count. Task 8 rewrites that story.
- [ ] **Step 7: Commit** `feat: the collector looks for the split calendar's factor, and a hold ends only on agreement`.

### Task 5: The decisions, their routes, and what the owner is told

**Files:**
- Create: `apps/server/src/domain/split-decisions.ts`, `apps/server/src/http/routes/split-calendar.ts`, `apps/server/src/wire/split-decisions-notice.ts`, `apps/server/test/split-decisions.test.ts`, `apps/server/test/split-explanation.test.ts`, `apps/server/test/http-split-calendar.test.ts`, `apps/server/test/split-decisions-notice.test.ts`
- Modify: `apps/server/src/http/app.ts`, `apps/server/src/http/routes/price-bars.ts`, `apps/server/src/wire/price-bars-notice.ts`, `apps/server/src/pipeline/price-bars.ts` and `pipeline/split-calendar.ts` (each calls the decisions notice after its run), `apps/server/src/wire/split-notice.ts`, `packages/telegram/src/i18n-price-bars.ts`, `packages/telegram/src/i18n-split-calendar.ts`, `packages/telegram/src/splits.ts`, their tests

**Interfaces:**
- Consumes: Tasks 2 to 4.
- Produces:

```ts
// domain/split-decisions.ts
export type HoldExplanation =
  | { kind: 'calendar'; entryId: number; effectiveOn: ISODate; numerator: number; denominator: number }
  | { kind: 'lagging'; effectiveOn: ISODate; numerator: number; denominator: number }
/** Null for a hold with no kept day or no factor, and when neither rule of the spec's "Holds" holds today. */
export function holdExplanation(i: {
  through: ISODate | null; factorPpm: number | null; restartedOn: ISODate | null
  entries: readonly SplitCalendarRow[]; splits: readonly PriceSplitRow[]; today: ISODate
}): HoldExplanation | null
export type SplitDecision =
  | { kind: 'prices-changed'; ticker: string; since: string; compared: number | null; differed: number | null; factorPpm: number | null; context: HoldExplanation | null }  // context: the explanation that ran out, if one applied by its figures
  | { kind: 'not-seen'; entry: SplitCalendarRow }
  | { kind: 'ratios-differ'; entry: SplitCalendarRow; recorded: { effectiveOn: ISODate; numerator: number; denominator: number } }
export type EntryState = 'upcoming' | 'recorded' | 'owner' | 'waiting' | 'decision' | 'dismissed' | 'gone'
/** Everything the Settings page shows: the open decisions, the tracked tickers' entries from 30 days back with their state, and each held ticker's explanation. */
export function loadSplitBoard(deps: { repos: …; today: ISODate; tracked: readonly string[] }): Promise<{
  decisions: SplitDecision[]; entries: { row: SplitCalendarRow; state: EntryState }[]; explanations: Record<string, HoldExplanation>
}>
```

The rules are the spec's "Holds" (explanations, with their windows and the restart exception) and "Decisions" (the table). `not-seen` reads "the app held prices of the ticker before the entry's day" as: `price_bar_tickers.created_at`'s New York date, or the oldest stored daily price, is before the entry's day.

Routes (`http/routes/split-calendar.ts`, behind the app's auth):
- `GET /api/split-calendar` answers `{ decisions, entries, readAt, stale }` (rows as DTOs: ISO instants, the ratio as two numbers or null with `ratioText`, `id`).
- `POST /api/split-calendar/:id/decision` with `{ action }`: `dismiss` (any entry that is not recorded), `restore` (a dismissed one), `watch` (an open `not-seen` item: `ask_after` = five trading days after today), `ack` (an open `ratios-differ` item); 200 `{ ok: true }`, 404 `not-found`, 409 `not-open` otherwise, 400 `invalid-body` for another action.
- `POST /api/price-bars/:ticker/restart` answers 409 `explained` for a held ticker that has an explanation today, before anything is deleted. `GET /api/price-bars/status` rows gain `explanation: 'calendar' | 'lagging' | null`.

Told (`wire/split-decisions-notice.ts`, kind `split-decision`; called at the end of `runPriceBars` and of `runSplitCalendar`, never throws): each open decision that was not told yet gets one message and its mark (`tickers.markAsked` for `prices-changed`; `mark(id, 'asked')` for the two calendar kinds) when a copy was recorded. Texts, each ending with `Decide on the Settings page ("Needs your decision").`:
- `decision-prices-changed`: `Price candles for {ticker} are not being stored: the provider's prices changed and neither a reported split nor the split calendar explains it.`
- `decision-not-seen`: `The split calendar listed {ticker} {ratio} for {date}; the price provider shows neither a report nor a price change.`
- `decision-ratios-differ`: `{ticker}: the split calendar lists {calendarRatio} for {date}; the price provider reported {recordedRatio}, which is what is recorded.`

The daily candle message (`notifyPriceBars`): it is also sent when a decision is open or the calendar is stale. Its held line splits in two by the explanation: `bars-terms-changed` becomes the spec's unexplained line (verbatim), and `bars-terms-explained` is `Price candles for {tickers} wait for a split to be recorded or for the provider's candles to follow it. Nothing to do.` New lines: `bars-decisions`: `Waiting for your decision on the Settings page ("Needs your decision"): {items}.` (`{items}` names each open calendar item as `TICKER (calendar)`) and `bars-calendar-stale`: `The split calendar could not be read since {date}.`

The split announcement (`wire/split-notice.ts`): when the calendar is not stale and no open or gone-less entry of the ticker is near the split's day, the notice gains the line `This split is not on the split calendar.`

- [ ] **Step 1: Write `split-explanation.test.ts` (failing)**: `calendar` for an entry 1 and 5 trading days after `T` with d/n within 2% of the factor, not at 6 days, not for a recorded, dismissed or gone entry, not when the factor is 3% off, valid on the fifth trading day after the entry's day and not on the sixth; `lagging` for a provider's split with n/d within 2% of the factor, valid through the tenth trading day, not for an owner's split, not when `restartedOn` is within the three trading days before the split's day; null for a hold with a null `through` or factor.
- [ ] **Step 2: Write `split-decisions.test.ts` (failing)**: each row of the spec's table opens and closes on each of its conditions (`prices-changed` for an unexplained hold and for one whose explanation ran out, with `context`; `not-seen` only two trading days past the day, only for a ticker with prices from before it, not while the ticker is held, not when answered by an owner's row, not before `ask_after`, not when dismissed or gone; `ratios-differ` beyond 2% and not after `acknowledge`; `100 for 799` against `1 for 8` is no difference); the entry states.
- [ ] **Step 3: Write the route and notice tests (failing)**: the `GET`'s shape and `stale`; each action's 200, 404, 409 and 400; a dismissed entry restored; the restart's 409 `explained` (nothing deleted) and its 200 once the explanation ran out; the status row's `explanation`; a decision told once and not again, with its mark; a mark not written when nothing was recorded; the daily message sent for a calendar-only decision and for a stale calendar on a day with no ticker behind, its lines in the order behind, unexplained, explained, no-candles, decisions, stale; the "not on the split calendar" line present, and absent while the calendar is stale or lists the split; every text in both languages.
- [ ] **Step 4: Run and see them fail.**
- [ ] **Step 5: Implement.**
- [ ] **Step 6: Run** the four commands. Expected: 0 fail; say what the smoke prints.
- [ ] **Step 7: Commit** `feat: the owner decides what the split calendar does not settle, and is told where`.

### Task 6: An expected split blocks an Infinite Buying run

**Files:**
- Create: `apps/server/src/domain/ib/expected-split.ts`, `apps/server/test/ib-expected-split.test.ts`, `apps/server/test/ib-day-expected-split.test.ts`, `apps/server/test/http-ib-expected-split.test.ts`
- Modify: `apps/server/src/domain/ib/view.ts`, `domain/ib/resend.ts`, `domain/ib/runs.ts`, `domain/ib/log-check.ts`, `domain/ib/load.ts` or `repo-types.ts` (the repos surface gains the calendar), `apps/server/src/pipeline/ib-day.ts`, `apps/server/src/main.ts` (the recorder's `onRecorded`), `packages/telegram/src/ib.ts`, `packages/telegram/src/i18n-ib.ts`, the run detail's route and DTO, `apps/server/test/ib-fakes.ts`, the tests of the touched files

**Interfaces:**
- Consumes: `SplitCalendarRepo`, `isOpen`, `answeredBy` (Task 2).
- Produces:

```ts
// domain/ib/expected-split.ts
export interface IbExpectedSplit { entryId: number; effectiveOn: ISODate; numerator: number | null; denominator: number | null; ratioText: string }
/** The oldest calendar entry that blocks the run on `day`: open, dated on or before `day` and on or after the run's start, not answered, and not covered by a split or manual correction of the run dated on or after the entry's day. Null when none. */
export function expectedSplitOf(i: { run: IbRunRow; entries: readonly SplitCalendarRow[]; splits: readonly PriceSplitRow[]; corrections: readonly IbCorrectionRow[]; day: ISODate }): IbExpectedSplit | null
// domain/ib/view.ts
// IbPlanView.blocked gains 'split-expected'; IbPlanView gains `expectedSplit: IbExpectedSplit | null`.
// planView's input gains the required `expectedSplit: IbExpectedSplit | null`: with one, an active run that is not held is blocked 'split-expected' (after 'paused', before every other state) and has no orders.
// packages/telegram: IbSkipReason gains 'split-expected'.
```

Every caller of `planView` passes it: the 04:30 job, `orderDayPlan` (so "Resend" and the send after a settle are blocked), the run detail (which answers `expectedSplit` in its DTO), and the log check (null: a logged row is re-read as it was). The run's start is the start date of its first cycle.

The 04:30 job (`pipeline/ib-day.ts`), after `askForSplits` and the paused check: a run with an expected split for today stores the day's reference price only when a pre-market price is fetched (never a last close), and is not planned; a pass that is not the last answers `failed` (retried); the last pass writes a skipped day with the reason `split-expected` and no hold. The message (`ib-skipped-split-expected`, English): `{name} ({ticker}): the split calendar lists {ratio} for {date} and the price provider has not reported it. No orders were sent. They go out by themselves once the provider reports the split. Meanwhile, on the run's page you can enter the split, fix shares and price, or dismiss the calendar entry if it is wrong, and then send the orders again.` (`{ratio}` is `n-for-d`, or `a split ("{text}")` when it could not be read.)

After a split is recorded (`onRecorded` in `main.ts`, beside the split notice): for every active Infinite Buying run on that ticker whose newest log row of today is a `split-expected` skip and that has no sent row today, `sendChangedOrders` (it sends nothing while the plan is still blocked or provisional).

- [ ] **Step 1: Write `ib-expected-split.test.ts` (failing)**: an entry dated today blocks; one dated tomorrow does not; one dated before the run's start does not; an old one dated 30 trading days back still blocks; a provider's or an owner's split row within three trading days answers it; a `split` or `manual` correction dated on or after its day covers it and one dated before does not; a `none` or `cash` correction does not; a dismissed or gone entry does not block; an unreadable ratio blocks; with two, the older.
- [ ] **Step 2: Write the plan and job tests (failing)**: `planView` with an expected split is `split-expected` with no orders, and `paused` wins over it; `resendIfChanged` and `logIbPlan` answer null / `blocked`; the 04:30, 05:00 and 06:00 passes send nothing and count the run as failed, the 07:00 pass writes one skipped row and one message with the verbatim text, no hold row, and a second 07:00 pass writes nothing more; a pre-market price is stored as the day's reference and a missing one stores nothing (no `last-close` row); the provider reporting the split at the 05:00 pass (the recorder records it) lets that pass plan and send as usual; the next morning with the entry still unanswered is skipped again.
- [ ] **Step 3: Write the after-record and HTTP tests (failing)**: a split recorded at 09:40 for the ticker of a run skipped at 07:00 sends that run's orders once (a `resend` row, the assumed split in the message), a second record sends nothing, a run that already has a sent row gets nothing, a run still blocked by another entry gets nothing; the run detail's DTO carries `expectedSplit` and `blocked: 'split-expected'`; after the entry is dismissed (`POST /api/split-calendar/:id/decision`), or a split is entered by hand (`POST /api/ib/runs/:id/splits`), or a manual correction is booked, the detail is not blocked, `sent` is `none` and `POST /api/ib/runs/:id/resend` sends.
- [ ] **Step 4: Run and see them fail.**
- [ ] **Step 5: Implement.**
- [ ] **Step 6: Run** the four commands. Expected: 0 fail; say what the smoke prints.
- [ ] **Step 7: Commit** `feat: a split the calendar lists blocks an Infinite Buying run until it is answered`.

### Task 7: The web: the decision list, the calendar, and the run's banner

**Files:**
- Create: `apps/web/src/api.splitcalendar.ts`, `apps/web/src/api.splitcalendar.test.ts`, `apps/web/src/components/SplitDecisions.tsx`, `SplitDecisions.test.tsx`, `apps/web/src/components/SplitCalendarTable.tsx`, `SplitCalendarTable.test.tsx`, `apps/web/src/components/ib/IbExpectedSplitBanner.tsx`, `IbExpectedSplitBanner.test.tsx`, `apps/web/src/splitratio.ts` (wording a ratio), its test
- Modify: `apps/web/src/pages/Settings.tsx`, `apps/web/src/components/PriceBarsStatus.tsx`, `PriceBarHold.tsx`, `apps/web/src/api.pricebars.ts`, `apps/web/src/pricebarhold.ts` (the split hint goes), `apps/web/src/pages/IbRun.tsx`, `apps/web/src/components/ib/IbCorrectionsPanel.tsx`, `IbSplitDialog.tsx`, `apps/web/src/api.ib.types.ts`, `apps/web/src/i18n/en.json`, `ko.json`, the tests of the touched components

**Interfaces:**
- Consumes: the routes and DTOs of Tasks 5 and 6.
- Produces: `splitCalendarApi.board()`, `splitCalendarApi.decide(id, action)` (throwing `ApiError` on a non-2xx answer, as the other clients).

The Settings page, above the candle table:
- **"Needs your decision"** (not rendered when there is none). Each item: its text with the evidence, and its buttons. `prices-changed`: `{ticker}: since {date}, {differed} of {compared} candles came back at ×{factor}.` (the date and factor as the candle table words them today; `Since {date}.` with no figures), a context line when there is one (`The split calendar lists {ratio} for {date}; the provider has not reported it.` / `A {ratio} split is recorded for {date}; the provider's candles have not followed.`), and "Start again", which opens the existing confirmation dialog. `not-seen`: `{ticker}: the split calendar listed {ratio} for {date}; the price provider shows neither a report nor a price change.` with "Keep watching" and "Dismiss". `ratios-differ`: `{ticker}: the split calendar lists {calendarRatio} for {date}; the provider reported {recordedRatio}, which is what is recorded. Check the shares of your runs on this ticker.` with "OK". Every button is disabled while a request runs; after a decision the list and the candle table are read again; a 409 reads the list again and says `This was decided already.`
- **"Split calendar"**: the tracked tickers' entries (ticker, day, ratio or the raw text, state), newest first, with "Dismiss" on an entry that is upcoming, waiting or a decision, and "Take back" on a dismissed one; `Last read {time} (New York)`, with a warning line when `stale`; `No split is listed for your tickers.` when empty.
- The candle table's held row reads `Stopped: needs your decision` when its `explanation` is null, `Stopped: waiting for the provider to report a split the calendar lists` for `calendar` and `Stopped: waiting for the provider's candles to follow a recorded split` for `lagging`; it keeps the hold line and has no button and no split hint.

The Infinite Buying run page: when the detail has `expectedSplit`, a banner (`IbExpectedSplitBanner`) above the orders: `The split calendar lists {ratio} for {date} and the price provider has not reported it. No orders are sent until this is answered: they go out by themselves once the provider reports the split.` with three buttons: "Enter the split" (opens `IbSplitDialog` with the entry's day and ratio filled in; an unreadable ratio fills the day only), "Fix shares and price" (the existing dialog, dated the entry's day) and "The calendar is wrong: dismiss" (the decision route). After any of them the page is read again. The Corrections tab's own "enter a split" opens filled in the same way while there is an expected split.

- [ ] **Step 1: Write the failing tests**: the client (URLs, the action body, `ApiError` on 409); the list (each kind's text in English and Korean with its buttons; nothing rendered when empty; "Dismiss" posts `dismiss` once and both tables are read again; a 409 shows the line and reads again; buttons disabled while busy; "Start again" opens the dialog and its confirm posts the restart); the calendar table (states, "Dismiss" only where allowed, "Take back", the stale warning, the empty text, times in New York time); the candle table's three held texts and no button; the banner (shown only with `expectedSplit`; each button's effect; the dialog's prefilled day and ratio; an unreadable ratio); catalogs complete in both languages and sorted.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test apps/web`, `bun run typecheck`, then the four commands once. Expected: 0 fail.
- [ ] **Step 5: Commit** `feat: the Settings page lists what needs a decision and the split calendar, and a blocked run says why`.

### Task 8: The smoke and the documents

**Files:**
- Create: `scripts/e2e-split-calendar.ts` (+ a kit file if it would pass ~200 lines), `docs/superpowers/followups/2026-12-01-split-calendar-followups.md`
- Modify: `scripts/e2e-price-bars-holds.ts`, `scripts/e2e-price-bars-kit.ts` (only what the removed daily judgement needs), `scripts/e2e.ts` or the stories module that calls the steps (`scripts/e2e.ts` is at 300 lines: call the new step from an existing step module), `AGENTS.md`, `README.md`, `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`

**Interfaces:**
- Consumes: everything above, through the real job, collector, recorder, repositories and routes; the calendar's `fetch` is a fake that answers rows the step controls.

- [ ] **Step 1: The smoke's story** (the spec's "Left to the builder" lists what it must drive), each asserted through the routes and the tables: an entry appears for a tracked ticker (stored, one advance notice, none at the next read); a 5-for-4 the calendar lists whose candles come back at 0.8 with no report (held, `explanation: 'calendar'`, the explained line in the day's message, restart 409 `explained`), then the fake provider reports it (recorded, every stored candle adjusted once, released, stored, the entry `recorded`); a ticker whose candles come back at another factor with no entry (a `prices-changed` decision, told once, "Start again" from the route, then stored again); an explained hold whose explanation runs out (the decision appears with its context); an entry the provider never shows (no item on its day and the day after, a `not-seen` item two trading days past it, told once, `watch` hides it for five trading days, then `dismiss`, then `restore`); a small-factor hold whose entry is dismissed stays held; a calendar read that fails (nothing changes, and after two days the stale line); an Infinite Buying run blocked on a split morning (no orders at 04:30, 05:00 and 06:00, the 07:00 message, "Resend" refused, a settle sending nothing), then the provider reports at 09:40 and the orders go out once; a second run answered by a split entered by hand, then "Resend". The holds step loses its daily-price part. List every changed assertion of the existing steps and give the new count (run twice).
- [ ] **Step 2: Documents**, each sentence written from the code and checked against it: `AGENTS.md` (the overview; the repo map for every new file and the migrations line through `0031`; new bullets for `split_calendar` and its repository, the job and its cron, the calendar's factor in `collectBars` and the release by agreement, the removed daily judgement and `lastRegularCloses`, the explanations, the decisions and their routes, the notices, the blocked plan and the 04:30 job, the web; every existing bullet these change, the `collectBars`, backfill, notice, status-route and IB job bullets among them); `README.md` (for the owner: the calendar and where it comes from, what a stop now says, the decision list and each choice, the split morning and the three ways out, what the Telegram messages say); the new followups file (deploy notes: migration `0031`, the first read at the next 04:15, 12:15 or 20:15, the first messages; where the build departs from the design; the spec's known limits and any found; what is left open) and the candle followups (the limits this change closes or changes are marked, issue #189's list among them).
- [ ] **Step 3: Run** the four commands, the smoke twice. Expected: 0 fail.
- [ ] **Step 4: Commit** `test: the smoke drives the split calendar, its decisions and a blocked run` and `docs: the split calendar`.
