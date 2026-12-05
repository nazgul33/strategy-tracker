# The day's reference price of an IB run (G1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Never store yesterday's close as an IB day's reference price: a day with no pre-market price goes out provisional on the replay's last close, and the first real 04:30 price stored (by a pass, the candle job's new step, the button or the send after a split) makes the orders final and, before 09:30 New York, replaces them by a message; readings only read, the log check judges a row by its own reference, and the button answers `too-early` before any wait.

**Architecture:** `referencePrice` loses its last close and gains a sibling `storeReference` that says whether this call stored the row (`insertIfAbsent` answers `{ row, inserted }`). `logPlan` chooses `resend` or `provisional` by the clock (call A) and adds a reason line when it replaces provisional orders. A new module `wire/ib-premarket.ts` holds `finalizeReference` (store, then replace only when this call stored: call B), called per ticker before the run loop of every pass and by a third IB step after each candle run. The rest are local changes (readings use `get`, the log check, the button route, the send after a split, the simulator's no-price day, the engine guard, the texts), then the smoke, the demo seed and the docs.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, React + Tailwind (web), `bun:test` with happy-dom, grammy (Telegram).

**Spec:** `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (the owner's decisions 1–6, the controller's calls A and B and the eight "Calls made" are binding; this plan never reopens them).

## How the blast radius was measured

A throw-away prototype (`git worktree add /tmp/opencode/ib-g1-proto` from `62dba80`, the spec's commit on `main` 3e05891; removed with its branch, nothing committed) applied, at once and minimally: decision 1 (`referencePrice` without a last close, `storeReference`), `insertIfAbsent` → `{ row, inserted }`, decision 2 (`logPlan`'s kind) with the reason line, decision 3 (readings `get` only), decision 4 (`finalizeReference` before the loop of every pass, `referenceAfterCandles` after `tellTakeProfits`, `afterProvisional`), decision 7 (the two Telegram texts, not the web one), decision 8 (`checkLog` with two arguments), decision 10 (`sendProvisional`), decision 11 (route `too-early` first, no stored branch), decision 12 (guard and `planView`), decision 14 (the sim's no-price day). Then `bun test`, the DB suite, the smoke (with `ok` made non-throwing, to see every failing label) and the demo seed. Baseline: `bun test` 7545 pass / 380 skip / 0 fail; DB 7880 pass; smoke `e2e OK — 1396 assertions passed`; demo seed 195/195.

| Run | Result under the prototype |
| --- | --- |
| typecheck | product code clean; test call sites only: `checkLog`'s third argument (6 files), `insertIfAbsent`'s answer (`ib-fakes.test.ts`, `db-ib.test.ts`) |
| `bun test` | 7496 pass / 380 skip / 40 fail: 39 failing tests + `ib-reference-candle.test.ts`, which no longer loads (`candleReferenceOpen` gone) |
| DB suite | 7830 pass / 41 fail: the same + `db-ib.test.ts` 'reference prices: insertIfAbsent keeps the first row …' |
| smoke | 1391 passed, 5 failed labels: `e2e-ib.ts` day 6 (1), `e2e-ib-splits.ts:216` (1), `e2e-ib-candles-end.ts` day 11 (2) and day 12 (1) |
| demo seed | 195 of 195 checks |

The 39 tests by area (each counted in the area that changes it; a test changed by two tasks is listed in both):

| Area (task) | Failing tests |
| --- | --- |
| The storing rule, the send after a split, the sim (Task 3) | 13 + the file `ib-reference-candle.test.ts`: `ib-day.test.ts` 5 (one `test.each`), `ib-day-reference-candle.test.ts` 2, `ib-day-expected-split.test.ts` 1, `ib-after-split-reference.test.ts` 5 (a `test.each` of 4 + 1), `ib-sim.test.ts` 2 |
| Call A (Task 2) | 4: `ib-after-split.test.ts` 1, `ib-resend-changed.test.ts` 1 (its kind), `http-ib-reference-candle.test.ts` 2 |
| Readings and the button (Task 4) | 8: `http-ib-reference-candle.test.ts` 6, `ib-fetch-reference.test.ts` 1, `http-ib-reference.test.ts` 1 |
| The pass's step (Task 5) | 3: `ib-day-retry.test.ts` 2, `ib-day-split.test.ts` 1 |
| The candle step (Task 6) | 0 |
| The log check (Task 7) | 1: `ib-log-check.test.ts` (+ 6 files whose call drops the third argument, expectations unchanged) |
| The repository's answer (Task 3) | 3: `ib-fakes.test.ts` 2, `db-ib.test.ts` 1 (DB) |
| Texts (Task 8) | 7 server and package tests + 3 web tests found by grep (the prototype did not change the web text) |

## Where the spec cannot be built as written, and how this plan resolves it

1. **Smoke day 11's candle at $9.30 sends no message.** Measured: with the last close $9.00 the 04:33 run stored $9.30 and sent nothing, because the order lines were equal (the reference only moves the ladder, the mid-big cap and the range remarks, and none moved): decision 6, not the replacement the spec's smoke section describes. Task 9 sets day 11's 04:00 candle after the 04:30 pass to a close under the plan's take-profit price ÷ 1.3 (computed in the step from `tpOf`), so the take-profit gains the `above-range` remark and the lines differ; every other assertion of the spec's day 11 stands.
2. **The pass's step stores before the loop, also for a ticker whose run the pass then does not plan.** Three tests the spec's table misses assert that such a pass stores and asks nothing: `ib-day-retry.test.ts` (2: the close fetch fails) and `ib-day-split.test.ts` (1: the safety-net hold). The pre-market price is the ticker's real trading of the day, so this is decision 4 as written (call 7: in the 04:30 pass the step only stores); Task 5 lists the three. The same cause makes `e2e-ib-splits.ts:216` ("until the job stores the day's reference price the plan is provisional") read final at once (Task 9).
3. **Three web tests assert `ib.provisional`** (the spec says none): `pages/IbRun.test.tsx:207`, `components/ib/IbLogEntry.test.tsx:93`, `components/ib/IbOrdersPanel.test.tsx:147`. Task 8 lists them.
4. **`ib-sim.test.ts` has two changed tests**, not one line (Task 3).
5. **`ib-after-split.test.ts` 'a provisional row of the owner's resend does not hide the skip'**: under call A the owner's Resend at 10:00 is a `resend` row (a sent row), so the record after it sends nothing. Task 2 keeps the intent (an old `provisional` row after the skip does not hide it) with that row inserted directly, as its sibling test inserts a `resend` row, and adds the 10:00 Resend as its own test.
6. **The kit's pre-market prices (`PRE` of `e2e-ib-kit.ts`)**: measured, no assertion of days 8, 11, 12 or 13 fails, so no price is added (the spec allowed it "where needed").
7. **Task order.** The requested order is kept except where a task would otherwise leave the suite red or change an assertion twice: the send after a recorded split (decision 10) and the simulator (decision 14) are in Task 3 with the storing rule (`referencePrice` loses the parameter `ensureReference` used; `ib-sim-parity.test.ts` compares the real run's no-price day, provisional from Task 3 on, with the sim's), and the button's stored branch and the route's order (decision 11) are in Task 4 with the readings (the branch exists only because readings stored). Call A (Task 2) comes before the storing rule so that the send after a split writes its final row kind once.
8. **`ensureReference`'s log line.** The spec drops the fallback but keeps the step silent on what is logged; Task 3 replaces the `console.error` "no reference price …, nothing sent" by one `console.log` (below), since orders may still go out.

## Builder's calls

- Names: `storeReference` (`domain/ib/reference-price.ts`); `MORNING_PASS_AT` (`domain/ib/order-day.ts`); `isProvisionalRow`, `IbResendOpts` (`domain/ib/resend.ts`); `finalizeReference`, `finalizePass`, `referenceAfterCandles`, `AUTO_REPLACE_UNTIL` (`wire/ib-premarket.ts`); `PriceBarsDeps.reference`; `todayEt`, `etTime` (`domain/ny-time.ts`). Test helpers: `apps/server/test/ib-premarket-fixture.ts` (`premarketSetup`).
- `finalizePass(deps, runs, pending)` is the pass's loop over tickers, kept out of `pipeline/ib-day.ts` (294 lines): that file gains an import and one call. `wire/ib-premarket.ts` imports `ibMorningIdle` from `pipeline/ib-day.ts` and `pipeline/ib-day.ts` imports `finalizePass` from it: a cycle of function bindings only, used at call time (the prototype ran it).
- A pass's counts (`sent`, `paused`, `skipped`, `failed`) do not count the step's replacements; the step's answer is logged by nothing. So every existing count assertion stands.
- `ordersViewOf` puts `replacesProvisional: true` in the view only when it is true (spread), so no existing whole-view equality changes; `renderIbOrders` adds the reason line right after the replace line when `v.replacesProvisional` is true.
- `logPlan` sets `replacesProvisional = replacesSent && !plan.provisional && isProvisionalRow(newest sent row of plan.date)`.
- The step's log prefix is `[ib-reference]` (`step failed:`, `run failed:`, `ticker failed:`).
- With no price anywhere, a pass asks the provider once in the step and once more in `planRun` for a run it plans (the spec's call order; one extra 1-minute request per ticker per pass). Recorded as a known limit in the followups file.

## Global Constraints

- "Money in myriadths; no float. Schedules in New York time. `fetch` injectable."
- "No migration." `ib_reference_prices` rows with the source `last-close` stay and are read as stored rows; the type value `last-close` and the engine's `ref-fallback` warning stay.
- "`ibMorningIdle` before any replacement sent outside a pass."
- "No path that cannot know the split state takes a candle close or a pre-market price as the day's reference": readings (`orderDayPlan`, `loadIbDetail`) call `ibRefPriceRepo.get` only.
- "A stored reference is never replaced": first writer wins (`INSERT IGNORE`), whoever writes.
- The 04:30 boundary of call A and of the button is `MORNING_PASS_AT = '04:30'`, compared with `NyNow.time` ('HH:MM'); the replacement limit is `AUTO_REPLACE_UNTIL = '09:30'`.
- `SENT_KINDS` (`morning`, `resend`), the guard of `planRun` and every reader of `SENT_KINDS` are unchanged.
- "No test is skipped, loosened or weakened." Every changed assertion is listed by its task (file, test, old → new, intent kept). A test is deleted only where the spec removes its subject, each named with its replacement. An existing assertion that fails and is not listed: stop and ask.
- Files under about 300 lines (`wc -l` every file you grow, tests included; put new tests in siblings); `packages/*` never import `apps/*`.
- Every user-facing string in English and Korean, copied verbatim from the spec's decision 7 table. English only elsewhere; no Chinese or Russian characters.
- Every task ends with `export PATH=$HOME/.bun/bin:$PATH; bun run typecheck` clean and `bun test` passing; tasks that touch repositories also run `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. A task that changes a shared type or a route's contract fixes every caller and test in the same task.
- The smoke (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`, from the repo root) is first broken by Task 3 (`e2e-ib.ts` day 6, `e2e-ib-candles-end.ts` day 11) and is not required green until Task 9.
- Commit style `feat|fix|docs|test|refactor|chore:`.

## Review Focus

1. **A run paused after its provisional 04:30 send and resumed after the 05:00 pass stored the price.** Expected: nothing is sent by itself (call B: the store's call found the run blocked), the run page reads final with `sent: 'differs'`, and "Resend" sends once with the replace and reason lines. Test in Task 5.
2. **The owner presses "Resend" at 04:31 on a provisional plan, and a price arrives at 05:00.** Expected: the 04:31 row is a `resend` row with `provisional: true`; the 05:00 pass replaces it once, with the reason line; the 04:30 morning message is not sent a second time. Test in Task 5.
3. **Two tickers in one pass, a pre-market price for one only.** Expected: that ticker's runs are replaced, the other ticker's stay provisional with no message and no row. Test in Task 5.
4. **The clock crosses 09:30 between two runs of one ticker** (the first run's message takes time). Expected: the first run is replaced, the second is not (the clock is read before each run) and reads `sent: 'differs'`. Test in Task 6.
5. **A run created with a ticker in lower case or with spaces (` tqqq `) and a candle outcome keyed `TQQQ`.** Expected: matched (`normTicker`), stored and replaced; a ticker of no IB run is not stored. Test in Task 6.

---

### Task 1: The time helpers, the boundary constant and the engine guard (202.1, 141.3, 141.4)

**Files:**
- Create: `apps/server/src/domain/ny-time.ts`, `apps/server/test/ny-time.test.ts`, `apps/server/test/ib-view-close.test.ts`
- Modify: `apps/server/src/wire/deps.ts` (the two functions and their formatters `ET_FMT`, `ET_TIME_FMT` move out; `export { etTime, todayEt } from '../domain/ny-time'`), `apps/server/src/domain/ib/order-day.ts` (imports from `../ny-time`; `MORNING_PASS_AT`), `apps/server/src/domain/ib/reference-price.ts` and `apps/server/src/domain/ib/day-judgement.ts` (import `etTime` from `../ny-time`), `apps/server/src/domain/ib/fetch-reference.ts` (the local `REFERENCE_FROM` goes; `MORNING_PASS_AT` is used), `packages/strategies/src/ib/orders.ts` (`ibPlan`'s guard), `apps/server/src/domain/ib/view.ts` (`planView`)
- Test: `packages/market-data/test/premarket.test.ts`, `packages/strategies/test/ib-orders.test.ts`

**Interfaces:**
- Produces:

```ts
// domain/ny-time.ts (moved verbatim from wire/deps.ts)
export function todayEt(date?: Date): string   // 'YYYY-MM-DD' in New York
export function etTime(date?: Date): string    // 'HH:MM' (24 h) in New York
// domain/ib/order-day.ts
export const MORNING_PASS_AT = '04:30'   // next to IB_SESSION_END; the boundary of call A and of the button
// packages/strategies/src/ib/orders.ts: ibPlan's first statement
if (i.ref.price <= 0n) throw new RangeError('ref.price must be above 0')
// domain/ib/view.ts planView: `if (lastClose === null || lastClose <= 0n) return { ...base, blocked: 'no-close' }`
```

`http/routes/dashboard.ts`, `pipeline/evening-closes.ts`, `sim/ib-sim-prices.ts`, `main.ts` and the scripts keep importing from `wire/deps` (the re-export).

**Changed assertions:** none.

- [ ] **Step 1: Failing tests.**

```ts
// ny-time.test.ts
test('etTime and todayEt are New York time in winter and summer', ...)
// etTime(new Date('2027-01-15T09:30:00Z')) === '04:30'; etTime(new Date('2027-07-15T08:30:00Z')) === '04:30'
// todayEt(new Date('2027-01-16T04:59:00Z')) === '2027-01-15'
// premarket.test.ts (141.4): a summer day, EDT (UTC-4)
test('in summer the bar stamped 04:30 New York is the one at 08:30 UTC', ...)
// bars of 2027-07-15 at 04:29 (48.00), 04:30 (49.02), 04:31 (50.00) New York, stamped Date.UTC(2027, 6, 15, h + 4, m) / 1000
// expect(await fetchPreMarketPrice('TQQQ', '2027-07-15', answer(summer) as any)).toBe(490200n)
// ib-orders.test.ts (141.3)
test('a reference of 0 or below throws', ...)
// expect(() => ibPlan(m, { ...input, ref: { price: 0n, source: 'premarket' } })).toThrow('ref.price must be above 0'); the same for -1n; 1n does not throw
// ib-view-close.test.ts
test('a last close of 0 or below is no close: blocked no-close with no orders, whatever the stored reference', ...)
// planView({ …, morning: { ...m, lastClose: 0n }, storedRef: null, … }) toMatchObject { blocked: 'no-close', orders: [] }; the same with -1n and with storedRef { price: 101_000n, source: 'premarket' }
```

The summer case of `candleClose` is case (g) of `ib-reference-candle.test.ts`, kept.

- [ ] **Step 2:** `bun test apps/server/test/ny-time.test.ts apps/server/test/ib-view-close.test.ts packages/strategies/test/ib-orders.test.ts packages/market-data/test/premarket.test.ts`; expected FAIL (module missing, no throw, a plan with orders).
- [ ] **Step 3: Implement.** `grep -rn "wire/deps'" apps/server/src/domain` finds none for `etTime`/`todayEt` afterwards (`domain/bar-ready.ts` may keep `todayEt` through the re-export; the spec names only the three IB files).
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS, no assertion changed.
- [ ] **Step 5: Commit.** `git commit -m "refactor: New York time helpers in domain/ny-time; the IB engine refuses a reference of 0 or below"`.

---

### Task 2: A provisional send from 04:30 of its order day is a sent row, and a replacement says why (decision 2, call A, decision 7 second bullet)

**Files:**
- Modify: `apps/server/src/domain/ib/resend.ts` (`logPlan`'s kind and `replacesProvisional`; `isProvisionalRow`; `IbResendOpts`), `apps/server/src/wire/ib-orders.ts` (`sendChangedOrders`'s `opts: IbResendOpts`), `apps/server/src/domain/ib/day-log.ts` (`ordersViewOf`'s fifth parameter), `packages/telegram/src/ib.ts` (`IbOrdersView.replacesProvisional`, `renderIbOrders`), `packages/telegram/src/i18n-ib-assumed.ts` (the key, beside `ib-orders-replace`)
- Create: `apps/server/test/ib-log-kind.test.ts`
- Test: `packages/telegram/test/ib-replace.test.ts` and the files under "Changed assertions"

**Interfaces:**
- Consumes: Task 1's `MORNING_PASS_AT`.
- Produces:

```ts
// domain/ib/resend.ts
export interface IbResendOpts { onlyReplace?: boolean }   // Task 3 adds sendProvisional, Task 5 afterProvisional
/** True when the row's state has `provisional: true`; false for null, a state that is not JSON or has no such flag. */
export function isProvisionalRow(row: Pick<IbDayLogRow, 'stateJson'> | null): boolean
export function resendIfChanged(run: IbRunRow, lang: Lang, deps: IbReadDeps, opts?: IbResendOpts): Promise<{ logId: number; chunks: string[]; plan: IbPlanView } | null>
// logPlan (private): reads `deps.repos.ibDayLogRepo.latestForDate(parts.run.id, plan.date, SENT_KINDS)` once;
//   kind = !plan.provisional || (deps.now.today === plan.date && deps.now.time >= MORNING_PASS_AT) ? 'resend' : 'provisional'
//   replacesProvisional = replacesSent && !plan.provisional && isProvisionalRow(that row)
// domain/ib/day-log.ts
export function ordersViewOf(run: IbRunRow, cycle: IbCycleRow, plan: IbPlanView, replacesSent?: boolean, replacesProvisional?: boolean): IbOrdersView
// packages/telegram/src/ib.ts: IbOrdersView gains `replacesProvisional?: boolean`; the reason line right after `ib-orders-replace`
// wire/ib-orders.ts
export function sendChangedOrders(run: IbRunRow, lang: Lang, deps: IbReadDeps & { notify: BroadcastDeps<number> }, opts?: IbResendOpts): Promise<boolean>
```

Text (`i18n-ib-assumed.ts`):

| Key | English | Korean |
| --- | --- | --- |
| `ib-orders-replace-provisional` | The earlier orders used the last close because no pre-market price was available; these use the pre-market price. | 앞서 보낸 주문은 프리마켓 가격이 없어 직전 종가로 계산했고, 이 주문은 프리마켓 가격으로 계산했습니다. |

**Changed assertions** (all measured):
- `ib-resend-changed.test.ts` 'provisional: without the day's reference price nothing is answered and nothing is written': `s.rows()` `[['provisional', IB_TODAY]]` → `[['resend', IB_TODAY]]` (its clock is 10:00 of the order day; intent kept: `resendIfChanged` answers null and writes nothing for a provisional plan, the Resend route logs it). Its comment "as a provisional row" → "as a `resend` row from 04:30 of the order day". Line 144's text is Task 8's.
- `http-ib-reference-candle.test.ts` 'with no candle the row is a provisional one, as before' → 'with no candle, at 09:00 of the order day, the Resend row is a resend row with a provisional state': kinds `['provisional']` → `['resend']`, add `JSON.parse(s.f.ib.logs[0]!.stateJson).provisional === true`; refs `[]` unchanged. 'at 07:00 a resend is provisional even with the candle stored' → '… is a resend row with a provisional state even with the candle stored': kinds `['provisional']` → `['resend']`, add the same state check; refs `[]` unchanged.
- `ib-after-split.test.ts` 'a provisional row of the owner's resend does not hide the skip: …': `dismissed('provisional')` no longer calls `logIbPlan`; it inserts `{ runId, tradeDate: IB_TODAY, kind: 'provisional', stateJson: '{"cycleSeq":1,"provisional":true}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 }` as `dismissed('sent')` does (a row written before the deploy, or by a Resend before 04:30); every expectation of the test stays (`['skipped', 'provisional']`, refs `[]` then the 505_000n row, `['skipped', 'provisional', 'resend']`, the state, two messages, no "Provisional"). New sibling test in the same describe: 'the owner's Resend at 10:00 of a provisional plan is a sent row: the record leaves the run alone' (`logIbPlan` at 10:00 → kinds `['skipped', 'resend']`, the row's state `provisional: true`; after `record()` refs `[]`, kinds unchanged, `s.sent` length 1).

- [ ] **Step 1: Failing tests.** `ib-log-kind.test.ts` (on `ibDaySetup`, `seedCloses(f, 'TQQQ', [[IB_PREV, 100_000n]])`, `premarket: null`; Resend through `logIbPlan(run, 'en', { repos: f.repos, now })`):

```ts
test('a provisional Resend at 04:29 of the order day is a provisional row; the 04:30 pass then plans, checks and sends the run', ...)
// kinds ['provisional', 'morning'], s.sent length 1 (the pass's message)
test('a provisional Resend at 20:00 the evening before is a provisional row dated the order day; that morning\'s 04:30 pass sends the run', ...)
// now { today: IB_PREV, time: '20:00' }: row tradeDate IB_TODAY kind 'provisional'; runIbMorning at IB_TODAY → { sent: 1, … }, kinds ['provisional', 'morning']
test('after a provisional Resend at 04:29, a split-pending ticker still gets its skipped row and message on the 07:00 pass', ...)
// recordSplits whose refresh throws, as `pending()` of ib-day-assumed-split.test.ts builds it: kinds ['provisional', 'skipped'], one message
test('after a provisional Resend at 04:29, the safety-net split hold still pauses the run', ...)
// closes [['2026-12-04', 100_000n], ['2026-12-07', 50_000n]]: run paused 'split-suspected', kinds ['provisional', 'paused']
test('a provisional Resend at 04:30 of the order day is a resend row and the 04:30 pass leaves the run', ...)
// kinds ['resend'] (state provisional: true); runIbMorning → { sent: 0, paused: 0, skipped: 0, failed: 0 }; s.sent []
test('a final Resend is a resend row at any hour', ...)
// reference 101_000n stored, now 04:00 → kinds ['resend'], state provisional: false
test('a final Resend that replaces a provisional sent row has the reason line right after the replace line; one that replaces a final row has none', ...)
// 05:00 provisional Resend (row 1); store 101_000n; 05:10 Resend: chunks[0] lines [1] t('ib-orders-replace') and [2] t('ib-orders-replace-provisional');
// ibFill(f, runId, 'buy', 5, 100_000n, IB_PREV); 05:20 Resend: lines[1] is the replace line, no reason line anywhere
test('a provisional plan that replaces a provisional row has no reason line', ...)
// two provisional Resends at 05:00 and 05:10 with a fill typed between them: the second has the replace line and no reason line
```

`ib-replace.test.ts`: 'the reason line comes right after the replace line when replacesProvisional is set' and 'without replacesProvisional there is no reason line'.

- [ ] **Step 2:** `bun test apps/server/test/ib-log-kind.test.ts packages/telegram/test/ib-replace.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** the Interfaces block; rewrite the doc comment of `logPlan` (the kind rule, call A's reason in one sentence) and of `IbLogKind`'s users nowhere else.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS with only the listed changes.
- [ ] **Step 5: Commit.** `git commit -m "feat: an IB provisional send from 04:30 of its order day is a sent row, and a replacement of provisional orders says why"`.

---

### Task 3: Yesterday's close is never stored; the send after a split and the simulator follow (decisions 1, 10, 14; `storeReference`)

**Files:**
- Modify: `apps/server/src/domain/ib/reference-price.ts` (`referencePrice` without `lastClose` and its overloads; `storeReference`; `readingReference` calls the new signature, same behaviour until Task 4), `apps/server/src/domain/ib/repo-types.ts` (`insertIfAbsent`), `apps/server/src/db/repos-ib.ts` (`affectedRows` of the `INSERT IGNORE`), `apps/server/test/ib-fakes.ts`, `apps/server/src/pipeline/ib-day.ts` (`planRun` and `storePremarket` call `referencePrice(deps, ticker, today)`; comments), `apps/server/src/pipeline/day.ts` (`DayDeps.fetchPreMarketPrice` comment), `apps/server/src/domain/ib/fetch-reference.ts` (the call's signature), `apps/server/src/wire/ib-after-split.ts` (`ensureReference`, `sendProvisional`, the `fetchPreMarketPrice` comment, the step's doc comment; `prevTradingDay` and `closeOn` imports go), `apps/server/src/domain/ib/resend.ts` (`IbResendOpts.sendProvisional`), `apps/server/src/sim/ib-sim-day.ts` (`storedRef` null with no candle price)
- Create: `apps/server/test/ib-resend-provisional.test.ts`
- Test: `apps/server/test/ib-reference-candle.test.ts` (rewritten), `apps/server/test/db-ib.test.ts` and the files under "Changed assertions"

**Interfaces:**
- Consumes: Task 2's `IbResendOpts`, `logPlan`'s kind (the send after a split runs from 04:30, so its row is `resend`).
- Produces:

```ts
// domain/ib/repo-types.ts
export interface IbRefPriceRepo {
  get(ticker: string, tradeDate: ISODate): Promise<IbRefPriceRow | null>
  /** The stored row, whichever writer won; `inserted`: this call's insert wrote it. The ticker is normalised with normTicker. */
  insertIfAbsent(row: IbRefPriceRow): Promise<{ row: IbRefPriceRow; inserted: boolean }>
}
// domain/ib/reference-price.ts
/** The stored row (storedNow false, nothing asked); else the fetched pre-market price above 0, else `candleClose` of the day's stored candles,
 *  stored as `premarket` (storedNow = inserted); else null and nothing stored. A fetch that throws is logged and counts as none. */
export function storeReference(deps: ReferencePriceDeps, ticker: string, day: ISODate): Promise<{ row: IbRefPriceRow; storedNow: boolean } | null>
export function referencePrice(deps: ReferencePriceDeps, ticker: string, day: ISODate): Promise<IbRefPriceRow | null>   // storeReference(...)?.row ?? null
// domain/ib/resend.ts
export interface IbResendOpts { onlyReplace?: boolean; sendProvisional?: boolean }
//   resendIfChanged: `if (plan.blocked !== null || (plan.provisional && opts.sendProvisional !== true)) return null`
// wire/ib-after-split.ts: ensureReference(ticker, day): Promise<void> — referencePrice({ repos, fetchPreMarketPrice }, ticker, day); when null,
//   console.log('ib orders after a recorded split: no pre-market price for the day, the plan is provisional:', { ticker: normTicker(ticker), day })
//   then, for each run: sendChangedOrders(run, deps.lang, { repos, now, notify }, { sendProvisional: true })
// sim/ib-sim-day.ts: storedRef = refPrice !== null ? { …, source: 'premarket' } : null   (refSource stays 'last-close' for a non-premarket ref)
```

`planRun`: `const ref = await referencePrice(deps, listed.ticker, today)`; null goes to `planView` as `storedRef` (a provisional plan, logged as the `morning` row with `provisional: true`, the message with `ib-provisional`). The comment above it reads: the request, then the day's stored 04:00 candle; with neither the plan is provisional on the last close and nothing is stored. `IbAfterSplitDeps.fetchPreMarketPrice`: "The 04:30 job's pre-market fetch; left out, only the day's stored 04:00 candle can give the day's reference price, and with none the orders go out provisional on the last close." `DayDeps.fetchPreMarketPrice`: "… absent, null or a throw: the day's stored 04:00 candle, else the plan is provisional on the last close and nothing is stored".

**Changed assertions** (all measured):
- `ib-day.test.ts` `test.each` 'pre-market price: %s → the last close, said so, with the warning' (5 cases) → '… → provisional on the last close, nothing stored': `f.ib.refs` `[{ …100_000n, 'last-close' }]` → `[]`; `sent[0]` `toContain('Reference price: $10.00 (the last close')` kept, plus `toContain(t('ib-provisional', 'en'))`; `warnings` `toContain('ref-fallback')` → `not.toContain('ref-fallback')`; state `ref` `{ price: '100000', source: 'last-close' }` → `{ price: '100000', source: 'provisional-close' }` plus `provisional: true`; the row's kind `morning` (added).
- `ib-day-reference-candle.test.ts` 'the 04:30 pass with no request price and no candle stands on the last close, as before' → '… is provisional on the last close and stores nothing': refs → `[]`; `sent[0]` `toContain('Reference price: $10.00 (the last close)')` → `toContain('Reference price: $10.00 (the last close, provisional)')`. 'a candle that starts at 04:30 is not the 04:00 candle: the last close' → '…: provisional, nothing stored': refs → `[]`, plus the logged state `provisional: true`.
- `ib-day-expected-split.test.ts` 'a run that is not blocked still gets the last close when no pre-market price is there' → '… is provisional on the last close, nothing stored': `toMatchObject([{ source: 'last-close' }])` → `toEqual([])`, plus the morning row's state `provisional: true`.
- `ib-after-split-reference.test.ts` `test.each` 'with %s the previous trading day's stored close, on the new basis, is the reference (last-close) and the orders are sent' (4 cases) → 'with %s nothing is stored and the orders go out provisional on the last close, on the new basis': refs → `[]`; kinds `['skipped', 'resend']` kept; `s.sent` length 2 kept; `s.sent[1]` `toContain('Reference price: $50.00 (the last close)')` → `toContain('Reference price: $50.00 (the last close, provisional)')` and `toContain(t('ib-provisional', 'en'))`. 'with neither a pre-market price nor a stored close of the previous trading day nothing is stored or sent, and one line says so' → '… nothing is stored or sent (the plan has no close), and one line says there is no pre-market price': refs `[]`, kinds `['skipped']`, `s.sent` length 1 kept; `said` reads `log.mock.calls` filtered on `'no pre-market price'` and equals `[['ib orders after a recorded split: no pre-market price for the day, the plan is provisional:', { ticker: 'TQQQ', day: IB_TODAY }]]` (was the `console.error` line 'no reference price for the day, nothing sent').
- `ib-sim.test.ts` 'a day record holds what logRow writes for the plan': `state.ref` `{ …, source: 'last-close' }` → `{ price: day.refPrice!.toString(), source: 'provisional-close' }`. 'a day with no candle stands on the last close and warns ref-fallback' → '… stands on the last close, provisional, with no ref-fallback warning': `refSource` `'last-close'`, `refPrice` 99_000n and `candles` `'none'` kept; `warnings` `toContain('ref-fallback')` → `not.toContain('ref-fallback')`; plus `stateOf(day.stateJson).provisional === true`.
- `ib-fakes.test.ts` 'insertIfAbsent keeps the first row, returns it both times and upper-cases the ticker': `first` `toEqual(want)` → `toEqual({ row: want, inserted: true })`, `second` → `{ row: want, inserted: false }`; the rest kept. 'two inserts started together keep one row': `expect(a).toEqual(b)` → `expect(a.row).toEqual(b.row)` and `expect([a.inserted, b.inserted].sort()).toEqual([false, true])`; `f.refs` length 1 kept.
- `db-ib.test.ts` 'reference prices: insertIfAbsent keeps the first row and upper-cases the ticker': the same two changes as the fake.
- `ib-reference-candle.test.ts` (title 'referencePrice: the request, then the stored 04:00 candle, never the last close'): every call drops its fourth argument. (a) and (b) keep their expectations (b's title: '… whatever the request'). (d) 'a candle whose close is 0 is skipped': `toMatchObject({ price: 500_000n, source: 'last-close' })` → `toBeNull()`, refs `[]`. (g): the `wrong` line `toMatchObject({ source: 'last-close' })` → `toBeNull()`; the winter and summer lines kept. 'repositories with no candles are as before' → 'repositories with no candles and no fetch: null, nothing stored' (`toBeNull()`). **Deleted** (subject removed: the last close as a source): (c) → replaced by 'only a pre-market candle that starts at 04:30, or a regular one at 04:00: null, nothing stored'; (e) → replaced by 'a stored row of any source stands: answered as stored, nothing written, nothing asked' (an old `last-close` row and a `premarket` row); (f) and 'with no last close the candle still answers' → replaced by 'no request price and no candle: null and nothing stored, with the provider asked once'. The `candleReferenceOpen` describe (h) stays until Task 4.

- [ ] **Step 1: Failing tests.** In `ib-reference-candle.test.ts`, the three replacements above and:

```ts
test('storeReference: storedNow is true only for the call whose insert wrote the row', ...)
// first call with 511_000n → { row: { …, 511_000n, 'premarket' }, storedNow: true }; second call → { row: same, storedNow: false } with the fetch not called again
test('storeReference: two calls at once store one row and exactly one says storedNow', ...)
// Promise.all of two calls on the fakes: [a.storedNow, b.storedNow].sort() toEqual [false, true], f.refs length 1
```

`db-ib.test.ts` (DB): 'reference prices: two inserts at once: one row, exactly one inserted'. `ib-resend-provisional.test.ts` (on `ib-resend-changed.test.ts`'s setup shape, `ref: false`, clock 10:00):

```ts
test('sendProvisional sends a provisional plan: a resend row with provisional: true', ...)
test('without sendProvisional a provisional plan answers null and writes nothing', ...)
test('sendProvisional with orders equal to the last sent ones answers null', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/ib-reference-candle.test.ts apps/server/test/ib-resend-provisional.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** the Interfaces block. `grep -rn "'last-close'" apps/server/src` finds the type, `loggedRef`, the sim's `refSource` mapping and the split recorder's rewrite only (no writer of a `last-close` row).
- [ ] **Step 4:** `bun run typecheck && bun test` and the DB suite; expected PASS with only the listed changes (`ib-sim-parity.test.ts` stays green). The smoke now fails at `e2e-ib.ts` day 6 (Task 9).
- [ ] **Step 5: Commit.** `git commit -m "feat: an IB day with no pre-market price goes out provisional on the last close, which is never stored"`.

---

### Task 4: Readings only read; "Try fetching the current price" before 04:30 (decisions 3 and 11, #210, 201.9)

**Files:**
- Modify: `apps/server/src/domain/ib/reference-price.ts` (`readingReference`, `REFERENCE_FROM_CANDLE_AT`, `candleReferenceOpenAt`, `candleReferenceOpen` and the `hhmm` helper removed), `apps/server/src/domain/ib/resend.ts` (`orderDayPlan`: `deps.repos.ibRefPriceRepo.get(parts.run.ticker, target)`), `apps/server/src/domain/ib/runs.ts` (`loadIbDetail`: the same `get`), `apps/server/src/domain/ib/fetch-reference.ts` (the `before` read and the stored branch of a final plan go: a final plan is `final`; doc comment), `apps/server/src/http/routes/ib-reference.ts` (`too-early` first)
- Test: `apps/server/test/http-ib-reference-candle.test.ts` (rewritten), `apps/server/test/ib-reference-candle.test.ts`, `apps/server/test/ib-fetch-reference.test.ts`, `apps/server/test/http-ib-reference.test.ts`

**Interfaces:**
- Consumes: Task 1's `MORNING_PASS_AT`, Task 3's `referencePrice(deps, ticker, day)`.
- Produces: no new name. The route, after the 404 and 503 checks and before `morningIdle` and `askSplits`:

```ts
if (nyNowOf(deps).time < MORNING_PASS_AT) return c.json({ outcome: 'too-early', resent: false })
```

`fetchIbReference`: blocked → `blocked`; final → `final`; another day → `not-today`; before `MORNING_PASS_AT` → `too-early`; else `referencePrice({ repos, fetchPreMarketPrice }, run.ticker, plan.date)` → `no-price` or `stored`.

**Changed assertions** (all measured):
- `ib-reference-candle.test.ts`: **deleted** the describe 'candleReferenceOpen' (h) (subject removed by decision 3), replaced by `http-ib-reference-candle.test.ts` 'at 07:00, 07:29, 07:30 and 09:00 with the candle stored: provisional, nothing stored' (below).
- `http-ib-reference-candle.test.ts` (each test keeps its setup):
  - 'at 09:00 with no stored reference and the candle stored: the plan is final on the candle, which is stored; a later rewrite does not move it' → 'at 09:00 with the candle stored and no reference: provisional on the last close, nothing stored (a reading never stores)': plan `toMatchObject({ provisional: true, ref: { price: '100000', source: 'provisional-close' } })`; `orders[0].price` `'115500'` → `'110000'`; refs `[]`; after `candle(s, 120_000n)` the same. (The candle's close as the day's reference is the candle step's, Task 6.)
  - 'at 07:00 and at 07:29:59 New York: provisional and nothing stored; from 07:30:00 the candle is taken' → 'at 07:00, 07:29, 07:30 and 09:00 with the candle stored: provisional, nothing stored': the 07:30 expectation `{ provisional: false, ref: { price: '105000', source: 'premarket' } }` → `{ provisional: true, ref: { source: 'provisional-close' } }`, refs length 1 → `[]`; a 09:00 reading added with the same expectations.
  - 'at 09:00 after a hold was answered: a resend row, not provisional, on the candle's price' → 'at 09:00 with the candle stored and no reference: Resend logs a resend row provisional on the last close and stores nothing': kinds `[['resend', DAY]]` kept; state `{ provisional: false, ref: { price: '105000', … } }` → `{ provisional: true, ref: { price: '100000', source: 'provisional-close' } }`; `ordersJson[0]` `{ kind: 'main', price: '115500' }` → `{ kind: 'main', price: '110000' }`; refs `[…105_000n]` → `[]`.
  - 'at 09:00 the settle sends the day's orders once, final, on the candle's price, which is stored' → 'at 09:00 with the candle stored and no reference the plan is provisional: the settle sends, stores and logs nothing': `body` `{ days: [{ date: A_DAY }], resent: true }` → `resent: false` (days kept); `resends(s)` `['resend']` → `[]`; `s.f.sent` length 1 → `[]`; refs → `[]`.
  - 'the reading stores the candle as the reference, the plan stays blocked with no orders, nothing is sent and Resend answers 409' → 'the reading stores nothing, the plan stays blocked …': refs `[…155_000n]` → `[]`; the rest kept.
  - 'a settle on such a run sends nothing either': refs `[…155_000n]` → `[]`; the rest kept.
  - Unchanged: 'no candle …', 'a stored reference is never replaced by the candle', 'after 16:00 …', the two Resend tests changed by Task 2, 'at 07:10 …', 'at 09:00 with no candle stored …'.
- `ib-fetch-reference.test.ts` 'at 08:00 the plan's own reading stores the 04:00 candle: stored, not final' → 'at 08:00 with only the 04:00 candle stored the press stores its close: stored': `s.calls` `[]` → `[['TQQQ', IB_TODAY]]` (the provider is asked first and answers null); outcome `'stored'` and refs kept.
- `http-ib-reference.test.ts` 'at 08:00 with the 04:00 candle stored and no reference: the plan's own reading stores it, which counts as stored and sends the replacement' → '… the press stores the candle's close when the provider has none, and sends the replacement': `price.value = null` set first; `calls` `['idle', 'splits:TQQQ:DAY']` → `['idle', 'splits:TQQQ:DAY', 'price:TQQQ']`; the rest kept. 'at 04:10: too-early, nothing stored, logged or sent': adds `expect(calls).toEqual([])` (no wait, no split request: the spec's order).

- [ ] **Step 1: Failing tests.**

```ts
// http-ib-reference.test.ts
test('a paused run pressed at 04:10: too-early, with no wait and no request', ...)   // { outcome: 'too-early', resent: false }, calls []
// http-ib-reference-candle.test.ts
test('orderDayPlan at 09:00 with the candle stored stores nothing', ...)            // orderDayPlan(run, { repos, now: { today: DAY, time: '09:00' } }): plan.provisional true, refs []
```

- [ ] **Step 2:** `bun test apps/server/test/http-ib-reference.test.ts apps/server/test/http-ib-reference-candle.test.ts`; expected FAIL.
- [ ] **Step 3: Implement.** `grep -rn "readingReference\|candleReferenceOpen\|REFERENCE_FROM" apps scripts` finds nothing.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS with only the listed changes. The smoke also fails at day 12's 07:29 reading (Task 9).
- [ ] **Step 5: Commit.** `git commit -m "fix: IB readings never store a reference price, and the price button answers too-early before 04:30 at once (#210)"`.

---

### Task 5: The passes replace provisional orders once the price is stored (decision 4, call B, decision 5)

**Files:**
- Create: `apps/server/src/wire/ib-premarket.ts`, `apps/server/test/ib-premarket-fixture.ts`, `apps/server/test/ib-premarket-pass.test.ts` (split at ~300 lines into `ib-premarket-pass-more.test.ts`)
- Modify: `apps/server/src/domain/ib/resend.ts` (`IbResendOpts.afterProvisional`), `apps/server/src/pipeline/ib-day.ts` (one call in `ibMorningPass`, between `askForSplits` and the loop; the `planRun` comment says the step stored first), `apps/server/test/ib-resend-provisional.test.ts`
- Test: the files under "Changed assertions"

**Interfaces:**
- Consumes: Task 3's `storeReference`, `IbResendOpts`; Task 2's `isProvisionalRow`.
- Produces:

```ts
// domain/ib/resend.ts
export interface IbResendOpts { onlyReplace?: boolean; sendProvisional?: boolean; afterProvisional?: boolean }
//   afterProvisional: inside the run lock, after the blocked/provisional test, `isProvisionalRow(await ibDayLogRepo.latestForDate(run.id, plan.date, SENT_KINDS))` or null
// wire/ib-premarket.ts
export const AUTO_REPLACE_UNTIL = '09:30'
/** Stores the ticker's reference for New York's today; only when this call stored it (call B), sends the replacing orders of each active run of `runs` on the ticker while the clock, read right before each run, is before 09:30 and the order day is today. The number of runs sent orders. Never throws. */
export function finalizeReference(deps: DayDeps, ticker: string, runs: readonly IbRunRow[]): Promise<number>
/** The pass's step: finalizeReference for each distinct ticker of the active runs of `runs` (as `askForSplits` lists them) that is not in `pending`, one after the other. */
export function finalizePass(deps: DayDeps, runs: readonly IbRunRow[], pending: ReadonlySet<string>): Promise<number>
// test/ib-premarket-fixture.ts
export async function premarketSetup(): Promise<{
  f, deps, runId, sent: string[], preCalls: [string, string][],
  price: { value: bigint | null | 'throw' },        // what fetchPreMarketPrice answers, per call
  clock: { now: Date }, at(hhmm: string, date?: string): void,   // winter: New York is UTC-5
  pass(hhmm: string, last?: boolean): Promise<IbMorningResult>,  // sets the clock, runs runIbMorning
  candle(close: bigint, date?: string): void,                    // the 04:00 'pre' candle of the day, as the collector stores it
  kinds(runId?: number): IbLogKind[], sentNow(runId?: number): Promise<'none' | 'same' | 'differs'>,   // sentAgainst over orderDayPlan
}>
// built on ibDaySetup({ now: () => clock.now }, { premarket: null }) with fetchPreMarketPrice replaced; IB_PREV's close 100_000n seeded
```

`finalizeReference`, in this order (the algorithm the signature does not fix):

```ts
const stored = await storeReference(deps, ticker, nyNowOf(deps).today)
if (stored === null || !stored.storedNow) return 0          // call B: a later call that finds the row sends nothing
for (const run of runs.filter((r) => r.status === 'active' && normTicker(r.ticker) === normTicker(ticker))) {
  const now = nyNowOf(deps)                                  // read right before each run
  if (now.time >= AUTO_REPLACE_UNTIL || orderDay(now) !== now.today) break
  // try/catch per run, logged '[ib-reference] run failed:'
  if (await sendChangedOrders(run, deps.digestLang, { repos: deps.repos, now, notify }, { onlyReplace: true, afterProvisional: true })) n++
}
```

`ibMorningPass`: `const pending = await askForSplits(deps, runs, today)`, then `await finalizePass(deps, runs, pending)`, then the loop (before it: `planRun`'s own `referencePrice` then finds the row with a `get`). `pipeline/ib-day.ts` stays under 300 lines.

**Changed assertions** (all measured; the pass now asks for and stores the ticker's pre-market price before its loop, whatever the loop then does with the run):
- `ib-day-retry.test.ts` 'a failing close fetch without last: the run fails, nothing is written or sent; a later pass sends the orders' → '…: the run fails and nothing of it is written or sent; the step stores the ticker's price; a later pass sends the orders on it': `expect(snapshot(s)).toBe(before)` → the same comparison over a snapshot without `refs` (a second helper, `snapshot` minus `s.f.ib.refs`), plus `s.f.ib.refs` `toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' }])`; `s.preCalls` `[]` → `[['TQQQ', IB_TODAY]]`; the rest kept.
- `ib-day-retry.test.ts` 'last: a failing fetch writes a no-data hold for today only, a skipped row and one no-orders message': `s.f.ib.refs` `[]` → `[{ …101_000n, 'premarket' }]`; `s.preCalls` `[]` → `[['TQQQ', IB_TODAY]]`; the rest kept.
- `ib-day-split.test.ts` 'a close that halved pauses the run, opens a hold, logs a paused row and names both closes': `preCalls` `[]` → `[['TQQQ', IB_TODAY]]`; `f.ib.refs` `[]` → `[{ …101_000n, 'premarket' }]`; the rest kept.
- Kept as pins (they pass unchanged): `ib-day-assumed-split.test.ts` 'a pending split leaves the run unplanned even when the last close is stored' (refs `[]`, preCalls `[]`: the step skips a pending ticker); `ib-day.test.ts` 'a stored reference price is not fetched again'.

- [ ] **Step 1: Failing tests** in `ib-premarket-pass.test.ts` (clock IB_TODAY, prices: last close 100_000n, so a provisional first buy's main is 110_000n and one on 101_000n is 111_100n):

```ts
test('no price at 04:30: nothing stored, a morning row with provisional: true, the message with ib-provisional', ...)
test('a price at 05:00: the step stores it and sends one resend row; the message\'s lines 2 and 3 are ib-orders-replace and ib-orders-replace-provisional and its reference line ib-ref-premarket $10.10; the 06:00 and 07:00 passes send nothing', ...)
// 05:00 counts { sent: 0, paused: 0, skipped: 0, failed: 0 }; kinds ['morning', 'resend']; sent length 2 after 07:00; sentNow 'same'
test('call B, the order: run A sent provisional at 04:30 and run B created at 04:45 on the same ticker; at 05:00 the step stores before the loop, replaces A once, the loop plans B final on the stored row; the provider is asked once in that pass', ...)
// 05:00 counts { sent: 1, … }; A kinds ['morning', 'resend']; B kinds ['morning'] with provisional: false; preCalls grows by 1 in the 05:00 pass
test('a paused run on the ticker gets nothing but its paused row; the active one is replaced', ...)
test('call B: a reference stored at 04:45 (as the button stores it) makes the 05:00 pass send nothing, whatever the plan', ...)   // kinds ['morning'], sentNow 'differs'
test('the same lines: a price equal to the last close is stored at 05:00 and nothing is sent; a late fill typed at 06:30 changes the plan; the 07:00 pass sends nothing', ...)
// price 100_000n: sentNow 'same' after 05:00; ibFill(f, runId, 'buy', 5, 100_000n, IB_PREV) at 06:30; kinds ['morning'] after 07:00; sentNow 'differs'
test('no price all morning: one morning message, nothing stored; the provider is asked twice at 04:30 and once in each later pass', ...)
// preCalls lengths after 04:30, 05:00, 06:00, 07:00: 2, 3, 4, 5; sent length 1
// Review Focus 1, 2, 3:
test('a run paused after its provisional 04:30 send and resumed after the 05:00 store is not sent by itself; Resend sends with the reason line', ...)
test('a provisional Resend at 04:31 is a resend row; the 05:00 pass replaces it once with the reason line; the morning message is not sent again', ...)
test('two tickers, a price for one only: that ticker\'s run is replaced, the other\'s stays provisional with no row and no message', ...)
// addIbRun(f, 'SOXL', 'So'); fetchPreMarketPrice answers 101_000n for TQQQ and null for SOXL
```

`ib-resend-provisional.test.ts`: 'afterProvisional: a final newest sent row answers null and writes nothing', 'afterProvisional: no sent row answers null', 'afterProvisional: a provisional newest sent row and a final plan that differs logs one resend row'.

- [ ] **Step 2:** `bun test apps/server/test/ib-premarket-pass.test.ts apps/server/test/ib-resend-provisional.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** the Interfaces block.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS with only the listed changes (`ib-sim-parity.test.ts` stays green: its passes at 04:30 only store). The smoke also fails at `e2e-ib-splits.ts:216` (Task 9).
- [ ] **Step 5: Commit.** `git commit -m "feat: the IB 04:30 job's later passes replace provisional orders once the day's pre-market price is stored"`.

---

### Task 6: The candle job's reference step (decision 4, decision 5's candle half)

**Files:**
- Modify: `apps/server/src/wire/ib-premarket.ts` (`referenceAfterCandles`), `apps/server/src/pipeline/price-bars.ts` (`PriceBarsDeps.reference`; one caught step between `tellTakeProfits` and `sendAfterCandles`; `runPriceBars`'s doc comment names three IB steps)
- Create: `apps/server/test/ib-premarket-candles.test.ts`, `apps/server/test/price-bars-job-reference.test.ts`

**Interfaces:**
- Consumes: Task 5's `finalizeReference`, `premarketSetup`; `CollectOutcome` (`market/price-bars.ts`); `ibMorningIdle`, `ibMorningBusy` (`pipeline/ib-day.ts`).
- Produces:

```ts
// wire/ib-premarket.ts
/** After a candle run: for each distinct ticker (normTicker) of the active and paused IB runs whose 30-minute outcome in `outcomes` is `stored`,
 *  finalizeReference with the runs. 0 at once when the order day is not today or `deps.repos.ibRunRepo` / `ibRefPriceRepo` is absent; awaits
 *  ibMorningIdle() first (one log line when a pass is running); asks stillCurrent() before each ticker. Never throws ('[ib-reference] step failed:'). */
export function referenceAfterCandles(deps: DayDeps, outcomes: Record<string, CollectOutcome>, stillCurrent?: () => boolean): Promise<number>
// pipeline/price-bars.ts
export interface PriceBarsDeps { …; reference?: (deps: DayDeps, outcomes: Record<string, CollectOutcome>, stillCurrent: () => boolean) => Promise<number> }
//   runPriceBars: if (current()) await tellTakeProfits(...); if (current()) await <the step>(deps, outcomes, current); if (current()) await sendAfterCandles(...)
//   the step: try { await (deps.priceBars?.reference ?? referenceAfterCandles)(deps, outcomes, current) } catch (e) { console.error('[ib-reference] step failed:', String(e)) }
```

`outcomes` is `PriceBarsCounts.outcomes` of the run (keys upper case, `tickerList`). Paused runs count for storing; only active runs are sent (`finalizeReference`).

**Changed assertions:** none (measured).

- [ ] **Step 1: Failing tests.** `ib-premarket-candles.test.ts` (calls `referenceAfterCandles(s.deps, { TQQQ: 'stored' }, () => true)` at a set clock after a provisional 04:30 pass; candle close 101_000n):

```ts
test('stored at 04:33: the candle\'s close is stored, one resend row whose moment is 04:33 and whose message has the reason line; answers 1', ...)
// listSent(runId, IB_TODAY).map(r => r.sentAt) equals [04:30, 04:33] as epoch seconds
test('at 09:29 it replaces; at 09:30 it stores and sends nothing, and the run reads sent differs', ...)
test.each(['split-pending', 'terms-changed', 'failed'])('outcome %s: nothing stored, no provider request', ...)
test('after 16:00 the order day is tomorrow: 0, nothing stored, no request', ...)
test('waits for a running pass: nothing is stored until the pass has returned', ...)    // a pass held on a gate in fetchLastClose
test('stillCurrent false: nothing stored', ...)
test('a paused run\'s ticker is stored and sent nothing; resumed at 07:15 its plan is final at once', ...)
test('call B: a reference already stored (by a pass, the button or an earlier run) sends nothing, whatever the plan', ...)
test('the same lines: stored at 04:33, nothing sent; a fill typed at 07:00; the 07:03 to 09:03 steps and the 05:00 to 07:00 passes send nothing; sent differs', ...)
test('a throw of the run list is logged under [ib-reference] and answers 0; repositories without IB answer 0', ...)
// Review Focus 4, 5:
test('the clock moves to 09:30 when the first run\'s message is sent: the second run on the ticker is not sent and reads sent differs', ...)   // the clock moves inside deps.send
test('a run created with " tqqq " matches the outcome key TQQQ; a stored ticker with no IB run stores nothing', ...)
```

`price-bars-job-reference.test.ts` (on `price-bars-job-fixture.ts`'s `setup`, as `price-bars-collect-gained.test.ts` injects its steps):

```ts
test('the reference step runs once, after the take-profit step and before the after-candles step, with the run\'s outcomes', ...)
// events ['take-profit', 'reference {"AAA":"stored"}', 'after {…}']
test('a reference step that throws is logged once and the after-candles step still runs; the result is unchanged', ...)
// errors filtered on '[ib-reference]' equal ['[ib-reference] step failed: Error: the step broke']
```

- [ ] **Step 2:** `bun test apps/server/test/ib-premarket-candles.test.ts apps/server/test/price-bars-job-reference.test.ts`; expected FAIL.
- [ ] **Step 3: Implement**; `pipeline/price-bars.ts` under 300 lines.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS, no existing assertion changed.
- [ ] **Step 5: Commit.** `git commit -m "feat: a candle run stores the IB day's reference from the 04:00 candle and replaces provisional orders before 09:30"`.

---

### Task 7: The log check judges a row by its own reference (decision 8, 200.13)

**Files:**
- Modify: `apps/server/src/domain/ib/log-check.ts` (`checkLog(row, parts)`: `ref = loggedRef(logged, …)`; doc comment), `apps/server/src/http/routes/ib-log.ts` (no `ibRefPriceRepo` read)
- Create: `apps/server/test/ib-log-check-ref.test.ts`
- Test: the files under "Changed assertions"

**Interfaces:**
- Produces: `export function checkLog(row: IbDayLogRow, parts: IbParts): IbLogCheck` (a row whose state has `provisional-close` or no reference is replayed as provisional on the replayed last close).

**Changed assertions:**
- `ib-log-check.test.ts` 'the stored reference price of that day is used, so a later change of the logged one shows as ref.price' → 'a reference stored after the row is not read: the row checks against its own price': `res.fields` `toContainEqual({ field: 'ref.price', logged: '101000', now: '102000' })` → `res.same` `true` and `res.fields` `[]`.
- The call drops its third argument, expectations unchanged: `ib-log-check.test.ts:20`, `ib-log-check-split.test.ts:11`, `ib-log-check-reverse.test.ts:35`, `ib-log-check-early.test.ts:37,46,47`, `ib-plan-expected-split.test.ts:109`, `ib-assumed.test.ts:76`.

- [ ] **Step 1: Failing tests** in `ib-log-check-ref.test.ts`:

```ts
test('a provisional morning row checks same after the day\'s reference is stored', ...)
test('the provisional morning row and the resend row that replaced it both check same', ...)   // on premarketSetup: 04:30 no price, 05:00 price
test('GET /log/:id/check reads no reference row', ...)   // spyOn(s.f.repos.ibRefPriceRepo, 'get') not called by the route
```

- [ ] **Step 2:** `bun test apps/server/test/ib-log-check-ref.test.ts`; expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS with only the listed changes.
- [ ] **Step 5: Commit.** `git commit -m "fix: the IB log check judges a row by the reference it was sent with"`.

---

### Task 8: The reference and provisional texts (decision 7, 200.11)

**Files:**
- Modify: `packages/telegram/src/i18n-ib.ts` (`ib-ref-premarket`, `ib-provisional`), `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (`ib.provisional`)
- Test: the files under "Changed assertions"

Texts, verbatim from the spec:

| Key | English | Korean |
| --- | --- | --- |
| `ib-ref-premarket` | Reference price: {price} (pre-market price) | 기준가: {price} (프리마켓 가격) |
| `ib-provisional` | Provisional: no pre-market price is stored for this day yet, so the last close stands in. If one is stored before 09:30 New York, the orders that replace these are sent by themselves; after that, the run page shows the new orders and "Resend to Telegram" sends them. | 임시 주문입니다: 이 날의 프리마켓 가격이 아직 저장되지 않아 직전 종가로 대신했습니다. 뉴욕 시간 09:30 전에 저장되면 이 주문을 대체하는 주문이 자동으로 전송됩니다. 그 이후에 저장되면 런 페이지에 새 주문이 표시되며 "텔레그램으로 다시 보내기"로 보낼 수 있습니다. |
| `ib.provisional` (web) | Provisional: no pre-market price is stored for this day yet, so the last close stands in. If one is stored before 09:30 New York, the orders that replace these are sent to Telegram by themselves; after that, the orders shown here change and "Resend to Telegram" sends them. | 임시 주문입니다. 이 날의 프리마켓 가격이 아직 저장되지 않아 직전 종가로 대신했습니다. 뉴욕 시간 09:30 전에 저장되면 이 주문을 대체하는 주문이 텔레그램으로 자동 전송됩니다. 그 이후에 저장되면 여기 표시된 주문이 바뀌며 "텔레그램으로 다시 보내기"로 보낼 수 있습니다. |

**Changed assertions** (intent kept in each: the message or the page carries the provisional line, or names the pre-market source):
- `'(pre-market price at 04:30)'` → `'(pre-market price)'`: `ib-day-reference-candle.test.ts:27`, `ib-after-split-reference.test.ts:19` and `:54`.
- `'They become final once a pre-market price is stored for the day.'` → `'If one is stored before 09:30 New York, the orders that replace these are sent by themselves'`: `packages/telegram/test/ib.test.ts:93`, `ib-resend-changed.test.ts:144`, `http-ib-log.test.ts:219`.
- The web line, whole: `apps/web/src/pages/IbRun.test.tsx:207`, `apps/web/src/components/ib/IbLogEntry.test.tsx:93`, `apps/web/src/components/ib/IbOrdersPanel.test.tsx:147`: the old English text → the new English `ib.provisional` above.

- [ ] **Step 1: Failing test.** `packages/telegram/test/ib.test.ts`: 'a premarket reference reads "(pre-market price)" with no time' (`text({ ...FIRST_HALF, ref: { price: 718_000n, source: 'premarket' } })` contains 'Reference price: $71.80 (pre-market price)' and not '04:30').
- [ ] **Step 2:** `bun test packages/telegram`; expected FAIL.
- [ ] **Step 3: Implement** the three texts in both languages.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS with only the listed changes (scripts build `ib-ref-premarket` and `ib-provisional` through `t(...)`).
- [ ] **Step 5: Commit.** `git commit -m "feat: IB texts: one pre-market price label, and the provisional line says what happens next"`.

---

### Task 9: The smoke

**Files:**
- Modify: `scripts/e2e-ib.ts` (day 6), `scripts/e2e-ib-splits.ts` (line 216), `scripts/e2e-ib-candles-end.ts` (header comment, days 11 and 12)

**Interfaces:**
- Consumes: the candles kit (`k.pass`, `k.collect`, `k.candle(date, hhmm, high, close)`, `k.detail`, `k.sentRows`, `tpOf`, `slot`), `t`, `px`, `usd`.

**Changed assertions** (measured: 5 failing labels):
- `e2e-ib.ts` day 6 'day 6 has no pre-market price: the message and the plan say the last close was used' → '… the plan is provisional on the last close, nothing is stored': `p6.ref.source === 'provisional-close' && p6.ref.price === k.close(D(5)).toString() && p6.provisional === true && !p6.warnings.includes('ref-fallback') && text6.includes(t('ib-ref-provisional-close', 'en', { price: px(k.close(D(5))) })) && text6.includes(t('ib-provisional', 'en')) && !text6.includes(t('ib-warn-ref-fallback', 'en'))` and the day's stored reference is null.
- `e2e-ib-splits.ts:216` 'until the job stores the day's reference price the plan is provisional' → 'the 04:30 pass stored the day's pre-market price before it held the run, so the plan is final at once': `freed.plan.provisional === false && freed.plan.ref.source === 'premarket' && freed.plan.ref.price === usd(k.PRE[today]!).toString()`. The 06:00 label after it is kept.
- `e2e-ib-candles-end.ts` day 11 (replaces the labels 'the 04:30 request had no price: the reference is the last close …', "the 04:33 run fills in day 10's afternoon, which changes nothing …" and 'the 04:00 candle … stays the last close …'):
  1. the 04:30 pass sends one message with `t('ib-ref-provisional-close', 'en', { price: px(usd('9.00')) })` and `t('ib-provisional', 'en')`, the plan provisional, no stored reference;
  2. then the 04:00 candle is set below the take-profit's acceptance line: `const tp = tpOf(await k.detail()).price; const cents = Number(tp * 10n / 13n / 100n) - 5; k.candle(gained, '04:00', BigInt(cents) * 100n, cents)` (see "Where the spec cannot be built as written" 1);
  3. the 04:33 run: `counts.gained` `{ [CN]: [S(10)] }` and exactly one message, whose line 0 is the orders head of `gained`, line 1 `t('ib-orders-replace', 'en')`, line 2 `t('ib-orders-replace-provisional', 'en')`, which contains `t('ib-ref-premarket', 'en', { price: px(BigInt(cents) * 100n) })` and not `t('ib-provisional', 'en')`; the stored reference is that price with source `premarket`; `k.sentRows(gained)` kinds `morning`, `resend`, the `resend` row's `sentAt` (`repos.ibDayLogRepo.listSent`) the epoch of 04:33 New York;
  4. the 05:00 pass: `counts.sent === 0`, no message, two sent rows;
  5. `GET /ib/runs/:id/log/:logId/check` of both rows answers `same: true`;
  6. at 09:00 the detail is final on that price with `sent: 'same'`.
- `e2e-ib-candles-end.ts` day 12: the 04:33 label becomes 'the 04:33 run stores the 04:00 candle as the reference of the paused run\'s ticker and sends nothing' (`stored.msgs.length === 0` and `ibRefPriceRepo.get(CN, day)` is $9.25 `premarket`); the 07:29 label ('a reading at 07:29 is provisional …') and the 07:30 label go, replaced by 'resumed at 07:15, the plan is final at once on $9.25 (premarket) and the orders are not sent yet' (`provisional === false`, `ref.price === usd('9.25').toString()`, `sent === 'none'`); the Resend labels kept.
- The header comment's lines for days 11 and 12 say the new story.

- [ ] **Step 1:** Apply the changes; run the smoke; expected `e2e OK — N assertions passed`. Record N (baseline 1396) for Task 11's followups.
- [ ] **Step 2:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 3: Commit.** `git commit -m "test: the IB smoke under provisional days and the replacement of their orders"`.

---

### Task 10: The demo seed

**Files:** none changed (measured: 195 of 195 under the prototype).

- [ ] **Step 1:** `docker exec st-mariadb-test mariadb -uroot -ptest -N -e "SHOW DATABASES LIKE 'st_demo_ib_g1'"`; expected empty (otherwise stop and ask).
- [ ] **Step 2:** `bun run --cwd apps/web build`, then `bun scripts/demo-seed.ts st_demo_ib_g1 --at 2026-11-30T10:00:00-05:00`; expected `195 checks passed`. A failing check: stop and ask.
- [ ] **Step 3:** `docker exec st-mariadb-test mariadb -uroot -ptest -e 'DROP DATABASE IF EXISTS st_demo_ib_g1'`; expected `SHOW DATABASES LIKE 'st_demo_ib_g1'` empty. No other database is touched.
- [ ] **Step 4:** Nothing to commit; the result goes into Task 11's followups.

---

### Task 11: AGENTS.md, the followups file and the PR's closing list

**Files:**
- Modify: `AGENTS.md`
- Create: `docs/superpowers/followups/2026-12-05-ib-reference-price-followups.md`

- [ ] **Step 1: AGENTS.md.** The overview: one sentence for G1 with the spec, this plan and the followups file, and the candles sentence's "the day's reference price takes the stored 04:00 candle before the last close" reworded (the request, then the candle; never the last close). Conventions bullets rewritten: "The reference price of a day" (no `last-close` row is written; `storeReference`/`storedNow`; who stores: the passes, the candle step, the button, the send after a split; readings `get` only; `readingReference` and the 07:30 rule gone); "The IB job" (the step before each pass's loop, `finalizePass`; a provisional morning row); the candle job bullet (three IB steps: take-profit, reference, after-candles; `PriceBarsDeps.reference`); "Try fetching the current price" (`too-early` first, no `stored` for a final plan); the send after a recorded split in "The 04:30 job for a blocked run" (no last close; provisional orders with `sendProvisional`; replaced before 09:30); "The provisional line" (the new text); "An IB run's position …" (a provisional send from 04:30 of its order day is a `resend` row; before 04:30 or on an earlier day a `provisional` row); the log check sentence (a row is judged by its own reference); the 15-second limit bullet ("otherwise the plan is provisional on the last close"); the simulator's no-price day (provisional, no `ref-fallback`). The repo map: `domain/ny-time.ts`, `wire/ib-premarket.ts` and the new tests; the smoke lines of `e2e-ib-candles-end.ts` days 11 and 12.
- [ ] **Step 2: The followups file**: deploy notes (no migration; deploy on a weekend or a holiday, or on a trading day before 04:15 or after 16:00 New York, or delete that day's row by hand: `DELETE FROM ib_reference_prices WHERE source = 'last-close' AND trade_date = '<today>'`; old `provisional` rows keep their meaning; 199.7, the owner's check on live mornings, in the spec's words); where the build departs from the design (the eight points of "Where the spec cannot be built as written"); known limits (call A's clock; call B: a failed replacement or a run blocked at the store is not sent again by itself; a split older than the `5d` answer that stays pending is not seen by the candle step; the provider asked twice per pass and ticker while it has no price; the basis of a provisional reference after "fix shares and price" with no split row, G4); what is left open (the spec's "Left open"); the measured blast radius (this plan's tables), the smoke's count (Task 9), the demo seed's 195/195 (Task 10).
- [ ] **Step 3: The PR's closing list** (for the body): closes **#210** (its one item: Task 4, the route answers `too-early` before `morningIdle` and `askSplits`, pinned by 'at 04:10: too-early …' and 'a paused run pressed at 04:10 …'). Stay open, with G1's items done and the rest named: #141 (141.3, 141.4 done; 141.5 left, G9); #143 (143.11b done); #156 (156.1 done; 156.2–156.6 left); #195 (195.8 and the second half of 195.6 done; 195.1–195.5, 195.7, 195.9–195.11 and 195.6's first half left, G4); #199 (199.7 delivered, waits for the owner's live check; its other items left); #200 (200.11, 200.13 done); #201 (201.7, 201.8, 201.9 and 201.c done; 201.1–201.6 and 201.10–201.16 left); #202 (202.1 done; 202.2–202.11 left). The Korean texts' review is #224.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "docs: AGENTS.md and the followups of the IB day's reference price"`.

---

## Self-review

- **Spec coverage:** decision 1 (Task 3), 2 and call A (2), 3 (4), 4 and call B (5, 6), 5 (5: pending tickers skipped; 6: outcome `stored` only; 4: button unchanged; 3: after split), 6 (5, 6: the same-lines tests), 7 (2: the reason line; 8: the two texts and the web), 8 (7), 9 (3, 5, 6 and the texts), 10 (3), 11 (4), 12 (1), 13 (1), 14 (3), 15 (11); the smoke (9), the seed (10), AGENTS.md and the followups (11); the spec's "New tests (minimum)": `referencePrice` (3), `storeReference`/`insertIfAbsent` with the DB (3), `planRun` and the pass's order (5), `referenceAfterCandles` and its seam (6), call B and the same lines (5, 6), `resendIfChanged`'s two options (3, 5), `logPlan`'s kind (2), `renderIbOrders` (2, 8), `checkLog` (7), readings (4), the route (4), the guard and `planView` (1), summer time (1), parity (3, 5).
- **Type consistency:** `storeReference(deps, ticker, day)` → `{ row, storedNow } | null`; `insertIfAbsent` → `{ row, inserted }`; `IbResendOpts` grows `sendProvisional` (Task 3) and `afterProvisional` (Task 5); `isProvisionalRow`; `ordersViewOf(…, replacesSent, replacesProvisional)`; `finalizeReference(deps, ticker, runs)`, `finalizePass(deps, runs, pending)`, `referenceAfterCandles(deps, outcomes, stillCurrent)`; `PriceBarsDeps.reference`; `checkLog(row, parts)`; `MORNING_PASS_AT`, `AUTO_REPLACE_UNTIL` are named the same in every task.
- **Proportion:** bodies appear only for `finalizeReference`'s order (call B's gate and the 09:30 clock) and the route's first check; every other step is a signature, a rule and the test names with the spec's values.
