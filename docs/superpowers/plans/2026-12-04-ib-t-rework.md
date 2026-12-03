# A new T for Infinite Buying, a price trigger for reverse mode, and the bundled issues Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** T becomes a running figure of the cycle's fills kept in the books walk, the normal budget becomes `cash / (N − T)`, the cash trigger and `returned` give way to an optional price trigger stored like the reverse threshold, cash and "fix shares and price" corrections are narrowed, and #205, #206, #207 and #219 are closed.

**Architecture:** The engine (`packages/strategies/src/ib/`) carries T in `IbBooks` as `K` (unused turns per cent), rounded only at sells and cash corrections; the replay reads `books.t`, the price trigger from the cycle's reverse schedule and the stay conditions. The server stores the price trigger exactly like the threshold (run value, cycle opening value, dated change rows that snapshot both values), narrows the correction routes, and makes engine-4 log rows not checkable. The web adds one checkbox component, a cash dialog without a date and the new wording; the simulator takes the box; the smoke, the seed, the route timings and the docs follow.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, React + Tailwind (web), `bun:test` with happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md` (all decisions and "Calls made in this design" are binding). Method: `docs/superpowers/specs/2026-11-28-ib-v4-method.md`. Earlier: `docs/superpowers/specs/2026-12-03-ib-reverse-threshold-design.md`, `docs/superpowers/specs/2026-12-03-ib-reverse-followups-design.md`.

## How the blast radius was measured

A throw-away prototype (a worktree under `/tmp/opencode`, removed, nothing committed) applied the engine change (K walk, budget, entry / stay / leave, price trigger, explain, version 5), `logStanding`'s engine check, and decision 5 (cash and manual rules), then ran `bun test`, the smoke and the scale test. Every rewritten assertion below was run in the prototype unless marked "(not run)". Baseline on main: `bun test` 7480 pass, typecheck clean, smoke `e2e OK — 1334 assertions passed`.

| Area | Failing tests (or assertions) the change makes | Of them deleted (subject removed) |
| --- | --- | --- |
| `packages/strategies/test` | 20 tests in 8 files (+ 3 `ibT` tests of `ib-math.test.ts` that no longer compile) | 8 (3 `ibT`, 3 cash trigger / `returned` in `ib-replay`, 1 `ib-orders`, 1 `ib-explain`) |
| `apps/server/test`, engine and switch-over | 12 tests in 9 files (+ `ib-reverse-save.test.ts`'s two helper tests, reworked API, Task 4) | 0 |
| `apps/server/test`, decision 5 (cash, manual) | 45 tests in 11 files | 4 (`http-ib-corrections-assumed.test.ts`: mid-cycle cash against assumed days) + 4 rows of one table |
| `packages/telegram/test` | 2 | 2 (cash reason; each replaced by the price reason) |
| `apps/web` | 9 tests in 5 files (not run: derived from the code) | 2 (the cash dialog's blank-date row; the tab's "Fix shares and price") |
| Smoke | 5 assertions (2 files) and the two kits' `ibT` | 0 |
| DB suites | 0 | 0 |

The spec's estimate of "about 15" decision-5 assertions was low: 45 tests post a cash correction after the first buy or a manual correction with no split. Most keep their intent by seeding the stored row through the repository (stored corrections keep working, an anti-goal) or by a still-allowed write; each is listed in Task 5.

## Where the spec cannot be built as written, and how this plan resolves it

- **The owner's rulings after the plan review (in the spec's decision 5 and call 13):** no cash adjustment funds a run that ended with no funds (the owner closes it and starts a new run; the texts say so); the cash rule does not depend on the run's status; a cash adjustment is refused with `ib-cash-after-buy` while a cycle waits to be settled. The correction route has no status check today (a closed run's correction is checked like any other) and keeps none.
- **`withChange` keeps its name but changes shape**, and `changeToWrite` is folded into it (the spec names one helper). The two tests of the old pair in `ib-reverse-save.test.ts` are rewritten to the new signature with the same values (Task 4).
- **Old wording stays for old rows**: the web's `IbExplainCode` keeps `t`, `returned`, `reverse-exit-test`; the engine's union drops them.

## Builder's calls

- T helper names: `ibBudgetCents` (math.ts), `reverseOnPriceOn`, `rawOnPriceOn`, `partsWith`, `IbReverseCarried`, `IbReverseRewrite`, `cashLanding` (new `domain/ib/cash-rule.ts`), `ReverseOnPriceField.tsx`, `ibSettingsBody.ts`, `reverseChoiceWording`, `seedIbCorrection` (test fixture), `scripts/e2e-ib-price.ts`.
- Budget sources: `budget`, `all-cash`, `quarter-cash`, `quarter-capped`; `quarter-cash` when `N − T ≤ 4` (the quarter is the smaller or equal), else `quarter-capped`.
- `IbRunRow.reverseOnPrice?` and `IbCycleRow.reverseOnPrice?` are optional (absent is false), as the threshold is; the fakes store the key only when true; the real repositories read the column. `IbReverseChangeRow.reverseOnPrice` and `NewIbReverseChange.reverseOnPrice` are required (a snapshot).
- The settings body and the create / sim bodies carry `reverseOnPrice: true` only when the box is ticked (create, sim) or differs from the stored value (modal), so no existing body assertion changes.
- The web fixtures keep `unitCents` (an engine-4-shaped plan, still valid); new tests cover `budgetCents`.
- `view.ts` (238 lines) is split before Task 5 adds to it: the cycle views move to `domain/ib/view-cycles.ts`, re-exported from `view.ts`. `repos-ib.ts` (282) moves the change-row write to `repos-ib-reverse.ts` (Task 3). `IbSettingsModal.tsx` (248) moves the body building to `ibSettingsBody.ts` (Task 6).

## Global Constraints

- "No float anywhere: T stays an exact `IbFrac` in bigint; money stays bigint myriadths and cents."
- "T never grows without bound in size: a 730-day cycle must replay in the time it does today." `ib-sim-scale.test.ts` stays under its 60 s bar (prototype: 2.3 s).
- "No test is skipped, loosened or weakened. A test whose expected value the new rule changes is rewritten to the new rule with its intent kept." Every changed assertion is listed by its task; a test is deleted only when its subject is removed, and the task names the test that takes its place. An existing assertion that fails and is not listed: stop and ask.
- "A reverse-setting change never rewrites a morning before the day it applies from; a closed cycle never changes; orders are never sent by themselves except on 'now'."
- "An existing cash or manual correction stored in the database keeps working as it does in the books (only new ones are refused)."
- Files under about 300 lines (check with `wc -l` every file you grow); `packages/*` never import `apps/*`.
- Every user-facing string in English and Korean (`apps/web/src/i18n/en.json` / `ko.json`, `packages/telegram/src/i18n-ib*.ts`), texts copied verbatim from the spec. English only elsewhere; no Chinese or Russian characters.
- One migration, `0037_ib_reverse_price.sql`, plain `drizzle-kit generate --name ib_reverse_price` output, pinned whole; `0036` and earlier are not edited.
- "The fakes (`apps/server/test/ib-fakes.ts`, `ib-fakes-reverse-repo.ts`) do what the repositories do; the shared cases (`ib-reverse-repo-cases.ts`) run against both."
- `IB_ENGINE_VERSION` 4 → 5; nothing stored is migrated for T.
- Each task ends with `export PATH=$HOME/.bun/bin:$PATH; bun run typecheck` clean and `bun test` passing; tasks that touch repositories or migrations also run `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. A task that changes a shared type fixes every caller and test in the same task.
- Commit style `feat|fix|docs|test|refactor|chore:`.

## Review Focus

1. **A cycle that waits to be settled** (an assumed sell-out not settled yet). Expected: a cash adjustment answers `ib-cash-after-buy` and `cashAdjustable` is false; after "Filled as assumed" opens the next cycle, it is accepted and dated that cycle's start. Test in Task 5.
2. **A run whose first buy is only assumed** (no booked fill, the first-buy day's close fills the main row). Expected: a cash adjustment answers `ib-cash-after-buy`, and `cashAdjustable` is false. Test in Task 5.
3. **A box ticked "from the next trading day" while a threshold change for the next day is already pending.** Expected: one row of the next day with both values; the threshold change is not lost; take-back of that row restores both run values. Tests in Task 4.
4. **A reverse morning with no stored last close.** Expected: the run stays in reverse mode (stay needs a close to leave). Test in Task 2.
5. **An engine-4 row of the latest cycle on the run page.** Expected: listed as logged, `checkable: false`, its check answers 409 `ib-log-not-checkable`. Test in Task 2.

---

### Task 1: T in the books walk

**Files:**
- Modify: `packages/strategies/src/ib/types.ts` (`IbBooks.t`, `IbCycleParams.costPpm`), `packages/strategies/src/ib/books.ts` (`State`, `start`, `apply`, `summary`), `packages/strategies/src/ib/math.ts` (`ibBudgetCents`), `packages/strategies/src/infinite-buying.ts` (export `ibBudgetCents`), `apps/server/src/domain/ib/load.ts` (`paramsOf` sets `costPpm`), `scripts/e2e-ib-kit.ts:38` (`cycle1` gains `costPpm: 0`), `scripts/e2e-ib-assumed-kit.ts:36` (`cycleA` gains `costPpm: AQ_COST_PPM`)
- Modify (type only, `costPpm: 0` added to the `IbCycleParams` literal or factory): `packages/strategies/test/{ib-books,ib-books-place,ib-books-stepper,ib-replay,ib-replay-closes,ib-replay-reverse,ib-orders,ib-orders-reverse,ib-explain,ib-explain-reverse}.test.ts`; (type only, `t: { num: 0n, den: 1n }` added to the hand-built `IbBooks` literals) `ib-explain.test.ts:10`, `ib-explain-reverse.test.ts:6`, `ib-orders.test.ts:10`, `ib-orders-reverse.test.ts:12`
- Create: `packages/strategies/test/ib-books-t.test.ts`

**Interfaces:**
- Produces:

```ts
// types.ts
export interface IbBooks { shares: number; avg: bigint; cashCents: number; feesCents: number; realizedCents: number; buys: number; sells: number; t: IbFrac }
export interface IbCycleParams { startDate: ISODate; poolCents: number; surplusCents: number; splits: IbSplits; volatilityPpm: number; costPpm: number; reverse?: IbReverseSchedule }
// math.ts
/** The normal daily budget in cents: cash × (N − T)⁻¹, rounded half up; the cash itself when N − T ≤ 1 (and when cash ≤ 0). */
export function ibBudgetCents(cashCents: number, t: IbFrac, splits: IbSplits): number
```

The replay still uses `ibT` in this task (nothing changes behaviour). `books.ts` state gains `n` (the splits), `kn`, `kd`; the algorithm the signature does not determine:

```ts
const G = 1_000_000_000n
// start: kn = N, kd = pool (pool is positive: parseIbSettings requires poolCents >= splits)
function tOf(s): IbFrac {                       // T = N − K × cash, clamped to 0..N; N when cash <= 0
  if (s.cash <= 0n) return { num: s.n, den: 1n }
  const num = s.n * s.kd - s.kn * s.cash
  if (num <= 0n) return { num: 0n, den: 1n }
  if (num >= s.n * s.kd) return { num: s.n, den: 1n }
  return { num, den: s.kd }
}
function setK(s, tB: bigint): void {            // tB: T in billionths, clamped to 0..N × G; K = (N − T) / cash
  const c = tB < 0n ? 0n : tB > s.n * G ? s.n * G : tB
  if (s.cash <= 0n) { s.kn = 0n; s.kd = 1n; return }
  s.kn = s.n * G - c; s.kd = G * s.cash
}
// buy: K unchanged (only the cash moves).
// sell: t = tOf(s) and before = s.shares BEFORE the sell; apply the sell; then
//   setK(s, before <= 0n || s.shares <= 0n ? 0n : roundDiv(t.num * G * s.shares, t.den * before))
// cash correction: t = tOf(s) before; s.cash += amount; setK(s, roundDiv(t.num * G, t.den))
// split, manual, none: K and cash unchanged.  summary(s) answers t: tOf(s).
```

- [ ] **Step 1: Failing tests** in `ib-books-t.test.ts` (cycle `{ startDate: '2026-12-07', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0 }`, prices in myriadths; every value below was run):

```ts
test('buy-only: T is N × spent / pool exactly and the budget is pool / N, with no fee', ...)
// buy 99 @ 100_000n (12-07): formatT(t) '9.900'; t.num * 200_000n === 20n * 99_000n * t.den; cashCents 101_000; ibBudgetCents(101_000, t, 20) === 10_000
test('buy-only with a fee: the fee counts as cash used and the budget stays pool / N', ...)
// buy 9 @ 1_100_000n fee 7: formatT '9.901'; t.num * 200_000n === 20n * 99_007n * t.den; ibBudgetCents(100_993, t, 20) === 10_000
test('a sell keeps the share of T the remaining shares hold', ...)        // buy 99 @ 100_000n, sell 33 @ 100_000n (12-08): '6.600'; budget 10_000
test('a sell at a loss costs turns: the budget shrinks', ...)
// buy 100 @ 100_000n, sell 50 @ 80_000n: '5.000', cash 140_000, budget 9_333; then buy 10 @ 80_000n (12-09): '5.857', cash 132_000
test('a buy that takes all the cash puts T at N', ...)                    // buy 200 @ 100_000n: t toEqual { num: 20n, den: 1n }, cash 0
test('selling every share puts T at 0', ...)                              // buy 100 @ 100_000n, sell 100 @ 120_000n: t toEqual { num: 0n, den: 1n }, cash 220_000
test('a cash correction keeps T and moves the budget', ...)               // buy 99, cash +10_000 dated 12-08: '9.900', cash 111_000, budget 10_990
test('a split and a manual correction keep T', ...)                       // buy 99; split 2/1 on 12-08 -> '9.900'; manual 50 @ 90_000n on 12-08 -> '9.900'
test('a day\'s fills apply by place: a sell before the close comes first', ...)
// buy 100 @ 100_000n (12-07); 12-08: buy 10 @ 100_000n id 2 (close) and sell 50 @ 120_000n id 3 place 'before-close' -> '5.938'
// the same sell with no place (at the close, after the buy by id) -> '6.000'
test('ibBooksStepper answers the T of ibBooks on every morning', ...)     // the loss story above, mornings 12-07..12-10: stepper(d).t toEqual ibBooks(..., d).t
test('730 trading days of fills: T\'s denominator is at most 10⁹ × the largest cash the walk held', ...)
// from 2024-01-02, 730 trading days by nextTradingDay: buy 1 @ 100_000n every day, sell 1 @ 101_000n every fifth day (pool 100_000_000, N 40);
// track max(pool, cash after each sell) from the ibBooks of each morning; final t.den <= 1_000_000_000n * BigInt(max)
test('ibBudgetCents: cash when N − T <= 1, rounded half up otherwise', ...)
// ibBudgetCents(6_000, { num: 39n, den: 2n }, 20) === 6_000; ibBudgetCents(140_000, { num: 5n, den: 1n }, 20) === 9_333; ibBudgetCents(0, { num: 20n, den: 1n }, 20) === 0
```

- [ ] **Step 2:** `bun test packages/strategies/test/ib-books-t.test.ts`; expected FAIL (no `t`, no `ibBudgetCents`).
- [ ] **Step 3: Implement** as above. No existing assertion changes in this task.
- [ ] **Step 4:** `bun test packages/strategies apps/server/test/ib-sim-scale.test.ts`; expected PASS.
- [ ] **Step 5: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: IB T as a running figure of the cycle's fills in the books walk"`.

