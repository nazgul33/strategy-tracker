# Staging split rehearsal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the owner rehearse #228 (pre-market jump holds) and #194 (the split calendar's block and decision screens) in staging. A fake market he drives makes the jumps and split reports; a seed stages the runs; a README guide walks him through it.

**Architecture:** One server change: a `MARKET_FAKE_URL` setting that, when set, wraps `globalThis.fetch` so that requests to Yahoo's and Nasdaq's hosts go to a fake market. Everything else lives in `scripts/`: the fake market (a Bun server on the Mac with a dated step model, Yahoo and Nasdaq answers, pass-through, and a control API with a CLI) and the seed (staging HTTP routes only, behind guards). A tracked compose override file adds the setting to the owner's untracked staging compose file.

**Tech Stack:** Bun + TypeScript, Hono server (unchanged), `bun:test`, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-12-19-staging-split-rehearsal-design.md` (read it first, including "Changed after approval").

## Global Constraints

- `AGENTS.md` rules: no source file over about 300 lines; English only (no Hanzi or Cyrillic anywhere); commit style `feat|fix|docs|test|refactor|chore:`; `fetch` injectable.
- With `MARKET_FAKE_URL` unset, `globalThis.fetch` is not touched (spec D1, anti-goal 1).
- No change under `packages/` and no special case in domain code (anti-goal 3).
- No user-facing copy is added to the en/ko catalogs.
- Nothing writes to `docker-compose.staging.yml`, `.env.staging` or any production file. The scripts are run with `bun --no-env-file`, because the root `.env` holds the production Telegram token.
- Every commit that adds behavior updates `docs/agentic_dev/testing/staging-rehearsal.md` in the same commit, in the fact format of `docs/agentic_dev/README.md`. `bun test` (which runs the agent docs checker) and `bun run typecheck` must pass at every commit.
- Scripts import repo code by relative path (`../packages/calendar/src/index`, `../apps/server/src/wire/market-fake`) and use `import type` for types (`verbatimModuleSyntax`).
- Fake tickers: exactly `STGA` 5000, `STGB` 4000, `STGC` 6000, `STGD` 3000, `STGE` 7000, `STGF` 4400, `STGG` 3600 (base cents), plus probe tickers matching `/^STGP[0-9A-Z]{6}$/` with base 1000. The fake listens on port 8790 by default, on host `127.0.0.1`.

## Review Focus

1. **The staging container cannot reach the fake on the Mac** (`host.docker.internal` to a server bound on `127.0.0.1`). Every market request of staging would then fail. Pinned by Task 6, step 2: a throwaway container from the staging image fetches the fake's status.
2. **The real Nasdaq list fetched through the fake stalls or fails.** Akamai stalls without the `sec-fetch-*` headers (#303). The fake must forward the app's headers, and answer 502 on any upstream failure, so that the read fails cleanly and nothing changes. Pinned in Task 3: the upstream sees `sec-fetch-mode: cors`, and a 500 upstream makes `fetchSplitCalendar` throw.
3. **New York time on the wrong grid** (daylight saving time, early close days). Candles off the grid are dropped silently by `parseIntradayBars`. Pinned in Task 2: `nyEpoch` in winter and summer, the early close window of 2026-12-24, and the parsed candle counts.
4. **Seeding again, or a step typed twice.** History the app has stored must never be undone: a reported split and a drift stay, re-applying the same step changes nothing, and `normal` clears only that day's quiet flag and unreported jump. Pinned in Task 3 (`applyCommand` cases) and Task 4 (the seed closes only its own earlier runs).
5. **A missing or damaged state file.** A missing file starts empty. A damaged one stops `serve` with the file named, and is never overwritten silently. Pinned in Task 3.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `apps/server/src/wire/market-fake.ts` (new) | `fakeTarget`, `marketFakeFetch`, `installMarketFake`: the redirect. |
| `apps/server/src/wire/deps.ts` (modify) | `parseEnv` reads `MARKET_FAKE_URL` into `EnvConfig.marketFakeUrl`. |
| `apps/server/src/main.ts` (modify) | Calls `installMarketFake(env.marketFakeUrl)` right after `parseEnv`. |
| `scripts/staging-market-model.ts` (new) | Fake tickers, the state types, New York time helpers, the session windows, the price model. |
| `scripts/staging-market-yahoo.ts` (new) | `chartAnswer`: Yahoo `v8/finance/chart` answers for fake tickers. |
| `scripts/staging-market-state.ts` (new) | `Command`, `parseCommand`, `applyCommand`, `statusText`, the state stores. |
| `scripts/staging-market-server.ts` (new) | `makeMarketHandler`: the routes, the Nasdaq merge, pass-through, the seen log. |
| `scripts/staging-market.ts` (new) | The CLI: `serve`, the step commands, `status`, `reset --yes`. |
| `scripts/staging-seed-plan.ts` (new) | The seed's pure parts: guards, names, days, the morning's steps, the fill. |
| `scripts/staging-seed.ts` (new) | The seed's flow (`seed`) and `main`. |
| `staging-rehearsal.compose.yml` (new, repo root) | Compose override for the staging `app` service. |
| `docs/agentic_dev/testing/staging-rehearsal.md` (new) | The agent topic for all of the above. |
| `README.md`, `AGENTS.md`, `docs/agentic_dev/testing/README.md`, `docs/agentic_dev/testing/design-record.md` (modify) | The owner's guide, the env row, the commands, the index row, the design record line. |

Tests: `apps/server/test/market-fake.test.ts`, `apps/server/test/wire.test.ts` (extend), `scripts/staging-market-yahoo.test.ts`, `scripts/staging-market-state.test.ts`, `scripts/staging-market-server.test.ts`, `scripts/staging-seed.test.ts`.

---

### Task 1: The redirect (`MARKET_FAKE_URL`)

**Files:**
- Create: `apps/server/src/wire/market-fake.ts`
- Modify: `apps/server/src/wire/deps.ts` (`EnvConfig`, `parseEnv`), `apps/server/src/main.ts` (after `const env = parseEnv(process.env)`)
- Test: `apps/server/test/market-fake.test.ts` (new), `apps/server/test/wire.test.ts` (extend `describe('parseEnv')`)
- Docs: `docs/agentic_dev/testing/staging-rehearsal.md` (new), `docs/agentic_dev/testing/README.md` (row), `README.md` ("Environment variables" table row)

**Interfaces:**
- Produces:
  - `export const YAHOO_ORIGIN = 'https://query1.finance.yahoo.com/'`, `export const NASDAQ_ORIGIN = 'https://api.nasdaq.com/'`
  - `export function fakeTarget(url: string, base: string): string | null`: `${base}/yahoo/<rest>` or `${base}/nasdaq/<rest>`, with the path and query kept; null for any other URL. `base` has no trailing slash.
  - `export function marketFakeFetch(base: string, original: typeof fetch): typeof fetch`: strips trailing slashes from `base`. For a target, it calls `original(target, init)`, or, for a `Request` input, `original(new Request(target, input), init)`. Otherwise it calls `original(input, init)` unchanged. Cast the arrow function `as typeof fetch` (Bun's type has `preconnect`).
  - `export function installMarketFake(base: string | null, log?: (line: string) => void): void`: does nothing for null. Otherwise it sets `globalThis.fetch = marketFakeFetch(base, globalThis.fetch)` and logs `[main] market requests go to the fake market at ${base}` (`log` defaults to `console.log`).
  - `EnvConfig.marketFakeUrl: string | null`: trimmed, trailing `/` stripped, null when unset or blank.

- [ ] **Step 1: Write the failing tests**

In `apps/server/test/market-fake.test.ts`:
- `fakeTarget maps the two market hosts and keeps path and query`: `https://query1.finance.yahoo.com/v8/finance/chart/STGA?range=10d&interval=1d&events=splits` with base `http://host.docker.internal:8790` gives `http://host.docker.internal:8790/yahoo/v8/finance/chart/STGA?range=10d&interval=1d&events=splits`. `https://api.nasdaq.com/api/calendar/splits?date=2026-12-01` gives `.../nasdaq/api/calendar/splits?date=2026-12-01`.
- `fakeTarget leaves every other address`: null for `https://api.telegram.org/bot1:x/sendMessage`, `https://howmanytradingdays.com/api`, `https://vision.example/v1/chat/completions`, `https://query2.finance.yahoo.com/v8/finance/chart/X` and `http://query1.finance.yahoo.com/v8/finance/chart/X`.
- `marketFakeFetch rewrites a string URL and passes init through`: a recording `original` gets the target URL and the same `init` object (`toBe`), for `{ method: 'POST', headers: { 'sec-fetch-mode': 'cors' }, body: 'x' }`.
- `marketFakeFetch rewrites a Request and keeps method, headers and body`: the recorded `Request` has the target `url`, method `POST`, header `sec-fetch-mode: cors`, and `await req.text()` is `'x'`.
- `marketFakeFetch passes other requests unchanged`: `original` gets the same input and init (`toBe`).
- `a base with a trailing slash makes no double slash`: base `http://x:8790/` gives `http://x:8790/yahoo/...`.
- `installMarketFake(null) leaves the global fetch`: `globalThis.fetch` is `toBe` the one before.
- `installMarketFake(url) replaces the global fetch and logs one line`: the global changes, and the one logged line contains the URL. Restore `globalThis.fetch` in `finally`.

