# Silent assumption changes (G7) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A late or corrected daily close or high that moves an unsettled day sends the changed orders; every early take-profit (assumed, booked, misfit, taken back) is told; "Edit and book" lists every order of the day with a likely/unlikely mark and opens on the finished day whose close is not stored yet; identical take-profits across sent rows no longer switch off the daily-high rule; the texts about assumed fills say what is true.

**Architecture:** The engine merges consecutive parts with an equal take-profit (`partsOf`) and `ibAssumeDay` takes a null close and marks `highReached`. `upsertClose`/`upsertBars` report changed dates through a late-bound `onDailyChanged`; a new `apps/server/src/wire/ib-after-closes.ts` queues the take-profit withdrawal and `resendAfterCandles(..., { daily: true })`, which serves only runs with an unsettled reported day. The assumption gains each day's `book`, the `closePending` day and `takeProfitBookedOn`; the plan view carries `closePendingDay` and `takeProfitBooked`; `settleByHand` accepts the not-counted-yet day; the web dialog lists `book` with marks and ticks. `notifyIbTakeProfit` tells a `misfit` early day and withdraws a told take-profit no longer reached (mark removed, no migration).

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, grammY, React (web), `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-07-ib-assumptions-design.md` (head ebfb835; the owner's decisions D1 to D3 and the controller's calls are binding; this plan never reopens them).

## How the blast radius was measured

Baseline on this branch (`main` 3937b30 plus the spec), measured first in a throw-away worktree: `bun run typecheck` clean; `bun test` **8320 pass / 420 skip / 0 fail** (8740 tests, 860 files); DB suite **8687 pass / 0 fail**; smoke **`e2e OK — 1480 assertions passed`**; demo seed **195 checks passed** (`bun run --cwd apps/web build`, then `bun scripts/demo-seed.ts st_demo_ib_g7 --at 2026-11-30T10:00:00-05:00`; `st_demo_ib_g7` checked absent first and dropped after).

A throw-away prototype (`git worktree add -b ib-g7-proto /tmp/opencode/ib-g7-proto` from ebfb835; removed with `git worktree remove --force`, branch deleted, nothing committed; its diff kept outside the repo at `/tmp/opencode/g7-proto.diff`) applied every rule change of this plan minimally (the merge, the null close and `highReached`, `book`/`closePending`/`takeProfitBookedOn`, `logRow`, `settleByHand`, the `no-close` early sale, `earlyOf`, the misfit and withdrawn lines, the provisional line, the hook with the repository and `resendAfterCandles` filter wired in `main`, the web dialog, the Pending tab and the texts) with the existing tests untouched. Every failing test file was then run once more with a soft `expect` (a shim that logs a failed matcher and goes on), so that assertions after a test's first failure are counted too. No migration was needed.

| Run | Result under the prototype |
| --- | --- |
| typecheck | 35 errors, all in test files (typed `toEqual` expectations and fixtures; listed per task as mechanical) |
| `bun test` | 8248 pass / 72 fail (72 tests in 29 files); 104 failing assertions with the soft `expect`, plus tests that throw at a missing test id (listed whole) |
| DB suite | 8630 pass / 57 fail: the same failures as `bun test` (the packages' 15 were already fixed in that run), **no DB-only failure** |
| smoke | **`e2e OK — 1480 assertions passed`**: no smoke assertion changes (the new stories were not prototyped) |
| demo seed (`st_demo_ib_g7proto`, dropped after) | **195 checks passed**, no change |

The failing assertions by cause (line numbers are those of `main`; each is listed again in its task with old → new and intent):

| Cause (task) | Assertions |
| --- | --- |
| `highReached` on the engine's rows (Task 1) | 27: `packages/strategies/test/ib-assume.test.ts` 21 (:15 :17 :22 :23 :24 :30 :39 :40 :41 :46 :47 :48 :53 :54 :59 :60 :61 :66 :67 :85 :109, all through the helpers `filled` :8 and `none` :10); `packages/strategies/test/ib-take-profit-rows.test.ts` :178, :179, :186 (`true`), :197; `apps/server/test/ib-pending-days.test.ts` :19, :77 |
| The hook and the resend filter (Task 2) | none |
| The withdrawn lines (Task 3) | 1: `packages/telegram/test/ib-take-profit.test.ts` :59 (the catalog's key list) |
| `highReached`, `book`, `closePending`, `takeProfitBookedOn` in the server shapes and the logged state (Task 4) | 30: `apps/server/test/ib-assumed.test.ts` :29, :95, :125, :143, :148, :176, :187, :202, :206; `apps/server/test/ib-cycles-assumed.test.ts` :88, :116; `apps/server/test/ib-assumed-views.test.ts` :33, :52, :75; `apps/server/test/ib-assumed-prices.test.ts` :80; `apps/server/test/ib-assumed-flags.test.ts` :16, :40, :96; `apps/server/test/ib-assumed-candles.test.ts` :100; `apps/server/test/ib-assumed-booked.test.ts` :25, :34; `apps/server/test/ib-day-assumed-log.test.ts` :31, :52, :72; `apps/server/test/ib-day-assumed-fills.test.ts` :127; `apps/server/test/ib-day.test.ts` :39; `apps/server/test/ib-log-check.test.ts` :107; `apps/server/test/http-ib-log-assumed.test.ts` :41, :49; `apps/server/test/http-ib-runs-assumed.test.ts` :35. Mechanical (typecheck): `apps/server/test/ib-assumed-views.test.ts` :14 (row helper), `apps/server/test/wire-ib-actions.test.ts` :159 (`book: []`) |
| `settleByHand` on the not-counted-yet day (Task 5) | 2: `apps/server/test/http-ib-settle-by-hand.test.ts` :120, :121 |
| The dialog lists every order (Task 6) | 7 tests: `apps/web/src/components/ib/IbAssumedDialog.test.tsx` the tests at :90 (:93), :137, :153, :166, :174, :216, :233; and one silent re-index: `apps/web/src/components/ib/IbAssumedDialogBook.test.tsx` :115 (passes for the wrong row: listed) |
| The early lines and the take-profit line's kind (Task 7) | `apps/server/test/http-ib-early-orders.test.ts` :61; `apps/server/test/wire-ib-status-orders.test.ts` :37 (`BOOKED_LINE`, used at :127); `packages/telegram/test/ib-orders-early.test.ts` :36; `apps/server/test/ib-orders-view-early.test.ts` :34; `apps/server/test/ib-take-profit-fixture.ts` :15–:16 (`ASSUMED_LINE`, used by `apps/server/test/ib-take-profit-notice.test.ts` :12, :14, :44, :113); `apps/server/test/ib-take-profit-notice.test.ts` :134 (literal high line), :69, :70, :71 (the misfit test); `packages/telegram/test/ib-take-profit.test.ts` :17, :36, :59. Mechanical (typecheck): `packages/telegram/test/ib-take-profit.test.ts` `settled:` → `kind:` at :11, :29, :39, :45, :54 (15 assertions fail only through these fixtures) |
| The `no-close` early sale and one early line per day (Task 8) | 3 tests: `apps/web/src/components/ib/IbPendingPanelEarly.test.tsx` at :62, :70, :85 |
| The provisional line (Task 9) | none |
| The web wording (Task 10) | 5: `apps/web/src/components/ib/IbSettingsModal.test.tsx` :118, :215; `apps/web/src/components/ib/IbSummaryBasis.test.tsx` :72, :88; `apps/web/src/components/ib/IbSummary.test.tsx` :104 |
| Catalog order | `apps/web/src/catalog.test.ts` :36 fails when a web key is appended out of `localeCompare` order: insert each new key in order (not a changed assertion) |

No Korean twin failed: no existing test asserts the Korean of a changed text. The barsOn counts of `apps/server/test/ib-take-profit-notice-settled-more.test.ts` (:56 one call, :66 two calls) failed in the prototype only because it loaded the run's parts twice; Task 3 loads them once, so they stay as they are.

## Where the spec cannot be built as written, and how this plan resolves it

1. **The `highReached` example** (spec, Tests: "a 09:30 candle at 50.20 … the 51.00 row is `uncertain` with `highReached` true"): a 09:30 candle at 50.20 reaches the 04:30 row's take-profit 50.00, which rule 1 then judges `filled`. **Resolution:** the test uses a 09:30 candle at 49.80 (below both prices); the rest of the example stands (high 51.40 → true, 50.80 → false).
2. **`apps/server/test/repos-bars-changed.test.ts` (DB)**: `AGENTS.md`'s test matrix names the DB-gated files `apps/server/test/db*.test.ts` and `apps/server/test/bars-db.test.ts`. **Resolution:** the file is `apps/server/test/db-bars-changed.test.ts`, self-skipping without `TEST_DATABASE_URL` as the others do.
3. **`apps/server/src/http/app.ts` (`HttpRepoSurface`)** in decision 1's Code line: the hook rides inside the repository object and no method signature changes, so nothing in `HttpRepoSurface` changes. **Resolution:** not edited; `getRepos(db, opts)` and `getBarRepos(db, opts)` take the hook.
4. **"`highReached` … not into the logged state's figures"** while `logRow` "leaves out" only `book` and `closePendingDay`: **Resolution:** `logRow` leaves out `closePendingDay` and every `assumedDays[].book`; the rows' `highReached` is written with the rows (a mark, not a figure: the log check compares `FIELDS` only and never `assumedDays`).
5. **The web wire shapes**: the log tab reads `IbAssumedDayDto` from logged states, which never carry `book`, and older rows lack `highReached`. **Resolution:** on the web `IbAssumedRowDto.highReached?`, `IbAssumedDayDto.book?`, `IbPlanDto.closePendingDay?` and `IbPlanDto.takeProfitBooked?` are optional; the dialog reads `day.book ?? day.rows`. The server's types are required.
6. **`Told` "gains its kind in place of `settled`"**: `Told` is a `Pick` of the bot package's `IbTakeProfitView`. **Resolution:** `IbTakeProfitView.settled: boolean` becomes `kind: 'assumed' | 'settled' | 'misfit'` (the renderer picks `ib-take-profit-${kind}`); the bot tests' fixtures follow (mechanical).
7. **`ibAssumeDay` with a null close: "a limit row … or else `uncertain`"**: a limit buy is "never assumed filled" today. **Resolution:** a limit buy stays `not-filled`; a limit sell that is not the judged take-profit is `uncertain`.
8. **`/orders` and `takeProfitBooked`**: `earlyToday` (`apps/server/src/wire/ib-status.ts`) loads the parts with the order day, which after 16:00 is the next trading day, so `takeProfitBookedOn` speaks of the wrong day. **Resolution:** `earlyToday` passes `takeProfitBooked` from the parts' booked take-profit fills dated `today`.
9. **"`ib-take-profit-withdrawn` … `{price}` is the placed take-profit of today's newest sent row"**: that row may have no placed limit take-profit (replaced orders, out of range). **Resolution:** no withdrawn line, the mark is kept (Review Focus 3; a Known limit).
10. **`telegram.md` "if it passes 25 KB"**: Tasks 2, 3 and 7 together bring it to about 25.3 KB, within 300 bytes of the cap. **Resolution:** Task 3 moves "## The take-profit line" to `docs/agentic_dev/strategies/ib/telegram-days.md` (10,523 bytes) and updates the three links to it.
11. **The smoke's hook**: `scripts/e2e.ts` is at 300 lines. **Resolution:** a holder `e2eDaily` in `scripts/e2e-ctx.ts` (34 lines), imported through `scripts/e2e.ts`'s existing import from `./e2e-ctx`; no other story sees a hook.

## Builder's calls

- **Files.** New: `apps/server/src/wire/ib-after-closes.ts`, `scripts/e2e-ib-assumed-closes.ts`, `scripts/e2e-ib-candles-pending.ts`, `apps/web/src/components/ib/IbAssumedOrders.tsx`; tests named in each task (new test files beside the old ones keep every file under ~300 lines). `withdrawTakeProfits` lives in `apps/server/src/wire/ib-take-profit-notice.ts` (spec).
- The hook's log lines: `[ib-after-closes] hook failed:` (a throw inside the repository's call, swallowed), `[ib-after-closes] step failed:` (a queued step), `[ib-after-closes] withdrawal failed:` with `{ runId }`.
- The withdrawn line's broadcast: kind `ib-take-profit`, label `[ib-take-profit] withdrawn line failed:`, `extra: { tradeDate: date }`.
- The provisional line is the last line of its message, after a newline; `renderIbWaiting` adds it as its last part.
- The dialog's mark column is headed with the existing `orderColStatus` ("Status") as `IbAssumedDayTable` does; `ib.assumed.ordersHead` heads the table as a line above it (`data-testid="ibAssumedOrdersHead"`). Every `th` has text (the dialog's accessibility test).
- `IbAssumedLineState.uncertain?: number` is renamed `bookIndex?: number` (the row of `book` the line answers).
- `notifyIbTakeProfit` loads each run's parts once and hands them to `toldOf`.