---

### Task 2: Reverse mode, the budget, the explanation and the switch-over to engine 5

**Files:**
- Modify: `packages/strategies/src/ib/{types,replay,reverse,orders,explain,math}.ts`, `packages/strategies/src/infinite-buying.ts`
- Modify: `apps/server/src/domain/ib/view.ts` (`IbPlanView`, `planView`), `apps/server/src/domain/ib/day-log.ts` (`logStanding`, `ordersViewOf` types), `apps/server/src/domain/ib/reverse-change.ts` (`reverseScheduleOf` fills `openOnPrice: false` and each change `onPrice: false` until Task 3), `apps/server/src/domain/ib/log-check.ts` (`scheduleFixedOn(..., false)`)
- Modify: `packages/telegram/src/ib.ts` (`IbOrdersView.reverseReason`, `modeLine`), `packages/telegram/src/i18n-ib.ts` (`ib-why-cash` removed, `ib-why-price` added)
- Modify: `scripts/e2e-ib-kit.ts`, `scripts/e2e-ib-assumed-kit.ts` (`ibT` gone: `const tt = b.t`)
- Test: the files listed under "Changed assertions"; new tests in `packages/strategies/test/ib-replay-price.test.ts`, `apps/server/test/http-ib-log-engine.test.ts`

**Interfaces:**
- Consumes: Task 1's `IbBooks.t`, `ibBudgetCents`, `IbCycleParams.costPpm`.
- Produces:

```ts
// types.ts
export const IB_ENGINE_VERSION = 5
export interface IbSettings { /* … */ reverseAboveTenths?: number | null; /** Absent: off. */ reverseOnPrice?: boolean }
export interface IbMorning { /* … */ reverseReason: 't' | 'price' | null; reverseAboveTenths?: number; /** The price trigger that applied to the morning. */ reverseOnPrice: boolean; /* returned deleted */ }
// reverse.ts
export interface IbReverseChange { from: ISODate; tenths: number | null; onPrice: boolean }
export interface IbReverseSchedule { openTenths: number | null; openOnPrice: boolean; changes: readonly IbReverseChange[] }
/** The last change on or before the morning, else openOnPrice; false with no schedule. */
export function reverseOnPriceOn(cycle: Pick<IbCycleParams, 'reverse'>, morning: ISODate): boolean
export function scheduleFixedOn(s: IbReverseSchedule | undefined, morning: ISODate, tenths: number, onPrice: boolean): IbReverseSchedule
// explain.ts
export type IbExplainCode = 'mode' | 'reverse-entered' | 'reverse-stay-test' | 't-running' | 'half' | 'cash' | 'buy-amount' | 'star' | 'star-reverse' | 'ref'
  | 'row-main' | 'row-average' | 'ladder' | 'big-number' | 'quarter' | 'take-profit' | 'reverse-sell' | 'warning' | 'assumed-day' | 'assumed-fill' | 'assumed-uncertain'
// IbTrace.budget.source and orders.ts Budget.source: 'budget' | 'all-cash' | 'quarter-cash' | 'quarter-capped'
// math.ts: ibT deleted (and its export)
// server view.ts IbPlanView: reverseReason: 't' | 'price' | null; returned deleted; unitCents deleted;
//   budgetCents: number  (ibBudgetCents(m.books.cashCents, m.t, cycle.splits)); reverseOnPrice: boolean (m.reverseOnPrice)
// day-log.ts
export function logStanding(r: Pick<IbDayLogRow, 'tradeDate' | 'engineVersion'>, ctx: IbLogContext): Pick<IbLogDto, 'checkable' | 'laterSplits'>
//   checkable: !ctx.runClosed && cycle?.ended === false && r.engineVersion === IB_ENGINE_VERSION
// telegram ib.ts: IbOrdersView.reverseReason: 't' | 'price' | null
```

Rules (spec "Reverse mode"), in `ibReplay`, with `line = reverseExitAbove(books.avg, cycle.volatilityPpm).num` and `t = books.t`:
- Entry (normal mode, shares held): `byT = cmpTenths(t, above) > 0`; `byPrice = onPrice && lastClose !== null && lastClose * 1_000_000n < line`; reason `'t'` when `byT` (also when both), else `'price'`.
- Stay (reverse mode): `below = lastClose === null || lastClose * 1_000_000n < line`; `short = lastClose !== null && lastClose * (1_000_000n + BigInt(cycle.costPpm)) > BigInt(books.cashCents) * 100n * 1_000_000n`; `overT = cmpTenths(t, above) > 0`. Leaves when none holds. No `returned`.
- `out()` carries `reverseOnPrice: reverseOnPriceOn(cycle, d)`.
- `orders.ts` `budget(m, cycle, costPpm, reverse)`: with `left = N × t.den − t.num`: normal `left <= t.den` → `all-cash` (top cash, den 1), else `budget` (top `cash × t.den`, den `left`); reverse `left <= 4 × t.den` → `quarter-cash` (top cash, den 4), else `quarter-capped` (the normal pair). `bnNum = top × 100 × 10⁶`, `bnDen = den × (10⁶ + costPpm)` as today.
- `explain.ts`: `t-running` `{ t, n: cycle.splits }` (only while shares are held, where `t` was); `reverse-stay-test` `{ lastClose, line, oneShare, t, tMax }` (`oneShare = formatUsd(roundDiv(lastClose × (10⁶ + costPpm), 10⁶))`, '' with no close) in place of `reverse-exit-test`; no `returned`; `cash` `{ cash, surplus }`; `reverse-entered` reason `price` never names `above`.
- Telegram `ib-why-price`: en ", because the last close fell below average × (1 − accepted volatility range)", ko ", 직전 종가가 평단가 × (1 − 허용 변동폭) 아래로 내려갔기 때문". `modeLine` words `price` with it and never the threshold.

**Changed assertions** (old → new; intent kept). Prototype-run unless marked.

`packages/strategies/test/ib-replay.test.ts` (a `cycleP = { ...cycle, reverse: { openTenths: null, openOnPrice: true, changes: [] } }` is added):
- `'entry by cash'` — deleted (cash trigger). Replaced by `'entry by price, only with the box on'` in `ib-replay-price.test.ts`.
- `'a cash correction moves the trigger'` — deleted (cash trigger). Replaced by `'stay-condition 2 alone keeps reverse mode; a cash correction ends it'` (new file).
- `'exit needs both the price test and T'` → renamed `'exit needs every stay condition false'`: fills `[buy(190, 100_000n, '2026-12-07')]` (T exactly 19.000) on `cycleP` with `exitCloses`: `'2026-12-09'` → `{ kind: 'reverse', reverseDay: 2 }`; `'2026-12-10'` → `{ kind: 'second-half', reverseDay: 0, mode: 'normal', reverseReason: null, reverseEnteredOn: null }` (was the same with `returned: true` on `byCash()`); `run(byT(), '2026-12-10', o)` → `{ kind: 'reverse', reverseDay: 3 }` unchanged.
- `'after a return the cash test is off; a T breach re-enters'` — deleted (`returned`). Replaced by `'the price trigger works every morning: after leaving, a close below the line enters again'` (new file).
- `'over a split, modes and closes equal the same cycle on never-adjusted closes'`: `toMatchObject({ kind: 'second-half', returned: true, lastClose: 53_000n, prevCloses: [...] })` → `({ kind: 'reverse', reverseDay: 3, lastClose: 53_000n, prevCloses: [50_000n, 52_000n, 53_000n] })` (byCash with its fee is T 19.050 now); the two equality lines unchanged.