In `apps/server/test/wire.test.ts`, inside `describe('parseEnv')`:
- `MARKET_FAKE_URL unset is null`: `parseEnv(FULL_ENV).marketFakeUrl` is `null`; with `MARKET_FAKE_URL: '  '` also `null`.
- `MARKET_FAKE_URL keeps an http URL without its trailing slash`: `'http://host.docker.internal:8790/'` gives `'http://host.docker.internal:8790'`.
- `MARKET_FAKE_URL that is not an http or https URL stops the start`: `'ftp://x'` and `'not a url'` each throw `/invalid environment: MARKET_FAKE_URL/`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test apps/server/test/market-fake.test.ts apps/server/test/wire.test.ts`
Expected: FAIL (module `../src/wire/market-fake` not found; `marketFakeUrl` undefined).

- [ ] **Step 3: Implement `market-fake.ts`, the `parseEnv` field and the call in `main`**

In `parseEnv`, use `new URL(v)` inside `try`. A throw, or a protocol other than `http:` or `https:`, pushes `MARKET_FAKE_URL` onto `missing`. In `main`, the call goes on the line right after `parseEnv`, before anything is wired.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test apps/server/test/market-fake.test.ts apps/server/test/wire.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the docs**

- Create `docs/agentic_dev/testing/staging-rehearsal.md`:
  - Header `# Testing: The staging split rehearsal (fake market, seed, redirect)`.
  - `Scope:` the rehearsal tools for staging only: the redirect setting, the fake market, the seed, the compose override; the owner's guide is the README section "Rehearsing a split in staging".
  - `Read with:` links to `../strategies/ib/split-holds.md`, `../strategies/ib/split-expected.md`, `../shared/split-calendar.md`, `../shared/split-decisions.md`, `tools.md`.
  - `Main code:` `apps/server/src/wire/market-fake.ts` (later tasks add their files here).
  - One section, `## MARKET_FAKE_URL sends the market requests to a fake`: the rule of D1 as built (the two origins, everything else untouched, the log line, unset means not touched, a bad value stops the start). End it with `- Code:` `apps/server/src/wire/market-fake.ts` (`fakeTarget`, `marketFakeFetch`, `installMarketFake`), `apps/server/src/wire/deps.ts` (`parseEnv`, `EnvConfig`), `apps/server/src/main.ts` (`installMarketFake`); `- Tests:` both test files; `- Spec:` the spec path.
- Add a row to the Topics table of `docs/agentic_dev/testing/README.md`, before `design-record.md`: `[staging-rehearsal.md](staging-rehearsal.md)`, covering "The staging split rehearsal: the `MARKET_FAKE_URL` redirect, the fake market, the seed and the compose override", main code `apps/server/src/wire/market-fake.ts`.
- Add a row to the `README.md` "Environment variables" table, after `VISION_API_KEY`: `MARKET_FAKE_URL` | no | unset | "staging rehearsals only: sends the Yahoo and Nasdaq requests to the fake market at this URL (see "Rehearsing a split in staging"); never set it in production".

- [ ] **Step 6: Run the full suite and typecheck**

Run: `bun test && bun run typecheck`
Expected: all pass, including `scripts/agentic-docs.test.ts`.

- [ ] **Step 7: Commit**

```bash
git add apps/server/src/wire/market-fake.ts apps/server/src/wire/deps.ts apps/server/src/main.ts apps/server/test/market-fake.test.ts apps/server/test/wire.test.ts docs/agentic_dev/testing/staging-rehearsal.md docs/agentic_dev/testing/README.md README.md
git commit -m "feat: MARKET_FAKE_URL sends market requests to a fake market"
```

---

### Task 2: The fake market's price model and Yahoo answers

**Files:**
- Create: `scripts/staging-market-model.ts`, `scripts/staging-market-yahoo.ts`
- Test: `scripts/staging-market-yahoo.test.ts`
- Docs: `docs/agentic_dev/testing/staging-rehearsal.md` (sections), `Main code:` line