## Global Constraints

- No migration (the next would be 0042). `IB_ENGINE_VERSION` does not change.
- The run lock rules stay: the hook never runs inside the writer's flow and holds no lock; each run is read and written under its own lock by `sendChangedOrders`; the hook's chain is never awaited by a writer.
- Only unsettled days move or resend: a day settled by a mark or by a booked fill that is not a take-profit fill (`isSettled`) is never re-assumed and never triggers a resend.
- Every new or changed user-facing string in English and Korean, copied verbatim from the task text (the spec's Texts tables); log lines English only. No Chinese or Russian characters anywhere. No particle that depends on the last syllable follows a placeholder. New web keys go into `apps/web/src/i18n/en.json` and `ko.json` in `localeCompare` order.
- No source or test file over ~300 lines (`wc -l` every file you grow; new tests go in new sibling files; `apps/server/test/ib-fakes.ts` at 303 takes one line). `packages/*` never import `apps/*`. Money in bigint myriadths.
- No test is skipped, loosened or weakened. Every changed assertion is listed by its task (file, test, old → new, intent). An existing assertion that fails and is not listed in your task: stop and ask. A test whose meaning would change silently (a test id that now names another row) counts as changed.
- Every task ends with `export PATH=$HOME/.bun/bin:$PATH; bun run typecheck` clean and `bun test` passing (it runs the agent docs checker `scripts/agentic-docs.test.ts`). Tasks 2, 3, 4, 5 also run the DB suite `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. Tasks 2, 3, 5, 7, 9 and 11 also run the smoke `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` from the repo root. A task that changes a shared type or contract fixes every caller and test in the same task.
- **The smoke never goes red:** measured, no rule of Tasks 1 to 10 changes a smoke assertion (1480 under the prototype). Task 11 adds the two stories (green: more than 1480). Any other change of the count is a stop-and-ask.
- Agent docs (`AGENTS.md` "Agent docs"): a behaviour change updates its topic file in the same commit; a new, renamed or removed symbol or file named in a `Code:` line is updated with it; paths repo-root relative in backticks; topic files ≤ 25,600 bytes, indexes ≤ 8,192 (`docs/agentic_dev/strategies/ib/README.md` is at 8,149: no new IB topic file); facts once, linked elsewhere; present tense. `wc -c` every doc you grow.
- Commit style `feat|fix|docs|test|refactor|chore:`.

## Review Focus

1. **A pass's split step stores yesterday's close before the run's morning row is logged** (every 04:30 pass does). Expected: the queued step sends nothing (nothing sent for the day yet, or the orders are the same once the row is there); no second message. Test in Task 2.
2. **"Edit and book" on the not-counted-yet day whose take-profit sale sells every share.** Expected: 422 `ib-cycle-ends` asks first; accepted, the day is marked `manual`, the cycle ends, the next cycle opens. Test in Task 5.
3. **The withdrawn line when the newest sent row has no placed limit take-profit.** Expected: nothing is sent and the mark stays (the line would have no price to name). Test in Task 3.
4. **A not-counted-yet day with a MOC sell, booked with its line's price left empty.** Expected: the client check stops the press on that line's price, nothing is sent. Test in Task 6.
5. **A hook that throws inside the repository, or a ticker written in lower case.** Expected: the write still resolves and is stored; the hook is told the upper-case ticker. Test in Task 2.

---

### Task 1: The engine: one take-profit across identical rows; a null close; `highReached` (decisions 4 and 2's engine part; 200.16, N1)

**Files:**
- Modify: `packages/strategies/src/ib/take-profit.ts` (`partsOf`), `packages/strategies/src/ib/assume.ts` (`IbAssumedRow`, `ibAssumeDay`, `assume`, `judged`), the changed tests below
- Create: `packages/strategies/test/ib-take-profit-merge.test.ts`, `packages/strategies/test/ib-assume-no-close.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/assumed.md` ("## A take-profit is judged by the candles": consecutive rows with an equal placed take-profit (side, type, price, shares) are one part: the first row's moment, the union of their windows, the later row's order; rule 2 reads "one distinct take-profit, first written before 09:30"; "## What a day's close implies for each order": the null close (MOC `filled` with no fill price, LOC `uncertain`, a limit sell from the judgement or `uncertain`, a limit buy `not-filled`, out-of-range `not-placed`; `dayOf` never calls it with a null close) and `highReached`; "## Known limits": the clause "and a second sent row with the same take-profit switches off the daily-high rule for that day" goes)

**Interfaces:**
- Produces:

```ts
// packages/strategies/src/ib/assume.ts
export interface IbAssumedRow {
  order: IbOrder; outcome: IbAssumedOutcome; fillPrice: bigint | null; place: IbDayPlace | null; seen: IbSeen | null
  /** An `uncertain` limit take-profit row whose price the given `high` (the day's, in the day's basis) is at or above; false on every other row and with no high. */
  highReached: boolean
}
export function ibAssumeDay(orders: readonly IbOrder[], close: bigint | null, high: bigint | null, takeProfit?: IbTakeProfitJudgement | null): IbAssumedRow[]
```

- `partsOf` (not exported) folds the parts of the newest row's cycle before candles are dealt out:

```ts
// after `parts` are built (filtered, mapped) and before the candle loop:
// for each part p in order: if the last kept part's takeProfit and p.takeProfit are both non-null and equal on side, type, price and
// shares, the kept part takes p's takeProfit object (the later row's order: ibJudgedOrders compares by identity) and keeps its own sentAt;
// otherwise p is kept. A part with no take-profit (unreadable row, unknown cycle, none placed) is never merged and splits the windows.
```

- `highReached` is set for every row with `outcome === 'uncertain'`, `isTakeProfitLimit(order)`, `high !== null`, `order.price !== null` and `high >= order.price`; else false.

**Changed assertions** (intent: the engine's rows carry `highReached`):
- `packages/strategies/test/ib-assume.test.ts` helpers `filled` :8–:9 and `none` :10: the built row gains `highReached: false` (fixes its 21 assertions in 10 tests: "a LOC buy fills…", "a LOC sell fills…", "the high does not decide a LOC order", "a MOC order always fills…", "a limit sell fills at its own price…", "a stored high alone decides…", "without a stored high…", "a limit buy is never assumed filled", "an order outside the acceptance range…", "the forced-minimum and big-number remarks change nothing").
- `packages/strategies/test/ib-take-profit-rows.test.ts` "ibAssumeDay: an after-close judgement fills…" :178 and :179–:181: each expected row gains `highReached: false`; "ibAssumeDay: the judgement decides over the daily high, both ways" :186–:188: the expected row gains `highReached: true` (intent: an `uncertain` judgement with the day's high 53.00 at or above the order's 52.10); "ibAssumeDay: with no judgement, undefined and null give today's rows" :197: gains `highReached: false`.
- `apps/server/test/ib-pending-days.test.ts` "the newest sent row of the date is read, a resend over the morning" :19 and "a stored high below its close counts as none" :77: the expected row gains `highReached: false`.

- [ ] **Step 1: Failing tests.**

```ts
// ib-take-profit-merge.test.ts (helpers as in ib-take-profit-rows.test.ts: T, OPEN, P1 = 521_000n, P2 = 500_000n, tp, row, bar, judge)
const SAME = [row(4, 30, [tp(P1)]), row(4, 33, [tp(P1)])]
test('two rows with the same take-profit before 09:30 and a price only the day\'s high shows: filled by the day\'s high', ...)
// const j = judge(SAME, [bar(10, 0, 'regular', 400_000n)], P1 + 1n)
// expect(j).toEqual({ order: tp(P1), outcome: 'filled', place: 'before-close', seen: { by: 'day-high' } }); expect(j!.order).toBe(SAME[1]!.orders![0])
test('a second row with another take-profit keeps the day uncertain', ...)
// judge([row(4, 30, [tp(P1)]), row(4, 33, [tp(P2)])], [bar(10, 0, 'regular', 400_000n)], P1 + 1n) toEqual { order: tp(P2), outcome: 'uncertain', place: null, seen: null }
test('a merged part\'s candles before and after the second row both count for rule 1', ...)
// const late = [row(4, 30, [tp(P1)]), row(11, 0, [tp(P1)])]
// judge(late, [bar(9, 0, 'pre', P1)]) toMatchObject { outcome: 'filled', seen: { by: 'candle', startAt: T(9, 0), session: 'pre' } }
// judge(late, [bar(12, 0, 'regular', P1)]) toMatchObject { outcome: 'filled', seen: { by: 'candle', startAt: T(12, 0), session: 'regular' } }
test('an unreadable row between two equal ones splits them', ...)
// judge([row(4, 30, [tp(P1)]), row(4, 31, null), row(4, 33, [tp(P1)])], [bar(10, 0, 'regular', 400_000n)], P1 + 1n) toMatchObject { outcome: 'uncertain' }
test('ibJudgedOrders keeps the newest row\'s list', ...)
// const j = judge(SAME, [bar(10, 0, 'regular', P1)]); const out = ibJudgedOrders(SAME, j); expect(out).toEqual([tp(P1)]); expect(out[0]).toBe(SAME[1]!.orders![0])

// ib-assume-no-close.test.ts
test('a null close: a MOC fills with no price, a LOC is uncertain, a limit buy is not filled, out of range is not placed', ...)
// ibAssumeDay([moc sell 'reverse-sell' 4, loc buy 'main' 314_000n 12, limit buy 'main' 314_000n 12, loc buy 'ladder' 200_000n 1 ['below-range']], null, null) toEqual
// [{ order: moc, outcome: 'filled', fillPrice: null, place: 'close', seen: null, highReached: false },
//  { order: loc, outcome: 'uncertain', fillPrice: null, place: null, seen: null, highReached: false },
//  { order: limitBuy, outcome: 'not-filled', fillPrice: null, place: null, seen: null, highReached: false },
//  { order: below, outcome: 'not-placed', fillPrice: null, place: null, seen: null, highReached: false }]
test('a null close: the limit take-profit is the judgement\'s, else uncertain', ...)
// tp = limit sell 'take-profit' 362_000n 15; filled judgement { order: tp, outcome: 'filled', place: 'before-close', seen: { by: 'candle', startAt: 1, session: 'regular' } }
// ibAssumeDay([tp], null, null, filled)[0] toEqual { order: tp, outcome: 'filled', fillPrice: 362_000n, place: 'before-close', seen: <that seen>, highReached: false }
// ibAssumeDay([tp], null, null)[0] toEqual { order: tp, outcome: 'uncertain', fillPrice: null, place: null, seen: null, highReached: false }
test('highReached: an uncertain take-profit whose price the day\'s high reached while another row was live', ...)
// rows = [row(4, 30, [tp(500_000n)]), row(10, 0, [tp(510_000n)])]; bars = [bar(9, 30, 'regular', 498_000n)]
// const j = ibJudgeTakeProfit({ rows, bars, high: 514_000n, regularOpenAt: OPEN }); expect(j!.outcome).toBe('uncertain')
// ibAssumeDay(ibJudgedOrders(rows, j), 505_000n, 514_000n, j)[0] toMatchObject { outcome: 'uncertain', highReached: true }
// with high 508_000n (judged with high 508_000n): highReached false; a filled row: false; ibAssumeDay(orders, 505_000n, null, j): false
```

- [ ] **Step 2:** `bun test packages/strategies`; expected FAIL (the new files).
- [ ] **Step 3: Implement** the interfaces, the listed changes and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS (8320 + new).
- [ ] **Step 5: Commit.** `git commit -m "feat: IB engine: one take-profit across identical sent rows, a null close and highReached"`

---

### Task 2: A changed daily close or high resends through the gained-candles step (decision 1; 165.1)

**Files:**
- Modify: `apps/server/src/db/repos-bars.ts` (`DailyChanged`, `getBarRepos`, `upsertClose`, `upsertBars`), `apps/server/src/db/repos.ts` (`getRepos`), `apps/server/src/wire/ib-after-candles.ts` (`resendAfterCandles`, `gainedSale`, `tellWaiting`, a new `touchesUnsettled`), `apps/server/src/main.ts`
- Create: `apps/server/src/wire/ib-after-closes.ts`, `apps/server/test/db-bars-changed.test.ts` (DB), `apps/server/test/ib-after-closes.test.ts`, `apps/server/test/ib-after-closes-more.test.ts` (if the first passes ~300 lines)
- Docs: `docs/agentic_dev/shared/prices-and-closes.md` ("## `price_history`: one daily row per ticker and day": the two writers report the dates whose row is new or whose close or high differs (a high not given is no change; open and low not compared) through `onDailyChanged`; `upsertMany` and the split refresh (`priceSplitRepo.record`) report nothing; `Code:` gains `DailyChanged`), `docs/agentic_dev/shared/candles-job.md` ("## After the tickers: messages and three Infinite Buying steps": one sentence that the after-candles step is also fed by changed daily prices, linking `telegram.md`'s section), `docs/agentic_dev/strategies/ib/telegram.md` ("## Orders sent again after a past day gains candles": fed also by `makeDailyChangedHook` with `daily: true`: one queued step at a time, never awaited by the writer; only a run with a reported day it has not settled is served; `gainedSale` accepts the day's high too; `Code:` gains `apps/server/src/wire/ib-after-closes.ts` (`makeDailyChangedHook`) and `touchesUnsettled`), `docs/agentic_dev/strategies/ib/assumed.md` ("## An assumed day": a settled day is never re-assumed whatever its close; the partly booked day: only a take-profit fill leaves its day assumed, its other rows follow the new close; "## Known limits": the first line's clause "and a past day's assumption can move when its close or a split is stored late" becomes "and an assumption that moves without changing today's orders is told only by the next orders message")

**Interfaces:**
- Produces:

```ts
// apps/server/src/db/repos-bars.ts
/** Told the dates (ascending, distinct) of a ticker (normalized) whose stored daily row a write made new or whose close or high it changed. */
export type DailyChanged = (ticker: string, dates: ISODate[]) => void
export function getBarRepos(db: Db, opts?: { sleep?: (ms: number) => Promise<void>; random?: () => number; onDailyChanged?: DailyChanged })
// apps/server/src/db/repos.ts
export function getRepos(db: Db, opts?: { onDailyChanged?: DailyChanged })
// apps/server/src/wire/ib-after-candles.ts
export async function resendAfterCandles(deps: DayDeps, gained: Record<string, ISODate[]>, stillCurrent?: () => boolean, opts?: { daily?: boolean }): Promise<number>
// apps/server/src/wire/ib-after-closes.ts
export interface DailyChangedHook { (ticker: string, dates: ISODate[]): void; /** Resolves when every step queued so far has run. */ idle(): Promise<void> }
export function makeDailyChangedHook(deps: DayDeps): DailyChangedHook
```

- Repository rules: with no hook the writers do exactly what they do today (no extra read). With a hook: read the stored `close`, `high` of the rows about to be written (one `select … where ticker = ? and trade_date in (…)` per ticker), write, then call the hook once per ticker with the changed dates; a throw of the hook is caught and logged, the write resolves. `upsertClose` reports when the row is new, the close differs, or `high` is a value and differs. `upsertBars` reports per date when the row is new or its close or high differs.
- The hook: each call appends one step to a promise chain (never awaited by the caller): `resendAfterCandles(deps, { [ticker]: dates }, () => true, { daily: true })`, its errors logged as `[ib-after-closes] step failed:`; the chain goes on. Task 3 adds the withdrawal before the resend.
- `resendAfterCandles` with `daily: true`: before `sendChangedOrders`, `touchesUnsettled(run, deps, read, dates)` reads `loadIbParts(run, deps.repos, orderDay(read.now))` unlocked and answers whether some sent day `s` of the parts has `dates.has(s.tradeDate)`, `s.tradeDate >= cycle.startDate`, `s.tradeDate < parts.assumeBefore` and `!isSettled(parts, s.tradeDate)` (the not-counted-yet day and a `no-close` day included); false → the run is skipped. `gainedSale(plan, dates, daily)` also accepts `r.seen?.by === 'day-high'` when `daily`. Without `daily` nothing changes (`apps/server/test/ib-after-candles*.test.ts` stay as they are).
- `main.ts`: `let dailyChanged: DailyChanged | null = null`; `getRepos(db, { onDailyChanged: (ticker, dates) => dailyChanged?.(ticker, dates) })`; after `dayDeps` is built, `dailyChanged = makeDailyChangedHook(dayDeps)`.

**Changed assertions:** none (measured).

- [ ] **Step 1: Failing tests.**

```ts
// db-bars-changed.test.ts (DB; skips without TEST_DATABASE_URL; its own ticker, rows deleted after)
test('upsertClose reports a new row, a changed close and a changed high, and nothing for the same figures or a missing high', ...)
// calls: [] → upsertClose({ ticker: 'g7chg', tradeDate: D, close: 100n, high: 110n }) → [['G7CHG', [D]]]; same again → none;
// close 101n → [D]; high 111n → [D]; { close: 101n } with no high → none; { close: 101n, high: null } → none
test('upsertBars reports per date, and the split refresh and upsertMany report nothing', ...)
// upsertBars([D1 same, D2 new close]) → [['G7CHG', [D2]]]; priceSplitRepo.record(split, bars changing D1) → none; upsertMany([{ D1, close: 1n }]) → none
test('a hook that throws: the write is stored and resolves; the ticker is told upper case', ...)
// hook throws → await upsertClose(...) resolves; listForTicker shows the close; console.error called with '[ib-after-closes] hook failed:'

// ib-after-closes.test.ts (fakes; the setup of apps/server/test/ib-after-candles-fixture.ts; the hook called directly after the fake close is written; then await hook.idle())
test('a corrected close of an unsettled assumed day stored after the 04:30 send sends the replacement once', ...)
// 04:30 morning row of D2 sent with D1's LOC main filled at 310.20; close of D1 rewritten to 315.00 (above the main price): hook('TQQQ', [D1])
// → one message starting with t('ib-orders-replace', 'en'), one new 'resend' row, the page's sent 'same'; a second hook with the same dates: nothing
test('a corrected close of a day settled by a mark, or by a typed LOC fill, sends nothing', ...)
test('a booked take-profit fill leaves the day assumed: its LOC buy flips with the new close and resends; the booked fill is untouched', ...)
test('the same figures stored again send nothing', ...)          // hook not called by the fake; and hook with an unchanged close: no message, no row
test('two hooks in a row run one after the other', ...)         // a send that blocks until released: the second step starts only after the first resolves
test('a failing step is logged and the next runs', ...)          // ibRunRepo.list throws once → '[ib-after-closes] step failed:'; the next hook sends
test('a change that makes the plan wait on a day-high sale tells settle-waiting once', ...)  // high corrected to reach the take-profit that sells out → ib-waiting-after-candles once, mark settle-waiting
test('a close stored by the pass before the run\'s morning row sends nothing', ...)  // Review Focus 1: hook queued, then the morning row logged; idle → no second message
```

- [ ] **Step 2:** `bun test apps/server/test/ib-after-closes.test.ts`, then the DB file with `TEST_DATABASE_URL`; expected FAIL.
- [ ] **Step 3: Implement** the interfaces and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the DB suite, the smoke (1480); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB: a changed daily close or high sends the changed orders of unsettled days"`

---

### Task 3: A take-profit taken back is told, today and on past days (decision 6; 200.6)

**Files:**
- Modify: `apps/server/src/domain/ib/repo-types.ts` (`IbDayNoticeRepo.remove`), `apps/server/src/db/repos-ib.ts` (`ibDayNoticeRepo.remove`), `apps/server/test/ib-fakes.ts` (fake `remove`, one line), `apps/server/src/wire/ib-take-profit-notice.ts` (`withdrawTakeProfits`, `notifyIbTakeProfit`, `toldOf` takes loaded parts), `apps/server/src/wire/ib-after-closes.ts` (the withdrawal before the resend), `packages/telegram/src/ib-take-profit.ts` (`renderIbTakeProfitWithdrawn`), `packages/telegram/src/ib.ts` (re-export), `packages/telegram/src/i18n-ib-take-profit.ts`, the changed test below
- Create: `apps/server/test/ib-take-profit-withdraw.test.ts`, `apps/server/test/ib-after-closes-withdraw.test.ts`, `packages/telegram/test/ib-take-profit-withdrawn.test.ts`; `apps/server/test/db-ib-day-notices.test.ts` gains one test
- Docs: move "## The take-profit line" from `docs/agentic_dev/strategies/ib/telegram.md` to `docs/agentic_dev/strategies/ib/telegram-days.md` unchanged, then update its links (`docs/agentic_dev/shared/candles-job.md`, `docs/agentic_dev/strategies/ib/history.md`, `docs/agentic_dev/strategies/ib/telegram.md` "## The early take-profit line"; grep `the-take-profit-line`); in it: the withdrawal (`withdrawTakeProfits`: the dates it serves, the judgement it reads, the two texts, the mark removed only after a copy was recorded, the two callers, at worst two lines when they race); `Code:` gains `withdrawTakeProfits`, `renderIbTakeProfitWithdrawn`. `telegram.md` "## Marks in ib_day_notices": a `take-profit` mark is removed when its line is taken back (`remove`); "## Known limits": the line "Today's candles can be rewritten by a later run…" goes. `telegram.md` and `telegram-days.md` sizes checked.

**Interfaces:**
- Produces:

```ts
// apps/server/src/domain/ib/repo-types.ts — IbDayNoticeRepo gains:
/** Forgets that the owner was told; no row is no error. */
remove(runId: number, tradeDate: ISODate, kind: IbDayNoticeKind): Promise<void>
// apps/server/src/wire/ib-take-profit-notice.ts
/** The told take-profits of `dates` that the stored prices no longer show reached: one withdrawn line each, the mark removed. Answers the lines told. */
export async function withdrawTakeProfits(deps: DayDeps, run: IbRunRow, dates: readonly ISODate[]): Promise<number>
// packages/telegram/src/ib-take-profit.ts
export function renderIbTakeProfitWithdrawn(v: { name: string; ticker: string; price: bigint; date: string; today: boolean }, lang: Lang): string
```

- `withdrawTakeProfits` sketch:

```ts
// marked = distinct dates with ibDayNoticeRepo.has(run.id, d, 'take-profit'); none → 0 (no parts read)
// parts = loadIbParts(run, deps.repos, orderDay(nyNowOf(deps))); cycle = latest; priceSplits = priceSplitsOf(parts.priceSplits, parts.corrections)
// bars = deps.repos.priceBarRepo.barsOn(run.ticker, marked)   // a marked day's candles are read whatever its settle state
// for each date ascending: skip when date !== today && (date < cycle.startDate || isSettled(parts, date))
//   sent = parts.sent day of date (none → skip); { orders, judgement } = judgeDay({ date, rows: sent.rows, bars, stored: closes of date, priceSplits })
//   judgement?.outcome === 'filled' → skip (still reached; a settle or booking meanwhile is no withdrawal)
//   tp = the newest row's placed limit take-profit (orders?.find(kind 'take-profit', type 'limit', price !== null)); none → skip, the mark stays
//   broadcast renderIbTakeProfitWithdrawn({ name, ticker, price: tp.price, date, today: date === today }); recorded < 1 → the mark stays
//   else ibDayNoticeRepo.remove(run.id, date, 'take-profit'); count it
```

- `notifyIbTakeProfit`, per active or paused run: load the parts once (`loadIbParts(run, deps.repos, order)`), `a = assumption(parts, cycle)`, `await withdrawTakeProfits(deps, run, [today, ...a.days.map((d) => d.date), ...(a.notCountedYet === null ? [] : [a.notCountedYet])])`, then the existing checks (a sent row today, no mark) and `toldOf` with the same parts. The `barsOn` counts of `apps/server/test/ib-take-profit-notice-settled-more.test.ts` stay 1 and 2.
- The hook's step: for each active or paused run whose `normTicker(run.ticker) === ticker`, `withdrawTakeProfits(deps, run, dates)` (errors logged `[ib-after-closes] withdrawal failed:` with `{ runId }`), then the resend.
- Texts (`IB_TAKE_PROFIT_CATALOG`), verbatim:
  - `ib-take-profit-withdrawn`: en `{name} ({ticker}): corrected price data no longer shows today's take-profit price {price} reached. The earlier line about it no longer holds: nothing is assumed sold today. If the order filled, book it on the run's page.` ko `{name} ({ticker}): 가격 데이터가 수정되어 오늘의 익절 가격 {price}에 도달한 것으로 더 이상 보이지 않습니다. 앞서 보낸 안내는 더 이상 맞지 않으며, 오늘 매도된 것으로 가정하는 것은 없습니다. 주문이 체결되었다면 런 페이지에서 기록하세요.`
  - `ib-take-profit-withdrawn-day`: en `{name} ({ticker}): corrected price data no longer shows the take-profit price {price} of {date} reached. The earlier line about it no longer holds: nothing is assumed sold that day. If the order filled, book it on the run's page.` ko `{name} ({ticker}): 가격 데이터가 수정되어 {date} 익절 가격 {price}에 도달한 것으로 더 이상 보이지 않습니다. 앞서 보낸 안내는 더 이상 맞지 않으며, 그날 매도된 것으로 가정하는 것은 없습니다. 주문이 체결되었다면 런 페이지에서 기록하세요.`

**Changed assertions:**
- `packages/telegram/test/ib-take-profit.test.ts` "the four texts are in the shared catalog…" :59–:61: the sorted key list gains `'ib-take-profit-withdrawn'`, `'ib-take-profit-withdrawn-day'` (intent: every key of the catalog is listed; the test's name says "the texts"). Task 7 adds `'ib-take-profit-misfit'` to the same list.

- [ ] **Step 1: Failing tests.**

```ts
// ib-take-profit-withdraw.test.ts (the setup of apps/server/test/ib-take-profit-fixture.ts; WED, REACHED, ASSUMED_LINE)
test('a lowered candle after a told line sends the withdrawn line once and removes the mark', ...)
// candle 10:00 REACHED → step 1, marked; the same candle rewritten to 515_000n → step → t.sent.at(-1) ===
// "Tq (TQQQ): corrected price data no longer shows today's take-profit price $52.10 reached. The earlier line about it no longer holds: nothing is assumed sold today. If the order filled, book it on the run's page."
// marked false; a third step sends nothing
test('a later run that shows the price reached again tells the line again', ...)   // candle back to REACHED → ASSUMED_LINE again, marked true
test('a day settled meanwhile with the price still reached sends no withdrawal', ...)
test('a broadcast that recorded nothing keeps the mark, and the next run tries again', ...)
test('a newest sent row with no placed take-profit: no line, the mark stays', ...)   // Review Focus 3
// ib-after-closes-withdraw.test.ts
test('a day-high line told for D in the evening, its high corrected below the price at 05:00 on D+1: one withdrawn-day line about D, the mark gone', ...)
// text: "Tq (TQQQ): corrected price data no longer shows the take-profit price $52.10 of <D> reached. The earlier line about it no longer holds: nothing is assumed sold that day. If the order filled, book it on the run's page."
// then the 06:00 pass's same figures (hook not called) and a candle run (notifyIbTakeProfit): no second line
test('the same correction on a day the owner settled meanwhile sends nothing', ...)
test('a broadcast that recorded nothing keeps the mark; the next changed write tries again', ...)
// ib-take-profit-withdrawn.test.ts — both texts en/ko, every placeholder filled, no '{' left, Korean present
// db-ib-day-notices.test.ts — 'remove forgets a mark; a missing one is no error' (put, remove → has false; remove again resolves)
```

- [ ] **Step 2:** run the new files; expected FAIL.
- [ ] **Step 3: Implement** the interfaces, the listed change and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the DB suite, the smoke (1480); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB: a told take-profit that the stored prices no longer show reached is taken back once"`

---

### Task 4: Every order of a day with its outcome: `book`, the close-pending day, `takeProfitBooked` (decision 2's server view; 200.3's state)

**Files:**
- Modify: `apps/server/src/domain/ib/assumed.ts` (`IbAssumedDayRow`, `IbAssumedDay`, `IbAssumption`, `dayOf`, `assumption`), `apps/server/src/domain/ib/assumed-views.ts` (`IbAssumedRowView`, `IbAssumedDayView`, `dayView`, `assumedForPlan`), `apps/server/src/domain/ib/view.ts` (`IbPlanView`, `planView`), `apps/server/src/domain/ib/day-log.ts` (`IbAssumedDayDto`, `IbPlanDto`, `logRow`), `apps/server/src/domain/ib/log-check.ts` (`assumedBefore`), the changed tests below
- Create: `apps/server/test/ib-assumed-views-book.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/assumed.md` ("## An assumed day": `book` (every order of the day as judged with its outcome: the rows of an unflagged or `misfit` day; for `no-close` and `old-cycle` days `ibAssumeDay` with the stored close and high, or none; empty for `bad-log`; a booked take-profit `booked`), `closePending` (the not-counted-yet day shaped as an assumed day: close and high null, flag null, rows and fills empty, `open` false, its `book`), `takeProfitBookedOn`; `Code:` gains them), `docs/agentic_dev/strategies/ib/day-log.md` ("## What the log records and what reads it back": `logRow` leaves out `closePendingDay` and each day's `book`; `takeProfitBooked` is logged (an older row lacks it: false); the rows' `highReached` is logged), `docs/agentic_dev/strategies/ib/api.md` ("## Runs": the plan's `closePendingDay`, `takeProfitBooked`, each assumed day's `book`, each row's `highReached`)

**Interfaces:**
- Produces:

```ts
// apps/server/src/domain/ib/assumed.ts
export interface IbAssumedDayRow { order: IbOrder; outcome: IbAssumedOutcome | 'booked'; fillPrice: bigint | null; feeCents: number | null; place: IbDayPlace | null; seen: IbSeen | null; highReached: boolean }
export interface IbAssumedDay { date; close; high; flag; rows; fills; open; /** Every order of the day as judged with its outcome; never makes a fill. */ book: IbAssumedDayRow[] }
export interface IbAssumption { days: IbAssumedDay[]; notCountedYet: ISODate | null; early: IbEarlyDay[]; closePending: IbAssumedDay | null; takeProfitBookedOn: boolean }
// apps/server/src/domain/ib/assumed-views.ts
export interface IbAssumedRowView { /* as today */ highReached: boolean }
export interface IbAssumedDayView { /* as today */ book: IbAssumedRowView[] }
export function assumedForPlan(a: IbAssumption, orderDate: ISODate): {
  assumedDays: IbAssumedDayView[]; notCountedYet: ISODate | null; early: IbEarlyView[]; closePendingDay: IbAssumedDayView | null; takeProfitBooked: boolean
}
// apps/server/src/domain/ib/view.ts — IbPlanView gains closePendingDay: IbAssumedDayView | null; takeProfitBooked: boolean;
// planView's input gains closePendingDay?: IbAssumedDayView | null; takeProfitBooked?: boolean (absent: null, false) — every caller that spreads assumedForPlan passes them
// apps/server/src/domain/ib/day-log.ts
export type IbAssumedDayDto = Omit<IbAssumedDayView, 'close' | 'high' | 'rows' | 'book'> & { close: string | null; high: string | null; rows: IbAssumedRowDto[]; book: IbAssumedRowDto[] }
export type IbPlanDto = Omit<IbPlanView, /* as today */ | 'closePendingDay'> & { /* as today */ closePendingDay: IbAssumedDayDto | null }
```

- `dayOf`: `bad-log` first (`book: []`); otherwise judge the day (`judgeDay` as today) and build the rows with `ibAssumeDay(judged.orders!, close, high, judged.judgement)`, mapped as today plus `highReached` (a filled row with no fill price, only on a null close, keeps `outcome: 'filled'`, `place: 'close'`, `fillPrice: null`, `feeCents: null`); then `old-cycle` and `no-close` return flagged with `rows: []`, `fills: []`, `book` = those rows; an unflagged day has `book` = `rows`; a `misfit` day keeps its `book`.
- `assumption`: `closePending` = `dayOf` of the not-counted-yet day's sent orders with `stored: undefined`, then `{ ...that, flag: null, rows: [], fills: [], open: false }` (null when there is no such day); `takeProfitBookedOn = takeProfitDays.has(parts.assumeBefore)`; a cycle that is not the latest: `closePending: null`, `takeProfitBookedOn: false`. `assumedBefore` (log check) sets both so.
- `logRow`: `const { orders, explain, closePendingDay, ...state } = plan`; each `state.assumedDays` entry without `book` (map only when `assumedDays` is present: `apps/server/test/ib-day-delivery-cases.ts` hands a partial plan).

**Changed assertions** (intent: the shapes carry the new fields; values as the rows say):
- `apps/server/test/ib-assumed.test.ts`: "assumes the day from its sent orders and close" :29–:… → the expected assumption gains `closePending: null`, `takeProfitBookedOn: false`, the day `book` equal to its four rows, each row `highReached: false`; "a mark settles the day" :95, "a day before assume_from…" :143, "today is not assumed…" :148, "a day of an earlier cycle…" :176, "a paused or skipped day…" :202 → `{ days: [], notCountedYet: null, early: [], closePending: null, takeProfitBookedOn: false }`; "a booked take-profit fill leaves the day assumed…" :125 and "the resend of a day replaces its morning orders" :187 → rows gain `highReached: false`; the test at :205–:206 → the day gains `book: []`, the assumption `closePending: null, takeProfitBookedOn: false`.
- `apps/server/test/ib-cycles-assumed.test.ts` :88 → with `closePending: null, takeProfitBookedOn: false`; "the not-counted-yet day before the end morning makes the cycle wait" :116 → `closePending: { date: A_DAY, close: null, high: null, flag: null, rows: [], fills: [], open: false, book: [{ order: <the LOC main 295_000n ×2>, outcome: 'uncertain', fillPrice: null, feeCents: null, place: null, seen: null, highReached: false }, { order: <the take-profit 340_000n ×10>, outcome: 'booked', fillPrice: null, feeCents: null, place: null, seen: null, highReached: false }] }, takeProfitBookedOn: false` (intent: the not-counted-yet day with its booked take-profit).
- `apps/server/test/ib-assumed-views.test.ts` helper :14 gains `highReached: false` (mechanical); :33, :52 → each day gains `book` equal to its rows; :75 (a flagged day and a misfit day) → the `bad-log`… day's `book: []`, the `no-close` day's `book: [<main LOC 314_000n ×12, outcome 'uncertain'>]`, the misfit day's `book` equal to its rows.
- `apps/server/test/ib-assumed-prices.test.ts` :80, `apps/server/test/ib-assumed-candles.test.ts` :100 → the row gains `highReached: false`.
- `apps/server/test/ib-assumed-flags.test.ts` "bad-log" :16 → `book: []`; "old-cycle" :40 → `book: [<the BUY row filled at 310_200n with its fee, place 'close'>]`; "misfit" :96 → `book` equal to its rows; rows gain `highReached: false`.
- `apps/server/test/ib-assumed-booked.test.ts` :25 and :34 → each day gains `book` equal to its rows, rows `highReached: false`.
- `apps/server/test/ib-day-assumed-log.test.ts` helper `filledDay` :13–:16 (used at :31, :52, :72) and `apps/server/test/ib-day-assumed-fills.test.ts` :127–:130: the logged row gains `highReached: false` (no `book`: the logged state leaves it out).
- `apps/server/test/ib-day.test.ts` :38–:39: `const { orders: _o, explain: _e, closePendingDay: _c, ...state } = plan` (intent: the logged state is the plan without `closePendingDay`).
- `apps/server/test/ib-log-check.test.ts` :107, `apps/server/test/http-ib-log-assumed.test.ts` :41 and :49: the compared plan days are `….assumedDays.map(({ book: _b, ...d }) => d)` (intent: a logged day is the plan's day without `book`).
- `apps/server/test/http-ib-runs-assumed.test.ts` :35: `MONDAY` gains `book` equal to its four rows and each row `highReached: false`.
- Mechanical: `apps/server/test/wire-ib-actions.test.ts` :159 gains `book: []`.

- [ ] **Step 1: Failing tests** (`ib-assumed-views-book.test.ts`, on `assumedSetup()` of `apps/server/test/ib-assumed-fixture.ts`):

```ts
test('book equals rows for an unflagged and a misfit day', ...)
test('a no-close day\'s book is judged with a null close: MOC filled with no price, LOC uncertain, a candle-seen take-profit filled', ...)
test('a bad-log day lists none', ...)
test('closePendingDay: MOC likely, LOC uncertain, the take-profit from the candles, a booked take-profit booked', ...)
// assumedForPlan(a, A_NEXT).closePendingDay toMatchObject { date: A_DAY, close: null, high: null, flag: null, rows: [], book: [...] }
test('takeProfitBooked is true with a take-profit fill dated the order day, else false', ...)
test('neither book nor closePendingDay is in logRow\'s state; takeProfitBooked and highReached are', ...)
// JSON.parse(logRow('morning', id, 1, plan).stateJson): no 'closePendingDay' key, assumedDays[0] has no 'book', takeProfitBooked === false, assumedDays[0].rows[0].highReached === false
```

- [ ] **Step 2:** run it; expected FAIL.
- [ ] **Step 3: Implement** the interfaces, the listed changes and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the DB suite; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB plan view: every order of a day with its outcome, the day not counted yet and a booked take-profit"`

---

### Task 5: "Edit and book" on the day not counted yet (decision 2; 200.2)

**Files:**
- Modify: `apps/server/src/domain/ib/settle.ts` (`settleByHand`), `apps/server/test/http-ib-settle-by-hand.test.ts` (the changed test)
- Create: `apps/server/test/http-ib-settle-by-hand-pending.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/settles.md` ("## "Edit and book"": the day is an assumed day of the latest cycle or the assumption's `closePending` day (the newest finished day with sent orders and no stored close); the order day stays `ib-day-not-assumed`; once marked, the close stored later changes nothing and its early sale stops counting; the dialog lists `book` (link to `web-entries.md`); "## Known limits": the "did not fill" line goes if present), `docs/agentic_dev/strategies/ib/api.md` ("## Settles": `PUT /runs/:id/assumed/:date` accepts the not-counted-yet day), `docs/agentic_dev/strategies/ib/assumed.md` ("## Known limits": the line "No way to say "it did not fill" before the day's close is counted…" goes)

**Interfaces:**
- Consumes: `IbAssumption.closePending` (Task 4).
- `settleByHand`: `const a = assumption(parts, cycle); const assumed = a.days.find((d) => d.date === day) ?? (a.closePending?.date === day ? a.closePending : undefined)`; the rest unchanged (a day with no rows takes the newest sent row's orders for `limitFirst`).

**Changed assertions:**
- `apps/server/test/http-ib-settle-by-hand.test.ts` "refuses the day that is not counted yet and a day of an earlier cycle" :108–:122 → renamed "books the day not counted yet; refuses a day of an earlier cycle": first `[FRI, refused('ib-cycle-closed')]` with `s.stored()` unchanged; then `s.settleByHand(A_NEXT, [])` → `{ status: 201, body: { ids: [], resent: false, delivered: false } }` and `s.f.ib.settled` has a mark `{ tradeDate: A_NEXT, how: 'manual' }` (intent: decision 2 opens the not-counted-yet day; the earlier-cycle refusal stays).

- [ ] **Step 1: Failing tests** (`http-ib-settle-by-hand-pending.test.ts`, on `assumedHttp('…T21:30:00Z')` at 16:30 New York of D with orders sent for D and no close of D):

```ts
test('books the day not counted yet with lines, and with nothing filled', ...)       // 201; fills stored as manual dated D; mark manual
test('its early sale stops counting once marked', ...)                              // candle REACHED → plan.early has D assumed; after the press: no early entry for D, books without the sale
test('the close stored later changes nothing for that day', ...)                    // close of D stored after → assumedDays has no D; the books equal those before the close
test('the order day is still refused, and an earlier cycle\'s day still', ...)      // the order day → 422 ib-day-not-assumed
test('a take-profit sale that sells every share asks the cycle-end question first', ...)  // Review Focus 2: 422 ib-cycle-ends; with acceptCycleEnd: 201, cycles [1, 2]
```

- [ ] **Step 2:** run it; expected FAIL.
- [ ] **Step 3: Implement**, the listed change and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the DB suite, the smoke (1480); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB \"Edit and book\" on the finished day whose close is not stored yet"`

---

### Task 6: The dialog lists every order of the day with its mark (decision 2's web)

**Files:**
- Modify: `apps/web/src/api.ib.assumed.types.ts`, `apps/web/src/api.ib.types.ts`, `apps/web/src/components/ib/ibAssumedText.ts` (`assumedMarkText`), `apps/web/src/components/ib/IbAssumedDialog.tsx`, `apps/web/src/components/ib/IbAssumedLine.tsx` (`bookIndex`), `apps/web/src/components/ib/IbPendingPanel.tsx` (the not-counted-yet day's button), `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`, the changed tests below
- Create: `apps/web/src/components/ib/IbAssumedOrders.tsx`, `apps/web/src/components/ib/ibAssumedTextMark.test.ts`, `apps/web/src/components/ib/IbAssumedDialogOrders.test.tsx`, `apps/web/src/components/ib/IbPendingPanelPending.test.tsx`
- Docs: `docs/agentic_dev/strategies/ib/web-entries.md` ("## The Pending tab: assumed days and the settles": the not-counted-yet line's "Edit and book" opens the dialog with `closePendingDay`; the dialog's table "Orders sent that day" (`book`), the marks (filled → likely; not-filled → unlikely; uncertain → `highReached` "Not known: the day's high reached it…", the close-pending day "Not known: the close is not stored yet", a stored high "Unlikely…: no stored price of the day reached it", else "Not known"; not-placed and booked as their outcome texts), the ticks (likely start ticked with their line; ticking adds a line at the order's price, a MOC with an empty price; unticking removes it; no tick on `booked`), the two hints; `Code:` gains `IbAssumedOrders`, `assumedMarkText`)

**Interfaces:**
- Consumes: the server's `book`, `closePendingDay`, `highReached` (Task 4).
- Produces:

```ts
// apps/web/src/api.ib.assumed.types.ts
IbAssumedRowDto.highReached?: boolean   // absent in a log written before it
IbAssumedDayDto.book?: IbAssumedRowDto[] // absent in a logged state
// apps/web/src/api.ib.types.ts — IbPlanDto gains
closePendingDay?: IbAssumedDayDto | null; takeProfitBooked?: boolean
// apps/web/src/components/ib/ibAssumedText.ts
export function assumedMarkText(t: Translate, row: Pick<IbAssumedRowDto, 'outcome' | 'highReached'>, day: { high: string | null; closePending: boolean }): string
// apps/web/src/components/ib/IbAssumedOrders.tsx
export function IbAssumedOrders(p: { rows: readonly IbAssumedRowDto[]; high: string | null; closePending: boolean; ticked: (i: number) => boolean; onTick: (i: number, on: boolean) => void }): JSX.Element
// test ids: row ibAssumedOrder-{i}, mark cell ibAssumedMark-{i}, tick ibAssumedTick-{i} (i = index in book; none on a booked row); heading ibAssumedOrdersHead
// apps/web/src/components/ib/IbAssumedDialog.tsx — IbAssumedDialogProps gains closePending?: boolean; `book = day.book ?? day.rows`
// apps/web/src/components/ib/IbAssumedLine.tsx — IbAssumedLineState.uncertain?: number → bookIndex?: number
```

- `assumedMarkText`: `filled` → `ib.assumed.mark.likely`; `not-filled` → `ib.assumed.mark.unlikely`; `not-placed`, `booked` → `ib.assumed.outcome.<outcome>`; `uncertain`: `highReached` → `ib.assumed.mark.unknownHighReached`, else `closePending` → `ib.assumed.mark.unknownNoClose`, else `day.high !== null` → `ib.assumed.mark.unlikelyNoPrice`, else `ib.assumed.mark.unknown`.
- The dialog: the initial lines are the `filled` rows of `book` (limit first, then the others, as today), each with its `bookIndex`; a filled row with no fill price (a MOC on the close-pending day) gets an empty price and fee. A tick adds a line at the order's price (`price` null → empty) after the last limit line, as today; unticking removes the line with that `bookIndex`; removing a line unticks its row. Hint: `closePending` → `ib.assumed.dialogHintNoClose` with `{date}`, else `ib.assumed.dialogHint`. Columns: the order cells, `orderColStatus` (the mark), the tick (`ib.assumed.tick`, sr-only head).
- `IbPendingPanel`: inside the `ibNotCountedYet` paragraph, when `plan.closePendingDay` is set, a button `data-testid="ibEditAndBook-{date}"` (`ib.assumed.editAndBook`, disabled while `blocked`) opens the dialog with `day = closePendingDay`, `closePending` true.
- Web texts, verbatim (en | ko): `ib.assumed.ordersHead` Orders sent that day | 그날 보낸 주문; `ib.assumed.mark.likely` Likely filled | 체결 가능성 높음; `ib.assumed.mark.unlikely` Unlikely to have filled | 체결 가능성 낮음; `ib.assumed.mark.unlikelyNoPrice` Unlikely to have filled: no stored price of the day reached it | 체결 가능성 낮음: 그날 저장된 가격 중 도달한 것이 없음; `ib.assumed.mark.unknown` Not known | 알 수 없음; `ib.assumed.mark.unknownNoClose` Not known: the close is not stored yet | 알 수 없음: 종가가 아직 저장되지 않음; `ib.assumed.mark.unknownHighReached` Not known: the day's high reached it, but not while this order was live | 알 수 없음: 그날 고가가 이 가격에 도달했지만, 이 주문이 걸려 있던 동안은 아님; `ib.assumed.dialogHint` (changed) These are the orders sent that day, each marked with what the stored prices say. Tick the ones that filled, change the lines to what your broker shows, then book. | 그날 보낸 주문과, 저장된 가격으로 본 체결 가능성입니다. 체결된 주문에 표시하고 증권사 내역에 맞게 고친 다음 기록하세요.; `ib.assumed.dialogHintNoClose` The close of {date} is not stored yet, so the app can tell only whether the take-profit price was reached. Tick the orders that filled and type their prices as your broker shows them, then book. The day is then settled: its close changes nothing. | {date} 종가가 아직 저장되지 않아 앱은 익절 가격에 도달했는지만 알 수 있습니다. 체결된 주문에 표시하고 증권사 내역대로 가격을 입력한 다음 기록하세요. 그러면 그날은 확정되고, 나중에 저장되는 종가는 아무것도 바꾸지 않습니다.

**Changed assertions** (in `IB_DAY_FILLED` the uncertain take-profit is row 7 of `book` = `rows`; intent of each: the same check on the take-profit's own row of the full list):
- `apps/web/src/components/ib/IbAssumedDialog.test.tsx` "opens on the day…" :93: the hint → `'These are the orders sent that day, each marked with what the stored prices say. Tick the ones that filled, change the lines to what your broker shows, then book.'`.
- "lists an uncertain order unticked; a tick adds it…" :137–:150 → renamed "lists every order; an uncertain one starts unticked and a tick adds it…": `elementByTestId('ibAssumedOrder-7')` cells `['Sell', 'Limit order', '6', '$73.04', 'Take profit', 'Unlikely to have filled: no stored price of the day reached it', 'It filled']`; `tick(0)` → `tick(7)` throughout; also `tick(0).checked === true` (the main row, likely, starts ticked).
- "unticking takes the line away again…" :153–:164 and "an order ticked and unticked again is not sent" :166–:172: `tick(0)` → `tick(7)`.
- "gives an order the owner booked no line…" :174–:181: :178 `querySelector('[data-testid^="ibAssumedUncertain-"]')` null → `querySelector('[data-testid="ibAssumedTick-7"]')` null and `elementByTestId('ibAssumedMark-7').textContent === 'booked by you'` (intent: a booked row is listed with no tick).
- "prefills a day the books cannot carry…" :216–:221: :220 → `document.querySelectorAll('[data-testid^="ibAssumedOrder-"]').length === IB_DAY_MISFIT.rows.length` and `tick(0).checked === true` (intent: every order listed, the MOC ticked with its line).
- "a ticked uncertain order goes after the last limit line…" :233–:243: rows `[main, average, quarter, IB_ROW_UNCERTAIN]`: `tick(0)` → `tick(3)` (both clicks).
- `apps/web/src/components/ib/IbAssumedDialogBook.test.tsx` "with no line the button reads…" :115: `tick(0)` → `tick(1)` (in `IB_DAY_QUIET` the uncertain take-profit is row 1; row 0, the not-filled main, would pass for the wrong reason).

- [ ] **Step 1: Failing tests.**

```ts
// ibAssumedTextMark.test.ts
// uncertain + highReached → 'Not known: the day's high reached it, but not while this order was live'; uncertain, high '612000' → 'Unlikely to have filled: no stored price of the day reached it';
// uncertain, high null → 'Not known'; uncertain, closePending → 'Not known: the close is not stored yet'; filled → 'Likely filled'; not-filled → 'Unlikely to have filled';
// not-placed → 'not placed (outside the acceptance range)'; booked → 'booked by you'; the Korean of each through lookup('ko', …)
// IbAssumedDialogOrders.test.tsx
// every order listed with its mark; likely ticked with its line; ticking an unlikely or unknown order adds a line at its price; a MOC (price null) adds a line with an empty price;
// unticking removes it; a booked row has no tick; the close-pending hint "The close of 2026-12-09 is not stored yet, …"; a MOC line left empty → Book shows the price error, no request (Review Focus 4)
// IbPendingPanelPending.test.tsx
// plan.closePendingDay set → ibEditAndBook-<date> in the ibNotCountedYet line opens the dialog with the no-close hint; booking sends PUT /api/ib/runs/<id>/assumed/<date>; no button without closePendingDay
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement** the interfaces, the listed changes, the keys in `localeCompare` order and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB web: \"Edit and book\" lists every order of the day with how likely it filled"`

---

### Task 7: The early take-profit lines and the take-profit line's kinds (decision 5, decision 8's take-profit lines; 200.1, 200.3, 200.5)

**Files:**
- Modify: `apps/server/src/domain/ib/day-log.ts` (`earlyOf`), `apps/server/src/wire/ib-status.ts` (`earlyToday`), `apps/server/src/wire/ib-take-profit-notice.ts` (`Told`, `assumedTold`, `settledTold`), `packages/telegram/src/ib.ts` (`IbOrdersEarly`, `earlyLine`), `packages/telegram/src/ib-take-profit.ts` (`IbTakeProfitView`, `renderIbTakeProfit`), `packages/telegram/src/i18n-ib.ts`, `packages/telegram/src/i18n-ib-take-profit.ts`, the changed tests below
- Create: `apps/server/test/ib-take-profit-notice-misfit.test.ts`, `apps/server/test/ib-orders-view-early-booked.test.ts`, `packages/telegram/test/ib-orders-early-misfit.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/telegram.md` ("## The early take-profit line": `earlyOf` answers `booked` when `takeProfitBooked` whatever `early` holds, and `misfit` with its order, candle and session; the two texts), `docs/agentic_dev/strategies/ib/telegram-days.md` (the moved "## The take-profit line": the `misfit` early day is told once with `ib-take-profit-misfit` (same mark); `IbTakeProfitView.kind`; the assumed lines end "once the day is over"; "## /status and /orders": `earlyToday` reads a booked take-profit dated today)

**Interfaces:**
- Consumes: `IbPlanView.takeProfitBooked` (Task 4).
- Produces:

```ts
// packages/telegram/src/ib.ts
export type IbOrdersEarly = { why: 'assumed' | 'misfit'; shares: number; price: bigint; at: string; session: 'pre' | 'regular' | 'post' } | { why: 'booked' }
// earlyLine: booked → t('ib-orders-early-booked'); else t(`ib-orders-early-${e.why}`, lang, { shares, price: px(price), time: candleTime(at), session })
// apps/server/src/domain/ib/day-log.ts
export function earlyOf(plan: Pick<IbPlanView, 'early' | 'date' | 'takeProfitBooked'>): IbOrdersEarly | undefined
// takeProfitBooked → { why: 'booked' }; else the entry dated plan.date: 'booked' → { why: 'booked' }; 'assumed' | 'misfit' with a priced order → { why, shares, price, at, session }
// packages/telegram/src/ib-take-profit.ts
export interface IbTakeProfitView { name: string; ticker: string; price: bigint; shares: number; date: string; kind: 'assumed' | 'settled' | 'misfit'; seen: IbTakeProfitSeen }
// key `ib-take-profit-${kind}`, with `-high` for a day-high `seen` (a misfit early day is always a candle)
// apps/server/src/wire/ib-take-profit-notice.ts
type Told = Pick<IbTakeProfitView, 'price' | 'shares' | 'seen' | 'kind'>   // assumedTold: early 'assumed' → 'assumed', 'misfit' → 'misfit', 'booked' → null; a day row → 'assumed'; settledTold → 'settled'
// apps/server/src/wire/ib-status.ts — earlyToday: earlyOf({ date: today, ...assumedForPlan(a, today), takeProfitBooked: parts.fills.some((f) => f.orderKind === 'take-profit' && f.filledOn === today) })
```

- Texts, verbatim:
  - `ib-orders-early-booked` (changed): en `Today's take-profit already has a booked fill. Place the take-profit below only for shares that order did not sell.` ko `오늘의 익절은 이미 체결이 기록되어 있습니다. 아래 익절 주문은 그 주문이 팔지 못한 주식에 대해서만 내세요.`
  - `ib-orders-early-misfit` (new): en `Today's take-profit price ({price}) was reached in the half hour from {time} New York ({session}), but the run's fills do not hold with that sale, so it is not counted. If it filled, book it on the run's page; place the take-profit below only if that order did not fill.` ko `오늘의 익절 가격({price})에 {time}(뉴욕 시간)부터 30분 사이에 도달했지만 ({session}), 이 런의 체결과 맞지 않아 반영하지 않았습니다. 체결되었다면 런 페이지에서 기록하세요. 그 주문이 체결되지 않은 경우에만 아래 익절 주문을 내세요.`
  - `ib-take-profit-misfit` (new): en `{name} ({ticker}): the take-profit price {price} was reached in the half hour from {time} New York ({session}), but the run's fills do not hold with that sale, so nothing is assumed sold. If the order filled, book it on the run's page.` ko `{name} ({ticker}): 익절 가격 {price}에 {time}(뉴욕 시간)부터 30분 사이에 도달했지만 ({session}), 이 런의 체결과 맞지 않아 매도된 것으로 가정하지 않습니다. 주문이 체결되었다면 런 페이지에서 기록하세요.`
  - `ib-take-profit-assumed` and `ib-take-profit-assumed-high` (changed, end only): en `… If it did not fill, use "Edit and book" there once the day is over.` ko `… 체결되지 않았다면 장이 끝난 뒤 런 페이지의 "수정 후 기록"을 사용하세요.`

**Changed assertions:**
- `apps/server/test/http-ib-early-orders.test.ts` :61, `apps/server/test/wire-ib-status-orders.test.ts` `BOOKED_LINE` :37 (used at :127), `packages/telegram/test/ib-orders-early.test.ts` :36: `"Today's take-profit is already booked as filled. Do not place the take-profit below."` → `"Today's take-profit already has a booked fill. Place the take-profit below only for shares that order did not sell."` (intent: 200.1).
- `apps/server/test/ib-orders-view-early.test.ts` :34: a `misfit` early entry `toBeUndefined()` → `toEqual({ why: 'misfit', shares: <the entry's order shares>, price: <its price as bigint>, at: <its seen.at>, session: <its session> })` (intent: 200.5).
- `apps/server/test/ib-take-profit-fixture.ts` `ASSUMED_LINE` :15–:16 (used in `apps/server/test/ib-take-profit-notice.test.ts` :12, :14, :44, :113): the end `once the day's close is counted.` → `once the day is over.`; `apps/server/test/ib-take-profit-notice.test.ts` :134–:136 (the day-high line literal): the same end.
- `apps/server/test/ib-take-profit-notice.test.ts` "a day whose sale does not fit the books (misfit) says nothing and keeps no mark; a booked take-profit stands" :64–:72 → renamed "…(misfit) is told once with the misfit line; a booked take-profit stands": `t.step()` 0 → 1; `t.marked()` false → true; `t.sent` `[]` → `['Tq (TQQQ): the take-profit price $52.10 was reached in the half hour from 10:00 New York (regular session), but the run\'s fills do not hold with that sale, so nothing is assumed sold. If the order filled, book it on the run\'s page.']`; the booked half (:73 on) unchanged.
- `packages/telegram/test/ib-take-profit.test.ts`: fixtures `settled: false` → `kind: 'assumed'` (:11), `settled: true` → `kind: 'settled'` (:29, :39, :45 twice, :54) (mechanical); :17 and :36: the end `once the day's close is counted.` → `once the day is over.`; :59–:61: the key list gains `'ib-take-profit-misfit'`.

- [ ] **Step 1: Failing tests.**

```ts
// ib-orders-view-early-booked.test.ts — takeProfitBooked with no early entry → ordersViewOf(...).early toEqual { why: 'booked' }; a resend message and /orders print the booked line
// ib-take-profit-notice-misfit.test.ts — a misfit early day of today is told once (mark take-profit), a second step sends nothing; Korean line has no '{'
// ib-orders-early-misfit.test.ts — renderIbOrders with early { why: 'misfit', shares: 10, price: 521_000n, at: '2026-12-03T15:00:00.000Z', session: 'regular' }:
//   the line "Today's take-profit price ($52.10) was reached in the half hour from 10:00 New York (regular session), but the run's fills do not hold with that sale, so it is not counted. If it filled, book it on the run's page; place the take-profit below only if that order did not fill."; the Korean has no '{'
// apps/server/test/wire-ib-status-orders.test.ts gains: '/orders after 16:00 with a take-profit fill booked today prints the booked line'
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement** the interfaces, the texts, the listed changes and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the smoke (1480); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB early take-profit lines: a booked fill without candles, a misfit sale, and the take-profit line's wording"`

---

### Task 8: A `no-close` day's early take-profit counts; one early line per day on the web (decisions 7 and 8; 200.7, 200.14)

**Files:**
- Modify: `apps/server/src/domain/ib/assumed.ts` (`assumption`: the early dates), `apps/server/src/domain/ib/assumed-early.ts` (doc comments: the dates may be `no-close` days too), `apps/server/src/domain/ib/day-log.ts` (`assumedLinesOf`), `packages/telegram/src/ib-assumed.ts` (`IbAssumedDayLine.early`, `dayLines`), `packages/telegram/src/i18n-ib-assumed.ts`, `apps/web/src/components/ib/ibAssumedText.ts` (`assumedFlagText`), `apps/web/src/components/ib/IbPendingPanel.tsx`, `apps/web/src/i18n/en.json`, `ko.json`, the changed tests below
- Create: `apps/server/test/ib-assumed-early-no-close.test.ts`, `packages/telegram/test/ib-assumed-no-close-early.test.ts`, `apps/web/src/components/ib/IbPendingPanelNoClose.test.tsx`
- Docs: `docs/agentic_dev/strategies/ib/assumed.md` ("## The day itself (early take-profits)": the early dates are the `no-close` days, the not-counted-yet day and the order day; a `no-close` day keeps its flag for settling; its sale counts when the books hold (`assumed`) else `misfit`; a sale that sells out makes the plan wait `unsettled`; "## A day the app cannot judge is flagged": the early variant of the `no-close` text (Telegram and web)), `docs/agentic_dev/strategies/ib/web-entries.md` ("## The Pending tab…": `ib.early.pending` only for the order day; the not-counted-yet day's sale is said by its own line, a `no-close` day's by its flag text)

**Interfaces:**
- `assumption`: `dates = [...new Set([...days.filter((d) => d.flag === 'no-close').map((d) => d.date), notCountedYet, parts.assumeBefore].filter(nonNull))].sort()`.
- `packages/telegram/src/ib-assumed.ts`: `IbAssumedDayLine.early?: { shares: number; price: bigint; at: string; session: 'pre' | 'regular' | 'post' }`; `dayLines`: a `no-close` day with `early` → `t('ib-assumed-flag-no-close-early', lang, { date, shares, price: px(price), time: candleTime(at), session: t('ib-session-…') })`.
- `assumedLinesOf(plan: Pick<IbPlanView, 'assumedSplits' | 'assumedDays'> & Partial<Pick<IbPlanView, 'early'>>)`: a `no-close` day gets `early` from `plan.early`'s entry of its date with `why: 'assumed'` and a priced order.
- Web: `assumedFlagText(t: Translate, flag: IbAssumedFlag, early?: IbEarlyDto | null): string` (`no-close` with an early entry → `ib.assumed.flag.no-close-early` with `seenParams`); `IbPendingPanel`: `ibEarlyPending-*` lines only for `e.why === 'assumed' && e.date === detail.plan.date`; the flag line passes the day's assumed early entry.
- Texts, verbatim: `ib-assumed-flag-no-close-early` en `{date}: no close is stored for that day. Only its take-profit ({shares} @ {price}) is assumed filled: the price was reached in the half hour from {time} New York ({session}). Book that day's fills on the run page.` ko `{date}: 그날의 종가가 저장되어 있지 않습니다. 익절({shares}주 @ {price})만 체결된 것으로 가정합니다: {time}(뉴욕 시간)부터 30분 사이에 이 가격에 도달했습니다 ({session}). 런 페이지에서 그날의 체결을 기록하세요.`; `ib.assumed.flag.no-close-early` en `No close is stored for that day. Only its take-profit is assumed filled (its price was reached in the half hour from {time}, {session}); book that day's fills.` ko `그날의 종가가 저장되어 있지 않습니다. 익절만 체결된 것으로 가정합니다(가격이 {time}부터 30분 사이에 도달, {session}). 그날의 체결을 기록하세요.`

**Changed assertions** (`apps/web/src/components/ib/IbPendingPanelEarly.test.tsx`; the fixture's plan date is 2026-12-10; intent: 200.14, one line per early day, the order day's on this line):
- "names an early day whose take-profit is assumed, above the assumed days" :62–:68: the early entry's date `'2026-12-08'` → `'2026-12-10'`, the line `ibEarlyPending-2026-12-10` with the same text built for that date.
- "has a line for each early day with the time of its own candle" :70–:76 → renamed "has a line only for the order day's early sale": entries on `'2026-12-09'` (17:30) and `'2026-12-10'` (10:00) → `early()` equals `[['ibEarlyPending-2026-12-10', <the 10:00 text for 2026-12-10>]]`.
- "does not say that no day runs on assumed fills while an early take-profit is assumed" :85–:92: the entry's date `'2026-12-08'` → `'2026-12-10'`.

- [ ] **Step 1: Failing tests.**

```ts
// ib-assumed-early-no-close.test.ts (assumedSetup; a no-close day D1 before the not-counted-yet day, its take-profit reached by a stored candle)
test('a no-close day\'s candle-seen take-profit is assumed and counts', ...)     // a.early has { date: D1, why: 'assumed' } and its fill; the day keeps flag 'no-close'
test('misfit when the books do not hold', ...)
test('it stays when the day stops being the newest finished day, and when the close is stored the day is judged as any day', ...)
test('the plan waits unsettled when it sells the cycle out', ...)              // ensureCycle → waiting true, waitingClose null
// ib-assumed-no-close-early.test.ts — the flag line with the early sale, en exact and ko without '{'
// IbPendingPanelNoClose.test.tsx — the no-close day's flag text with the early sale: "No close is stored for that day. Only its take-profit is assumed filled (its price was reached in the half hour from 10:00, regular session); book that day's fills."
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement** the interfaces, the texts, the listed changes and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB: a no-close day's early take-profit counts, and the Pending tab says each early sale once"`

---

### Task 9: The skip and hold messages say that provisional orders are out (decision 8; 165.3, N5)

**Files:**
- Modify: `packages/telegram/src/ib.ts` (`renderIbSkipped`, `renderIbWaiting`, `renderIbSplitHold`), `packages/telegram/src/i18n-ib.ts`, `apps/server/src/domain/ib/delivery.ts` (`provisionalOnly`), `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`, `waitingNotice`), `apps/server/src/pipeline/ib-day.ts` (`planRun`'s split hold, `holdForJump`)
- Create: `apps/server/test/ib-day-skip-provisional.test.ts`, `packages/telegram/test/ib-skipped-provisional.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/telegram-days.md` ("## Skipped-day messages": the last line `ib-skipped-provisional` when the day's newest `MESSAGE_KINDS` row is `provisional`; the day stays unassumed), `docs/agentic_dev/strategies/ib/telegram.md` ("## Split hold, fraction and merge messages": one sentence linking that fact)

**Interfaces:**

```ts
// apps/server/src/domain/ib/delivery.ts
/** Whether the newest orders message of the day is a provisional row (sent before 04:30 and never confirmed). */
export async function provisionalOnly(repo: Pick<IbDayLogRepo, 'latestForDate'>, runId: number, date: ISODate): Promise<boolean>
// = (await repo.latestForDate(runId, date, MESSAGE_KINDS))?.kind === 'provisional'
// packages/telegram/src/ib.ts — each view gains `provisional?: boolean`; true → `ib-skipped-provisional` is the last line
renderIbSkipped(v: IbSkippedView & { until?: string; provisional?: boolean }, lang: Lang): string
renderIbWaiting(v: IbWaitingView & { until?: string; closeDay?: string; provisional?: boolean }, lang: Lang): string[]
renderIbSplitHold(v: IbSplitHoldView & { provisional?: boolean }, lang: Lang): string
```

- `skippedDay` reads `provisionalOnly` inside the lock after writing the skipped row and passes it to the skip or waiting text; `planRun`'s split hold and `holdForJump` read it for today before the message.
- Text, verbatim: `ib-skipped-provisional` en `Provisional orders were sent earlier for this day; they are not confirmed and not assumed filled. Cancel them at your broker.` ko `이 날의 임시 주문을 앞서 보냈습니다. 그 주문은 확정되지 않았고 체결된 것으로 가정하지도 않습니다. 증권사에서 취소하세요.`

**Changed assertions:** none (measured).

- [ ] **Step 1: Failing tests.**

```ts
// ib-day-skip-provisional.test.ts (the fakes of apps/server/test/ib-day-first-block.test.ts)
test('a skip after a pre-04:30 provisional row ends with the provisional line', ...)   // provisional row at 21:00 the evening before, no-data at 04:30 → the message's last line is the en text
test('after a morning row, or with no row, it does not', ...)
test('the split hold and the jump hold messages likewise', ...)
test('the waiting message of an unsettled day ends with it too', ...)
// ib-skipped-provisional.test.ts — the three renderers with provisional true/false/absent; the Korean
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement** the interfaces, the text and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the smoke (1480); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB skip and hold messages say that provisional orders sent earlier are to be cancelled"`

---

### Task 10: The web wording of the fee rate and the plan's basis (decision 8; 165.2, 200.9)

**Files:**
- Modify: `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (`ib.settingsNote`, `ib.settingsSaved`, `ib.summary.planBasis`), the changed tests below
- Docs: `docs/agentic_dev/strategies/ib/engine.md` ("## Each cycle carries its own fee rate": the fees of fills still assumed are worked out again at the new rate; booked fills keep theirs), `docs/agentic_dev/strategies/ib/web.md` ("## The summary": the basis line names what the plan's figures are, from the position before today's fills, without claiming orders went out)

**Texts, verbatim (en | ko):**
- `ib.settingsNote`: Splits, the accepted volatility range and the pool apply from the next cycle. The fee rate changes the current cycle and later ones, never an earlier cycle: fills already booked keep their fees, and the fees of fills still assumed (days not settled yet) are worked out again at the new rate. The other settings apply from the next orders. | 분할 횟수, 허용 변동폭, 풀은 다음 사이클부터 적용됩니다. 수수료율은 현재 사이클과 이후 사이클에 적용되고 이전 사이클은 바뀌지 않습니다. 이미 기록된 체결의 수수료는 그대로이고, 아직 가정 중인 체결(확정하지 않은 날)의 수수료는 새 수수료율로 다시 계산됩니다. 나머지 설정은 다음 주문부터 적용됩니다.
- `ib.settingsSaved`: Settings saved. Splits, the accepted volatility range and the pool apply from the next cycle; the fee rate applies to the current cycle and later ones, the fees of fills still assumed included; the rest applies from the next orders. | 설정을 저장했습니다. 분할 횟수, 허용 변동폭, 풀은 다음 사이클부터, 수수료율은 아직 가정 중인 체결의 수수료를 포함해 현재 사이클과 이후 사이클에, 나머지는 다음 주문부터 적용됩니다.
- `ib.summary.planBasis`: Mode, T, the star figures, the unit or daily budget and this day's orders are worked out from the position before today's fills: {shares} shares, cash {cash}, average {avg}. | 모드, T, 별%와 별 가격, 유닛(또는 1회 매수금)과 이 날의 주문은 오늘의 체결을 반영하기 전의 포지션으로 계산됩니다: {shares}주, 현금 {cash}, 평단가 {avg}.

**Changed assertions** (intent: the texts of 165.2 and 200.9):
- `apps/web/src/components/ib/IbSettingsModal.test.tsx` :118–:121 → the new `ib.settingsNote`; :215–:217 → the new `ib.settingsSaved`.
- `apps/web/src/components/ib/IbSummaryBasis.test.tsx` :72–:74 → `"Mode, T, the star figures, the unit or daily budget and this day's orders are worked out from the position before today's fills: 98 shares, cash $5,131.20, average $60.86."`; :88–:90 and `apps/web/src/components/ib/IbSummary.test.tsx` :104–:106 → the same with `8 shares`.

- [ ] **Step 1:** change the listed assertions; run them; expected FAIL.
- [ ] **Step 2: Implement** the texts and the docs.
- [ ] **Step 3:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 4: Commit.** `git commit -m "feat: IB web wording: the fee rate re-prices fills still assumed; what the plan's figures stand on"`

---

### Task 11: The smoke: a corrected close resends; "Edit and book" at 16:30

**Files:**
- Modify: `scripts/e2e-ctx.ts` (`e2eDaily`), `scripts/e2e.ts` (`getRepos(db, { onDailyChanged: e2eDaily.call })`, imported through the existing `./e2e-ctx` import), `scripts/e2e-ib-assumed.ts` (calls `checkCorrectedClose` after `checkAssumedDays`), `scripts/e2e-ib-candles.ts` (calls `checkClosePendingBook`)
- Create: `scripts/e2e-ib-assumed-closes.ts` (`checkCorrectedClose(k: IbKit, ledger: Ledger)`), `scripts/e2e-ib-candles-pending.ts` (`checkClosePendingBook(...)`, the IBCN kit's arguments)
- Docs: `docs/agentic_dev/testing/e2e-ib.md` ("## IBAQ: assumed fills": the corrected-close story; "## The IB kit": `e2eDaily`), `docs/agentic_dev/testing/e2e-ib-more.md` ("## IBCN: Infinite Buying reads the candles": the 16:30 story; 23,074 bytes: if it would pass 25,600 the paragraph goes in `e2e-ib.md` with a link)

**Interfaces:**

```ts
// scripts/e2e-ctx.ts
/** The smoke's late-bound daily hook: null except while a story sets it; `call` is what `getRepos` is given. */
export const e2eDaily: { hook: DailyChangedHook | null; call: DailyChanged } = { hook: null, call: (t, d) => e2eDaily.hook?.(t, d) }
```

The stories (each sets `e2eDaily.hook = makeDailyChangedHook(<the kit's DayDeps of the day>)` and resets it to null in a `finally`; every pass is followed by `await e2eDaily.hook.idle()`):
1. IBAQ, corrected close: after the 04:30 job of day N assumed day N−1's LOC main filled, the fake last close of N−1 is changed to a price above the main row's; the 05:00 pass (its split step stores it) → exactly one new message, containing `t('ib-orders-replace', 'en')`, one new `resend` row, the page's `sent === 'same'`, day N−1's main row `not-filled`; the 06:00 pass (same figures) → no message, no row. Then "Edit and book" for N−1 with its lines, the close changed again, a pass → no message, no new row.
2. IBCN, close pending: at 16:30 of day D (orders sent, the take-profit seen by a candle, the early sale assumed), `GET` the run: `plan.closePendingDay.date === D`, its `book` lists the day's orders with the take-profit `filled`; `PUT /ib/runs/:id/assumed/D` `{ fills: [] }` → 201; the plan's `early` has no entry for D and the books leave the sale out; the evening close at 17:00 (`evening`) → no message from the hook, `assumedDays` has no D, the books unchanged.

**Changed assertions:** none existing. Added: the two stories.

- [ ] **Step 1:** write the stories; run the smoke; expected `e2e OK — N assertions passed`, N > 1480; record N for Task 13.
- [ ] **Step 2:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 3: Commit.** `git commit -m "test: the smoke: a corrected close resends the orders; \"Edit and book\" on the day not counted yet"`

---

### Task 12: The demo seed

**Files:** none changed (measured 195/195 under the prototype).

- [ ] **Step 1:** `docker exec st-mariadb-test mariadb -uroot -ptest -N -e "SHOW DATABASES LIKE 'st_demo_ib_g7'"`; expected empty (otherwise stop and ask).
- [ ] **Step 2:** `bun run --cwd apps/web build`, then from the repo root `bun scripts/demo-seed.ts st_demo_ib_g7 --at 2026-11-30T10:00:00-05:00`; expected `195 checks passed`. A failing check: stop and ask.
- [ ] **Step 3:** `docker exec st-mariadb-test mariadb -uroot -ptest -e 'DROP DATABASE IF EXISTS st_demo_ib_g7'`; expected `SHOW DATABASES LIKE 'st_demo_ib_g7'` empty. No other database is touched.
- [ ] **Step 4:** Nothing to commit; the result goes into Task 13's followups.

---

### Task 13: The design record, the followups and the closing list

**Files:**
- Modify: `docs/agentic_dev/strategies/ib/history.md` (one row: "G7: silent assumption changes (closes 165.1–165.3, 200.1–200.3, 200.5–200.7, 200.9, 200.14, 200.16, 164.1–164.4)" | `docs/superpowers/specs/2026-12-07-ib-assumptions-design.md` | `docs/superpowers/plans/2026-12-07-ib-assumptions.md` | `docs/superpowers/followups/2026-12-07-ib-assumptions-followups.md` (read before a deploy on a trading day: replacements may go out) | links to the topics: [assumed](assumed.md), [settles](settles.md), [web entries](web-entries.md), [telegram](telegram.md), [telegram days](telegram-days.md)), `docs/agentic_dev/strategies/ib/assumed.md` ("## Known limits": one line each: 200.15 (a price reached in the half hour the orders were written counts), N3 (an undelivered row opens a candle window), 200.17 (partial candles, a stopped ticker and the winter 19:00 and 19:30 candles read "uncertain"; the coverage side is G11), 164.1–164.3 (which day gives way is a rule; kept); and one fact line (decision 3) in "## An assumed day": a day whose orders reached no chat is assumed as any sent day), `docs/superpowers/followups/2026-11-30-ib-assumed-fills-followups.md` and `docs/superpowers/followups/2026-12-01-ib-candles-in-use-followups.md` (one line each under their known limits: the moving close, "it did not fill", the daily-high rule and the sale taken back are "changed by G7", linking the new followups file)
- Create: `docs/superpowers/followups/2026-12-07-ib-assumptions-followups.md`

- [ ] **Step 1: The followups file.**
  - **Deploy notes** (the spec's): no migration; server, web, bot and `packages/strategies` change; no `IB_ENGINE_VERSION` change; a deploy on a trading day between 04:30 and the close runs G6's start-up check, and decisions 4 and 7 can change what an unsettled day assumes ("These replace the orders sent earlier today." is expected); expect replacements after corrected prices (watch `[ib-after-closes]`); expect one withdrawn line when a later candle run lowers today's high below a told take-profit, or a corrected daily price takes back a past unsettled day's (dated); the Korean of every new or changed text goes to #224.
  - **Where the build departs from the design:** "Where the spec cannot be built as written" 1 to 11, one line each.
  - **Known limits:** the spec's "Left open" list (D1 and other paths; an assumption that moves while today's orders do not; the weak marks of the day not counted yet; earlier rows replaced the same day not listed; `ib-orders-early-booked` does not compare shares), plus: a withdrawn line needs a placed take-profit on the newest row; two withdrawn lines at worst when a candle run and a close write race.
  - **Measured:** this plan's blast-radius tables, the smoke's count (Task 11), the demo seed's 195/195 (Task 12).
  - **The PR's closing list, with evidence:** **#165 closes**: 165.1 (Task 2 `ib-after-closes.test.ts`, smoke IBAQ), 165.2 (Task 10 `IbSettingsModal.test.tsx`), 165.3 and N5 (Task 9 `ib-day-skip-provisional.test.ts`); 165.4 by G6, 165.5 by #208. **#164 closes**: 164.1 to 164.3 accepted as limits (`assumed.md` Known limits), 164.4 fixed by G2 (`apps/server/test/ib-split-books.test.ts` "the plan is blocked split-books and names the split and the fault", "a typed buy is refused ib-split-answer-first"; the `misfit` wording while blocked is a G12 note). **#200 stays open**: G7 closes 200.1 (Task 7), 200.2 (Tasks 5, 6, smoke IBCN), 200.3 (Task 7 `ib-orders-view-early-booked.test.ts`), 200.5 (Task 7), 200.6 (Task 3), 200.7 (Task 8), 200.9 (Task 10), 200.14 (Task 8), 200.16 (Task 1 `ib-take-profit-merge.test.ts`), and documents 200.15 and 200.17 as limits; open: 200.10 (G12) and 200.18's order-day part (#223.7, G8). N2: decided no change (D3). N4: G6's "167.4 to 167.7: G7" is wrong: 167.5 to 167.7 are G8's, 167.4 G10's. **#224**: the new and changed keys (`ib-orders-early-booked`, `ib-orders-early-misfit`, `ib-take-profit-misfit`, `ib-take-profit-withdrawn`, `ib-take-profit-withdrawn-day`, `ib-take-profit-assumed`, `ib-take-profit-assumed-high`, `ib-assumed-flag-no-close-early`, `ib-skipped-provisional`, `ib.assumed.ordersHead`, `ib.assumed.mark.*`, `ib.assumed.dialogHint`, `ib.assumed.dialogHintNoClose`, `ib.assumed.flag.no-close-early`, `ib.settingsNote`, `ib.settingsSaved`, `ib.summary.planBasis`) go to the Korean review.
- [ ] **Step 2:** `bun run typecheck && bun test` (the docs checker); expected PASS; `wc -c docs/agentic_dev/strategies/ib/history.md docs/agentic_dev/strategies/ib/assumed.md` under the caps.
- [ ] **Step 3: Commit.** `git commit -m "docs: the design record and followups of the IB silent assumption changes (G7)"`

---

## Self-review

- **Spec coverage:** decision 1 (Task 2; the settled-day and partly booked tests; smoke IBAQ), 2 (Task 1 engine, 4 view, 5 route, 6 web; smoke IBCN), 3 (Task 13 doc line), 4 (Task 1), 5 (Task 7; 200.3's state in Task 4), 6 (Task 3, both callers), 7 (Task 8), 8 (165.2 and 200.9 Task 10, 165.3/N5 Task 9, 200.14 Task 8, the take-profit lines Task 7), 9 (Task 13); the Texts tables (Tasks 3, 6, 7, 8, 9, 10); the Tests list (every task); the smoke (Task 11); the agent docs (each task, 13); deploy notes and closing list (13).
- **Type consistency:** `IbAssumedRow.highReached`, `ibAssumeDay(…, close: bigint | null, …)` (1, 4); `DailyChanged`, `getRepos(db, opts)`, `DailyChangedHook`, `makeDailyChangedHook`, `resendAfterCandles(…, opts?: { daily?: boolean })` (2, 3, 11); `IbDayNoticeRepo.remove`, `withdrawTakeProfits`, `renderIbTakeProfitWithdrawn` (3); `IbAssumedDay.book`, `IbAssumption.closePending`, `IbAssumption.takeProfitBookedOn`, `IbPlanView.closePendingDay`, `IbPlanView.takeProfitBooked` (4, 5, 6, 7); `assumedMarkText`, `IbAssumedOrders`, `bookIndex` (6); `IbOrdersEarly.why: 'assumed' | 'misfit'`, `IbTakeProfitView.kind`, `earlyOf(… 'takeProfitBooked')` (7); `IbAssumedDayLine.early`, `assumedFlagText(t, flag, early?)` (8); `provisionalOnly`, `provisional?` (9); `e2eDaily` (11).
- **Proportion:** sketches only for the merge, the null-close rules, the resend filter, the withdrawal and the book list's source; every other step is a signature, a rule, its tests and the spec's texts.
