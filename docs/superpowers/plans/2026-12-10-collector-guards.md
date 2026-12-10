# The candle collector's guards (G11c) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Harden `collectBars` so that a change of share terms is found by a majority up to any day (at least three differing candles, a line of
1.1), a hold whose days left every answer ends when a recorded split adjusted them, a late-listed split gets one `60d`, and `store` asks for
REPEATABLE READ with a tested retry.

**Architecture:** The rule lives in `apps/server/src/market/price-bar-terms.ts` (`compareTerms` and a new predicate); the collector
(`apps/server/src/market/price-bars.ts`) gains one release path backed by a pure domain function; the candle job (`serveTicker`,
`apps/server/src/pipeline/price-bars.ts`) gains one unmark step; the repository's `store` gains an isolation level. No migration, no text, no
change under `packages/`.

**Tech Stack:** Bun + TypeScript, Hono, MariaDB via Drizzle 0.44 (mysql2), `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-10-collector-guards-design.md` (read it whole before any task; decisions and C-calls are cited by number).

## Global Constraints

- English only in code, comments and docs; no Hanzi or Cyrillic anywhere.
- Prices are bigint myriadths; every comparison is cross-multiplied, nothing rounded.
- No source file over about 300 lines (`apps/server/src/domain/split-decisions.ts` is 258, `apps/server/src/pipeline/price-bars.ts` 259,
  `apps/server/src/db/repos-price-bars.ts` 284): new logic that does not fit goes to a new file.