**Interfaces:**
- Consumes: `../packages/calendar/src/index` (`dayInfo`, `isTradingDay`, `prevTradingDay`, `addDays`, `type ISODate`).
- Produces (`scripts/staging-market-model.ts`):
  - `export const FAKE_BASES: Readonly<Record<string, number>>` (the seven tickers of the Global Constraints), `export const PROBE_RE = /^STGP[0-9A-Z]{6}$/`, `export const PROBE_BASE = 1000`
  - `export function isFakeTicker(ticker: string): boolean` (upper-cased), `export function baseCents(ticker: string): number`
  - `export interface FakeSplit { on: ISODate; numerator: number; denominator: number; reported: boolean }`
  - `export interface TickerState { quiet: ISODate[]; splits: FakeSplit[]; drift: number }`
  - `export interface Listing { ticker: string; on: ISODate; numerator: number; denominator: number }`
  - `export interface MarketState { tickers: Record<string, TickerState>; listed: Listing[] }`
  - `export function emptyState(): MarketState`, `export function tickerState(state: MarketState, ticker: string): TickerState` (a fresh `{ quiet: [], splits: [], drift: 1 }` when absent; it does not write it into `state`)
  - `export function nyToday(now: Date): ISODate`, `export function nyEpoch(day: ISODate, hhmm: string): number` (epoch seconds of that New York wall time, computed with `Intl.DateTimeFormat` and `timeZoneName: 'longOffset'`)
  - `export type Session = 'pre' | 'regular' | 'post'`, `export interface SessionWindow { session: Session; start: number; end: number }`
  - `export function sessionWindows(day: ISODate): SessionWindow[]`: pre 04:00 to 09:30; regular 09:30 to the close (16:00, or `dayInfo(day).earlyCloseET`); post from the close for 4 hours.
  - `export function baseCloseCents(ticker: string, day: ISODate): number`: `baseCents(ticker) + 2 * (((Number(day.replaceAll('-', '')) * 7) % 11) - 5)` (even cents, within ±10).
  - `export function factorOn(ts: TickerState, day: ISODate): number`: `ts.drift` times, for each split, `denominator / numerator` when `reported || day >= on`, else 1.
  - `export function closeOn(ticker: string, ts: TickerState, day: ISODate): number`: dollars, `baseCloseCents(ticker, day) * factorOn(ts, day) / 100`.
  - `export function preMarketOn(ticker: string, ts: TickerState, day: ISODate): number`: dollars, `baseCloseCents(ticker, prevTradingDay(day)) * factorOn(ts, day) / 100`. On a `normal` day it equals the last close; on a jump day it is already on the new basis.
  - `export function tradingDaysUpTo(day: ISODate, count: number): ISODate[]`: the last `count` trading days on or before `day`, ascending.
- Produces (`scripts/staging-market-yahoo.ts`):
  - `export interface Answer { status: number; body: unknown }`
  - `export function chartAnswer(ticker: string, url: URL, state: MarketState, now: Date): Answer`

**What `chartAnswer` answers** (`today = nyToday(now)`; `ts = tickerState(state, ticker)`; `quiet` means `ts.quiet` includes the day):
- Dispatch on the query, in this order: `interval=1d` with `period1` and `period2` gives the daily range; `interval=1d&range=10d` gives the last 10 trading days; `interval=1m&range=1d` gives today's minute bars; `interval` `30m` or `1h` with `range` `5d`, `60d` or `730d` gives candles of the last 5, 60 or 730 trading days. Anything else is 400 with `{ chart: { result: null, error: { code: 'Bad Request', description: 'not served by the staging market' } } }`.
- **Daily bars:** trading day `x` has a bar when `x < today`, or when `x === today` and `now` is at or after `nyEpoch(today, '09:30')`. The bar's timestamp is `nyEpoch(x, '09:30')`; open `preMarketOn`, close `closeOn`, high and low the max and min of the two; volume 1000000. For the period form, the days run from the UTC date of `period1` to the UTC date of `period2` minus one day (as `scripts/e2e-price-bars-kit.ts` reads them).
- **Candles:** for each day, the windows of `sessionWindows(day)` and candles at `window.start + k * size` while below `window.end`. Today's candles only when their start is at or before `now`. No `pre` candle on a quiet day. Price `preMarketOn` for `pre`, `closeOn` otherwise; open, high, low and close all equal; volume 1000. `meta.tradingPeriods` holds one `[{ timezone, start, end, gmtoffset }]` per day per session, as the kit builds it.
- **Minute bars:** only when today is a trading day, not quiet, and `now` is at or after 04:00. One bar per minute from `nyEpoch(today, '04:00')` while the start is before `nyEpoch(today, '09:30')` and at or before `now`, at `preMarketOn(today)`. Otherwise `timestamp: []`.
- **Split events:** every reported split whose `on` lies within the answer's first and last day, under `events.splits` keyed by the string of `nyEpoch(on, '09:30')`, with value `{ date, numerator, denominator, splitRatio: 'n:d' }`. Minute answers carry none.
- Every 200 body is `{ chart: { result: [{ meta: { symbol }, timestamp, indicators: { quote: [{ open, high, low, close, volume }] }, events? }], error: null } }`.

- [ ] **Step 1: Write the failing tests**

In `scripts/staging-market-yahoo.test.ts`, use a helper `chartFetch(state: MarketState, now: Date): typeof fetch`. It parses the real Yahoo URL, takes the ticker from the path, and answers `chartAnswer` as a `Response`. Drive the real parsers from `../packages/market-data/src/yahoo` and `../packages/market-data/src/intraday`, with `toMyriadths` from `../packages/market-data/src/provider`. Let `NOW = new Date('2026-12-22T10:10:00Z')` (Tuesday 05:10 New York), `TODAY = '2026-12-22'`, `PREV = '2026-12-21'`. Tests:
- `nyEpoch is New York wall time in winter and summer`: `nyEpoch('2026-12-22', '04:00') === Date.parse('2026-12-22T09:00:00Z') / 1000` and `nyEpoch('2026-07-01', '04:00') === Date.parse('2026-07-01T08:00:00Z') / 1000`.
- `the early close day ends the regular session at 13:00`: the regular window of `sessionWindows('2026-12-24')` ends at `nyEpoch('2026-12-24', '13:00')`, and post ends at `nyEpoch('2026-12-24', '17:00')`.
- `base closes are even cents near the base`: for 30 consecutive days, `baseCloseCents('STGA', d) % 2 === 0`, within 4990 to 5010, and at least two distinct values.
- `daily bars before the open stop at the previous trading day`: `fetchDailyBarsAndSplits('STGA', '2026-12-01', TODAY, f)` has its last bar on `PREV`, every close `=== toMyriadths(closeOn('STGA', ts, bar.date))`, and `splits` is `[]`.
- `the last close is the previous trading day's`: `fetchLastClose('STGA', f)` has date `PREV` and close `toMyriadths(closeOn('STGA', ts, PREV))`.
- `a normal pre-market price equals the last close`: `fetchPreMarketPrice('STGA', TODAY, f) === toMyriadths(closeOn('STGA', ts, PREV))`.
- `a quiet day has no pre-market price and no pre-market candle of the day`: with `quiet: [TODAY]`, the pre-market price is `null`, and `fetchIntradayBars('STGA', '30m', '5d', f)` has no bar with `tradeDate === TODAY`. Its bars of `PREV` are all there: 32 (pre 11, regular 13, post 8).
- `a jump halves today's prices and leaves the history`: with an unreported 2:1 split on `TODAY`, the pre-market price is `toMyriadths(closeOn('STGA', emptyTs, PREV)) / 2n`, the daily closes up to `PREV` equal the plain ones, today's `pre` candles sit at the halved price, and no answer carries a split.
- `a reported split carries the event and adjusts the history`: with the same split reported, `fetchDailyBarsAndSplits` and `fetchIntradayBars` both report `[{ date: TODAY, numerator: 2, denominator: 1 }]`, and the daily close of `PREV` is half the plain one.
- `a drift multiplies every price with no event`: drift 1.5 makes the close of `PREV` 1.5 times the plain one, with no split reported.
- `730 trading days of 1-hour candles on the grid`: `fetchIntradayBars('STGA', '1h', '730d', f)` gives 730 distinct `tradeDate`s ending at `TODAY`. Today has only candles with start at or before `NOW`, and the last regular-session candle of `PREV` closes at `toMyriadths(closeOn('STGA', ts, PREV))`.
- `a closed day has no pre-market price`: at `new Date('2026-12-19T15:00:00Z')` (Saturday), `fetchPreMarketPrice('STGA', '2026-12-19', f)` is `null` and `fetchLastClose` is dated `2026-12-18`.
- `a probe ticker is served from base 1000`: `fetchLastClose('STGP1A2B3C', f)` closes at `toMyriadths(closeOn('STGP1A2B3C', ts, PREV))`, which is within 9.90 to 10.10.
- `an unknown query is a 400`: `chartAnswer('STGA', new URL('https://query1.finance.yahoo.com/v8/finance/chart/STGA?interval=5m&range=1d'), emptyState(), NOW).status === 400`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test scripts/staging-market-yahoo.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement the model and `chartAnswer`**