`packages/strategies/test/ib-replay-reverse.test.ts`: `'the exit test uses the morning\'s value…'` line 45 `({ kind: 'second-half', returned: true })` → `({ kind: 'second-half', reverseDay: 0 })`. Schedule literals gain `openOnPrice: false` and `onPrice: false` (type).

`packages/strategies/test/ib-reverse.test.ts` `'scheduleFixedOn keeps earlier changes…'`: every call gains the 4th argument `false`; `s` and the three expected schedules gain `openOnPrice: false` and `onPrice: false` on each change; days and tenths unchanged. Other literals of that file gain the same keys (type).

`packages/strategies/test/ib-orders.test.ts` (hand-built mornings now consistent with `B = cash / (N − T)`; the author's figures unchanged): `soxl()` books `cashCents: 513_120` → `950_000` (fixes `'first half: the author\'s SOXL table'`, `'big number: the same day at a 55.00 reference price'`, `'fee sizing: 1% fee on the first-half case'`); `'second half: … T 32.81 of 40'` `cashCents: 500_000` → `408_752`; `'big number merges every row above it'` `cashCents: 500_000` → `1_275_300`; `morning()`'s `returned: false` → `reverseOnPrice: false`. `'cash below the unit after a return: the buy amount is the cash'` — deleted (`returned`); replaced by `'N − T of 1 or less: the buy amount is all the cash'`: second-half, T `{ num: 39n, den: 2n }`, books `(10, 100_000n, 6_000)`, pool 200_000, N 20, `costPpm: 10_000` → `buyAmountCents` 6_000, buys > 0, buy-amount source `'all-cash'`.

`packages/strategies/test/ib-orders-reverse.test.ts`: `reverse()`'s `t: { num: 3281n, den: 100n }` → `{ num: 3950n, den: 100n }` (T above N − 4: the quarter binds; every expected order unchanged); `returned: false` → `reverseOnPrice: false`. New `'day 2 with T 32.81 of 40: the quarter is capped at cash ÷ (N − T)'`: T 3281/100, cash 217_788 → buys `[['reverse-buy', 486_100n, 6], ['ladder', 432_700n, 1], ['ladder', 378_600n, 1], ['ladder', 336_500n, 1], ['ladder', 302_900n, 1]]`, sell unchanged, `buyAmountCents` 30_290, buy-amount `{ source: 'quarter-capped', amount: '302.90', feePpm: 0, net: '302.90' }`.

`packages/strategies/test/ib-explain.test.ts` (`morning()` gets `reverseOnPrice: false` for `returned`; `firstHalf()` books cash `513_120` → `950_000`):
- `'first half: the codes in order and the values'`: codes `'t'` → `'t-running'`; `step 't'` `{ shares: 8, avg: '60.86', unit: '500.00', t: '1.000' }` → `step 't-running'` `{ t: '1.000', n: 20 }`; `cash` `{ cash: '5131.20', unit: '500.00', surplus: '0.00' }` → `{ cash: '9500.00', surplus: '0.00' }`; `buy-amount` source `'unit'` → `'budget'` (amount, net unchanged).
- `'big number: a step with the merged row'`: books cash `500_000` → `1_275_300`; params unchanged.
- `'a return from reverse mode is explained…'` — deleted (`returned`); replaced by `'all the cash is the buy amount when N − T is 1 or less'`: codes start `['mode', 't-running', 'half']`; buy-amount `{ source: 'all-cash', amount: '60.00', feePpm: 10_000, net: '59.41' }` (books `(10, 100_000n, 6_000)`, T 39/2, N 20).
- `'reverse day 2: entry, exit test, …'` → `'reverse day 2: entry, stay test, …'`: T `3281/100` → `3950/100`; wanted `'reverse-exit-test'` → `'reverse-stay-test'`; its params → `{ lastClose: '48.62', line: '48.00', oneShare: '48.62', t: '39.500', tMax: 39 }`; the rest unchanged.
- `'a market-on-close sell has no price'`: `reverseReason: 'cash'` → `'price'` (type only).

`packages/strategies/test/ib-explain-reverse.test.ts`: the `step()` code `'reverse-exit-test'` → `'reverse-stay-test'` (four `tMax` assertions unchanged); the last line `reverseReason: 'cash'` → `'price'` and its expected `reason: 'cash'` → `'price'` (a price entry never names `above`).

`packages/strategies/test/ib-assume.test.ts`: `'the engine version is 4 …'` → `'the engine version is 5 …'`, `toBe(4)` → `toBe(5)`.

`packages/strategies/test/ib-math.test.ts`: `'T from the holding (D8)…'`, `'T is capped at N'`, `'T is 0 with nothing held'` — deleted (`ibT`); replaced by Task 1's `'buy-only: T is N × spent / pool…'`, `'a buy that takes all the cash puts T at N'`, `'selling every share puts T at 0'`.

`apps/server/test/ib-view.test.ts` `'the run\'s books include the assumed fill'`: plan `t: '0.945'` → `'0.946'` (the fee now counts).
`apps/server/test/http-ib-runs.test.ts` `'a new run on a trading morning'`: plan `returned: false` removed, `unitCents: 5_000` → `budgetCents: 5_000`; adds `reverseOnPrice: false`.
`apps/server/test/ib-sim-parity.test.ts` (both `compounding` cases): `sim.days.some((d) => JSON.parse(d.stateJson).returned === true)` → `sim.days.some((d, i) => i > 0 && sim.days[i - 1]!.kind === 'reverse' && d.kind !== 'reverse' && d.cycleSeq === sim.days[i - 1]!.cycleSeq)` (the story still leaves reverse mode: 2027-03-01 in both).
`apps/server/test/http-ib-sims.test.ts` `'a ready ticker: 200 …'` and `apps/server/test/http-ib-sims-read.test.ts` `'a sim carries its figures …'`: `engineVersion: 4` → `5`.
`apps/server/test/ib-cycle-day-detail.test.ts` (line 11 `ROW`, test `'the rows of the date, ascending, … checkable as logDto says'`), `apps/server/test/http-ib-log.test.ts` (the `addLog` helper, test `'the day route lists a day\'s rows …'`), `apps/server/test/http-ib-log-assumed.test.ts` (`'a row logged without the assumed days …'`, line 105): rows written by hand with `engineVersion: 1 | 2 | 4` → `IB_ENGINE_VERSION`, and `http-ib-log.test.ts:76` expected `engineVersion: 1` → `IB_ENGINE_VERSION` (they test rows of this engine; the old-engine case is the new file).
`apps/server/test/ib-reverse-load.test.ts`: the three `reverseScheduleOf` / `bookedSliceOf(...).cycle.reverse` expectations (lines 61, 64, 109, 110, 124, 128, 130) gain `openOnPrice: false` and `onPrice: false` per change.
`apps/server/test/ib-reverse-view.test.ts` lines 55–59: schedule literals gain the two keys (type).
`apps/server/test/ib-settings-check.test.ts` lines 97 and the test name at 70: comments that say "tips the cash trigger" become "tips T above the threshold through the fee of the assumed buy"; no assertion changes (they pass as they are).
`packages/telegram/test/ib.test.ts` `'a reverse day entered on cash says so'` — deleted (cash reason); replaced by `'a reverse day entered on price says so'`: `text({ ...REVERSE, reverseReason: 'price' })` contains `'the last close fell below average × (1 − accepted volatility range)'`. `packages/telegram/test/ib-reverse.test.ts` `'a cash entry never names the threshold'` — deleted; replaced by `'a price entry never names the threshold'`: `reverseReason: 'price', reverseAbove: '17.4'` contains `'last close fell below'` and not `'17.4'`.

- [ ] **Step 1: New failing tests.** `packages/strategies/test/ib-replay-price.test.ts` (cycle pool 200_000, N 20, vol 150_000, cost 0; line = avg × 0.85; `onP = { openTenths: null, openOnPrice: true, changes: [] }`):

```ts
test('entry by price, only with the box on', ...)
// buy 100 @ 100_000n 12-07, close 12-07 84_000n: with onP 12-08 { kind: 'reverse', reverseDay: 1, reverseReason: 'price', reverseEnteredOn: '2026-12-08', reverseOnPrice: true }; no schedule -> 'second-half', reverseOnPrice false
test('a close exactly on the line does not enter', ...)                  // close 85_000n -> 'second-half'
test('both triggers on one morning: the reason is t', ...)              // buy 191 @ 100_000n, close 84_000n, onP -> reverseReason 't'
test('stay-condition 1 alone keeps reverse mode', ...)                   // closes 84_000n, 84_000n -> 12-09 reverse day 2
test('stay-condition 2 alone keeps reverse mode; a cash correction ends it', ...)
// buy 199 @ 100_000n (cash 1_000), schedule { openTenths: 199, openOnPrice: true, changes: [] }, closes 12-07 84_000n, 12-08 100_500n:
// 12-09 reverse day 2; with a cash correction +1_000 dated 12-09: 12-09 'second-half', reverseDay 0
test('stay-condition 3 alone keeps reverse mode', ...)                   // byT() with exitCloses (above the line): 12-10 reverse day 3
test('leaves when none holds', ...)                                      // buy 100, closes 84_000n, 90_000n: 12-09 second-half, reverseReason null
test('with no last close the run stays', ...)                            // buy 100, close 12-07 84_000n only: 12-09 reverse day 2, warnings contain 'missing-close'   // Review Focus 4
test('the price trigger works every morning: after leaving, a close below the line enters again', ...)
// closes 84_000n, 90_000n, 84_000n: 12-10 second-half; 12-11 reverse day 1, reason 'price'
test('a change of the box from a day applies from that morning only', ...)
// schedule { openTenths: null, openOnPrice: false, changes: [{ from: '2026-12-09', tenths: null, onPrice: true }] }, closes 84_000n, 84_000n: 12-08 'second-half' (reverseOnPrice false), 12-09 reverse reason 'price'
test('the fee rate is read by stay-condition 2: a fee change re-judges an earlier morning', ...)
// buy 199 @ 100_000n (cash 1_000), schedule openTenths 199 openOnPrice true, closes 84_000n, 100_000n:
// cycle costPpm 0 -> 12-09 'second-half'; costPpm 10_000 -> 12-09 'reverse' day 2   (the known limit, decision 1)
test('reverseOnPriceOn: no schedule false; openOnPrice before the first change; the last change on or before the morning', ...)
```

`apps/server/test/http-ib-log-engine.test.ts` (on `ibSetup` / `newIbRun`; Review Focus 5):

```ts
test('an engine-4 row of the latest cycle is listed as logged with checkable false, and its check answers 409 ib-log-not-checkable', ...)
test('a row of this engine version in the same cycle is checkable', ...)
```

- [ ] **Step 2:** `bun test packages/strategies apps/server/test/http-ib-log-engine.test.ts packages/telegram`; expected FAIL.
- [ ] **Step 3: Implement** the engine, the server readers, Telegram and the kits' compile fix (`ibT` → `b.t`). The smoke fails on day 6 of `e2e-ib.ts` from this task until Task 10 rewrites its assertions (measured: 5 assertions); the suite and the type check do not run it.
- [ ] **Step 4:** Apply the changed assertions above; `bun test`; expected PASS with exactly the listed changes. `bun test apps/server/test/ib-sim-scale.test.ts` under 60 s.
- [ ] **Step 5: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: IB reverse mode by T or the price trigger, the budget cash ÷ (N − T), engine 5"`.

---

### Task 3: Storage of the price trigger

**Files:**
- Modify: `apps/server/src/db/schema-ib.ts` (`reverseOnPrice: boolean('reverse_on_price').notNull().default(false)` on `ibRuns`, `ibCycles`, `ibReverseChanges`, after each `reverseAboveTenths`), `apps/server/src/db/repos-ib.ts` (select, create, cycle open; the change-row write moves out), `apps/server/src/db/repos-ib-reverse.ts` (`rewriteReverseChanges`), `apps/server/src/domain/ib/repo-types.ts`, `apps/server/src/domain/ib/runs.ts` (`parseIbSettings`), `apps/server/src/domain/ib/view.ts` (`runView`), `apps/server/src/domain/ib/cycles.ts` (`nextCycle`), `apps/server/src/domain/ib/reverse-change.ts` (`reverseScheduleOf` reads the columns), `apps/server/src/sim/ib-sim-parts.ts` (`firstCycleRow`), `apps/server/test/ib-fakes.ts`, `apps/server/test/ib-fakes-reverse-repo.ts`, `apps/server/test/ib-reverse-repo-cases.ts`
- Create: `apps/server/db/migrations/0037_ib_reverse_price.sql` (+ `meta/`) by `bun run --cwd apps/server db:generate --name ib_reverse_price`, `apps/server/test/migration-sql-ib-reverse-price.test.ts`
- Test: `apps/server/test/ib-reverse-load.test.ts`, `apps/server/test/http-ib-runs.test.ts` (cases)

**Interfaces:**
- Produces:

```ts
// repo-types.ts
export interface IbRunRow { /* … */ reverseAboveTenths?: number | null; /** Absent: false. */ reverseOnPrice?: boolean }
export interface IbCycleRow { /* … */ reverseAboveTenths?: number | null; /** What the cycle opened with; absent: false. */ reverseOnPrice?: boolean }
export interface IbReverseChangeRow { id: number; runId: number; cycleId: number; effectiveOn: ISODate; reverseAboveTenths: number | null; reverseOnPrice: boolean; createdAt: string }
export type NewIbReverseChange = Pick<IbReverseChangeRow, 'runId' | 'cycleId' | 'effectiveOn' | 'reverseAboveTenths' | 'reverseOnPrice'>
/** The cycle's rows dated on or after `from` are replaced by `rows` (each dated on or after `from`). */
export interface IbReverseRewrite { runId: number; cycleId: number; from: ISODate; rows: NewIbReverseChange[] }
// IbRunRepo.updateSettings(id: number, s: IbSettings, costPpm: number, rewrite?: IbReverseRewrite): Promise<void>
//   ib_runs.reverse_on_price written only when s.reverseOnPrice !== undefined (as the threshold); the rewrite in the same transaction.
// repos-ib-reverse.ts
export async function rewriteReverseChanges(tx: Tx, runId: number, rewrite: IbReverseRewrite): Promise<void>   // throws as today for a foreign run or cycle
// runs.ts parseIbSettings: reverseOnPrice boolean when present (else IbBadInput('reverseOnPrice')), carried only when present (body or defaults)
// view.ts runView settings: ...(r.reverseOnPrice ? { reverseOnPrice: true } : {})
// cycles.ts nextCycle: ...(run.reverseOnPrice ? { reverseOnPrice: true } : {})
// reverse-change.ts reverseScheduleOf: openOnPrice = cycle.reverseOnPrice ?? false; each change onPrice = row.reverseOnPrice;
//   undefined when openTenths is null, openOnPrice false and the cycle has no row (a default cycle's params unchanged)
// ib-sim-parts.ts firstCycleRow: ...(settings.reverseOnPrice ? { reverseOnPrice: true } : {}); simRunRow spreads the settings, so nextCycle copies it
```

The fakes store `reverseOnPrice` on a run or cycle only when true (create, open, `updateSettings`: `true` sets, `false` deletes the key); the fake's `updateSettings` takes the rewrite and applies it with the same rule as `rewriteReverseChanges` (its `applyChange` becomes `applyRewrite`). This task's calls of `updateIbSettings` still build a one-row rewrite from `changeToWrite` (Task 4 replaces it): `{ runId, cycleId, from: change.effectiveOn, rows: [{ ...change, reverseOnPrice: false }] }`.

Migration (generated; pin exactly these three statements and the journal entry, as `migration-sql-ib-reverse.test.ts` pins 0036):

```sql
ALTER TABLE `ib_cycles` ADD `reverse_on_price` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `ib_reverse_changes` ADD `reverse_on_price` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `ib_runs` ADD `reverse_on_price` boolean DEFAULT false NOT NULL;
```

**Changed assertions (shape only):** every hand-built `IbReverseChangeRow` or `NewIbReverseChange` literal and every expected change row compared whole gains `reverseOnPrice: false`, nothing else (in `ib-reverse-load.test.ts`, `ib-reverse-save.test.ts`, `ib-reverse-view.test.ts`, `ib-reverse-carry.test.ts`, `ib-reverse-take-back.test.ts`, `ib-reverse-repo-cases.ts`, `ib-log-check-reverse.test.ts` and any other file the type check names). The repo cases' `updateSettings(id, s, cost, change)` calls become `updateSettings(id, s, cost, { runId, cycleId, from: change.effectiveOn, rows: [change] })` with the same expected rows (`rewriteReverseChanges` deletes the rows on or after `from`, as `updateSettings` did).

- [ ] **Step 1: Failing tests.**

```ts
// migration-sql-ib-reverse-price.test.ts
test('0037 adds reverse_on_price to ib_runs, ib_cycles and ib_reverse_changes, and nothing else', ...)   // the three statements above, no DROP|RENAME|UPDATE|DELETE, journal tag '0037_ib_reverse_price'
// ib-reverse-repo-cases.ts (fake and database)
test('create stores reverseOnPrice on the run and on cycle 1; absent stores false', ...)
test('a rewrite replaces the cycle\'s rows from its day with the given rows, both values stored', ...)
// rows (d1, 174, false), (d3, 180, false); rewrite from d2 with [(d2, 174, true), (d3, 180, true)] -> [(d1,174,false),(d2,174,true),(d3,180,true)]
test('updateSettings with reverseOnPrice undefined leaves the run\'s value; true and false write it', ...)
test('ibCycleRepo.open stores reverseOnPrice', ...)
test('deleting a cycle moves its rows with both values', ...)            // carry-over keeps reverse_on_price
// ib-reverse-load.test.ts
test('a cycle opened with the box has a schedule; nextCycle copies the run\'s box', ...)   // openOnPrice true; a default cycle still has no reverse key
// http-ib-runs.test.ts
test('POST /api/ib/runs with reverseOnPrice true stores it; GET shows settings.reverseOnPrice true; a non-boolean answers 400 invalid reverseOnPrice', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/migration-sql-ib-reverse-price.test.ts apps/server/test/ib-fakes-reverse.test.ts apps/server/test/ib-reverse-load.test.ts apps/server/test/http-ib-runs.test.ts`; expected FAIL.
- [ ] **Step 3: Implement**, generating the migration with drizzle-kit (no hand edit). `wc -l apps/server/src/db/repos-ib.ts` must not grow.
- [ ] **Step 4:** `bun test` and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-ib-reverse.test.ts apps/server/test/db-ib.test.ts apps/server/test/migration-sql*.test.ts`; expected PASS.
- [ ] **Step 5: Commit.** `bun run typecheck && bun test` and the DB suite; `git commit -m "feat: store the IB price trigger on runs, cycles and change rows (migration 0037)"`.

---

### Task 4: Snapshot rows, save, check, take-back, view, log check; the server minors of #219

**Files:**
- Modify: `apps/server/src/domain/ib/reverse-change.ts` (`withChange`, `partsWith`, `rawOnPriceOn`; `changeToWrite` removed), `apps/server/src/domain/ib/runs.ts` (`updateIbSettings`), `apps/server/src/domain/ib/settings-check.ts`, `apps/server/src/domain/ib/reverse-take-back.ts`, `apps/server/src/domain/ib/reverse-view.ts`, `apps/server/src/domain/ib/repo-types.ts` (`takeBack`), `apps/server/src/db/repos-ib-reverse.ts`, `apps/server/test/ib-fakes-reverse-repo.ts`, `apps/server/src/domain/ib/log-check.ts`, `apps/server/src/http/routes/ib-settings.ts` (`let saved: IbSettingsSaved | null`)
- Test: `apps/server/test/ib-reverse-save.test.ts`, `ib-settings-check.test.ts`, `ib-reverse-take-back.test.ts`, `ib-reverse-view.test.ts`, `ib-log-check-reverse.test.ts`, `ib-reverse-carry.test.ts`, `ib-reverse-repo-cases.ts`, `http-ib-settings-reverse.test.ts` (cases)

**Interfaces:**
- Consumes: Task 3's rows, `IbReverseRewrite`, `rewriteReverseChanges`.
- Produces:

```ts
// reverse-change.ts
/** The keys a save carries; a present key is carried (tenths null: N − 1). */
export interface IbReverseCarried { tenths?: number | null; onPrice?: boolean }
/** The cycle's rows dated on or after `day` after the save, or null when nothing changes. */
export function withChange(parts: IbParts, cycle: IbCycleRow, day: ISODate, carried: IbReverseCarried): NewIbReverseChange[] | null
/** The parts with the cycle's rows dated on or after `from` replaced by `rows` (id 0, createdAt ''). */
export function partsWith(parts: IbParts, rewrite: IbReverseRewrite): IbParts
/** The raw box on `day`: the last change on or before it, else openOnPrice; false with no schedule. */
export function rawOnPriceOn(schedule: IbReverseSchedule | undefined, day: ISODate): boolean
// repo-types.ts
takeBack(runId: number, cycleId: number, effectiveOn: ISODate, runTenths: number | null, runOnPrice: boolean): Promise<boolean>
// reverse-view.ts
export interface IbReverseView { aboveTenths: number; isDefault: boolean; onPrice: boolean; pending: { from: ISODate; aboveTenths: number; isDefault: boolean; onPrice: boolean } | null }
const resolveTenths = (raw: number | null, splits: number): number => raw ?? (splits - 1) * 10   // the one place (#219)
```

`withChange` (the algorithm the signature leaves open; `resolve` is `resolveTenths` with the cycle's splits; two rows are *equal* when their resolved tenths and their box are equal):
1. `applies` = the raw values on `day` in the cycle's schedule (`rawReverseOn`, `rawOnPriceOn`, rows of `day` included); `own` = the cycle's rows, ascending day.
2. `head` = `{ runId, cycleId, effectiveOn: day, reverseAboveTenths: 'tenths' in carried ? carried.tenths : applies.tenths, reverseOnPrice: carried.onPrice ?? applies.onPrice }`.
3. Null when `head` equals `applies` and no row of `own` is dated after `day`.
4. Else `[head, ...later]`: each row of `own` dated after `day`, its carried keys overwritten, dropped when equal to the row kept before it (`head` for the first).

`updateIbSettings`: `carried` from the keys `s` holds (`reverseAboveTenths !== undefined`, `reverseOnPrice !== undefined`); the threshold check as today; when anything is carried and the cycle has not ended with no funds, `rows = withChange(parts, cycle, day, carried)` and `rewrite = rows === null ? undefined : { runId, cycleId: cycle.id, from: day, rows }`; the run's stored values: with a rewrite, the raw values of `rows.at(-1)`; without one, the carried values (the other key undefined, so not written). `checkIbSettings` replays `partsWith(parts, rewrite)` for `day = target` and for `nextTradingDay(target)` (deferrable) with the run `{ ...parts.run, ...s, costPpm }`, as today. Take-back: under the lock, `readLocked` first and the closed check reads `read.parts.run` (one read, #219), then as today; `takeBack(run.id, cycle.id, date, rawReverseOn(sched, target), rawOnPriceOn(sched, target))` with `sched = reverseScheduleOf(cycle, own without the row)`; the repository and the fake write both run values. `reverseView`: `onPrice` from `rawOnPriceOn` (ended: `run.reverseOnPrice ?? false`), `pending.onPrice` from the row. `checkLog`: when the recorded threshold fits, `scheduleFixedOn(slice.cycle.reverse, row.tradeDate, recorded, logged?.reverseOnPrice === true)`.

**Changed assertions:**
- `ib-reverse-save.test.ts` `'changeToWrite is null for the applying value…'` → `'withChange answers the rows from its day, or null; partsWith replaces them'` (same values): `changeToWrite(parts, cycle, D, x)` → `withChange(parts, cycle, D, { tenths: x })`, each expected row `r` → `[{ ...r, reverseOnPrice: false }]`, the null case stays `toBeNull()`; `withChange(parts, row)` → `partsWith(parts, { runId, cycleId, from: row.effectiveOn, rows: [row] })` with the same mapped expectations. `'withChange keeps another cycle\'s rows…'` → `partsWith` with the same rows and expectation.
- `ib-reverse-carry.test.ts` `'landing: a write that reopens…'` (#219): the change rows dated `'2027-01-10'` and `'2027-02-20'` → `'2026-12-07'` and `'2026-12-08'` (inside cycle 1, which starts 2026-12-01) with the expected `[[c1, '2026-12-07', 110, 2], [c1, '2026-12-08', 105, 3]]`.
- `ib-reverse-take-back.test.ts`, `ib-reverse-view.test.ts`, `http-ib-reverse-take-back.test.ts`: expected `reverse` views gain `onPrice: false` and `pending.onPrice: false` where compared whole; the fake's `takeBack` calls in repo cases gain the fifth argument `false`.
- No other assertion of `ib-reverse-save`, `ib-settings-check`, `ib-reverse-*`, `http-ib-settings-reverse` changes: a threshold-only save behaves as today (Step 4 confirms).

- [ ] **Step 1: Failing tests.**

```ts
// ib-reverse-save.test.ts (setup() as today: closes of 12-07 and 12-08 stored; AM = 12-08 05:00)
test('a box-only save writes the order day\'s row with the threshold that applies', ...)        // base({ reverseOnPrice: true }) -> rows [(12-08, null, true)], run reverseOnPrice true
test('a pending next-day threshold survives a box change made today', ...)                       // Review Focus 3
// 'next-day' 174 -> [(12-09,174,false)]; then box true from the order day -> [(12-08,null,true),(12-09,174,true)]; run 174 / true
test('a box ticked from the next day while a threshold change is pending that day: one row with both', ...)   // -> [(12-09,174,true)]
test('a later row that becomes equal is dropped: a threshold-only save behaves as today', ...)    // (12-09,174) then 174 from 12-08 -> [(12-08,174,false)]
test('a save that carries both keys overwrites both in later rows, which drop', ...)
test('an order-day choice is honoured: { honoured: true, changeOn: "2026-12-08" }', ...)         // #219
test('a box change on a cycle that ended with no funds writes only the run\'s value', ...)
// ib-settings-check.test.ts
test('a box flip: deferrable true; the wording is the modal\'s (no new field)', ...)
// 100 shares at 10.00 (T 10), close 12-07 8.40: base({ reverseOnPrice: true }) -> { flip: 'enters', deferrable: true, t: '10.000', reverseDay: 1, aboveTenths: 190 }
test('a fee flip through stay-condition 2 is not deferrable', ...)   // (not run)
// run from 12-01, run and cycle costPpm 10_000, reverseAboveTenths 199, reverseOnPrice true; 199 sh at 10.00 fee 0 on 12-03 (T 19.9, cash 1_000);
// closes 12-03 8.40, 12-04 and 12-07 10.00: 12-04 enters by price, then one share at 10.00 × 1.01 > $10.00 keeps it reverse on 12-07 and 12-08.
// check(base({ splits: 20 }) with the run's threshold, costPpm 0) -> { flip: 'leaves', deferrable: false } (no reverse key carried; every morning re-judged)
// ib-reverse-take-back.test.ts
test('taking back a box change restores both run values', ...)                                   // Review Focus 3
// ib-reverse-view.test.ts
test('the view carries onPrice and a pending onPrice', ...)
// ib-log-check-reverse.test.ts
test('a row whose state records the box is checked with it fixed for its morning', ...)
// the 04:30 row of 12-08 with the box off, then the box saved 'now' on and the resend: both rows check same: true
// ib-reverse-repo-cases.ts
test('takeBack writes both run values', ...)
// ib-reverse-carry.test.ts
test('carry-over moves the box with the rows', ...)
```

- [ ] **Step 2:** Run the listed files; expected FAIL.
- [ ] **Step 3: Implement.** `let saved` in `ib-settings-check`'s route is annotated `IbSettingsSaved | null` (#219).
- [ ] **Step 4:** `bun test apps/server` and the DB suite for `db-ib-reverse.test.ts`; expected PASS with only the changes listed.
- [ ] **Step 5: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: IB reverse change rows snapshot the threshold and the price trigger; save, check, take-back and log check carry both"`.

---

### Task 5: Cash adjustments and "fix shares and price" (decision 5)

**Files:**
- Create: `apps/server/src/domain/ib/cash-rule.ts`, `apps/server/src/domain/ib/view-cycles.ts` (the split of `view.ts`: `IbLaterSplit`, `IbCycleView`, `cycleViewOf`, `cycleViews`, `splitsAfter`, re-exported from `view.ts`), `apps/server/test/http-ib-corrections-rules.test.ts`
- Modify: `apps/server/src/domain/ib/corrections.ts` (`parseIbCorrection`, `addIbCorrection`), `apps/server/src/domain/ib/entry.ts` (`beginWrite` also answers `morning`, `waiting`), `apps/server/src/domain/ib/view.ts` (`IbRunDetail.cashAdjustable`), `apps/server/test/ib-http-fixture.ts` (`seedIbCorrection`)
- Test: the files listed under "Changed assertions"

**Interfaces:**
- Produces:

```ts
// cash-rule.ts
/** A booked buy fill of the cycle (`cycleFillRows`) or a buy among the assumed fills that count (`countedFillsOf(a)`). */
export function cycleHasBuy(parts: IbParts, cycle: IbCycleRow, a: IbAssumption): boolean
/**
 * The date a new cash correction is stored with (cycle.startDate), or null when it is refused (ib-cash-after-buy): while the cycle waits to be
 * settled (`waiting`, ensureCycle's) or has a buy. Whatever the run's status. A cycle that ended with no funds has bought: null.
 */
export function cashLanding(parts: IbParts, cycle: IbCycleRow, a: IbAssumption, waiting: boolean): ISODate | null
// entry.ts
export async function beginWrite(run: IbRunRow, deps: IbReadDeps): Promise<{ run: IbRunRow; parts: IbParts; target: ISODate; morning: IbMorning; waiting: boolean }>
// view.ts IbRunDetail gains:  cashAdjustable: boolean   // cashLanding(parts, cycle, a, i.waiting ?? false) !== null
// test/ib-http-fixture.ts
/** A correction stored through the repository, as one stored before this change: no route check runs. */
export const seedIbCorrection = (s: IbSetup, runId: number, c: { kind: 'cash' | 'manual' | 'none' | 'split'; effectiveOn: string } & Partial<NewIbCorrection>): Promise<number>
```

`addIbCorrection` order: `parseIbCorrection` (a `cash` body's `effectiveOn` is not read: no date check for it; amount and note as today) → `ib-no-split-hold` checks as today → for `manual`: `split` (as today) is found, or the run is held (`holdReason === 'split-suspected'`), or `expectedSplitFor(parts, deps.repos, target)` is not null and `effectiveOn >= entry.effectiveOn`; else `DomainError('ib-manual-not-split')` → for `cash`: `effectiveOn = cashLanding(parts, latest, assumption(parts, latest), waiting)` or `DomainError('ib-cash-after-buy')` → the rest as today. Both refusals answer 422 through the existing `ibFail` mapping.

**Changed assertions** (all run in the prototype except where marked):

`http-ib-corrections.test.ts` (new fixture `noBuy()`: `withPosition()` without its fill; `recordSplit` as in the file):
- `'a cash correction answers 201 and is stored'`: on `noBuy()`; stored `effectiveOn: '2026-12-08'` → `'2026-12-01'` (the cycle's start); the rest unchanged.
- `'GET lists the corrections newest first …'`: the cash (12-03) and manual (12-04) rows are seeded with `seedIbCorrection`; the split still posts; expectations unchanged.
- `'a manual correction replaces the shares and the average'`: `await recordSplit(s)` first (the manual answers it); expectations unchanged.
- `'a note is stored as sent …'`, `'corrections cannot be edited'`: on `noBuy()`; unchanged.
- `'the limits are accepted'`: the two cash bodies on `noBuy()`; each manual body on its own `heldRun()`; all 201.
- `bad` table: the rows `invalid-date {cash, undefined}`, `invalid-date {cash, '2026-02-30'}`, `correction-date-in-future {cash, '2026-12-09'}`, `ib-before-start {cash, '2026-11-30'}` — deleted (a cash body's date is no longer read); replaced by `'a cash body\'s effectiveOn is not read: undefined, "2026-02-30", "2026-12-09", "2026-11-30" are each stored at the cycle\'s start'` (new file). The row `ib-before-start {manual, '2026-11-30'}` → `ib-manual-not-split` (checked right after the date checks); its intent moves to `'a manual answer on a held run dated before the start answers ib-before-start'` (new file).
- `'ib-negative-cash: a withdrawal larger than the cash'`: on `noBuy()`; unchanged code.
- `'a run held for a suspected split > a cash correction leaves the run held'`: on a held `noBuy()` run; unchanged.

`http-ib-corrections-assumed.test.ts`: `'a cash correction is checked with the assumed fills before its day'`, `'… dated the assumed day itself is not refused: that day gives way'`, `'… that fails on the booked entries alone keeps its own code'`, `'… the booked cash cannot carry but the cash after an earlier assumed sell can answers ib-settle-first'` — deleted (a cash correction after the cycle's first buy no longer exists: `hold(100)` is a booked buy). Replaced by `'cash after a booked buy and after an assumed buy answers ib-cash-after-buy'` (new file); the refusals they pinned stay pinned for typed fills by `http-ib-fills-assumed.test.ts` (`'a fill the earlier assumed day makes impossible answers ib-settle-first'`, `'a fill that fails on the booked fills alone keeps its own code'`). `'an innocent write is not refused …'` and `'a later assumed buy that keeps the cycle alive …'`: the write `cash(10_000, A_DAY)` → `s.enterSplit({ effectiveOn: A_DAY, ratioNum: 2, ratioDen: 1 })` (201); expectations: the stored row `{ kind: 'split', effectiveOn: A_DAY, ratioNum: 2, ratioDen: 1 }`, flags unchanged, shares `9` → `34` and (second test) cycles 1, shares 38.

`http-ib-fills-assumed-cycle.test.ts`: `'an assumed sell-out on a later day never refuses a write'`: the deposit → `s.enterSplit({ effectiveOn: FRI, ratioNum: 2, ratioDen: 1 })` (201); shares `10 - 10 + 2` → `12`; flags and cycles unchanged. `'an assumed fill dated after an assumed end never refuses a write …'`: the deposit → `s.enterSplit({ effectiveOn: A_NEXT, ratioNum: 2, ratioDen: 1 })` (201); the rest unchanged.

`ib-booking-cycles.test.ts`:
- `'a cash correction dated inside cycle 1 while cycle 2 is empty freezes cycle 2 again…'` → `'a fill of cycle 1 edited while cycle 2 is empty freezes cycle 2 again with the new numbers'`: `PUT /fills/<the sell>` `fill('sell', 9, '115', '2026-12-08')` → 204, cycle 2 `surplusCents: surplus - 4_500`, the edited fill's `cycleSeq` 1.
- `'… a correction dated inside cycle 1 answers ib-cycle-closed …'`: the write → `POST /splits { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1 }`; still 422 `ib-cycle-closed`, nothing changed.
- `'… a correction in cycle 2 makes the correction list report cycle 2'`: the write → `POST /splits { effectiveOn: '2026-12-09', ratioNum: 2, ratioDen: 1 }` (201); the list's first row `{ effectiveOn: '2026-12-09', cycleSeq: 2 }` unchanged.
- `'a split recorded … > a write the split would break is refused and cycle 2 stays'`: the cash write → `POST /fills fill('sell', 1, '120', '2026-12-08')`; still 422 `ib-negative-shares`.

`ib-booking-cycle-end.test.ts`: `'a manual correction that would end the cycle before a booked fill is refused'`: `priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 })` before the snapshot, so the manual answers it; still `REFUSED`. `'a correction dated on the end morning > belongs to the new cycle only, and is counted once'`: the cash row is seeded with `seedIbCorrection` (a stored correction); expectations unchanged.

`http-ib-split-answers.test.ts` (`'refuses a second answer'`, `'refuses to take back a cash correction, a hold answer, an unknown id'`, `'lists answersSplit true only for the current answer'`), `http-ib-owner-split.test.ts` (`'on a day the run fixed by hand, …'`), `http-ib-owner-split-remove.test.ts` (`'removes an owner\'s split once its answer is taken back'`), `http-ib-owner-split-guards.test.ts` (`'reads a sibling that already has an answer …'`): the cash and the non-answer manual corrections are seeded with `seedIbCorrection` instead of posted; every expectation unchanged (in `'refuses a second answer'` the line `expect((await post(cash)).status).toBe(201)` becomes the seed).

`http-ib-expected-split.test.ts` `'a manual correction … dated on the entry\'s day unblocks it; one dated before does not'`: the first post (dated `A_DAY`, before the entry) `status 201` → `toEqual(refused('ib-manual-not-split'))`, and the plan stays `{ blocked: 'split-expected', expectedSplit: ENTRY }`; the rest unchanged.

- [ ] **Step 1: Failing tests** in `http-ib-corrections-rules.test.ts`:

```ts
test('cash before the first buy: 201, dated the cycle\'s start, the body\'s date not read', ...)
test('a cash body\'s effectiveOn is not read: undefined, "2026-02-30", "2026-12-09", "2026-11-30" are each stored at the cycle\'s start', ...)
test('cash after a booked buy and after an assumed buy answers ib-cash-after-buy', ...)
// booked: withPosition() -> 422 ib-cash-after-buy, nothing stored. Assumed (Review Focus 2): assumedHttp() with no hold(), s.sent(A_DAY, [BUY]),
// s.close(A_DAY, 310_200n) -> addCorrection({ kind: 'cash', amountCents: 100 }) 422 ib-cash-after-buy; detail.cashAdjustable false
test('cashAdjustable follows the rule: true before the first buy, false after', ...)
test('a paused run whose latest cycle has no buy: accepted and dated the cycle\'s start', ...)   // noBuy(), PATCH status paused, cash +500 -> 201 effectiveOn '2026-12-01'
test('a cycle that waits to be settled: refused; once "Filled as assumed" opens the next cycle, accepted', ...)   // (not run) Review Focus 1
// assumedHttp(); s.fill('buy', 10, 300_000n, A_START); s.sent(FRI, [order('sell', 'moc', 'quarter', null, 10)]); s.close(FRI, 312_000n):
// detail.plan.blocked 'unsettled', cashAdjustable false; addCorrection({ kind: 'cash', amountCents: 100 }) -> 422 ib-cash-after-buy, s.stored() unchanged;
// s.settle(FRI) -> cycle 2 opens (no buy): cashAdjustable true; cash -> 201, effectiveOn cycle 2's startDate
test('a no-funds run: refused with ib-cash-after-buy and cashAdjustable false', ...)   // (not run)
// cycle 1 from 12-07; seedIbFill buy 200 @ 100_000n on 12-07, sell 200 @ 5n on 12-08 (reserve 10 cents < 20); seedClose 12-11 100_000n;
// clock 2026-12-14T15:00:00Z: detail.plan.blocked 'no-funds', cashAdjustable false; cash +200_000 -> 422 ib-cash-after-buy, nothing stored, cycles 1
test('a cycle that ended with funds whose next cycle has a buy: ib-cash-after-buy', ...)
test('manual answers (a) a recorded split of its day, (b) a split hold, (c) an expected split from the entry\'s day; anything else: ib-manual-not-split', ...)
test('an answered split stays ib-split-answered for manual', ...)
test('a manual answer on a held run dated before the start answers ib-before-start', ...)
test('stored cash and manual corrections still count in the books', ...)        // seeded after a buy: books move as before
```

- [ ] **Step 2:** `bun test apps/server/test/http-ib-corrections-rules.test.ts`; expected FAIL.
- [ ] **Step 3: Implement**; split `view.ts` first (`wc -l` under 300 for both files).
- [ ] **Step 4:** Apply the changed assertions; `bun test`; expected PASS with exactly the listed changes. The smoke's one manual correction answers a split (`e2e-ib-splits.ts`) and is unaffected.
- [ ] **Step 5: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: IB cash adjustments only before a cycle's first buy, never while a cycle waits; fix shares and price only as a split answer"`.

---

### Task 6: The web: types, the checkbox, the modal wording, the summary line, the log state, the explanation; the web minors of #219

**Files:**
- Create: `apps/web/src/components/ib/ReverseOnPriceField.tsx` (+ test), `apps/web/src/components/ib/ibSettingsBody.ts` (+ test)
- Modify: `apps/web/src/api.ib.types.ts`, `apps/web/src/components/ib/{IbSettingsFields,IbSettingsModal,IbReverseChoice,IbReverseLine,IbSummary,IbLogState,ibText,explainText}.tsx|ts`, `apps/web/src/i18n/en.json`, `ko.json`, `apps/web/src/testing/ib.ts` (`returned` removed)
- Test: `IbReverseChoice.test.tsx`, `IbReverseLine.test.tsx`, `IbSettingsModalReverseMore.test.tsx`, `IbSummary.test.tsx`, `IbLogEntry.test.tsx` or a new `IbLogState.test.tsx`, `IbExplain.test.tsx`, `pages/IbRunReverse.test.tsx`, `IbCreateForm.test.tsx`

**Interfaces:**
- Consumes: the server's `budgetCents`, `reverseOnPrice`, `reverse.onPrice`, `settings.reverseOnPrice`.
- Produces:

```ts
// api.ib.types.ts
// IbExplainCode adds 't-running' | 'reverse-stay-test' (keeps 't', 'returned', 'reverse-exit-test' for engine-4 rows)
// IbPlanDto: reverseReason: 't' | 'cash' | 'price' | null; returned removed; unitCents?: number; budgetCents?: number; reverseOnPrice?: boolean
// IbSettingsDto: reverseOnPrice?: boolean
// IbReverseDto: { aboveTenths; isDefault; onPrice: boolean; pending: { from; aboveTenths; isDefault; onPrice: boolean } | null }
// ReverseOnPriceField.tsx (testid ibReverseOnPrice, label ib.reverseOnPriceLabel)
export function ReverseOnPriceField(p: { checked: boolean; onChange: (v: boolean) => void }): JSX.Element
// IbSettingsFormState gains reverseOnPrice: boolean (IB_SETTINGS_FORM_START false; formStateOf: s.reverseOnPrice === true)
// IbSettingsText gains reverseOnPrice?: boolean; parseIbSettingsText puts reverseOnPrice: true only when ticked
// ibSettingsBody.ts: the modal's submit, out of the component
export function settingsBody(i: { form: IbModalForm; stored: IbSettingsDto; currentSplits: IbSplits; cost: string }): { body: Record<string, unknown> } | { errorKey: string; params?: Record<string, unknown> }
//   the splits message compares form.reverseAbove.trim() with reverseInputText(stored) (#219); reverseAboveTenths sent only when changed (as today);
//   reverseOnPrice sent only when the box differs from stored.reverseOnPrice ?? false
// IbReverseChoice
export function reverseChoiceWording(check: IbSettingsCheckDto, body: Record<string, unknown>): 'ib.reverseChoice.enters' | 'ib.reverseChoice.leaves' | 'ib.reverseChoice.entersSettings' | 'ib.reverseChoice.leavesSettings'
//   the threshold wording only when check.deferrable === true and !('reverseOnPrice' in body); IbReverseChoice gains the prop body
```

- `IbSummary` shows `ib.statBudget` from `plan.budgetCents` when it is a number, else `ib.statUnit` from `unitCents`; `IbLogState` the same.
- `IbReverseLine` appends `' ' + t('ib.summary.reversePrice')` after the value while `reverse.onPrice`; a pending change adds `', ' + t(pending.onPrice ? 'ib.summary.reversePriceOn' : 'ib.summary.reversePriceOff')` after its value only when `pending.onPrice !== reverse.onPrice`. "Take back" becomes `<button type="button" className="text-sm text-muted-foreground underline disabled:opacity-50">` (the inline button `IbRunDayDetail.tsx` uses; testid kept) (#219).
- `explainText.ts`: money params add `line`, `oneShare`; budget sources add `budget: 'ib.budgetSource.budget'`, `'all-cash': 'ib.budgetSource.allCash'`, `'quarter-capped': 'ib.budgetSource.quarterCapped'`; reason adds `price: 'ib.reason.price'`.
- Catalog keys (English / Korean verbatim from the spec, "The web" list): `ib.explain.t-running`, `ib.explain.reverse-stay-test`, `ib.explain.cash` (reworded), `ib.budgetSource.budget`, `ib.budgetSource.allCash`, `ib.budgetSource.quarterCapped`, `ib.reason.price`, `ib.statBudget`, `ib.reverseOnPriceLabel`, `ib.summary.reversePrice`, `ib.summary.reversePriceOn`, `ib.summary.reversePriceOff`. The old keys stay.

**Changed assertions:** `IbExplain.test.tsx` line 84 `'Cash $5,131.20; unit $500.00; surplus set aside $0.00.'` → `'Cash $5,131.20; surplus set aside $0.00.'` and line 159 `'Cash $12,345.60; unit $1,000.00; surplus set aside $0.00.'` → `'Cash $12,345.60; surplus set aside $0.00.'` (old rows read right, the unused parameter ignored). `IbReverseLine.test.tsx`, `IbRunReverse.test.tsx` fixtures gain `onPrice: false` (and `pending.onPrice: false`) in `reverse`; text assertions unchanged. `testing/ib.ts` drops `returned: false` (type). Nothing else.

- [ ] **Step 1: Failing tests.**

```ts
// ReverseOnPriceField.test.tsx
it('shows the label and calls onChange with the new state', ...)
// IbSettingsModalReverseMore.test.tsx (or a sibling if past ~300 lines)
it('sends reverseOnPrice only when the box differs from the stored value', ...)
it('a box flip asks with the settings wording even when deferrable is true; "Start from the next trading day" shows', ...)
// "With the new settings, the plan for 2026-12-09 enters reverse mode (T is 10.000)."
it('a stored 17.4 typed " 17.4 " with the splits changed to 40 gives the splits message (the field text is trimmed)', ...)   // #219
it('a paused run saves the box in one request', ...)
// IbReverseChoice.test.tsx
it('reverseChoiceWording: threshold wording only with deferrable true and no reverseOnPrice in the body', ...)
// IbReverseLine.test.tsx
it('with the box on: "Reverse mode above T 19.0 (default) or on a close below average × (1 − accepted volatility range)"', ...)
it('a pending change names the box only when it differs: "(from 2027-03-15: 18.0, price trigger on, Take back)"', ...)
it('Take back is an inline link-style button', ...)                                     // className contains 'underline', no 'px-3'
// pages/IbRunReverse.test.tsx
it('the "no longer pending" note survives the re-read after a 404', ...)                // #219
// IbSummary.test.tsx / IbLogState
it('a plan with budgetCents shows "Daily budget"; one with unitCents shows "Unit"', ...)
// IbExplain.test.tsx
it('words t-running, reverse-stay-test, the new budget sources and the price reason', ...)
// IbCreateForm.test.tsx
it('the box is sent as reverseOnPrice: true only when ticked', ...)
```

- [ ] **Step 2:** `bun test apps/web`; expected FAIL on the new cases.
- [ ] **Step 3: Implement**; `IbSettingsModal.tsx` uses `settingsBody` and `ReverseOnPriceField` (`wc -l` under 300).
- [ ] **Step 4:** `bun test apps/web`; expected PASS with only the listed changes.
- [ ] **Step 5: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: the IB web shows the price trigger, the daily budget and the new explanation"`.

---

### Task 7: The web and Telegram: the cash dialog, the Corrections tab, the no-funds texts

**Files:**
- Modify: `apps/web/src/api.ib.types.ts` (`IbRunDetailDto.cashAdjustable: boolean`), `apps/web/src/api.ib.entries.types.ts` (the cash body is `{ kind: 'cash'; amountCents: number; note?: string }`), `apps/web/src/components/ib/IbCashDialog.tsx`, `IbCorrectionsPanel.tsx`, `apps/web/src/pages/IbRun.tsx`, `apps/web/src/testing/ib.ts` (`cashAdjustable: true` in the detail fixture), `apps/web/src/i18n/en.json`, `ko.json`, `packages/telegram/src/i18n-ib.ts` (`ib-skipped-no-funds`)
- Test: `IbCashDialog.test.tsx`, `IbCorrectionsPanel.test.tsx`, `api.ib.test.ts`, `packages/telegram/test/ib-skipped.test.ts` (case)

**Interfaces:**
- Produces:

```ts
export interface IbCashDialogProps { runId: number; cycleStart: string; onClose: () => void; onSaved: () => void }
// IbCorrectionsPanelProps gain: cashAdjustable: boolean; cycleStart: string
// IbRun.tsx passes detail.cashAdjustable, detail.cycle.startDate
```

The dialog has no date field; its hint is `t('ib.cash.hint', { date: cycleStart })`. The tab shows `ibCorrCash` only when `cashAdjustable`; `ibCorrManual` is removed (the banners keep `IbManualDialog`). Keys verbatim from the spec: `ib.cash.hint` (reworded), `ib.blocked.noFunds` (reworded: "… so no orders are placed. Close this run and start a new one." / "… 주문을 내지 않습니다. 이 런을 종료하고 새 런을 시작하세요."; `IbOrdersPanel.test.tsx` reads it by `lookup` and its Korean substring "새 사이클을 시작하기에 부족" stays: no assertion changes), `ibErr.ib-cash-after-buy` ("A cash adjustment is allowed only before the current cycle's first buy." / "현금 조정은 현재 사이클의 첫 매수 전에만 할 수 있습니다."), `ibErr.ib-manual-not-split`. Telegram `ib-skipped-no-funds` keeps its two sentences and adds "Close this run and start a new one." / "이 런을 종료하고 새 런을 시작하세요." (`ib-skipped.test.ts` checks only `toContain('cash')`: no assertion changes).

**Changed assertions:**
- `IbCashDialog.test.tsx` `'starts on today with the amount focused'` → `'shows the hint with the cycle\'s start, with the amount focused'`: `h.value('ibCashDateInput')` → no element `ibCashDateInput`, the dialog text contains `'(2026-12-01)'`; the focus and title assertions unchanged. `'sends an amount of -12.34 as -1234 cents'`: body `{ kind: 'cash', effectiveOn: '2026-12-09', amountCents: -1234 }` → `{ kind: 'cash', amountCents: -1234 }`. `'sends a positive amount, the typed date and the note'` → `'sends a positive amount and the note'`: no date typed, body `{ kind: 'cash', amountCents: 10_000, note: 'dividend' }`. The `CHECKS` row `'a blank date'` — deleted (no date field); the other rows drop their date argument and keep their keys.
- `IbCorrectionsPanel.test.tsx` `'adds a cash adjustment, …'`: the date assertion goes (the dialog has none) and the body `{ kind: 'cash', effectiveOn: '2026-12-09', amountCents: -1234 }` → `{ kind: 'cash', amountCents: -1234 }`. `'opens the shares-and-price dialog on today, and reloads after it'` — deleted (the tab's button is removed); replaced by `'the tab has no Fix shares and price button; the banners keep theirs'` (`ibCorrManual` absent; `IbHoldBanner.test.tsx` and `IbSplitBanner.test.tsx` still open it, unchanged). Mounts pass `cashAdjustable: true`.
- `api.ib.test.ts:216`: the cash body drops `effectiveOn`.

- [ ] **Step 1: Failing tests.**

```ts
it('a cycle with a buy: no cash button', ...)                                  // cashAdjustable false -> ibCorrCash absent
it('the no-funds note tells the owner to close the run', ...)               // IbOrdersPanel: blocked 'no-funds' text contains 'Close this run and start a new one.'
// ib-skipped.test.ts
test('the no-funds skip says to close the run and start a new one', ...)       // en contains 'Close this run and start a new one.', ko contains '이 런을 종료하고 새 런을 시작하세요.'
it('ib-cash-after-buy and ib-manual-not-split are worded', ...)
```

- [ ] **Step 2:** `bun test apps/web/src/components/ib/IbCashDialog.test.tsx apps/web/src/components/ib/IbCorrectionsPanel.test.tsx apps/web/src/components/ib/IbOrdersPanel.test.tsx packages/telegram/test/ib-skipped.test.ts`; expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `bun test apps/web packages/telegram`; expected PASS with only the listed changes.
- [ ] **Step 5: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: the IB cash dialog counts from the cycle's start; the Corrections tab follows the new rules; a run with no funds is to be closed"`.

---

### Task 8: The simulator takes the price trigger

**Files:**
- Modify: `apps/server/test/ib-sim-story.ts` (`simStory` takes `reverseOnPrice?: boolean`), `apps/server/test/ib-sim-real.ts` (nothing if `ibRunRepo.create` already carries the box: it spreads `story.settings`), `apps/web/src/pages/IbSimRun.tsx` (`ib.sim.reversePrice` line, testid `ibSimReversePrice`, when `sim.settings.reverseOnPrice === true`), `apps/web/src/i18n/en.json`, `ko.json`
- Test: `apps/server/test/ib-sim-parity.test.ts`, `apps/server/test/http-ib-sims-reverse.test.ts` (case), `apps/web/src/pages/IbSimRun.test.tsx` (case)

**Interfaces:**
- Consumes: Task 3 (`parseIbSettings` carries `reverseOnPrice`; `firstCycleRow` copies it), Task 6 (the sim form's box through `IbSettingsFields`).

- [ ] **Step 1: Failing tests.**

```ts
// ib-sim-parity.test.ts
test('the price trigger: the real run and the sim agree, reverse mode is entered by price and earlier than in the default story', ...)
// story = simStory({ compounding: false, reverseOnPrice: true }): sim.days.some(reverseReason === 'price') (prototype: 22 days);
// first reverse day '2027-01-27' < the default story's '2027-02-03'; sim.cycles.length >= 2; sim.stop null; expectParity(sim, real)
// http-ib-sims-reverse.test.ts
test('POST /api/ib/sims with reverseOnPrice true stores it in the settings; a string answers 400 invalid reverseOnPrice', ...)
// IbSimRun.test.tsx
it('a sim with the box shows "Reverse mode also starts on a close below average × (1 − accepted volatility range)."', ...)
```

- [ ] **Step 2:** Run the three files; expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `bun test apps/server/test/ib-sim*.test.ts apps/web`; expected PASS.
- [ ] **Step 5: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: the IB simulator takes the price trigger"`.

---

### Task 9: #205, #206, #207

**Files:**
- Modify: `apps/web/src/components/ib/sim/IbSimPrepare.tsx` (#205), `apps/server/src/sim/ib-sim-run.ts` (#206), `apps/server/src/sim/ib-sim-figures.ts` (`cycleRecord`, #207)
- Test: `apps/web/src/components/ib/sim/IbSimPrepare.test.tsx`, `apps/server/test/http-ib-sims.test.ts`, `apps/server/test/ib-sim-figures.test.ts`

Rules:
- #205: with `ready.held === true` the popup starts no request: the first line that is not done is `failed` with `{ text: t('ib.sim.err.ticker-held'), retry: false }` (no "Try again", Close only). Above `closeOnEscape={false}` one comment line: "Escape stays off: a stray key must not cancel a 730-day fetch; Cancel, the X and the backdrop close it."
- #206: `runIbSim` calls `priceBarRepo.tickers.useForSim(input.ticker, today)` after `ibSimRepo.insert` answers the id; its doc comment changes accordingly.
- #207: `ended = cycle !== r.cycles.at(-1) || r.stop !== null || (books.shares === 0 && books.sells > 0)`; `endDate` the cycle's last day, `resultCents` its realized amount; `cyclesEnded` follows.

**Changed assertions:** `http-ib-sims.test.ts` `'a provider failure: 502 market-data:http; nothing stored'` and `'a range with daily bars only in the lead: 422 not-enough-bars'` each gain `expect(s.f.bars.tickerRows.get('SIMQ')!.simUsedOn).toBeNull()` (added, not changed; the success case keeps `simUsedOn: s.today`).

- [ ] **Step 1: Failing tests.**

```ts
// IbSimPrepare.test.tsx
it('a held ticker: no request, the first open line says the ticker is held, Close only', ...)   // ready { bars30m: 'needed', bars1h: 'needed', held: true }
it('held with both candle steps done: the daily line says it', ...)
// http-ib-sims.test.ts: the two added assertions above
// ib-sim-figures.test.ts
test('a last cycle that sells out on `to` counts as ended with its realized result', ...)        // cyclesEnded === cycles; endDate the last day
```

- [ ] **Step 2:** Run the three files; expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `bun test`; expected PASS.
- [ ] **Step 5: Commit.** `bun run typecheck && bun test`; `git commit -m "fix: sim popup honours a held ticker (#205); a failed sim does not restart the 60 days (#206); a cycle sold out on to is ended (#207)"`.

---

### Task 10: The smoke

**Files:**
- Modify: `scripts/e2e-ib-kit.ts` (`normalLines` sizes from `cash / (N − T)`), `scripts/e2e-ib.ts`, `scripts/e2e-ib-reverse.ts`, `scripts/e2e-ib-stories.ts`
- Create: `scripts/e2e-ib-price.ts`

**Interfaces:**
- Consumes: `makeIbKit`, `morning` (`e2e-ib-assumed-kit.ts`), `closeOthers` (`e2e-split-calendar-ib.ts`), `R` (`e2e-ib-reverse-kit.ts`).
- Produces: `checkIbPrice(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void>`, called last by `checkIbStories`.

`normalLines` (run in the prototype; the smoke passed 1334 of 1334 with it): with `{ b, t: tt, star } = at(day)`, `left = BigInt(SPLITS) * tt.den - tt.num`, `[bn, bd] = left <= tt.den ? [BigInt(b.cashCents) * 100n, 1n] : [BigInt(b.cashCents) * 100n * tt.den, left]`; main `n1 = bn / (bd * (firstHalf ? 2n : 1n) * main)`; average `bn / (bd * floorCents(b.avg)) - n1`. `UNIT` stays for day 1 (T 0: `pool / N`).

**Changed assertions:** `e2e-ib.ts:143` drops `p6.returned === true &&`, label `'day 6: normal mode again (second half): the close is above the line, the cash buys a share and T is 17.500'`; `e2e-ib.ts` day-6 orders and the two doubled-position order assertions are unchanged in text and pass through the new `normalLines`; `e2e-ib-reverse.ts:160` drops `plan.returned === true &&`, label `'day 4: normal mode again (second half), with the normal lines'`; the header comment's "(returned)" goes.

New step `e2e-ib-price.ts` (ticker IBPT, 20 splits, pool 2000.00, cost 0, `reverseOnPrice: true`; days `P(1)` to `P(3)`: the trading days from `nextTradingDay(R(5))`; closes `prevTradingDay(P(1))` 10.00, `P(1)` 8.40, `P(2)` 9.00, pre-market 10.00 each day; `closeOthers(k)` first, as `e2e-ib-reverse.ts` does; every day the story books nothing is settled as nothing filled with `k.settle`). Each line is an `ok`:
1. `P(1)` 04:00: create with `reverseOnPrice: true` → 201; the detail's `run.settings.reverseOnPrice === true` and `reverse.onPrice === true`.
2. before the first buy: `POST /corrections { kind: 'cash', amountCents: 10_000, effectiveOn: '1999-01-01' }` → 201, the stored row's `effectiveOn` is `P(1)` (the cycle's start); `cashAdjustable` true; books cash 210_000. The correction is pushed to `k.ledger.corrections` (`{ id: 1, kind: 'cash', effectiveOn: P(1), amountCents: 10_000 }`) so that `k.at` and `normalLines` count it.
3. day 1 (`morning(k, P(1))`): one message; 100 sh typed at 10.00 dated `P(1)`; then `POST /corrections { kind: 'cash', amountCents: 100 }` → 422 `ib-cash-after-buy`; `cashAdjustable` false; `POST /corrections { kind: 'manual', effectiveOn: P(1), shares: 1, avgPrice: '10' }` → 422 `ib-manual-not-split`.
4. day 2 (last close 8.40, below 10.00 × 0.85 = 8.50): the plan is `reverse`, `reverseDay 1`, `reverseReason 'price'`, `reverseOnPrice true`, `t '9.524'` (20 × 1000 / 2100); one market-on-close sell; the message contains `t('ib-why-price', 'en')`. Day 2 is settled as nothing filled.
5. day 3 (last close 9.00): normal again (`first-half`, `reverseDay 0`, `reverseReason null`); the message has `k.normalLines(P(3), true)`.
6. the run is closed the way `e2e-ib-reverse.ts` closes its run, with the same assertion on the answer.

- [ ] **Step 1:** Count once on the branch before the change: `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` (expected to fail on day 6 of `e2e-ib.ts`; note the count of `ok` lines).
- [ ] **Step 2:** Apply the kit, the rewritten assertions and the new step.
- [ ] **Step 3:** Run the smoke; expected `e2e OK — N assertions passed`, N = 1334 + the new step's lines. Record N.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "test: the IB smoke under the new T, a price-trigger entry and the cash refusal"`.

---

### Task 11: The demo seed and the route timings

**Files:**
- Modify (only if a check fails and the cause is the seed's own expectation of the old rule): `scripts/demo-seed*.ts`
- Create: `docs/superpowers/followups/2026-12-04-ib-t-rework-followups.md` (sections "Measured" and "Smoke"; the rest in Task 12)

- [ ] **Step 1:** `bun run --cwd apps/web build`, then `bun scripts/demo-seed.ts st_demo_ib_t --at 2026-11-30T10:00:00-05:00`; expected every check passes (prototype of the spec: 195 of 195). A failing check: fix the seed's expectation only when it encodes the old T or budget, and list it in the followups file; otherwise stop and ask.
- [ ] **Step 2:** Drop the scratch database: `docker exec st-mariadb-test mariadb -uroot -ptest -e 'DROP DATABASE IF EXISTS st_demo_ib_t'`; expected `SHOW DATABASES LIKE 'st_demo_ib_t'` empty.
- [ ] **Step 3:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/measure-ib-routes.ts`; expected the table prints and `st_measure_%` is gone. Write min and max per route, the sizes and the machine into "Measured", next to the numbers of `docs/superpowers/followups/2026-12-03-ib-reverse-followups-followups.md`, and the smoke count of Task 10 into "Smoke".
- [ ] **Step 4: Commit.** `git commit -m "chore: IB demo seed and route timings under the new T"`.

---

### Task 12: The method document, AGENTS.md, the followups file

**Files:**
- Modify: `docs/superpowers/specs/2026-11-28-ib-v4-method.md`, `AGENTS.md`, `docs/superpowers/followups/2026-12-04-ib-t-rework-followups.md`

- [ ] **Step 1: The method document**: apply Appendix A of the spec verbatim (§0 the fifth-round table with D52 and the `#` column marks; §3, §4, §10 boxes; §10.1 line; §11.1 rows; §11.2; §11.3; §11.4; §11.5; §11.7; §11.8; §13; §14).
- [ ] **Step 2: AGENTS.md** (spec "Also part of the work"): the overview sentence on Infinite Buying (the running T, `cash / (N − T)`, the price trigger, the narrowed corrections, D52; design and plan paths and the followups file); the Conventions bullets: the IB replay bullet (T from the books walk; `IB_ENGINE_VERSION` 5; engine-4 rows not checkable), the reverse-threshold bullet (the price trigger stored the same way, snapshot rows, `withChange`, `IbReverseRewrite`, both take-back values, `reverseOnPrice` on the check and the save), the cash trigger wording removed everywhere, the corrections rules (`cashLanding`, `ib-cash-after-buy`, `ib-manual-not-split`, `cashAdjustable`), the simulator bullet (`useForSim` after the stored sim; a cycle sold out on `to` is ended; the box), the migrations list (`0037_ib_reverse_price.sql`, pinned whole in `migration-sql-ib-reverse-price.test.ts`); the repo map (new files: `cash-rule.ts`, `view-cycles.ts`, `ReverseOnPriceField.tsx`, `ibSettingsBody.ts`, `e2e-ib-price.ts`, the new tests); the smoke lines of `e2e-ib.ts`, `e2e-ib-assumed.ts`, `e2e-ib-reverse.ts` and the new `e2e-ib-price.ts`.
- [ ] **Step 3: The followups file**: deploy notes (migration 0037; every IB figure recomputed; old log rows not checkable; the first day's `sent: 'differs'` and the replacement sent by the next settle, confirm or resend), where the build departs from the design (`withChange`'s new shape; the four deleted `http-ib-corrections-assumed` tests; the measured decision-5 radius of 45 tests against the spec's 15), known limits (#206's removal-day window; a moved value not re-checked against the reopened cycle's splits; rounding at sells to 10⁻⁹; a fee-rate change re-judging the cycle's earlier mornings), the owner's rulings (a run with no funds is closed by the owner; the cash rule ignores the run's status and refuses while a cycle waits; the correction route keeps no status check), what is left open (#219's three items: the moved value, no message when a move drops later rows, many resend rows a day), the measured route times and the smoke counts (Task 11).
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "docs: D52 in the IB method, AGENTS.md and the followups of the T rework"`.

---

## Self-review

- **Spec coverage:** T rule and K (Task 1); budget, entry / stay / leave, reason, reverse buy cap, explain, version, logStanding (Task 2); storage and migration (Task 3); snapshot rows, check, wording rule input, take-back, carry-over, log check (Tasks 3–4, 6); decision 5 with the owner's rulings (status-independent, refused while waiting, no funding of a no-funds run) and `cashAdjustable` (Tasks 5, 7); Telegram (Task 2); web (Tasks 6, 7); simulator (Task 8); #205–#207 (Task 9); #219: resolveTenths, one run read, `let saved`, `honoured` order-day test, take-back button, trimmed splits text, wording function, landing dates (Tasks 4, 6), the three open items (Task 12); smoke, seed, timings, method doc, AGENTS.md, followups (Tasks 10–12).
- **Type consistency:** `IbReverseRewrite`, `withChange(parts, cycle, day, carried)`, `partsWith(parts, rewrite)`, `takeBack(…, runTenths, runOnPrice)`, `cashLanding`, `beginWrite`'s `morning` / `waiting`, `ibBudgetCents` are named the same in every task that uses them.