- `differs` in `price-bar-terms.ts` stays at 1.4 (IB's candle check uses it). The collector's line is 1.1, its own predicate.
- `MIN_DIFFERED` is 3.
- No migration, no new en/ko text, `IB_ENGINE_VERSION` stays 5, nothing under `packages/` changes.
- Same change rule (AGENTS.md): each task updates the agent docs its behaviour belongs to, in the same commit; `bun test scripts/agentic-docs.test.ts`
  must pass after every task (every `Code:` symbol must occur in its file; every backticked path must exist).
- Commit style `feat|fix|docs|test|refactor|chore:`; one commit per task at least.
- The DB suite and the smoke need the test database server at `mysql://root:test@127.0.0.1:3307` (up; an implementer that finds it down reports
  BLOCKED instead of skipping those runs). No test may rely on what a database already holds: from Task 0 on, every `bun test` session with
  `TEST_DATABASE_URL` runs in a scratch `st_t_*` database it creates, migrates and drops, and `scripts/e2e.ts` in its own `st_e2e_*`. A new DB
  test seeds every row it reads.

## Review Focus

1. **A hold made before the deploy** (figures counted by the old rule, `held_factor_ppm` possibly null on very old rows): it must release on
   agreement exactly as before, and decision 4 must never fire on a null factor or a null `held_through`. Test in Task 2.
2. **A split one trading day after the kept day across a weekend or holiday** (reach counted in trading days, not calendar days): decision 4
   fires. Test in Task 2.
3. **First sight exactly equal to the mark** (`firstSeenAtMs === backfilled30mAt`) and **two late entries on one ticker**: no unmark for the
   first, one unmark (one log line, one `60d`) for the second. Tests in Task 3.
4. **A moved block entirely after a revision-free stretch on the oldest day** (moved days are not a prefix: day 1 equal, days 2 and 3 moved,
   day 4 equal): day 3 carries when the moved count up to it is a majority; the figures are day 3's. Test in Task 1.
5. **A held ticker's `5d` answer that compares nothing while a fitting split is recorded**: stays `terms-changed` (C3); the `60d` releases. Test in Task 2.

---

### Task 0: Every DB test session runs in a scratch database it creates and drops (#150, first item; the owner's rule of 2026-12-10)

The owner's rule: no test relies on what is in the test database; every automated test session creates a new database, pushes the records its
tests need and drops the database at the end. `scripts/e2e.ts` and five suites already do (`st_e2e_*`, `st_janitor_*`, `st_simlist_*`,
`st_mrsplit_*`, `st_mig42_*`, and `db-split-calendar.test.ts`'s); the other DB-gated files write into the database `TEST_DATABASE_URL` names
(`st_test`, about 6,100 leftover runs). Bun runs every test file of one `bun test` in one process, and a preload's global `afterAll` runs once
after the last file (checked on Bun 1.4.5), so one preload covers the whole session.

**Files:**
- Create: `bunfig.toml` (repo root: `[test]` `preload = ["./scripts/test-db-session.ts"]`)
- Create: `scripts/test-db-session.ts`
- Test: `apps/server/test/db-session-scratch.test.ts` (new, DB-gated)
- Docs: `docs/agentic_dev/testing/unit-and-db.md` (the DB-gated suites' section), `AGENTS.md` (the Test matrix paragraph after the table: the
  DB suite now runs in an `st_t_*` scratch database of its own, like the smoke)

**Interfaces:**
- Produces: when `TEST_DATABASE_URL` is set at preload, `process.env.TEST_DATABASE_URL` points to the session's scratch database for every test
  file; the original URL is kept in `process.env.TEST_DATABASE_SERVER_URL`. Without `TEST_DATABASE_URL` the preload does nothing.

- [ ] **Step 1: Write the failing test** `db-session-scratch.test.ts` (`describeIf` as the other DB files): `'the DB suite runs in a scratch
  database of its own'`: `SELECT DATABASE()` over `getDb(process.env.TEST_DATABASE_URL!)` starts with `st_t_`, and its `strategy_runs` table
  exists (migrated); `process.env.TEST_DATABASE_SERVER_URL` is set.
- [ ] **Step 2: Run** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-session-scratch.test.ts`. Expected: FAIL (`st_test`).
- [ ] **Step 3: Implement** `scripts/test-db-session.ts`: when `TEST_DATABASE_URL` is set, connect to its server, drop any `st_t_%` database
  whose name stamp is more than 24 hours old (the leftovers of a killed session; younger ones may be another worktree's live session), create
  `st_t_<yyyymmddHHMMss>_<pid>`, run `applyMigrations` on it (`apps/server/src/db/client.ts`; the session runs from the repo root), set the two
  env variables, and register a global `afterAll` that closes the pools it opened and drops the database (`DROP DATABASE IF EXISTS`; a failure is
  logged, never thrown). A failure before the tests start throws, so the run fails loudly instead of falling back to `st_test`.
- [ ] **Step 4: Run** the test again (PASS), then the whole DB suite twice:
  `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` (0 fail both times), and check that no `st_t_%` database is left
  (`SHOW DATABASES LIKE 'st\_t\_%'` answers nothing) and that `st_test`'s `strategy_runs` count did not change across the two runs.
  A suite that relied on rows from an earlier run fails here: fix it to seed what it needs, and list it in the commit message.
- [ ] **Step 5: Run** `bun test` without `TEST_DATABASE_URL` (unchanged: the DB files skip) and `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit** `test: every DB test session runs in a scratch database it creates and drops (#150)`

### Task 1: A change of terms is a majority up to any differing day, at the collector's line of 1.1 (decisions 1, 2, 3)

**Files:**
- Modify: `apps/server/src/market/price-bar-terms.ts` (`compareTerms`, `termsMoved`, `differs` comment; new predicate and constant)
- Modify: `apps/server/src/market/price-bars.ts` (comments only, if they cite 1.4)
- Test: `apps/server/test/price-bar-terms.test.ts`, `apps/server/test/price-bar-terms-scope.test.ts`, `apps/server/test/price-bars-hold-majority.test.ts`,
  and the collector tests that pin the old rule (below)
- Docs: `docs/agentic_dev/shared/candles-collect.md` (Guard 4 and the release section), `docs/agentic_dev/shared/candles-store.md` (the hold
  columns' "1.4"), `docs/agentic_dev/shared/candles-job.md` (the diagram's "line of 1.4"), `docs/agentic_dev/strategies/ib/assumed.md` (C names
  `differs`, still 1.4: add that the collector's line is its own)

**Interfaces:**
- Produces: `export const shifted = (a: bigint, b: bigint): boolean` (1.1 either way: `a < b ? b * 10n >= a * 11n : a * 10n >= b * 11n`),
  `export const MIN_DIFFERED = 3`, `compareTerms` with an unchanged signature and an unchanged `TermsComparison` shape (keep the five fields so
  that `toEqual` assertions and the stored hold figures stay as they are; `termsMoved(c)` recomputes the carry, or `TermsComparison` gains a
  `moved: boolean` field and every `toEqual` on it is updated: the implementer's choice, stated in the commit message).
- `termsMoved(c: TermsComparison): boolean` keeps its name and callers.

- [ ] **Step 1: Write the failing tests** in `apps/server/test/price-bar-terms-carry.test.ts` (new; `compareTerms` with a real `dayOf`,
  13 candles a day keyed `day * 100 + i`, stored 100_000n each):
  - `'189.2: a revision after the change no longer outvotes it'`: day 1 all at 50_000n, days 2 to 4 equal except one candle of day 4 at
    80_000n. Expect `{ compared: 13, differed: 13, factorPpm: 500_000, through: <day 1> }` and `termsMoved` true. (Today: compared 52,
    differed 14, not moved.)
  - `'189.9: one corrected candle on the oldest day is a revision'`: the oldest day has one compared candle, at 50_000n; days 2 to 4 equal.
    Expect `termsMoved` false, `differed: 1`, `through: <oldest day>`, `compared: 1` (today's figures when nothing carries).
  - `'two moved candles carry nothing, three do'`: oldest day of 3 compared candles: 2 moved → not moved; 3 moved → moved, `through` that day.
  - `'the newest carrying day is through'` (Review Focus 4): day 1 equal (13), days 2 and 3 moved (26), day 4 equal (13). Day 2: 13 of 26, no;
    day 3: 26 of 39, yes. Expect `through: <day 3>`, `compared: 39`, `differed: 26`.
  - `'the line is 1.1 either way'`: one-candle helper over three candles of one day, expected moved for 110_000n, 90_909n (100000/90909 =
    1.10000), 125_000n, 80_000n; not moved for 109_999n, 90_910n, 100_000n.
  - `'differs keeps 1.4'`: `differs(100_000n, 140_000n)` true, `differs(100_000n, 125_000n)` false.
- [ ] **Step 2: Run** `bun test apps/server/test/price-bar-terms-carry.test.ts`. Expected: FAIL (189.2, 189.9, the line).
- [ ] **Step 3: Implement** in `price-bar-terms.ts`. The carry, over the compared entries (stored above 0, present in `fetched`), each with its day
  and `shifted(was, now)`:

  ```
  for each distinct day D with a moved entry, ascending:
    c = compared entries dated <= D; x = moved entries dated <= D
    D carries when x * 2 > c and x >= MIN_DIFFERED
  carried: through = newest carrying D, compared = c(D), differed = x(D), factorPpm = median of moved entries dated <= D, first = smallest-key moved entry
  none:    the figures of today's rule (through = newest moved day or null, compared up to it or all, differed = all moved, median of all moved)
  ```

  `differs` keeps its body; its comment says it is the line of a move too large for one day's trading (IB's candle check), not the collector's.
- [ ] **Step 4: Run** the new file. Expected: PASS.
- [ ] **Step 5: Run** `bun test apps/server` and update every test that pinned the old rule, each with a one-line comment saying why (the
  throwaway version of this rule failed these 21 at 1ce0576):
  - `price-bar-terms.test.ts`: "one compared and differing is moved: one of one" (now not moved: below the minimum), "the factor of 1.4 is the
    line, either way" (becomes the 1.1 line), "nothing on both sides…", "a stored value of 0 or less…" (only if the result shape changed).
  - `price-bar-terms-scope.test.ts`: "the daily form: days are the keys", "nothing differing: compared is all of them and through is null"
    (shape or minimum).
  - `price-bars-guards.test.ts` (guard 4: one candle at x0.5 / x2 no longer holds: give the test three or more moved candles, keeping what it
    tests), `price-bars-hold-repro.test.ts`, `price-bars-hold-majority.test.ts` ("one stored candle in the 5-day overlap that differs holds the
    ticker…": rewrite to three; "exactly half…"), `price-bars-hold-agree.test.ts`, `price-bars-hold-through.test.ts`,
    `price-bars-calendar-factor.test.ts` ("the same answer with no entry is stored: the line of 1.4 does not see a factor of 0.8" becomes "is
    held by the line of 1.1"; the two others that say "the line of 1.4 sees nothing"), `price-bars-collect-gained.test.ts`, and the backfill test
    "730 days of 1-hour candles go through the same guards".
  - Add in `price-bars-hold-through.test.ts`: `'196.16: a 1.25 block on the oldest held day keeps the hold'` (held ticker, `heldThrough` the
    third held day; the oldest held day's 13 candles come back at x0.8, the two later held days equal, one candle after the kept day at x2):
    outcome `terms-changed`, still held, nothing stored.
  - Add in `price-bars-calendar-factor.test.ts`: `'196.9 and 189.3: an unlisted 5-for-4 is held by the line of 1.1'`: no calendar entry,
    every past candle at x0.8: `terms-changed`, held, `held_factor_ppm` 800_000, nothing stored.
- [ ] **Step 6: Run** `bun test` and `bun run typecheck`. Expected: 0 fail.
- [ ] **Step 7: Docs** (same commit): Guard 4 in `candles-collect.md` renamed "Guard 4: a majority up to a day, at the line of 1.1" and
  rewritten to the carry; its `Code:` line names `compareTerms`, `shifted`, `MIN_DIFFERED`, `termsMoved`, `termsLine` (not `differs`); the
  release section notes that the scoped comparison carries by day (196.16); `candles-store.md`'s hold columns and `candles-job.md`'s diagram say
  1.1; `assumed.md` C keeps 1.4 and says the collector's line is its own. Run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 8: Commit** `fix: a change of terms is a majority up to any day, three candles at least, at the collector's line of 1.1 (189.2, 189.9, 196.9, 196.16)`

### Task 2: A hold whose days no answer compares ends when a recorded split adjusted them (decision 4, C3, C7, C8)

**Files:**
- Create: `apps/server/src/domain/hold-adjusted.ts` (the pure function)
- Modify: `apps/server/src/domain/split-decisions.ts` (export `REACH_TRADING_DAYS` and `WITHIN_PPM`, nothing else)
- Modify: `apps/server/src/market/price-bars.ts` (`CollectDeps.providerSplits`, the release in the `a.compared === 0` branch)
- Modify: `apps/server/src/wire/price-bars.ts` (wire `providerSplits` from `priceSplitRepo.listForTicker`)
- Modify: `apps/server/test/price-bars-collect-fixture.ts`, `apps/server/test/price-bars-seq-fixture.ts` (`providerSplits` from the fake's
  `priceSplitRepo.listForTicker`)
- Modify: `scripts/e2e-price-bars-holds.ts` (step 13, C8)
- Test: `apps/server/test/hold-adjusted.test.ts` (new), `apps/server/test/price-bars-hold-adjusted.test.ts` (new)
- Docs: `docs/agentic_dev/shared/candles-collect.md` (new section after "A held ticker is released only on agreement"; "How a hold ends, and
  what ends none" loses the 40% move and the CNDC sentence; "A gap or a hold asks for 60d" says the `60d` may end such a hold; Known limits),
  `docs/agentic_dev/testing/` file that describes the CNDC story (find it with `grep -rln CNDC docs/agentic_dev/testing`)

**Interfaces:**
- Produces: `export function adjustedHoldSplit(hold: { at: number; factorPpm: number | null; through: ISODate | null }, restartedOn: ISODate | null, splits: readonly PriceSplitRow[]): PriceSplitRow | null`
  in `hold-adjusted.ts`: the first (oldest) provider split that ends the hold, or null.
- Produces: `CollectDeps.providerSplits: (ticker: string) => Promise<PriceSplitRow[]>` (required).
- Consumes: `tradingDaysBetween` from `apps/server/src/domain/split-calendar.ts`, `within` from `price-bar-terms.ts`.

- [ ] **Step 1: Write the failing unit tests** `apps/server/test/hold-adjusted.test.ts`. Base: hold `{ at: T0, factorPpm: 2_000_000, through:
  '2026-12-11' }` (a Friday), restartedOn null, one split `{ source: 'provider', effectiveOn: '2026-12-15', numerator: 1, denominator: 2,
  recordedAtMs: T0 + 1000 }`. Expect the split returned. Then one test each answering null: `source: 'owner'`; numerator 2 denominator 1 (the
  inverse, a `lagging` fit); `recordedAtMs: T0` (same instant) and `T0 - 1`; `recordedAtMs` absent; effectiveOn equal to `through`; effectiveOn
  six trading days after `through`; `restartedOn: '2026-12-15'` (on the split's day) and `'2026-12-16'`; `factorPpm: null`; `through: null`.
  And returned: `'2026-12-14'` (Monday, one trading day after Friday, Review Focus 2); `restartedOn: '2026-12-12'` (before the split's day);
  factor 1_970_000 (within 2%).
- [ ] **Step 2: Run** it. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `adjustedHoldSplit`: provider rows only, oldest first; reach `1 <= tradingDaysBetween(through, effectiveOn) <= REACH_TRADING_DAYS`;
  fit `within(BigInt(factorPpm) * BigInt(numerator), BigInt(denominator) * 1_000_000n, WITHIN_PPM)` (the `calendar` fit of `candidates`);
  `recordedAtMs !== undefined && recordedAtMs > hold.at`; `restartedOn === null || restartedOn < effectiveOn`.
- [ ] **Step 4: Run** it. Expected: PASS.
- [ ] **Step 5: Write the failing collector tests** `apps/server/test/price-bars-hold-adjusted.test.ts` over `setup()` of
  `price-bars-collect-fixture.ts`: a ticker held with figures (factor 2_000_000, `heldThrough` a day whose candles the answer does not hold),
  stored candles only on held days, a provider split pushed into `f.priceSplits` with `recordedAtMs` after the fake's `heldAt` (set both
  explicitly; the fake's rows carry no `recordedAtMs` by themselves):
  - `'a 60d answer that compares nothing of the held days is released by a fitting recorded split, and stored'`: outcome `stored`, `tickers.get`
    held false, `released_at` stamped, one warn line starting `[price-bars] hold released, a recorded split adjusted the held days by the hold's factor:`,
    the answer's candles stored.
  - `'a 5d answer keeps the hold (C3)'` (Review Focus 5): same state, range `5d`: `terms-changed`, still held, nothing stored.
  - `'no fitting split keeps the hold'`: the inverse ratio: `terms-changed`, the old `hold kept, answer compares no candle of the held days` line.
  - `'a hold made before the deploy with no factor is never released this way'` (Review Focus 1): `factorPpm` null in the evidence.
- [ ] **Step 6: Run** it. Expected: FAIL.
- [ ] **Step 7: Implement** in `collectBars`: in the `a.compared === 0` branch, when `range !== '5d'`, read the hold (`priceBarRepo.status(ticker)`,
  its `hold` and `restartedOn`) and `deps.providerSplits(ticker)`; when `adjustedHoldSplit` answers a split, `tickers.release`, log the line with
  the ticker, size, range, the split (`effectiveOn n-for-d`) and the hold's figures, set `held = false` and go on (the gap rule and `store` follow
  as for a ticker not held); otherwise keep today's branch. Wire `providerSplits` in `makePriceBarsDeps` and both fixtures.
- [ ] **Step 8: Run** `bun test` and `bun run typecheck`. Expected: 0 fail.
- [ ] **Step 9: Rewrite the smoke's step 13** (`scripts/e2e-price-bars-holds.ts`, from "the provider reports the split" on): the 04:33 `5d`
  run on `FAR1` is unchanged (still held: C3); the 08:03 run on `FAR1` records the split, releases CNDC and stores its `60d` answer: outcome
  `stored`, `held === 0`, CNDC not held (`tickers.get`), the status route not `terms-changed`, the old candles adjusted once (keep that check),
  every stored candle in the provider's terms (keep the `strays` check; the row count now grows by the answer); the next trading morning's first
  candle message carries the `bars-released` line naming CNDC (G11b's notice: find its expected text with `k.notice`). Keep the step's header
  comment true. Then run the steps after it (`checkSplitCalendar`) and fix only what CNDC's release changes there, with a comment.
- [ ] **Step 10: Run the smoke** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` from the worktree root.
  Expected: every check passes.
- [ ] **Step 11: Docs** (same commit) as listed in Files; the testing doc's CNDC lines say the release. Run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 12: Commit** `feat: a hold whose held days left every answer ends when a recorded split adjusted them (196.15)`

### Task 3: A split listed late gets one 60d (decision 5, C4)

**Files:**
- Modify: `apps/server/src/market/price-bar-terms.ts` (`CalendarFactor` gains `firstSeenAtMs?: number`)
- Modify: `apps/server/src/market/price-bars.ts` (export `rangeStart`)
- Modify: `apps/server/src/wire/price-bars.ts` (`calendarFactorsOf` sets `firstSeenAtMs` from `SplitCalendarRow.firstSeenAt`, already epoch ms;
  `makePriceBarsDeps` passes `calendarFactors` to the job)
- Modify: `apps/server/src/pipeline/price-bars.ts` (`PriceBarsDeps.calendarFactors?`, the step in `serveTicker`; move it to a new file such as
  `apps/server/src/pipeline/price-bars-late.ts` if `price-bars.ts` would pass 300 lines)
- Test: `apps/server/test/price-bars-job-late-entry.test.ts` (new), `apps/server/test/wire-price-bars.test.ts` (the first sight is carried)
- Docs: `docs/agentic_dev/shared/candles-collect.md` (a section after "A stale mark is cleared before the fetch"; its `Code:` names the new
  function), `docs/agentic_dev/shared/split-calendar.md` only if it lists what reads `first_seen_at`

**Interfaces:**
- Consumes: `rangeStart(range: CollectRange, today: ISODate): ISODate` (now exported), `nextTradingDay` from `@st/calendar`,
  `epochToEtDate` from `@st/market-data/intraday` for the day of first sight (it takes epoch **seconds**: `epochToEtDate(Math.floor(firstSeenAtMs / 1000))`).
- Produces: `PriceBarsDeps.calendarFactors?: CollectDeps['calendarFactors']` (optional: absent means no late-entry step, so the many fixtures that
  build `PriceBarsDeps` need no change); `export function listedLate(entry: CalendarFactor, markAtMs: number): boolean` (pure: `firstSeenAtMs`
  defined and `> markAtMs`, and `entry.effectiveOn <= nextTradingDay(rangeStart('5d', <New York day of firstSeenAtMs>))`).

- [ ] **Step 1: Write the failing tests.** Pure `listedLate`: entry dated 2026-12-01 first seen 2026-12-16 after the mark: true; the same first
  seen at exactly the mark (Review Focus 3): false; first seen 2026-11-30 (its day still ahead): false; dated on the trading day after
  `rangeStart('5d', seenDay)`: true; dated two trading days after it: false; no `firstSeenAtMs`: false. Job, over `price-bars-job-fixture.ts`
  with `calendarFactors` injected and a ticker marked backfilled with stored candles: a late entry unmarks before the fetch, the run at 08:03
  asks `60d`, logs `[price-bars] a split the calendar listed late asks for 60d:` once, and the next run asks `5d` again (the new mark is later
  than the first sight); two late entries on one ticker: one unmark, one line, one `60d`; a ticker with no stored 30-minute candle: no unmark;
  before 08:00 the unmark stays and the fetch is `5d`; `calendarFactors` absent: nothing changes.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** `listedLate` beside `serveTicker` (or in the new file) and the step: after the stale-mark step, when `backfilled30m`
  and `state.backfilled30mAt != null` and `newestStart(ticker, '30m') !== null` and some `calendarFactors(ticker, today)` entry is `listedLate`,
  unmark (`unmarkQuietly`), set `backfilled30m = false`, log the line with the ticker and the first such entry (`effectiveOn n-for-d`). A throw of
  `calendarFactors` is logged and the step is skipped.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`. Expected: 0 fail.
- [ ] **Step 5: Docs** (same commit). Run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit** `feat: a split the calendar listed late asks the ticker's candles for one 60d (196.8)`

### Task 4: store asks for REPEATABLE READ, and its retry is tested (decision 6)

**Files:**
- Modify: `apps/server/src/db/repos-price-bars.ts` (`store`'s `db.transaction(..., { isolationLevel: 'repeatable read' })`; move
  `retryDeadlocks` to an exported helper, for example `apps/server/src/db/retry-deadlocks.ts` `export function retryDeadlocks<T>(run: () => Promise<T>, sleep: (ms: number) => Promise<void>, random: () => number): Promise<T>`,
  used by the repository's three transactions as today)
- Test: `apps/server/test/retry-deadlocks.test.ts` (new), and one isolation test (below)
- Docs: `docs/agentic_dev/shared/candles-store.md` ("store is the only writer of candles": the level is asked for; the `Code:` line names the
  helper; `Tests:` the new files)

- [ ] **Step 1: Write the failing tests.** Retry: a deadlock error (shaped as `isDeadlock` in `apps/server/src/db/repos-bars.ts` recognises it)
  four times then a value: resolves the value, `sleep` called 4 times with `deadlockBackoffMs(1..4, random)`; five times: rejects with the
  fifth error, `sleep` called 4 times; a non-deadlock error: rejects at once, `sleep` never called. Isolation: a DB-gated test in
  `apps/server/test/db-price-bars-isolation.test.ts` (self-skipping without `TEST_DATABASE_URL`, scratch rows with run ids above every stored one
  as `apps/server/test/db-price-bars.test.ts` does) that sets `SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED` on a pool of one
  connection and shows `store` still waits for a concurrent split insert of the ticker (the guard answers `splits-changed` or the insert waits),
  or, if that cannot be made deterministic, a unit test that `store` hands `{ isolationLevel: 'repeatable read' }` to `db.transaction` through a
  spy; say which in the commit.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-price-bars`.
  Expected: 0 fail.
- [ ] **Step 5: Docs** (same commit). Run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit** `fix: store asks for REPEATABLE READ, and the deadlock retry is tested (#189)`

### Task 5: The record, the known limits, and the full verification

**Files:**
- Create: `docs/superpowers/followups/2026-12-10-collector-guards-followups.md`
- Modify: `docs/agentic_dev/shared/design-record.md` (one line: spec, plan, followups)
- Modify: `docs/agentic_dev/shared/candles-collect.md` (`## Known limits`: 189.4, 189.5, a split under 1.1 neither listed nor reported, a
  provider that never reports, candles lost while held, C7; each one line linking the new followups)
- Modify: `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`, `docs/superpowers/followups/2026-12-01-split-calendar-followups.md`
  (the lines of 189.2, 189.3, 189.9, 196.8, 196.9, 196.15, 196.16, the line of 1.4, the deadlock test and REPEATABLE READ marked
  "[Changed by G11c: …; see [the G11c followups](2026-12-10-collector-guards-followups.md).]")
- Modify: `docs/superpowers/followups/2026-12-09-ib-safe-candles-followups.md` (the "could not be applied" item: applied on 2026-12-10, owner's
  decision 4 of the G11c spec)
- Modify: `docs/superpowers/followups/2026-12-10-candle-health-followups.md` ("G11c (not touched here)" under Left open: built, link)

- [ ] **Step 1: Write the followups** in the shape of `docs/superpowers/followups/2026-12-10-candle-health-followups.md`: what was built per
  item (with the tests that prove it), the tests changed in Task 1 and why, the known limits, the smoke change, the deploy notes of the spec,
  "Left open" (G15 for #158; #192 untouched), and the issue closing list: **Closes #189**, **Closes #196** (C6), each item's evidence;
  **Refs #150** (Task 0 builds its first item; its second, the console line of `day-close-catchup.test.ts`, stays open).
- [ ] **Step 2: Docs** as listed. Run `bun test scripts/agentic-docs.test.ts`. Expected: PASS.
- [ ] **Step 3: Full verification** from the worktree root: `bun test` (0 fail), `bun run typecheck` (clean),
  `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` (0 fail),
  `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` (every check passes). Paste the summary lines into the
  followups' verification section.
- [ ] **Step 4: Commit** `docs: G11c followups, known limits and the design record`