Follow `scripts/e2e-price-bars-kit.ts` (`intraday`, `daily`, `reported`) for the answer shapes. Do not reproduce the kit's 19:00 cut or the forming-candle row.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test scripts/staging-market-yahoo.test.ts`
Expected: PASS.

- [ ] **Step 5: Docs**

In `docs/agentic_dev/testing/staging-rehearsal.md`, add both files to `Main code:` and add two sections:
- `## The fake market's tickers and prices`: the tickers and bases, the base-close formula, the factor, pre-market against close, the session windows, and when a daily bar of today exists. `- Code:` `scripts/staging-market-model.ts` (`FAKE_BASES`, `PROBE_RE`, `baseCloseCents`, `factorOn`, `closeOn`, `preMarketOn`, `sessionWindows`, `nyEpoch`).
- `## The Yahoo answers`: the four query forms, the 400, the split events, quiet and jump. `- Code:` `scripts/staging-market-yahoo.ts` (`chartAnswer`). `- Tests:` the test file.

- [ ] **Step 6: Run the full suite and typecheck**

Run: `bun test && bun run typecheck`
Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add scripts/staging-market-model.ts scripts/staging-market-yahoo.ts scripts/staging-market-yahoo.test.ts docs/agentic_dev/testing/staging-rehearsal.md
git commit -m "feat: staging market price model and Yahoo answers"
```

---

### Task 3: The fake market's steps, server and CLI

**Files:**
- Create: `scripts/staging-market-state.ts`, `scripts/staging-market-server.ts`, `scripts/staging-market.ts`
- Test: `scripts/staging-market-state.test.ts`, `scripts/staging-market-server.test.ts`
- Docs: `docs/agentic_dev/testing/staging-rehearsal.md`

**Interfaces:**
- Consumes: Task 2's model and `chartAnswer`; Task 1's `marketFakeFetch` (in tests only).
- Produces (`scripts/staging-market-state.ts`):
  - ```ts
    export type Command =
      | { cmd: 'quiet' | 'normal'; ticker: string; on: ISODate }
      | { cmd: 'jump'; ticker: string; on: ISODate; numerator: number; denominator: number }
      | { cmd: 'report'; ticker: string; on: ISODate; numerator?: number; denominator?: number }
      | { cmd: 'drift'; ticker: string; factor: number }
      | { cmd: 'list'; ticker: string; on: ISODate; numerator: number; denominator: number }
      | { cmd: 'unlist'; ticker: string; on: ISODate }
      | { cmd: 'reset' }
    ```
  - `export class CommandError extends Error {}`
  - `export function parseCommand(body: unknown, today: ISODate): Command`: takes the control API's JSON `{ cmd, ticker?, ratio?: 'n:d', on?: 'YYYY-MM-DD', factor?: number | string }`; `on` defaults to `today`.
  - `export function applyCommand(state: MarketState, c: Command): MarketState`: returns a new state and throws `CommandError` with a plain-English message.
  - `export function statusText(state: MarketState, seen: ReadonlyMap<string, number>, today: ISODate): string`
  - `export interface StateStore { load(): MarketState; save(state: MarketState): void }`, `export function fileStore(path: string): StateStore`, `export function memoryStore(initial?: MarketState): StateStore`, `export const DEFAULT_STATE_FILE: string` (`join(tmpdir(), 'staging-market-state.json')`)
- Produces (`scripts/staging-market-server.ts`):
  - `export interface MarketDeps { now: () => Date; upstream: typeof fetch; store: StateStore; log?: (line: string) => void }`
  - `export function makeMarketHandler(deps: MarketDeps): { handle(req: Request): Promise<Response>; seen: Map<string, number> }`
- Produces (`scripts/staging-market.ts`):
  - `export type CliAction = { kind: 'serve'; port: number; host: string; statePath: string } | { kind: 'send'; port: number; body: Record<string, unknown> } | { kind: 'status'; port: number }`
  - `export function parseCliArgs(argv: string[]): CliAction` (throws `CommandError` with a usage line)

**Command rules (`applyCommand`):**
- The ticker of every command but `reset` must satisfy `isFakeTicker`. A ratio is `n:d` in whole numbers from 1 to 1000, with `n !== d`. `on` must be a real date; for `quiet`, `jump`, `report` and `normal` it must be a trading day. A drift factor must be finite, above 0 and not 1.
- `quiet`: adds `on` to `quiet` (once).
- `jump`: replaces any split dated `on` with an unreported one of the ratio, and removes `on` from `quiet`.
- `report`: sets the split dated `on` to reported, and to the ratio when one is given. With no split on `on`, a ratio adds a reported split; with no ratio it is the error `no jump on <on>: give the ratio, for example report STGA 2:1`. Removes `on` from `quiet`.
- `normal`: removes `on` from `quiet` and an unreported split dated `on`. A reported split stays.
- `drift`: multiplies `drift`.
- `list`: adds the listing, or replaces the one of the same ticker and day. `unlist`: removes it, or errors when there is none.
- `reset`: `emptyState()`.
- Typing the same command twice leaves the same state, except `drift`.

**Routes (`handle`):**
- `/yahoo/v8/finance/chart/<ticker>` with a fake ticker: `chartAnswer` against `store.load()`, and `seen.set(TICKER, now().getTime())`.
- Every other `/yahoo/<rest>`: passed through to `https://query1.finance.yahoo.com/<rest>`.
- `/nasdaq/api/calendar/splits?<query>`: `upstream('https://api.nasdaq.com/api/calendar/splits?<query>', { headers })`. When the answer is not ok, not JSON, or lacks `status.rCode === 200`, the handler answers 502 `{ error: 'upstream' }`. Otherwise it appends one row per listing, `{ symbol, name: 'Staging rehearsal', ratio: 'n : d', executionDate: 'M/D/YYYY' }` (no leading zeros), to `data.rows` (a missing array counts as `[]`) and answers 200.
- Every other `/nasdaq/<rest>`: passed through to `https://api.nasdaq.com/<rest>`.
- Passing through forwards the method and every request header except `host`, `connection`, `content-length` and `accept-encoding`. It answers the upstream's status and body, with only its `content-type`. An upstream throw is 502 `{ error: 'upstream' }`.
- `POST /control`: `parseCommand(json, nyToday(now()))`, `applyCommand`, `store.save`, then 200 `{ ok: true, text: statusText(...) }`. A `CommandError` is 400 `{ error: message }`.
- `GET /control/status`: 200 `{ today, state, seen: Object.fromEntries(seen), text }`. `GET /control/seen?ticker=X`: 200 `{ at: number | null }`.
- Anything else is 404. One log line per market request: `[staging-market] <ticker or host> <interval> <range>`, and `pass` for passed-through ones.

