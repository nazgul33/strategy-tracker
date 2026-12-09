# IB on safe candles and a true calendar (G11a) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Infinite Buying uses a day's 30-minute candles only when they agree with the day's stored prices (or, before the close, with the previous close); a `resend` row is stamped at its insert; the take-profit marks change under the run lock; a take-profit confirmed on a day not counted yet takes the candles' place; the 04:30 IB job stops on the outside calendar's "closed" with one request a day shared with the 07:30 morning; the calendar's missing years are named; the order day turns at an early close; the "Start again" dialog names the IB effect.

**Architecture:** One pure check (`apps/server/src/domain/ib/candle-check.ts`) at the single chokepoint `judgeDay`; every IB reader (and the IB simulator, through `assumption`) goes through it. The clock fix adds `IbReadDeps.clock` and `ibNowOf`; the marks use claim-then-undo around the run lock; the calendar side adds `crossCheckOncePerDay` (wrapped once in `main.ts`), `isCoveredYear`, three Telegram keys. No migration, no cron change, `packages/strategies` untouched, `IB_ENGINE_VERSION` stays 5.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, grammY, React (web), `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-09-ib-safe-candles-design.md` (head ab9ddf5; owner decisions 1 to 4 and the controller's C1 to C7 are binding; this plan never reopens them).

## Measured

Prototype: `git worktree add /tmp/opencode/g11a-proto HEAD` (removed after, with its branch; its diff kept at `/tmp/opencode/g11a-proto.diff`, nothing committed). Scratch databases only (`st_g11aproto_*`, `st_demo_g11aproto`, created and dropped); `st_test.__drizzle_migrations` before and after: 43 rows, md5 of the hashes `e6e3170d62d002590372d47fce671e7e`.

Baseline at ab9ddf5: typecheck clean; `bun test` **8720 pass / 0 fail**; DB suite **9102 pass**; smoke **`e2e OK — 1589 assertions passed`**; demo seed **195 checks passed** (`--at 2026-12-08T10:00:00-05:00`).

The prototype built the guard (with the four callers), the confirm's place, `NyNow.at` required with `ibNowOf`/`clock` and the stamp, the marks under the lock, the IB pass's cross-check with `crossCheckOncePerDay`, and `orderDay`/`fillDay` at the early close.

1. **The guard drops a day in 9 test files; every one is a fixture whose candle is above the stored daily high or whose candle close is far from the stored close.** A run with a throwing guard listed 37 tests reaching a drop (11 of them the sim HTTP tests through `simStory`); a full run with a trace found 57 drop lines. Each fixture was made consistent (table in Task 1) with no expectation changed, after which the unit suite, the DB suite and the smoke logged **zero** drops and passed (8720; 9102; 1589). Fixing the fixture is right in every case: no test's intent needs a wrong-terms day (the drop cases are new tests). Two tests passed while dropping (their outcome was `uncertain` either way) and one drop was swallowed by the take-profit step's `try` (`ib-take-profit-notice.test.ts` "told at 10:33 …"): those are fixed too, or they would test nothing.
2. **The IB simulator goes through the guard.** `apps/server/src/sim/ib-sim-day.ts` calls `assumption` → `dayOf`/`earlyDaysOf` → `judgeDay` (the spec's decision 13 says it does not). `ib-sim.test.ts` and `simStory` (`ib-sim-parity.test.ts`, `http-ib-sims*.test.ts`) moved; fixed as fixtures.
3. **The smoke and the demo seed pass with every change**: smoke 1589/1589 with no `[ib-candles] dropped` line (the IBCN story's candles agree with its closes); demo seed 195 checks (it stores no candles).
4. **The cross-check sharing changes no test and no smoke assertion.** No unit fake or e2e kit counts `crossCheck` calls; every kit answers `{ agree: true }` (or `{ agree: false }` without `remoteOpen`, `day.test.ts`, `day-notices.test.ts`), so nothing they drive holds; `day-failures.test.ts`'s throwing `crossCheck` keeps its meaning (the wrapper passes a throw through).
5. **The early close moves 3 tests**, each pinning "`orderDay()` still reads today" at 13:00/13:30 on 2026-12-24 (Task 6); their outcome (nothing sent, one log line) stays.
6. **The confirm's place moves 2 tests** (Task 2): the not-checked day now carries its judgement and its matched take-profit a `place`.
7. **`NyNow.at` required** gives 436 type errors in 64 files: 79 literals `{ today: X, time: Y }` in 45 test files, 5 test helpers, and `apps/server/src/http/routes/dashboard.ts`. Replacing them with a helper changed no test outcome; the docs checker then fails on `docs/agentic_dev/shared/dashboard.md` naming `nyNow` (fixed in Task 3). Scripts hold no `NyNow` literal.
8. **The marks under the lock change no test** (8720 pass in the prototype).

## Where the spec is wrong or silent, and how this plan resolves it

1. **"The simulator does not call `judgeDay`"** (decision 13): it does, through `assumption` (Measured 2). **Resolution:** the guard applies to the simulator too, so the sim and a real run still agree (`ib-sim-parity.test.ts`); `docs/agentic_dev/strategies/ib/sim.md` says so; the sim's fixtures are made consistent (Task 1). A dropped sim day logs the same line under the sim's ticker.
2. **The test helper `nyAt(today, time)`** clashes with the existing `nyAt(day, hhmm, offset): number` of `apps/server/test/ib-candles-fixture.ts` (used by 30 files). **Resolution:** `nyNow(today, time): NyNow` in a new `apps/server/test/ny-now-fixture.ts`.
3. **The smoke's Wednesday** refetches Monday at 10× as well, and Monday is an open (unsettled) day, so it logs a line of its own. **Resolution:** the story asserts one line per day (Monday 2027-10-18 with its first failing reason, Tuesday `(high)`, Wednesday `(before)`), each exactly once.
4. **`withdrawTakeProfits`'s `parts`** is passed only by `notifyIbTakeProfit`, which now runs the inner locked version. **Resolution:** the exported function loses `parts` (`withdrawTakeProfits(deps, run, dates)`); the inner `withdrawalsLocked` takes it.
5. **`DayJudged.candles` required** breaks `ib-day-judgement.test.ts` "the newest row that cannot be read…" (`toEqual({ orders: null, judgement: null })`). **Resolution:** authorised in Task 1 (`candles: 'none'` added).
6. **The nudge's "logs `december nudge: calendar covers {Y+1}`"**: the cron line in `apps/server/src/pipeline/wire.ts` prints `december nudge sent` whatever happened. **Resolution:** `runDecemberNudge` answers `{ failed, covered }` and the cron logs the covered line (Task 5); three `day-notices.test.ts` tests move to a 2028 clock (authorised there).
7. **When the cross-check is asked (the owner's rule, given at the plan's review):** it is skipped only when there is no run at all: no active or paused run of any strategy (MR, VR or IB). **Resolution:** `anyLiveRun(deps)` (`apps/server/src/pipeline/close-catchup.ts`, beside `liveTickers`: true when `liveTickers(deps, 'cross-check')` is not empty; a failing list counts as empty, as there) guards the check in both the IB passes and the 07:30 morning; today's 07:30 morning asks it even with no run, so that changes too. An IB pass with no IB run of its own still asks it when another strategy has a run (the shared answer then serves the 07:30 morning), but holds nothing and sends no `ib-market-closed` (the 07:30 morning's `warn-conflict` tells the owner); a late pass that is `idle` returns before it, as today.
8. **Telegram keys "in `packages/telegram/src/i18n.ts`"**: the file has 285 lines; three one-line keys replace one (287). Kept there, as the spec says.
9. **`docs/agentic_dev/strategies/ib/README.md` is 8,179 bytes** (cap 8,192) and its "Order day" line says "before 16:00". **Resolution:** Task 6 rewrites that line no longer than it is; no new IB topic file is added anywhere in this plan.
10. **`scripts/e2e.ts` has 302 lines.** **Resolution:** the new step adds one import and one call line, nothing else.

## Builder's calls

- `candlesAgree` answers the first failing test as a `CandleDrop`, or `null` when the candles agree (no candle of the day: `null`).
- The log memory adds a key and clears itself first when it already holds 1,000 (`DROP_LOG_LIMIT`).
- The IB pass's check lives in a new `apps/server/src/pipeline/ib-market-closed.ts` (`ib-day.ts` has 273 lines).
- New test files rather than growing full ones: `ib-candle-check.test.ts`, `ib-day-judgement-guard.test.ts`, `ib-pending-confirm-place.test.ts`, `ib-take-profit-notice-lock.test.ts`, `ib-day-market-closed.test.ts`, `cross-check-once.test.ts`, `day-calendar-years.test.ts`, `ib-resend-stamp.test.ts`, `ib-order-day-early-close.test.ts` (all under `apps/server/test/`).

## Global Constraints

- No migration; no cron change; `packages/strategies` is not changed; `IB_ENGINE_VERSION` stays 5. The guard reads `price_bars` and `price_history` and changes nothing in them.
- The guard's numbers, exactly: test A `maxHigh × 50 ≤ H × 51` over the `regular` candles' highs (only when `H` is not null and a regular candle exists); test B `|c − C| × 50 ≤ C` for the close of the regular candle starting 30 minutes before `sessionCloseOf(date)` (only when it is stored); test C no candle's close of any session `differs` (`apps/server/src/market/price-bar-terms.ts`, the factor 1.4 either way) from `C`. With no stored close, only `before`: no candle's close `differs` from the newest stored close dated before the day, read in the day's basis; with no such close the candles are used. Every candle's high and close, and `C`, `H` and `before`, are read in the day's own basis (`ibCloseAt(…, priceSplits, date)`).
- A dropped day is judged with `bars: []` (the engine's rules for a day with no candle); `DayJudged.candles` is `'used' | 'none' | 'dropped'` and no caller branches on it.
- Log lines are English only. The guard's line: `[ib-candles] dropped TICKER DATE (REASON): DETAIL; judged without candles`, amounts in four decimals (`123_456n` → `12.3456`), DETAIL `stored high H, regular candles' high M` | `stored close C, last regular candle c` | `stored close C, a candle's close c` | `previous close of D P, a candle's close c`; once per process, ticker, date and reason.
- One cross-check request a trading day in total (`crossCheckOncePerDay`, wrapped once in `apps/server/src/main.ts`); an answer without `remoteOpen` is asked again; only `remoteOpen === false` holds the IB pass.
- Texts verbatim from the spec's "Texts" tables (Tasks 5 and 6). No Chinese or Russian characters anywhere. No particle that depends on the last syllable follows a placeholder.
- No source or test file over ~300 lines (`wc -l` every file you grow). `packages/*` never import `apps/*`. Money in bigint myriadths. Schedules in `America/New_York`.
- No test is skipped, loosened or weakened. Every changed assertion and fixture is listed by its task (file, test, old → new). An existing assertion that fails and is not listed in your task: stop and ask.
- Every task ends with `export PATH=$HOME/.bun/bin:$PATH; bun run typecheck` clean and `bun test` passing (it runs the agent docs checker `scripts/agentic-docs.test.ts`), and `bun test 2>&1 | grep -c '\[ib-candles\] dropped'` answering `0` (a new test that drops a day spies `console.log` with `mockImplementation`). Tasks 1 to 7 also run the DB suite `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` (9102 pass at the start, plus the new tests) and the smoke `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` from the repo root: `e2e OK — 1589 assertions passed` until Task 7, which adds the IBSC story (more than 1589). Any other change of the count is a stop-and-ask.
- Agent docs (`AGENTS.md` "Agent docs"): a behaviour change updates its topic file in the same commit; a new, renamed or removed symbol or file named in a `Code:` line is updated with it; paths repo-root relative in backticks; topics ≤ 25,600 bytes, indexes ≤ 8,192; `wc -c` every doc you grow. Topics touched add `docs/superpowers/specs/2026-12-09-ib-safe-candles-design.md` (with the decision number) to their `- Spec:` line. Sizes at the start: `docs/agentic_dev/strategies/ib/assumed.md` 22,530, `docs/agentic_dev/strategies/ib/sim.md` 23,297, `docs/agentic_dev/strategies/ib/pending.md` 23,650, `docs/agentic_dev/strategies/ib/day-log.md` 19,759, `docs/agentic_dev/strategies/ib/morning.md` 22,120, `docs/agentic_dev/strategies/ib/telegram-days.md` 21,473, `docs/agentic_dev/strategies/ib/README.md` 8,179 (no growth), `docs/agentic_dev/shared/jobs.md` 10,417, `docs/agentic_dev/shared/candles-ui.md` 12,634, `docs/agentic_dev/testing/e2e-candles.md` 14,414, `docs/agentic_dev/testing/README.md` 6,065, `docs/agentic_dev/strategies/ib/history.md` 14,117, `AGENTS.md` 14,983. `docs/agentic_dev/strategies/ib/telegram.md` (23,026) is not grown. Headings linked from elsewhere keep their text: "The order day and the New York clock", "The December nudge".
- Commit style `feat|fix|docs|test|refactor|chore:`.

## Review Focus

1. **A day whose stored high is below its close** (`dayPrices` gives `H` null) with candles in other terms. Expected: test A is skipped, B or C drops the day. Test in Task 1 (`ib-day-judgement-guard.test.ts`).
2. **A split recorded between the previous close and an early day** (an owner's 1-for-10 dated the day, the previous close as traded). Expected: `before` is read in the day's basis, a candle in the new terms agrees and the early sale stands; without the conversion it would drop. Test in Task 1 (`ib-day-judgement-guard.test.ts`).
3. **The log memory full** (1,000 keys). Expected: a new key empties it and is logged; an old key is then logged again once. Test in Task 1 (`ib-candle-check.test.ts`).
4. **A not-checked day whose judged take-profit is an earlier row's** and a screenshot row at the newer row's take-profit price. Expected: that row gets no place (the typed rule); a row at the earlier price gets the candle's. Test in Task 2 (`ib-pending-confirm-place.test.ts`).
5. **The outside site errors at 04:30 and says "closed" at 05:00.** Expected: the 04:30 pass runs as today, the 05:00 pass holds and sends `ib-market-closed` once, and the 07:30 morning on the same wrapped check answers `conflict` with no new request. Test in Task 5 (`cross-check-once.test.ts`).

---

### Task 1: Candles that disagree with the stored prices are not used (decisions 1 to 3; C1; 201.13)

**Files:**
- Create: `apps/server/src/domain/ib/candle-check.ts`, `apps/server/test/ib-candle-check.test.ts`, `apps/server/test/ib-day-judgement-guard.test.ts`
- Modify: `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`, `DayJudged`), `apps/server/src/domain/ib/assumed.ts` (`DayInput`, `dayOf`, the two `dayOf` calls in `assumedDays`), `apps/server/src/domain/ib/assumed-early.ts` (`earlyDaysOf`), `apps/server/src/domain/ib/pending-days.ts` (`loadDaysExpected`), `apps/server/src/wire/ib-take-profit-notice.ts` (`settledTold`, `withdrawTakeProfits`); the tests and fixtures in the table below; `apps/server/test/ib-day-sent-at.test.ts` (its `judgeDay` call gains `ticker: 'TQQQ', before: null`); `apps/server/test/ib-assumed-early.test.ts`, `apps/server/test/ib-assumed-early-no-close.test.ts` (new tests)
- Docs: `docs/agentic_dev/strategies/ib/assumed.md`: a new section after "A take-profit is judged by the candles", "## Candles that disagree with the stored prices are not used" (tests A, B, C and `before` with their numbers, `bars: []`, `candles`, the log line and its memory, settled days not re-judged, the simulator included; `- Code:` `apps/server/src/domain/ib/candle-check.ts` (`candlesAgree`, `closeBefore`, `logCandleDrop`), `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`); `- Tests:` the two new files); one clause in "The day itself (early take-profits)" (an early day's candles are checked against the previous close); "## Known limits": one line each for a 40% move within a day and a ticker's first session. `docs/agentic_dev/strategies/ib/sim.md` step 4 "The judgement": the candles pass the same check (`candlesAgree`), a dropped day logs the same line. About +1.6 KB and +0.2 KB.

**Interfaces:**
- Consumes: `differs(a: bigint, b: bigint): boolean` (`apps/server/src/market/price-bar-terms.ts`), `sessionCloseOf(day): string` (`apps/server/src/domain/ib/session-close.ts`), `etTime(date: Date): string` (`apps/server/src/domain/ny-time.ts`), `ibCloseAt` (`@st/strategies/infinite-buying`), `DayBar` (`apps/server/src/domain/repo-types.ts`: `{ startAt, tradeDate, session, high, close }`).
- Produces:

```ts
// apps/server/src/domain/ib/candle-check.ts
export interface CheckedBar { startAt: number; session: 'pre' | 'regular' | 'post'; high: bigint; close: bigint } // the day's basis
export interface PriorClose { date: ISODate; close: bigint }
export type CandleDrop =
  | { reason: 'high'; stored: bigint; candle: bigint }      // stored H, the regular candles' highest high
  | { reason: 'close'; stored: bigint; candle: bigint }     // stored C, the last regular candle's close
  | { reason: 'terms'; stored: bigint; candle: bigint }     // stored C, the first candle (ascending startAt) whose close differs
  | { reason: 'before'; date: ISODate; stored: bigint; candle: bigint } // the previous close's date and value, that candle's close
export const DROP_LOG_LIMIT = 1_000
/** null: the candles agree (or there is none). `close`/`high` as `dayPrices` gives them; `before` used only when `close` is null. Tests A, B, C in that order. */
export function candlesAgree(i: { date: ISODate; bars: readonly CheckedBar[]; close: bigint | null; high: bigint | null; before: PriorClose | null }): CandleDrop | null
/** The newest entry dated before `date`, or null. */
export function closeBefore(closes: readonly { date: ISODate; close: bigint }[], date: ISODate): PriorClose | null
/** console.log of the guard's line once per `${ticker}|${date}|${reason}` key (module memory; cleared before adding when it holds DROP_LOG_LIMIT keys). */
export function logCandleDrop(ticker: string, date: ISODate, drop: CandleDrop): void

// apps/server/src/domain/ib/day-judgement.ts
export interface DayJudged { orders: IbOrder[] | null; judgement: IbTakeProfitJudgement | null; candles: 'used' | 'none' | 'dropped' }
export function judgeDay(i: {
  date: ISODate; rows: readonly IbSentDayRow[]; bars: readonly DayBar[]; stored: StoredPrices | undefined; priceSplits: readonly IbPriceSplit[]
  ticker: string; before: PriorClose | null
}): DayJudged
// The unreadable-newest-row return gains candles: 'none'. The day's bars (tradeDate === date) are read with high AND close through ibCloseAt;
// before is read as ibCloseAt({ date: before.date, close: before.close }, priceSplits, date); on a drop: logCandleDrop(ticker, date, drop) and the
// engine gets bars: []; candles: 'dropped' | 'used' (some bar of the day) | 'none'.
```

- Callers: `DayInput` gains `ticker: string; before: PriorClose | null`; `assumedDays` passes `ticker: parts.run.ticker, before: closeBefore(parts.closes, <the day>)` to both `dayOf` calls. `earlyDaysOf`: `ticker: i.parts.run.ticker, before: closeBefore(i.parts.closes, date)`. `loadDaysExpected`: its close read starts at `addDays(days[0], -10)` (`@st/calendar`), `before: closeBefore(stored.map((r) => ({ date: r.tradeDate, close: r.close })), date)`, `ticker: run.ticker`. `settledTold`: `closeBefore(parts.closes, today)`; the withdrawal loop: `closeBefore(loaded.closes, date)`; both `ticker: run.ticker`.
- B's last candle: the `regular` candle whose `etTime(new Date(startAt * 1000))` equals `sessionCloseOf(date)` minus 30 minutes ('15:30'; '12:30' before a 13:00 close).

**Fixtures made consistent (no expectation changes)** — measured; each removes a drop that the old fixture caused:

| File | Test | Old → new |
| --- | --- | --- |
| `apps/server/test/ib-candles-fixture.ts` | `candlesKit().candle` | signature `(day, hhmm, session, high, offset = 5)` → `(day, hhmm, session, high, offset = 5, close = high)`; the row's `close` is `close`, `low` the lower of the two |
| `apps/server/test/ib-day-judgement.test.ts` | helper `bar`; helper `judge` | `bar(hhmm, session, high, day = DAY, offset = 5, close = high)`; `judge` passes `ticker: 'TQQQ', before: null` |
| same | "a provider's split recorded for a later day…" | both `{ close: 250_000n, high: 255_000n }` → `high: 260_000n` |
| same | "an owner's split after the day…" | both `high: 510_000n` → `high: 515_000n` |
| same | "on the day the split is dated…" | both `high: 510_000n` → `high: 515_000n`; the second call's candle `bar('10:00', 'regular', 260_500n)` → `bar('10:00', 'regular', 260_500n, DAY, 5, 500_000n)` |
| same | "the rows are taken by id…" | `stored` `high: 485_000n` → `high: 500_000n` |
| same | "candles of other days are left out…"; "a row whose cycle cannot be read…" | `high: 485_000n` → `high: 515_000n` |
| same | "the newest row that cannot be read…" (assertion) | both `toEqual({ orders: null, judgement: null })` → `toEqual({ orders: null, judgement: null, candles: 'none' })` |
| `apps/server/test/ib-assumed-candles.test.ts` | "(c) two sent rows, the first one's price reached…"; "a booked take-profit fill stands in for the earlier row's…"; "an unreadable row between two rows…" | add `await s.close(A_DAY, 310_200n, REACHED)` before the 10:00 candle |
| same | "(c) the second row's own price reached after it was written…" | add `await s.close(A_DAY, 310_200n, 351_000n)` after the 11:30 candle |
| same | "a candle of the next assumed day that reaches the price…" | `s.close(A_NEXT, 310_000n, 318_000n)` → `s.close(A_NEXT, 310_000n, REACHED)` |
| `apps/server/test/ib-take-profit-notice.test.ts` | "…a day the books cannot carry (misfit)…" | candle `(WED, '10:00', 'regular', REACHED)` → `(…, REACHED, 5, 330_000n)`; `close(WED, 330_000n, 335_000n)` → `close(WED, 330_000n, REACHED)` |
| same | "…a post candle that reached the price: one line that says after hours" | both candles gain `5, 310_200n`; `close(WED, 310_200n, 315_000n)` → `close(WED, 310_200n, TP_PRICE - 1n)` |
| same | "told at 10:33 for a regular candle, a post candle that reaches it later adds nothing" | both candles gain `5, 310_200n` |
| `apps/server/test/ib-take-profit-notice-settled.test.ts` | "a day settled by "Filled as assumed" at 17:10 and a post candle of 17:30…" | both candles gain `5, 310_200n`; `close(WED, 310_200n, 315_000n)` → `close(WED, 310_200n, TP_PRICE - 1n)` |
| `apps/server/test/ib-pending-labels-candles.test.ts` | "a row at the first sent row's price is as expected…"; "a fill booked at that price answers the judged order…" | `close(A_DAY, 310_200n, 318_000n)` → `close(A_DAY, 310_200n, 363_000n)` |
| `apps/server/test/http-ib-settle-candles.test.ts` | "two sent rows, the first one's price reached…"; ""Edit and book" puts the line of an earlier row's…" | add `await k.close(A_DAY, 310_200n, 363_000n)` before the 10:30 candle |
| `apps/server/test/ib-sim.test.ts` | "a take-profit seen in a regular and in an after-hours candle…" (regular case); `SELL_OUT` ("a sell-out ends the cycle…") | `{ high: 130_000n, close: 120_000n }` → `{ high: 200_000n, close: 190_000n }` |
| `apps/server/test/ib-sim-story.ts` | `simStory` (moves `ib-sim-parity.test.ts` ×4, `http-ib-sims*.test.ts`) | the regular spike day's daily bar `bar(d, c)` → `bar(d, c, p * 2n)` (read `SPIKES[i]` before the push); the doc comment says the daily high is the close except on that day |

- [ ] **Step 1: Failing tests.**

```ts
// apps/server/test/ib-candle-check.test.ts — DATE '2027-10-19' (a 16:00 day), HALF '2026-11-27' (13:00); bars built with an ET start time
test('A: the regular high at H × 1.02 passes, one myriadth more drops')   // H 1_000_000n: 1_020_000n -> null; 1_020_001n -> { reason: 'high', stored: 1_000_000n, candle: 1_020_001n }
test('A is one-sided and reads regular candles only') // regular highs 950_000n -> null; a pre and a post high of 2_000_000n (closes at C) -> null
test('B: the last regular candle within 2% passes, one myriadth more drops') // C 1_000_000n, 15:30 close 1_020_000n / 980_000n -> null; 1_020_001n / 979_999n -> 'close'
test('B is not tested without the last half hour, nor on an earlier one') // only a 15:00 candle with close 1_030_000n -> null
test('B on a half day reads the 12:30 candle') // HALF: 12:30 close 1_030_000n -> 'close'; 12:30 at C and 12:00 at 1_030_000n -> null
test('C: a candle close 1.4 times C either way drops, as differs') // pre close 1_400_000n -> 'terms'; 1_399_999n -> null; 714_285n -> 'terms'; 714_286n -> null
test('the first failing test is the reason: high before close before terms') // all three failing -> 'high'
test('no stored close: before only; no previous close: used') // before { '2027-10-18', 1_000_000n }: a candle close 1_400_000n -> { reason: 'before', date: '2027-10-18', ... }; 1_300_000n -> null; before null -> null
test('closeBefore skips the day itself and a later day, reads across a holiday') // closes 2026-11-25, 2026-11-27, 2026-11-30: ('2026-11-27') -> 11-25; ('2026-11-30') -> 11-27; ('2026-11-25') -> null
test('the log line, once per ticker, date and reason') // console.log spied: exactly
// '[ib-candles] dropped IBXX 2027-10-19 (close): stored close 10.0000, last regular candle 100.0000; judged without candles'; the same key again: nothing; (terms) of that day: one more line
test('the memory empties at 1,000 keys') // 1,000 distinct keys logged; a new one logs; the first key then logs again

// apps/server/test/ib-day-judgement-guard.test.ts — a take-profit at 52.10 (521_000n), main buy 48.00; console.log spied; a ticker of its own per test
test('201.13: a 10× day is judged by the daily high when it reaches the price and the row was sent before 09:30, else uncertain')
// stored { close: 480_000n, high: 521_000n }, a 10:00 regular candle high 5_210_000n close 4_800_000n: row 04:30 -> { outcome: 'filled', place: 'before-close', seen: { by: 'day-high' } }, candles 'dropped';
// row 11:00 -> outcome 'uncertain', candles 'dropped'
test('an agreeing day is judged by its candles as before; no candle: none')  // candles 'used' / 'none'
test('a stored high below the close: A is skipped, C drops a 10× day')       // stored { close: 480_000n, high: 470_000n } -> 'dropped' (Review Focus 1)
test('a 2-for-1 recorded after the day: candles and close stored halved agree') // provider split adjusted: true dated the next day
test('an owner\'s 1-for-10 dated the day converts the previous close: a candle in the new terms is used') // before { prev, 48_000n }, split(DAY, 1, 10, false), candle 521_000n -> filled by candle; the same without the split -> dropped (before) (Review Focus 2)

// apps/server/test/ib-assumed-early.test.ts — store the previous close s.close('2026-12-08', 310_000n)
test('an order day whose candle is 10× the previous close is not early; a 1.3× pre-market candle still is') // regular 3_630_000n -> early []; pre 403_000n -> one 'assumed'
// apps/server/test/ib-assumed-early-no-close.test.ts — s.close('2026-12-04', 310_000n) and a 10× candle on D1
test('a no-close day\'s early sale is dropped the same way') // early [] for D1
```

- [ ] **Step 2:** run them; expected FAIL (`candle-check` not found; `candles` undefined).
- [ ] **Step 3:** implement as the Interfaces say; apply the fixture table.
- [ ] **Step 4:** typecheck, `bun test` (8720 + new, 0 fail, no `[ib-candles] dropped` in the output), the DB suite, the smoke (1589); expected all PASS.
- [ ] **Step 5:** the docs above; `wc -c` both files; `bun test scripts/agentic-docs.test.ts` PASS.
- [ ] **Step 6: Commit.** `git commit -m "feat: IB judges a day without its candles when they disagree with the stored prices"`

---

### Task 2: A take-profit confirmed on a day not counted yet takes the candles' place (decision 7; C5; 202.5)

**Files:**
- Create: `apps/server/test/ib-pending-confirm-place.test.ts`
- Modify: `apps/server/src/domain/ib/pending-labels.ts` (`IbDayExpected`, `labelUnchecked`, `labelRows`), `apps/server/src/domain/ib/pending-days.ts` (`loadDaysExpected`), `apps/server/src/domain/ib/pending-list.ts` (`listIbPendingPlaced`), `apps/server/test/ib-pending-days.test.ts`, `apps/server/test/ib-pending-labels-candles.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/pending.md` "A confirm books the row as a typed fill" (a take-profit row of a day not checked yet is stored with the place of the day's candle judgement when its matched order is the judged one; otherwise the typed rule; `- Code:` gains `labelUnchecked`, `loadDaysExpected`). About +0.6 KB; never over 25,600.

**Interfaces:**
- Consumes: Task 1's `judgeDay` (the not-checked day is judged with `stored` undefined and `before`).
- Produces:

```ts
// pending-labels.ts
export interface IbDayExpected { date; rows; checked; close; high; orders?: readonly IbOrder[]; judgement?: IbTakeProfitJudgement | null }
// labelUnchecked(rows, sent, booked, out, judgement: IbTakeProfitJudgement | null): the matched order gets place = judgement.place when
// judgement.outcome === 'filled', judgement.seen?.by === 'candle' and the order is judgement.order (identity, as ibJudgedOrders compares);
// labelRows passes day.judgement ?? null. The label stays 'not-checked'; outcome and fillPrice stay null.
// pending-days.ts: the not-checked entry carries `judgement` (the judgeDay answer for that day).
// pending-list.ts listIbPendingPlaced: judged = row.place for a matched take-profit with a place, whatever its outcome; else as today.
```

**Changed assertions:** `ib-pending-days.test.ts` "no stored close: not checked": the expected object gains `judgement: { order: DAY_ORDERS[3], outcome: 'uncertain', place: null, seen: null }`. `ib-pending-labels-candles.test.ts` "a day with no stored close and a candle that reached the price is not checked, and its row names the take-profit order": the expected `row` gains `place: 'before-close'`.

- [ ] **Step 1: Failing tests.**

```ts
// apps/server/test/ib-pending-confirm-place.test.ts — confirmSetup() of ib-pending-confirm-fixture.ts; 100 shares booked (A_START); WED's DAY_ORDERS sent at 04:30;
// no close for WED; deps.now 16:30 New York on WED (nyNow is Task 3's: until then { today: WED, time: '16:30' }); candles through candlesKit(t.f, t.runId, t.run.ticker)
test('a take-profit row confirmed at 16:30 with a post candle reaching the price is stored after-close') // dayPart 'after-close'
test('with a regular candle reaching it: before-close')
test('with no candle reaching it: before-close (the typed rule)')
test('with a 10× candle (dropped, previous close 310_000n stored for 2026-12-08): before-close')
test('a buy row of that day is stored at the close as today')            // dayPart 'close'
test('the judged order is an earlier row\'s: a row at the newer row\'s price gets the typed rule, a row at the earlier price the candle\'s') // Review Focus 4
```

- [ ] **Step 2:** run; expected FAIL (`after-close` received as `before-close`).
- [ ] **Step 3:** implement; update the two changed assertions.
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke (1589); PASS.
- [ ] **Step 5:** the doc; `wc -c`; checker PASS.
- [ ] **Step 6: Commit.** `git commit -m "feat: IB a take-profit confirmed on a day not counted yet takes the candles' place"`

---

### Task 3: A `resend` row's moment is its insert's (decision 5; C3; 201.10, 202.6)

**Files:**
- Create: `apps/server/test/ny-now-fixture.ts`, `apps/server/test/ib-resend-stamp.test.ts`
- Modify: `apps/server/src/domain/ib/order-day.ts` (`NyNow`, `ibNowOf`), `apps/server/src/domain/ib/runs.ts` (`IbReadDeps`), `apps/server/src/domain/ib/resend.ts` (`logPlan`), `apps/server/src/http/routes/dashboard.ts`; the builders below; the 45 test files with `{ today: X, time: Y }` literals and the five helpers below; `apps/server/test/ib-day-sent-at.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/day-log.md` "A sent row's moment comes from the app's clock" (`at` required; `clock` read at the insert; the max with the day's newest sent row; the 04:30 pass unchanged; `skipped`/`paused` keep the database's clock; `- Code:` gains `ibNowOf`, `logPlan`); `docs/agentic_dev/shared/dashboard.md` `- Code:` `nyNow` → `nyNowOf`; `docs/agentic_dev/strategies/ib/morning.md` "The order day and the New York clock" names `ibNowOf` in one clause.

**Interfaces:**
- Produces:

```ts
// order-day.ts
export interface NyNow { today: ISODate; time: string; at: number }
/** The read clock and the writer's clock from one source; `clock` answers whole epoch seconds each time it is called. */
export function ibNowOf(deps: { today: () => string; now?: () => Date }): { now: NyNow; clock: () => number }
// clock: () => Math.floor((deps.now ? deps.now() : new Date()).getTime() / 1000)
// runs.ts
export interface IbReadDeps { repos: IbLoadRepos; now: NyNow; clock?: () => number }
// resend.ts logPlan: at = max(deps.clock?.() ?? deps.now.at, every sentAt of parts.sent's rows for plan.date)
// apps/server/test/ny-now-fixture.ts
export function nyNow(today: string, time: string): NyNow // at: epoch seconds of that New York wall time (try UTC−4 then UTC−5; the one etTime reads as `time`)
```

- Builders switched from `now: nyNowOf(deps)` to `...ibNowOf(deps)` (or `const { now, clock } = ibNowOf(deps)` where `now` is reused): `apps/server/src/http/routes/ib.ts`, `ib-settings.ts`, `ib-entries.ts` (`readDeps`; `resendAfter(run, read: Pick<IbReadDeps, 'now' | 'clock'>)`, its callers in `ib-entries.ts` and `ib-pending.ts` pass `rd`), `ib-log.ts`, `ib-reference.ts`; `apps/server/src/pipeline/ib-day.ts` (`sendAgain`), `apps/server/src/pipeline/ib-startup-resend.ts`; `apps/server/src/wire/ib-after-candles.ts`, `ib-premarket.ts`, `ib-waiting-send.ts`, `ib-actions.ts` (`settleFills` keeps `clock` with `now`), `ib-after-split-amend.ts`, `ib-after-split.ts`. The dashboard's own `nyNow` goes: `const now = nyNowOf(deps)`, `orderDay(now)`.
- Test literals (measured: 79 in 45 files, found by `grep -rnE "\{ ?today: [^,{}]+, ?time: [^,{}]+ ?\}" apps/server/test`) become `nyNow(X, Y)`; helpers: `ib-day-hold.test.ts` `at`, `ib-day-undelivered-provisional.test.ts` `detail`, `ib-day-undelivered.test.ts` `detail`, `ib-log-kind.test.ts` `at`, `ib-order-day.test.ts` `at`. No expectation changes.

- [ ] **Step 1: Failing tests.**

```ts
// apps/server/test/ib-resend-stamp.test.ts — ibDaySetup-style run with today's orders sent at 04:30 (sentAt known)
test('a clock that advances 5 seconds between the request and the insert stamps the later moment') // deps { now: nyNow(IB_TODAY,'10:00'), clock: () => base + 5 } -> row sentAt base + 5
test('a clock behind the day\'s newest row stamps the newest row\'s moment')
test('two concurrent resends of one run give rows whose moments ascend with their ids') // Promise.all of two resendIfChanged after a change between them
test('the HTTP resend route and resendAfterCandles stamp the insert\'s moment') // their deps' now() advanced after the read: row sentAt equals the later reading
```

- [ ] **Step 2:** run; expected FAIL (stamp equals the request's start).
- [ ] **Step 3:** make `at` required; `ibNowOf`; `clock`; the stamp; the builders; the dashboard; the literals and helpers (typecheck lists them).
- [ ] **Step 4:** typecheck (0 errors), `bun test`, the DB suite, the smoke (1589); PASS.
- [ ] **Step 5:** the docs; checker PASS (it fails until `dashboard.md` names `nyNowOf`).
- [ ] **Step 6: Commit.** `git commit -m "fix: IB a resend row carries the moment of its insert; NyNow.at is required"`

---

### Task 4: The take-profit marks change under the run lock (decision 6; C4; 201.16)

**Files:**
- Create: `apps/server/test/ib-take-profit-notice-lock.test.ts`
- Modify: `apps/server/src/wire/ib-take-profit-notice.ts` (`notifyIbTakeProfit`, `withdrawTakeProfits`, new internal `withdrawalsLocked`)
- Docs: `docs/agentic_dev/strategies/ib/telegram-days.md` "The take-profit line" (claimed under the lock, broadcast after it, undone under the lock when no copy was recorded; a crash in between loses that one line; `- Code:` gains `withRunLock`); "Known limits" one line (the crash window).

**Interfaces:**
- Consumes: `withRunLock(runId, fn)` (`apps/server/src/domain/run-lock.ts`, not re-entrant), `broadcastNotice` (answers `{ recorded }`).
- Produces:

```ts
export async function withdrawTakeProfits(deps: DayDeps, run: IbRunRow, dates: readonly ISODate[]): Promise<number>
// = withRunLock(run.id, () => withdrawalsLocked(deps, run, dates)), then each line broadcast; recorded < 1 -> withRunLock(run.id, () => put the mark back).
async function withdrawalsLocked(deps: DayDeps, run: IbRunRow, dates: readonly ISODate[], parts?: IbParts): Promise<{ date: ISODate; text: string }[]>
// the decision of today's withdrawTakeProfits, removing each withdrawn day's mark before answering its line. Never takes the lock.
// notifyIbTakeProfit, per run, under withRunLock(run.id): loadIbParts, assumption, withdrawalsLocked(…, parts), the told decision and, for a told
// line, put today's mark; after the lock: broadcast the withdrawn lines, then the told one; a told line with recorded < 1 -> remove the mark under
// the lock; `told` counts the told lines recorded. stillCurrent and the try/catch per run stay.
```

- [ ] **Step 1: Failing tests.**

```ts
// apps/server/test/ib-take-profit-notice-lock.test.ts — setup() of ib-take-profit-fixture.ts; candles with close 310_200n (Task 1's fixture param)
test('two steps started together tell one line and leave one mark')            // Promise.all([t.step(), t.step()]) sums 1; t.sent length 1; marked
test('a withdrawal queued behind a step sees its mark and keeps it')            // Promise.all([t.step(), withdrawTakeProfits(t.deps, run, [WED])]) -> 1 line, marked
test('a withdrawal ahead of a step on a day no longer reached: one withdrawn line, no mark, nothing told')
test('a told line that records nothing leaves no mark; a withdrawn one that records nothing puts the mark back') // notificationRepo.insert throws
test('while the line is being sent the mark is already claimed: a locked section run meanwhile sees it') // deps.send waits on a gate
test('withdrawTakeProfits is called from no locked section') // scan apps/server/src: its only caller file is apps/server/src/wire/ib-after-closes.ts, which has no withRunLock
```

- [ ] **Step 2:** run; expected FAIL (two lines; the mark absent during the send).
- [ ] **Step 3:** implement.
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke (1589); PASS.
- [ ] **Step 5:** the doc; checker PASS.
- [ ] **Step 6: Commit.** `git commit -m "fix: IB the take-profit marks are claimed under the run lock"`

---

### Task 5: The outside calendar in the 04:30 job, one request a day, the covered years (decisions 8 to 10; Q1, C6; #249, 133.3)

**Files:**
- Create: `apps/server/src/pipeline/cross-check.ts`, `apps/server/src/pipeline/ib-market-closed.ts`, `apps/server/test/cross-check-once.test.ts`, `apps/server/test/ib-day-market-closed.test.ts`, `apps/server/test/day-calendar-years.test.ts`
- Modify: `apps/server/src/pipeline/ib-day.ts` (`ibMorningPass`, `IbMorningResult`), `apps/server/src/pipeline/close-catchup.ts` (`anyLiveRun`), `apps/server/src/main.ts`, `packages/calendar/src/index.ts` (`isCoveredYear`), `packages/calendar/test/calendar.test.ts`, `apps/server/src/pipeline/day.ts` (`runDecemberNudge`, `morningPipeline`), `apps/server/src/pipeline/wire.ts` (the nudge's cron line), `packages/telegram/src/i18n.ts` (`ib-market-closed`, `december-nudge-missing`, `calendar-uncovered`; `december-nudge` removed), `apps/server/test/day-notices.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/morning.md` "What a pass does before it plans any run" (the check, `market-closed`, the message, no row, the owner's "Resend" way out, the day after an unadded closure); `docs/agentic_dev/strategies/ib/telegram-days.md` "Errors of the 04:30 job": `ib-market-closed`; `docs/agentic_dev/shared/jobs.md`: "The December nudge" (the year named, nothing and the covered line otherwise), "The calendar cross-check of the 07:30 morning" → "## The calendar cross-check" (one answer a day shared with the IB passes, asked again after an error; `- Code:` `crossCheckOncePerDay`), the daily `calendar-uncovered` line; `AGENTS.md` "Calendar data maintenance" (the nudge names the missing year; an unscheduled closure is a hand edit plus redeploy before 04:30; the IB job stops on the outside calendar's "closed"; a missing year is warned about each trading morning).

**Interfaces:**
- Produces:

```ts
// apps/server/src/pipeline/cross-check.ts
export type CrossCheck = DayDeps['crossCheck']
/** Keeps the newest date's answer when it has a remoteOpen; an answer without one (an error) is not kept; a throw passes through. */
export function crossCheckOncePerDay(check: CrossCheck): CrossCheck
// main.ts: crossCheck: crossCheckOncePerDay(calendarCrossCheck)

// apps/server/src/pipeline/ib-market-closed.ts
/** deps.crossCheck(today); a throw is logged ('ib morning cross-check failed:') and counts as open. true only for remoteOpen === false: then
 *  notifyDay(deps, null, t('ib-market-closed', lang, { date: today }), 'ib-market-closed') once a day (noticeOnce(deps.repos, `market-closed|${today}`)). */
export async function marketClosedToday(deps: DayDeps, today: ISODate, tell: boolean): Promise<boolean>
// ib-day.ts: IbMorningResult gains 'market-closed'; after the late filter (an idle pass stays idle) and before askForSplits:
// if ((await anyLiveRun(deps)) && (await marketClosedToday(deps, today, runs.length > 0))) return 'market-closed'   — no row, no hold, no request, no ib-unsent-final
// marketClosedToday(deps, today, tell): asks the shared check; when closed and tell is false (no IB run to serve), sends nothing but still answers true
// apps/server/src/pipeline/close-catchup.ts: export async function anyLiveRun(deps: { repos: LiveRepos }): Promise<boolean>  // (await liveTickers(deps, 'cross-check')).length > 0
// day.ts morningPipeline: the cross-check (and its warn-conflict) only when await anyLiveRun(deps); with no run at all it is skipped and the morning carries on

// packages/calendar/src/index.ts
export function isCoveredYear(year: string): boolean   // Object.hasOwn(NYSE_YEARS, year)

// day.ts
export async function runDecemberNudge(deps: DayDeps): Promise<{ failed: number; covered: string | null }>
// Y = deps.today().slice(0, 4); next = String(Number(Y) + 1); covered -> { failed: 0, covered: next }, nothing sent;
// else notifyDay(…, t('december-nudge-missing', lang, { year: next }), 'december-nudge') -> { failed, covered: null }
// wire.ts: covered !== null ? log(`december nudge: calendar covers ${covered}`) : log(sentLine('december nudge', failed))
// morningPipeline: after the weekend guard, before dayInfo: !isCoveredYear(Y) -> notifyDay(…, t('calendar-uncovered', lang, { year: Y }), 'calendar-uncovered'), then carries on
```

- The three keys' en and ko texts verbatim from the spec's Telegram table (`ib-market-closed` `{date}`, `december-nudge-missing` `{year}`, `calendar-uncovered` `{year}`). The web's `digest.december-nudge` key is not touched.

**Changed assertions** (`apps/server/test/day-notices.test.ts`; the default clock 2026-11-06 covers 2027, so the nudge would send nothing): "reminder and December nudge carry on past a failing chat" and "failed counts the chats that did not take the notice": `setup` gains `today: () => '2028-12-01'`, and `toEqual({ failed: 1 })` → `toEqual({ failed: 1, covered: null })`; "all delivered, or no reminder on a closed day: 0": `open` gains `today: () => '2028-12-01'`, `toEqual({ failed: 0 })` → `toEqual({ failed: 0, covered: null })`; "December nudge": `setup` gains `today: () => '2028-12-01'` and the text → `'December: the app\'s NYSE calendar has no 2029. Add 2029 to packages/calendar/src/nyse-data.ts and redeploy before January 1.'`.

- [ ] **Step 1: Failing tests.**

```ts
// packages/calendar/test/calendar.test.ts
test('isCoveredYear: 2024 and 2028 true, 2029 false')
// apps/server/test/cross-check-once.test.ts — a counting fake check
test('two calls for a date: one request')
test('an error answer is asked again; a new date asks again and drops the old answer')
test('error at 04:30, closed at 05:00: the 05:00 IB pass holds and tells once, the 07:30 morning answers conflict with no new request') // Review Focus 5
// apps/server/test/ib-day-market-closed.test.ts — the ib-day fixture's active run, a counting fetchLastClose
test('{ agree: false, remoteOpen: false }: market-closed, no row, no provider request, one ib-market-closed message whole with the date')
test('a second pass that day sends nothing more and writes nothing')
test('{ agree: true, error } and { agree: true, remoteOpen: true }: the pass runs as today')
test('a throwing crossCheck: the pass runs')
test('no run of any strategy: neither the 04:30 pass nor the 07:30 morning asks the cross-check') // and a late idle pass asks nothing
test('only an MR run: the 04:30 IB pass asks the check once, sends no ib-market-closed, and the 07:30 morning reuses the answer (one request; warn-conflict when closed)')
test('only a paused IB run counts as a run: the check is asked')
test('a run resent by hand then counts as served')      // after market-closed, a resend row; the next retry pass answers idle
// apps/server/test/day-calendar-years.test.ts — the day-notices setup
test('Dec 1 2027 sends nothing and answers covered 2028')
test('Dec 1 2028 names 2029')
test('a 2029 weekday morning sends calendar-uncovered and still plans; a 2028 morning sends none') // 2029-01-02: 'sent'
```

- [ ] **Step 2:** run; expected FAIL.
- [ ] **Step 3:** implement; update `day-notices.test.ts` as listed; `wc -l packages/telegram/src/i18n.ts` (≤ 290).
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke (1589); PASS.
- [ ] **Step 5:** the docs and `AGENTS.md`; `wc -c`; checker PASS.
- [ ] **Step 6: Commit.** `git commit -m "feat: the 04:30 IB job heeds the outside calendar, asked once a day; the calendar's missing years are named"`

---

### Task 6: The order day turns at an early close; "Start again" names the IB effect (decisions 11 and 4; C6, C2; #238, 201.14)

**Files:**
- Create: `apps/server/test/ib-order-day-early-close.test.ts`
- Modify: `apps/server/src/domain/ib/order-day.ts` (`sessionCloseOf` moved here, `orderDay`, `fillDay`), `apps/server/src/domain/ib/session-close.ts` (imports and re-exports `sessionCloseOf`), `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (`settings.bars.restartBody`), `apps/server/test/ib-waiting-send.test.ts`, `apps/server/test/ib-early-close.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/morning.md` "The order day and the New York clock" (the order day turns at `sessionCloseOf(today)`; the sentence "`orderDay` and `IB_SESSION_END` do not change on an early-close day…" goes; `- Code:` gains `sessionCloseOf` in `order-day.ts`; "Known limits": other hard-coded 16:00s not audited); `docs/agentic_dev/strategies/ib/README.md` "Order day" line: "before 16:00 New York" → "before the day's close" (no growth); `docs/agentic_dev/shared/candles-ui.md` "POST /api/price-bars/:ticker/restart" names the dialog's IB sentence.

**Interfaces:**
- Produces: `sessionCloseOf(day: ISODate): string` in `order-day.ts` (`dayInfo(day).earlyCloseET ?? IB_SESSION_END`); `orderDay(now)`: today on a trading day with `now.time < sessionCloseOf(now.today)`, else `nextTradingDay`; `fillDay(now)`: today from `sessionCloseOf(now.today)`, else `prevTradingDay`. `session-close.ts` keeps exporting `sessionCloseOf` (re-export), so its importers do not change.
- `settings.bars.restartBody`: the spec's en and ko sentence appended (after one space) to the existing text.

**Changed assertions** (measured): `ib-waiting-send.test.ts` "nothing at 13:00 on 2026-12-24, though orderDay() still reads today; the minute before it sends": the log payload `orderDay: EVE` → `orderDay: '2026-12-28'`; title → "nothing at 13:00 on 2026-12-24, when the order day has turned to 2026-12-28; the minute before it sends". `ib-early-close.test.ts` "a dismissal at 13:30 sends nothing, one log line, while orderDay() still reads today": `toBe(EVE)` → `toBe('2026-12-28')` and the payload `orderDay: EVE` → `'2026-12-28'`; title → "…, the order day already the next trading day"; "a record at 13:30 sends nothing, one log line, and stores no reference": the payload `orderDay: EVE` → `'2026-12-28'`.

- [ ] **Step 1: Failing tests.**

```ts
// apps/server/test/ib-order-day-early-close.test.ts — nyNow of Task 3
test('on 2026-11-27 (13:00 close) the order day is the day at 12:59 and 2026-11-30 at 13:00')
test('fillDay the reverse: 2026-11-25 at 12:59, 2026-11-27 at 13:00')
test('2026-11-25 unchanged: the day at 15:59, 2026-11-27 at 16:00')
```

- [ ] **Step 2:** run; expected FAIL.
- [ ] **Step 3:** implement; update the three tests as listed; the two catalogs.
- [ ] **Step 4:** typecheck, `bun test` (the web catalog parity test included), the DB suite, the smoke (1589); PASS.
- [ ] **Step 5:** the docs; `wc -c docs/agentic_dev/strategies/ib/README.md` ≤ 8,179; checker PASS.
- [ ] **Step 6: Commit.** `git commit -m "fix: IB the order day turns at an early close; the restart dialog names the IB effect"`

---

### Task 7: The smoke: candles in other terms and a closed morning (IBSC)

**Files:**
- Create: `scripts/e2e-ib-safe-candles.ts` (`checkIbSafeCandles`)
- Modify: `scripts/e2e.ts` (one import, one call after `checkCloses`), `scripts/e2e-ib-candles-kit.ts` only if its ticker and days are factored out (keep IBCN's behaviour byte for byte)
- Docs: `docs/agentic_dev/testing/e2e-candles.md` "## IBSC: candles in other terms and a closed morning" (the four days, what each asserts, its cleanup); `docs/agentic_dev/testing/README.md` row 16 of the operator smoke table.

**Interfaces:**
- Consumes: `makeIbKit` (`scripts/e2e-ib-kit.ts`), the candle story's fake chart endpoint (`scripts/e2e-price-bars-kit.ts`, `makeProvider`), `runPriceBars`, `runIbMorning`, `POST /api/price-bars/IBSC/restart`, Tasks 1 to 5.
- Produces: `export async function checkIbSafeCandles(ctx: E2eCtx, dayDeps: DayDeps, httpDeps: HttpDeps, repos: Repos, sent: …): Promise<void>` with the same parameter shapes as `checkCloses`.
- The story's own clock: Monday 2027-10-18 to Thursday 2027-10-21 (EDT, UTC−4; no holiday; the closes story ends 2027-10-07, so the clock goes forward). Its own ticker IBSC, an IB run created through the routes, the IB kit's fake closes and pre-market provider in the old terms all story, the candle job run for real, its `DayDeps` run lists narrowed to IBSC, its own `crossCheck`; its `price_bars` and `price_bar_tickers` rows deleted at the end (as IBCN's). `console.log` spied over the story for the `[ib-candles] dropped` lines.

Outcomes (the builder picks prices; P is Tuesday's take-profit):
1. **Mon.** The 04:30 pass sends the first orders; after Monday's close the buys are assumed at the stored close.
2. **Tue.** Stored close and high below P; a `pre` candle at 05:00 reaches P. After the 10:33 run: exactly one `ib-take-profit-assumed` line, seen at 05:00 pre-market; after the 17:00 close the Cycles tab shows the sale assumed, seen by that candle.
3. **Wed.** The chart answers every candle at 10×. The 08:03 run is held (no candle stored). `POST /api/price-bars/IBSC/restart` answers 200. The next run from 08:00 backfills `60d`: Mon to Wed stored at 10×. The run page read twice: Tuesday's take-profit `uncertain`, its sale no longer counted (shares back); `plan.early` empty although a 10× candle exceeds P; the log holds exactly one `[ib-candles] dropped IBSC 2027-10-19 (high)`, one `… 2027-10-20 (before)` and one line for 2027-10-18 (its first failing reason, which the builder pins), and no other `IBSC` drop line. The candle step after that run sends exactly one `ib-take-profit-withdrawn-day` for Tuesday and removes its mark; the gained days' step handles Wednesday's changed plan once (the builder pins which: the replacing orders or the waiting message).
4. **Thu.** `crossCheck` answers `{ agree: false, remoteOpen: false }`. The 04:30 pass answers `market-closed`: no day-log row for the run, no closes request, exactly one `ib-market-closed` message whole with `2027-10-21`; the 05:00 pass sends nothing and writes nothing.

- [ ] **Step 1:** write the story; run the smoke; every new assertion passes; the earlier ones unchanged.
- [ ] **Step 2:** `wc -l scripts/e2e.ts` ≤ 304; each new script ≤ ~300 lines.
- [ ] **Step 3:** typecheck, `bun test`, the DB suite; the smoke: `e2e OK — N assertions passed`, N > 1589 (record N).
- [ ] **Step 4:** the docs; checker PASS.
- [ ] **Step 5: Commit.** `git commit -m "test: the smoke: IB candles in other terms and a closed morning"`

---

### Task 8: The demo seed (the controller runs it)

- [ ] **Step 1:** from the repo root: `bun scripts/demo-seed.ts st_demo_g11a --at 2026-12-08T10:00:00-05:00`; expected `195 checks passed` (it stores no candles; measured in the prototype). Then `mariadb -h127.0.0.1 -P3307 -uroot -ptest -e "drop database st_demo_g11a"`. Nothing to commit unless it fails (then stop and report).

---

### Task 9: The design record, the followups and the closing list

**Files:**
- Create: `docs/superpowers/followups/2026-12-09-ib-safe-candles-followups.md`
- Modify: `docs/agentic_dev/strategies/ib/history.md` (one row: "G11a: IB on safe candles and a true calendar (201.10, 201.13, 201.14, 201.16, 202.5, 202.6, 133.3, #238, unscheduled closure)" with the spec, this plan and the followups), `docs/superpowers/followups/2026-12-01-ib-candles-in-use-followups.md` (the lines of 201.10, 201.13, 201.14, 201.16, 202.5 and 202.6 marked "changed by G11a", linking the new followups)

- [ ] **Step 1:** the followups file: the spec's "Deploy notes" verbatim; the departures (this plan's "Where the spec is wrong or silent" and "Builder's calls", and any made in the build); "Known limits" and "Left open" from the spec (plus: a dropped sim day logs a line; the other marks still lock-free); "Measured" (this plan's, the smoke's new count from Task 7, the DB count); the won't-fix list (owner's decision 3).
- [ ] **Step 2: The PR's closing list, with evidence:** run `gh issue view N --json body` one at a time for #201, #202, #133, #238 and #249; an issue closes only if every item it holds is covered by G11a or recorded resolved / won't-fix in `docs/superpowers` (name the record); otherwise list the items ticked with their task and test. Expected from the plan's reading (confirm each): **#201 stays open** (tick 201.10 Task 3 `ib-resend-stamp.test.ts`; 201.13 Task 1 `ib-day-judgement-guard.test.ts`, smoke step 3; 201.14 Task 6 dialog text; 201.16's first half Task 4; 201.11, 201.12, 201.15 won't fix (owner's decision 3); the rest stays for other groups); **#202**: tick 202.5 (Task 2) and 202.6 (Task 3), open unless every other item is recorded; **#133 closes** if 133.1, 133.2 and 133.4 are recorded built in `docs/superpowers/followups/2026-12-09-ib-closes-followups.md` (check), with 133.3 by Task 5 (`day-calendar-years.test.ts`); **#238 stays open** (tick its early-close item, Task 6); **#249 stays open** (tick "133.3 … and an unscheduled closure", Tasks 5 and 7). **#224**: the four new texts (three Telegram keys, `settings.bars.restartBody`) go to the Korean review.
- [ ] **Step 3:** checker PASS; `wc -c docs/agentic_dev/strategies/ib/history.md`.
- [ ] **Step 4: Commit.** `git commit -m "docs: G11a design record, followups and closing list"`