**CLI (`parseCliArgs`, `main`):**
- `serve [--port 8790] [--host 127.0.0.1] [--state <file>]` runs `Bun.serve` with `makeMarketHandler({ now: () => new Date(), upstream: fetch, store: fileStore(path) })` and prints the URL, the state file and `MARKET_FAKE_URL=http://host.docker.internal:<port>`.
- `quiet|normal <T>`, `jump <T> <n:d>`, `report <T> [<n:d>]`, `drift <T> <factor>`, `list <T> <YYYY-MM-DD> <n:d>`, `unlist <T> <YYYY-MM-DD>`: each takes `[--on YYYY-MM-DD]` (not `list` and `unlist`, whose day is positional) and `[--port 8790]`, and POSTs `/control` to `http://127.0.0.1:<port>`. The CLI prints the answer's `text`, or `error` with exit code 1.
- `status`: prints `text`. `reset` needs `--yes`; without it, it is an error.
- `fileStore.load`: a missing file gives `emptyState()`. A file that is not valid JSON, or not the state's shape, throws `Error('the state file <path> is damaged; move it away to start empty')`. `serve` loads once at start, so a damaged file stops it before it listens.

- [ ] **Step 1: Write the failing tests**

`scripts/staging-market-state.test.ts` (with today `2026-12-22`):
- `jump then report keeps the ratio and reports it`: after both, `splits` is `[{ on: '2026-12-22', numerator: 2, denominator: 1, reported: true }]`.
- `report with no jump and no ratio is refused`: throws `/no jump on 2026-12-22/`.
- `report with a ratio and no jump adds a reported split`.
- `normal clears quiet and an unreported jump, never a reported split`.
- `the same step twice gives the same state`: `quiet`, `jump`, `list` and `report` each applied twice equal one application (`toEqual`).
- `drift multiplies, and 1, 0 and -2 are refused`.
- `list replaces the same ticker and day; unlist of nothing is refused`.
- `steps on a closed day, an unknown ticker or a bad ratio are refused`: `quiet` on `2026-12-19`, `jump AAPL 2:1`, ratio `2:2`, ratio `0:1`, ratio `x`.
- `parseCommand defaults on to today and refuses a bad date`.
- `fileStore saves and loads, starts empty without a file and refuses a damaged one`: under a fresh `mkdtempSync(join(tmpdir(), 'stgmkt-'))`. The damaged case writes `{` and expects `load()` to throw `/damaged/`, with the file content unchanged afterwards.

`scripts/staging-market-server.test.ts`. Let `via(h) = (input, init) => h.handle(new Request(input, init))`, `BASE = 'http://fake'`, `f = marketFakeFetch(BASE, via(handler))`, `now = new Date('2026-12-22T10:10:00Z')`:
- `the redirect and the handler serve the real parsers`: `fetchPreMarketPrice('STGA', '2026-12-22', f)` equals the model's last close of `2026-12-21`.
- `a control jump changes the next answer`: `POST /control { cmd: 'jump', ticker: 'STGA', ratio: '2:1' }` gives 200, and the pre-market price is then halved. `{ cmd: 'jump', ticker: 'AAPL', ratio: '2:1' }` gives 400 with an `error`.
- `the split list is the real one plus the listings`: the upstream answers the JSON of `packages/market-data/test/fixtures/split-calendar-nasdaq.json`. After `POST /control { cmd: 'list', ticker: 'STGB', on: '2026-12-22', ratio: '2:1' }`, `fetchSplitCalendar('2026-11-17', f)` holds the rows `parseSplitCalendar(fixture)` gives from `2026-11-17` on, plus `{ symbol: 'STGB', effectiveOn: '2026-12-22', numerator: 2, denominator: 1 }`. The upstream request had `sec-fetch-mode: cors` and the URL `https://api.nasdaq.com/api/calendar/splits?date=2026-11-17`.
- `a failing split list upstream is a 502 and the read throws`: the upstream answers 500, and `fetchSplitCalendar` rejects with a `MarketDataError`.
- `other tickers pass through to Yahoo`: `fetchLastClose('AAPL', f)` makes the upstream receive `https://query1.finance.yahoo.com/v8/finance/chart/AAPL?range=10d&interval=1d&events=splits`, and the upstream's body comes back (give it a minimal valid chart body).
- `the seen log records the app's requests`: after `fetchLastClose('STGA', f)`, `GET /control/seen?ticker=STGA` answers `{ at: now.getTime() }`, and `STGB` answers `{ at: null }`.
- `parseCliArgs maps the commands`: `['jump', 'STGA', '2:1', '--on', '2026-12-22']` gives `{ kind: 'send', port: 8790, body: { cmd: 'jump', ticker: 'STGA', ratio: '2:1', on: '2026-12-22' } }`; `['list', 'STGB', '2026-12-22', '2:1']` gives `body.on === '2026-12-22'`; `['reset']` throws; `['reset', '--yes']` gives `{ cmd: 'reset' }`; `['serve']` gives port 8790, host `127.0.0.1` and `DEFAULT_STATE_FILE`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test scripts/staging-market-state.test.ts scripts/staging-market-server.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement the three files**

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test scripts/staging-market-state.test.ts scripts/staging-market-server.test.ts`
Expected: PASS.

- [ ] **Step 5: Smoke the CLI by hand**

Run `bun --no-env-file scripts/staging-market.ts serve --port 8791 --state "$TMPDIR/stgmkt-smoke.json"` in the background. Then run `bun --no-env-file scripts/staging-market.ts jump STGA 2:1 --port 8791 --on 2026-12-22` and `bun --no-env-file scripts/staging-market.ts status --port 8791`.
Expected: `status` shows the STGA jump. `curl -s 'http://127.0.0.1:8791/yahoo/v8/finance/chart/STGA?range=10d&interval=1d&events=splits'` returns a chart JSON. Stop the server, and delete the smoke state file.

- [ ] **Step 6: Docs**

In `docs/agentic_dev/testing/staging-rehearsal.md`, add the three files to `Main code:` and add these sections, each with `- Code:` and `- Tests:` lines:
- `## Steps are dated, and history stays`: the command rules above.
- `## The split list is the real one plus the listings`: the merge, the forwarded headers, the 502.
- `## Every other request is passed through`
- `## The control API, the seen log and the CLI`: the routes, `status`, `reset --yes`, the state file and its damaged case.

- [ ] **Step 7: Run the full suite and typecheck**

Run: `bun test && bun run typecheck`
Expected: all pass.

- [ ] **Step 8: Commit**

```bash
git add scripts/staging-market-state.ts scripts/staging-market-server.ts scripts/staging-market.ts scripts/staging-market-state.test.ts scripts/staging-market-server.test.ts docs/agentic_dev/testing/staging-rehearsal.md
git commit -m "feat: staging market steps, server and CLI"
```

---

### Task 4: The seed

**Files:**
- Create: `scripts/staging-seed-plan.ts`, `scripts/staging-seed.ts`
- Test: `scripts/staging-seed.test.ts`
- Docs: `docs/agentic_dev/testing/staging-rehearsal.md`

**Interfaces:**
- Consumes: `closeOn`, `tickerState`, `nyToday`, `type MarketState` (Task 2); the control body shape of `parseCommand` (Task 3); `../packages/calendar/src/index`.
- Produces (`scripts/staging-seed-plan.ts`):
  - `export class SeedRefusal extends Error {}`
  - `export const RUNS: readonly { ticker: string; label: string }[]`: in this order, `STGA` `'1 jump after the orders'`, `STGC` `'2 jump before the orders'`, `STGB` `'3 listed split'`, `STGE` `'3b listed split, calendar wrong'`.
  - `export const WATCH_TICKERS = ['STGD', 'STGF', 'STGG'] as const`, `export const NAME_PREFIX = 'Rehearsal '`, `export const POOL_CENTS = 1_000_000`, `export const TURN_DOLLARS = 250`
  - `export function runName(morning: ISODate, label: string): string`: `Rehearsal ${morning} #${label}`.
  - `export function checkStagingUrl(raw: string): URL`: protocol `http:`, hostname `127.0.0.1`, `localhost` or `[::1]`, an explicit port, and not port 8008. Otherwise it throws `SeedRefusal`, naming the reason.
  - `export function checkMarketUrl(raw: string): URL`: the same rules, any port but 8008.
  - `export function readPassword(envText: string): string | null`: the `APP_PASSWORD=` line, with one pair of surrounding quotes removed. Comments and blank lines are skipped.
  - `export interface RehearsalDays { today: ISODate; morning: ISODate; notSeenOn: ISODate; pricesFrom: ISODate; pricesTo: ISODate }`
  - `export function rehearsalDays(today: ISODate): RehearsalDays`: `morning = nextTradingDay(today)`; `notSeenOn` is five trading days before `today`; `pricesTo = prevTradingDay(today)`; `pricesFrom = addDays(pricesTo, -60)`.
  - `export function marketSteps(d: RehearsalDays): Record<string, unknown>[]`: in this order:
    1. `{ cmd: 'quiet', ticker: 'STGA', on: morning }`
    2. `{ cmd: 'jump', ticker: 'STGC', ratio: '2:1', on: morning }`
    3. `{ cmd: 'jump', ticker: 'STGB', ratio: '2:1', on: morning }`
    4. `{ cmd: 'list', ticker: 'STGB', on: morning, ratio: '2:1' }`
    5. `{ cmd: 'list', ticker: 'STGE', on: morning, ratio: '2:1' }`
    6. `{ cmd: 'list', ticker: 'STGF', on: morning, ratio: '2:1' }`
    7. `{ cmd: 'list', ticker: 'STGG', on: notSeenOn, ratio: '2:1' }`
  - `export function fillFor(ticker: string, state: MarketState, today: ISODate): { side: 'buy'; shares: number; price: string; filledOn: ISODate }`: the price is `closeOn(ticker, tickerState(state, ticker), today).toFixed(2)`; shares are `Math.max(1, Math.floor(TURN_DOLLARS / price))`.
  - `export interface SeedArgs { url: string; market: string; envFile: string; closeOnly: boolean }`, `export function parseSeedArgs(argv: string[]): SeedArgs`: defaults `http://127.0.0.1:8009`, `http://127.0.0.1:8790`, `.env.staging`, `false`; flags `--url`, `--market`, `--env-file`, `--close-only`.
- Produces (`scripts/staging-seed.ts`):
  - `export type Call = (method: string, path: string, body?: unknown) => Promise<Response>`
  - `export interface SeedDeps { now: () => Date; staging: Call; market: Call; log: (line: string) => void; probeTicker: () => string }`. `staging` paths start with `/api/`, and `market` paths with `/control`. In `main`, `staging` carries the session as `Authorization: Bearer <token>`.
  - `export async function seed(deps: SeedDeps, opts: { closeOnly: boolean; password: string }): Promise<void>`

**The flow of `seed`** (`today = nyToday(now())`). Any refusal throws `SeedRefusal` and stops:
1. Unless `closeOnly`, refuse when `today` is not a trading day: `run the seed on a trading day: the rehearsal is the next trading day`.
2. `market('GET', '/control/status')` must answer 200. Otherwise: `the fake market does not answer: start it with bun --no-env-file scripts/staging-market.ts serve`.
3. `POST /api/login { password }` must answer 200; keep its `token`.
4. The probe: `t0 = now().getTime()`, `p = probeTicker()`. Then `POST /api/ib/sims/daily-prices { ticker: p, from: addDays(pricesTo, -14), to: pricesTo }` must answer 200 with `count > 0`, and `market('GET', '/control/seen?ticker=' + p)` must answer `at >= t0`. Otherwise: `this server does not read its prices from the fake market: is it staging, started with staging-rehearsal.compose.yml and MARKET_FAKE_URL? Nothing was written.`
5. `GET /api/ib/runs`. For each run whose name starts with `NAME_PREFIX`, whose ticker is one of `RUNS`' and whose status is not `closed`: `PATCH /api/ib/runs/:id { status: 'closed' }`, and log it.
6. With `closeOnly`, log the count and return.
7. For each ticker of `RUNS` and `WATCH_TICKERS`: `POST /api/ib/sims/daily-prices { ticker, from: pricesFrom, to: pricesTo }` (200 required).
8. Read `state` from `GET /control/status`. For each of `RUNS`: `POST /api/ib/runs { name: runName(morning, label), ticker, poolCents: POOL_CENTS }` (201 required, keep `id`), then `POST /api/ib/runs/:id/fills fillFor(...)` (201 required).
9. `GET /api/settings`, then `PUT /api/settings { barTickers: [...existing, ...WATCH_TICKERS not already there] }`.
10. `POST /control` with each of `marketSteps(days)` (200 required).
11. Log a summary: each run's id, name and ticker; the morning; and the morning's live commands, from the README guide.

`main()` reads `SeedArgs`, checks both URLs, and reads the password from `envFile` (a missing file or key refuses). `probeTicker` gives `'STGP' + 6` random characters of `[0-9A-Z]`. A `SeedRefusal` prints `refused: <message>` and exits 1. When `staging-seed.ts` is not the entry module it does nothing (`if (import.meta.main)`).

- [ ] **Step 1: Write the failing tests**

In `scripts/staging-seed.test.ts`, give `stub` a recording `staging` and `market` with scripted answers. Tests:
- `checkStagingUrl refuses production and foreign hosts`: accepts `http://127.0.0.1:8009` and `http://localhost:8009`. Refuses `http://127.0.0.1:8008`, `http://192.168.1.5:8009`, `https://127.0.0.1:8009`, `http://127.0.0.1` (no port) and `http://example.com:8009`.
- `readPassword reads the key with or without quotes`: `'# c\nAPP_PASSWORD="a b"\n'` gives `'a b'`; `'APP_PASSWORD=x'` gives `'x'`; `'OTHER=1'` gives `null`.
- `rehearsalDays on Monday 2026-12-21`: morning `2026-12-22`, notSeenOn `2026-12-14`, pricesTo `2026-12-18`, pricesFrom `2026-10-19`.
- `marketSteps lists the seven steps in order`: `toEqual` the list above for those days.
- `fillFor buys about one turn at the model's close`: for STGA on `2026-12-21` with an empty state, the price is `closeOn('STGA', tickerState(emptyState(), 'STGA'), '2026-12-21').toFixed(2)`, and shares are `Math.floor(250 / Number(price))`.
- `a closed day is refused before any request`: with `now` on Saturday 2026-12-19, it throws `SeedRefusal`, and neither stub recorded a call.
- `a failed probe writes nothing`: the probe answers 502. It throws `SeedRefusal`; the staging calls are exactly `POST /api/login` and `POST /api/ib/sims/daily-prices`; the market calls have no `POST`.
- `a probe the fake did not see writes nothing`: the probe answers 200 `{ ok: true, count: 9 }` and `seen` answers `{ at: null }`. Same assertions.
- `the happy path in order`: `now` is Monday 2026-12-21 22:00 UTC. The runs list holds `{ id: 7, name: 'Rehearsal 2026-12-15 #1 jump after the orders', ticker: 'STGA', status: 'active' }`, `{ id: 8, name: 'Mine', ticker: 'STGA', status: 'active' }` and `{ id: 9, name: 'Rehearsal 2026-12-15 #3 listed split', ticker: 'STGB', status: 'closed' }`; the settings have `barTickers: ['SOXL', 'STGD']`. The staging calls, by method and path, are in this order:
  - login, the probe;
  - `GET /api/ib/runs`, then `PATCH /api/ib/runs/7` only;
  - seven `daily-prices` calls;
  - four `POST /api/ib/runs` calls, each followed by its `POST /api/ib/runs/<id>/fills`;
  - `GET /api/settings`, then `PUT /api/settings` with `barTickers` `['SOXL', 'STGD', 'STGF', 'STGG']`.

  The market's `POST /control` bodies equal `marketSteps(rehearsalDays('2026-12-21'))`. The runs' names are `runName('2026-12-22', label)`.
- `close-only closes and stops, also on a closed day`: on Saturday with `closeOnly`, the run 7 is closed, and no `POST /api/ib/runs` or `POST /control` call is made.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test scripts/staging-seed.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `staging-seed-plan.ts` and `staging-seed.ts`**

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test scripts/staging-seed.test.ts`
Expected: PASS.

- [ ] **Step 5: Docs**

In `docs/agentic_dev/testing/staging-rehearsal.md`, add both files to `Main code:` and add these sections, each with `- Code:` and `- Tests:`:
- `## The seed's guards`: the URL rules, the trading-day rule, the probe, nothing written before it.
- `## What the seed builds`: the four runs, the fills, the daily prices, the owner's list, the morning's steps, seeding again, `--close-only`.

- [ ] **Step 6: Run the full suite and typecheck**

Run: `bun test && bun run typecheck`
Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add scripts/staging-seed-plan.ts scripts/staging-seed.ts scripts/staging-seed.test.ts docs/agentic_dev/testing/staging-rehearsal.md
git commit -m "feat: staging rehearsal seed"
```

---

### Task 5: The compose override and the owner's guide

**Files:**
- Create: `staging-rehearsal.compose.yml`
- Modify: `README.md` (new section after "## Testing", named "## Rehearsing a split in staging"), `AGENTS.md` ("Commands" and "Repo map"), `docs/agentic_dev/testing/staging-rehearsal.md` (sections, `## Known limits`), `docs/agentic_dev/testing/design-record.md` (one line)

**Interfaces:**
- Consumes: the CLI and seed commands of Tasks 3 and 4.

- [ ] **Step 1: Write `staging-rehearsal.compose.yml`**

```yaml
# Staging split rehearsal only (README, "Rehearsing a split in staging"). Use it on top of docker-compose.staging.yml:
#   docker compose -f docker-compose.staging.yml -f staging-rehearsal.compose.yml --env-file .env.staging up -d --build
# Never with the production compose file.
services:
  app:
    environment:
      MARKET_FAKE_URL: ${MARKET_FAKE_URL:?set MARKET_FAKE_URL in .env.staging for a rehearsal}
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

Verify the merge without printing secrets. From the main checkout (where `docker-compose.staging.yml` and `.env.staging` live), run with the worktree's copy of the override:
`MARKET_FAKE_URL=http://host.docker.internal:8790 docker compose -f docker-compose.staging.yml -f <worktree>/staging-rehearsal.compose.yml --env-file .env.staging config --quiet`
Expected: exit code 0 and no output. Run nothing that starts or stops a container.

- [ ] **Step 2: Write the README section "Rehearsing a split in staging"**

Write it in the README's style. It holds exactly these parts and facts:
1. **What it is:** staging only, never production. A fake market on this Mac answers for the tickers `STGA` to `STGG`, which only it knows. Staging's other requests pass through it to the real Yahoo and Nasdaq, so it must run for as long as staging runs with the override. Messages go to staging's own bot. The comment in `docker-compose.staging.yml` about leaving `TELEGRAM_*` empty is about the production token.
2. **One-time setup:**
   - Add `MARKET_FAKE_URL=http://host.docker.internal:8790` to `.env.staging`.
   - `alias market='bun --no-env-file scripts/staging-market.ts'`
   - In its own terminal, leave running: `caffeinate -i bun --no-env-file scripts/staging-market.ts serve` (`caffeinate` keeps the Mac awake for the 04:15 to 05:00 New York steps).
   - `docker compose -f docker-compose.staging.yml -f staging-rehearsal.compose.yml --env-file .env.staging up -d --build`
   - Check: `docker logs strategy_tracker_staging 2>&1 | grep 'fake market'` shows the `[main] market requests go to the fake market at ...` line. The web app is at `http://127.0.0.1:8009`.
3. **The day before:** a trading day, best after 15:00 New York (21:00 in Spain).
   - Run `bun --no-env-file scripts/staging-seed.ts`. What it builds: the four runs and what each rehearses; the three candle-list tickers; the morning's steps already set; the refusals.
   - What follows that evening: the candle table fills in. The calendar read at 20:15 New York (02:15 in Spain), or at 04:15 the next morning, sends "Split calendar: STGB 2-for-1 on <morning>. Runs on this ticker: ..." and the same for STGE and STGF. It also opens STGG's "not seen" item under Settings, "Needs your decision".
4. **The morning:** a table with the columns New York, Spain, You type, You should see:
   - 04:30 / 10:30, nothing to type:
     - STGA's orders, with the provisional line (no pre-market price).
     - STGC: "this morning's pre-market price moved like a stock split ... The run is paused." and "No orders today ...", with no cancel line.
     - STGB and STGE: "the split calendar lists 2-for-1 for <morning> and the price provider has not reported it, so no orders were sent yet ...".
   - Once STGA's orders are in (before 04:55 / 10:55): `market jump STGA 2:1`. Within half an hour (the 04:33 or 05:03 candle run, or the 05:00 pass) comes STGA's hold message, with "The orders sent today at 04:30 New York were computed on the old share count: cancel them at your broker.", and no new orders. The run page shows the pre-market hold banner.
   - `market report STGA`: within half an hour, the split notice for STGA, then STGA's orders with "These replace the orders sent earlier today." The hold is gone.
   - `market report STGC`: STGC is released and its orders go out, with no replace line (none were sent).
   - STGB: first look at the run page. The banner's "Enter the split" is filled with <morning> and 2-for-1. Then `market report STGB`: the split notice, and the orders go out by themselves. (Alternative: press "Enter the split" first, then `market report STGB`, to see the provider's record take over the owner's.)
   - STGE: on the run page, press "The calendar is wrong: dismiss". The orders go out at once. Under Settings, "Split calendar", STGE's entry reads dismissed, and "Take back" restores it.
   - Every `report` must come before 16:00 New York (22:00 in Spain): after the close nothing is sent until the next morning.
5. **Rehearsal 4, the decision screens:** any weekday from 04:33 to 21:03 New York, after the first candle run since the seed.
   - `market drift STGD 1.5`. After the next candle run (:03 or :33): Telegram "Price candles for STGD are not being stored ...". Under Settings, "Needs your decision" shows "STGD: since <date>, ... came back at ×1.50" with "Start again" and its dialog; the candle table shows STGD stopped.
   - `market report STGF 3:1`. After the next candle run: the split notice. "Needs your decision" shows that the split calendar lists 2:1 and the provider reported 3:1, with "OK".
   - STGG: "the split calendar listed 2:1 for <date>; the price provider shows neither a report nor a price change", with "Keep watching" and "Dismiss".
   - The "Split calendar" table's states (Upcoming, Waiting for the provider, recorded, dismissed) with "Dismiss" and "Take back".
   - Korean: switch the web app to Korean, set the digest language to 한국어 on the Settings page for Telegram, and look again.
6. **After the rehearsal:**
   - `bun --no-env-file scripts/staging-seed.ts --close-only`.
   - Back to the real market: `docker compose -f docker-compose.staging.yml --env-file .env.staging up -d`, then stop the fake market (Ctrl-C).
   - Another morning: seed again on a trading day; there is no need for `market reset --yes`, which is only for a fresh staging database.
   - Every step you type yourself applies to New York's today unless you add `--on <date>`.
7. **When something looks wrong:**
   - `market status` shows each ticker's steps, the listings and when staging last asked for each ticker.
   - The fake market's terminal prints each request. Staging's own log: `docker logs -f strategy_tracker_staging`.
   - If the fake market is stopped, staging's price and calendar requests fail until it runs again.

- [ ] **Step 3: Update `AGENTS.md`**

- Under "Commands", add: `Staging split rehearsal (staging only, never production): fake market bun --no-env-file scripts/staging-market.ts serve, seed bun --no-env-file scripts/staging-seed.ts [--close-only]`, linking [`docs/agentic_dev/testing/staging-rehearsal.md`](docs/agentic_dev/testing/staging-rehearsal.md) and naming the README section for the owner's steps. Format it like the other bullets.
- In "Repo map":
  - The root bullet names `staging-rehearsal.compose.yml` ("the staging rehearsal's compose override").
  - The `scripts/` bullet adds "the staging rehearsal's fake market and seed".

- [ ] **Step 4: Finish the agent topic and the design record**

- In `docs/agentic_dev/testing/staging-rehearsal.md`:
  - Add `## The compose override`: the file, the command, that it is never used with production, and that without it staging runs on the real market. `- Code:` `scripts/staging-market.ts` (`parseCliArgs`), which prints the `MARKET_FAKE_URL` line. The `.yml` path is written in backticks and is not checked.
  - Add `## Known limits`, one line each:
    - Real clock only: the morning rehearsals need a weekday morning.
    - The two-day stale calendar line is not rehearsed.
    - The fake's split list depends on the real Nasdaq answering through this Mac.
    - A step typed before 04:00 New York applies to the New York date of that moment.
- In `docs/agentic_dev/testing/design-record.md`, add one line: the staging split rehearsal, spec `docs/superpowers/specs/2026-12-19-staging-split-rehearsal-design.md`, plan `docs/superpowers/plans/2026-12-19-staging-split-rehearsal.md`, no followups file; as-built rules in [staging-rehearsal.md](staging-rehearsal.md).

- [ ] **Step 5: Run the full suite and typecheck**

Run: `bun test && bun run typecheck`
Expected: all pass (the docs checker included; `AGENTS.md` under 32768 bytes; the testing `README.md` under 8192).

- [ ] **Step 6: Commit**

```bash
git add staging-rehearsal.compose.yml README.md AGENTS.md docs/agentic_dev/testing/staging-rehearsal.md docs/agentic_dev/testing/design-record.md
git commit -m "docs: staging split rehearsal guide and compose override"
```

---

### Task 6: Verification (controller)

Not for a subagent. It needs the owner's machine, and it must not touch staging's running container or database.

- [ ] **Step 1: Full suite on the branch**

Run: `bun test && bun run typecheck`, and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`.
Expected: all pass.

- [ ] **Step 2: The container reaches the fake**

Start the fake from the worktree: `bun --no-env-file scripts/staging-market.ts serve --port 8790 --state "$TMPDIR/stgmkt-check.json"` (in the background).
Then run, with the staging image name found through `docker images`:
`docker run --rm --add-host host.docker.internal:host-gateway --entrypoint bun <staging image> -e "console.log((await fetch('http://host.docker.internal:8790/control/status')).status)"`
Expected: `200`. If it is not, the fake needs `--host 0.0.0.0`: change the default, note it in the guide and the topic, and re-run.

- [ ] **Step 3: A local server against a scratch database**

- Create `st_rehearsal_check` on the test MariaDB.
- Run `bun --no-env-file apps/server/src/main.ts` from the worktree with only `DATABASE_URL`, `APP_PASSWORD`, `SESSION_SECRET`, `PORT=8095` and `MARKET_FAKE_URL=http://127.0.0.1:8790`.

Check:
- The start log has the fake market line.
- With the fake's `status`, a probe through `POST /api/ib/sims/daily-prices` for `STGPCHECK1` answers 200, and the fake saw it.
- `bun --no-env-file scripts/staging-seed.ts --url http://127.0.0.1:8095 --env-file <a temp file with APP_PASSWORD>` succeeds on a trading day, or refuses on a closed day.
- On a closed day, run `--close-only` instead.

Stop the server, then drop `st_rehearsal_check` and delete the temp files.

- [ ] **Step 4: Whole-branch review, PR on the owner's word, then guide the owner through the rehearsal**
