# IB queue cleanup, part C: messages, splits and small server fixes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the design's PR C: Cluster 4 (messages say what happened), Cluster 5 (split checks stop asking and fetching for nothing) and the small server items #240.7, #228.19, #161.27, #142.1 and #142.11.

**Architecture:** Each change is local to the renderer, catalog or domain function that owns it; no new state, no migration. Telegram texts change in `packages/telegram/src/`, one web error key in `apps/web/src/i18n/`. Every task updates the agent-doc topic file that owns its rule in the same commit.

**Tech Stack:** Bun + TypeScript, Hono, grammY renderers, bun:test with the in-memory fakes.

**Spec:** `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md` (Clusters 4 and 5, "Small items done as they are", calls C-j), with `docs/superpowers/decisions/2026-12-17-ib-queue-cleanup.md`.

## Global Constraints

- Nothing books, deletes or clears a fill without the owner's tick; no new question on Telegram; no migration (design, Anti-goals).
- English only in code, comments and docs; Korean only in the `ko` side of the catalogs; no Hanzi or Cyrillic anywhere (`AGENTS.md`).
- All user-facing copy goes through the en/ko catalogs; en and ko of a key carry the same `{placeholder}` set (`packages/telegram/test/i18n.test.ts`).
- In Korean a particle after a placeholder must not depend on the placeholder's last syllable (write `{day}자로`, never `{day}로`; `docs/agentic_dev/strategies/ib/telegram-days.md`).
- No source file over ~300 lines; `packages/*` never import `apps/*`.
- A behaviour change updates its topic file in the same commit; a symbol named in a `- Code:` line must exist in its file; a topic file stays under 25,600 bytes (`docs/agentic_dev/strategies/ib/api.md` is at 24,718: keep its edit length-neutral).
- Stage explicit paths only; commit style `fix:` / `test:` / `docs:`.
- Every new or changed Korean string is listed in the "Korean strings for #295" table at the end; the controller copies it to #295.
- Commands run from the worktree root `/Users/nazgul33/.local/share/opencode/worktree/c34a7d/ib-queue-cleanup`.

## Review Focus

1. Two take-profit fills booked on the same day (3 + 2 shares against an order of 5): the booked line must count their total and say "all" — Task 2 pins it (`bookedTakeProfitShares` sums, and the `/orders` block case).
2. A `retry` pass lists only the unserved runs, yet a run served earlier that day must still make the closed-market text the "some runs" one — Task 3 runs the case for `early` and `retry`.
3. A sell-out dated before the day not counted yet must keep the plain `ib-negative-shares`; only one on or after that day gets the new code — Task 5 pins both.
4. After a forced resend for a released `premarket` hold, the record step running again the same day must send nothing more — Task 7 pins it.
5. A line of exactly 4000 characters must stay whole; only a longer one is cut — Task 1 pins the boundary.

---

### Task 1: IB Telegram texts never print `?`, every engine word is worded, a long line is cut (#143.14)

**Files:**
- Modify: `packages/telegram/src/ib.ts` (`modeLine`)
- Modify: `packages/telegram/src/ib-skipped.ts` (`splitHoldText`)
- Modify: `packages/telegram/src/ib-assumed.ts` (`priced`, its two callers in `filledLine` and `listedRow`, and `dayLines`)
- Modify: `packages/telegram/src/ib-format.ts` (`chunk`)
- Modify: `packages/telegram/src/i18n-ib.ts` (new key `ib-mode-reverse-nosince`, after `ib-mode-reverse`)
- Modify: `packages/telegram/src/i18n-ib-assumed.ts` (new key `ib-value-unknown`, after `ib-assumed-booked`)
- Create: `packages/telegram/test/ib-words.test.ts`, `packages/telegram/test/ib-format-chunk.test.ts`, `packages/telegram/test/ib-assumed-unknown.test.ts`
- Modify tests: `packages/telegram/test/ib-reverse.test.ts`, `packages/telegram/test/ib-split-hold.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/telegram.md`

**Interfaces:**
- Produces: catalog keys `ib-mode-reverse-nosince` (`{day}`, `{why}`) and `ib-value-unknown` (no placeholder); `chunk` keeps its signature.

Decisions: a missing value is left out where the sentence reads without it (the reverse day's "since", the pre-market prices line, a closes line with a missing day), and worded `ib-value-unknown` where a price slot must be filled (`priced`). An order kind, remark, warning or day kind with no catalog word still shows its code at run time (more useful than a blank); the guard is a test that fails when the engine gains a value the catalog lacks, and `bun run typecheck` fails when the test's lists miss one.

Texts:
- `ib-mode-reverse-nosince`: en `Mode: reverse day {day}{why}`, ko `모드: 리버스 {day}일째{why}`
- `ib-value-unknown`: en `unknown`, ko `알 수 없음`

- [ ] **Step 1: Write the failing tests**

`packages/telegram/test/ib-words.test.ts`:

```ts
import { describe, expect, test } from 'bun:test'
import type { IbDayKind, IbOrderKind, IbRemark, IbWarning } from '@st/strategies/infinite-buying'
import { CATALOG } from '../src/i18n'

// Record<Union, true>: a value the engine adds fails `bun run typecheck` here until it is listed, and this test until it is worded.
const KINDS: Record<IbOrderKind, true> = { main: true, average: true, ladder: true, quarter: true, 'take-profit': true, 'reverse-sell': true, 'reverse-buy': true }
const REMARKS: Record<IbRemark, true> = { 'above-range': true, 'below-range': true, 'forced-minimum': true, 'big-number': true }
const WARNINGS: Record<IbWarning, true> = { 'forced-minimum': true, 'no-cash': true, 'missing-close': true, 'short-closes': true, 'gap-closes': true }
const DAYS: Record<IbDayKind, true> = { 'first-buy': true, 'first-half': true, 'second-half': true, reverse: true, held: true, 'cycle-ended': true }

describe('the words of the engine', () => {
  test('every order kind, remark, warning and day kind has an en and a ko word', () => {
    const lists: [string, object][] = [['ib-kind', KINDS], ['ib-remark', REMARKS], ['ib-warn', WARNINGS], ['ib-day', DAYS]]
    for (const [prefix, values] of lists) {
      for (const value of Object.keys(values)) {
        expect(CATALOG[`${prefix}-${value}`]?.en, `${prefix}-${value}`).toBeTruthy()
        expect(CATALOG[`${prefix}-${value}`]?.ko, `${prefix}-${value}`).toBeTruthy()
      }
    }
  })
})
```

`packages/telegram/test/ib-format-chunk.test.ts`:

```ts
import { describe, expect, test } from 'bun:test'
import { chunk, MAX_CHUNK } from '../src/ib-format'

describe('chunk and a single long line', () => {
  test('a line longer than a chunk is cut every MAX_CHUNK characters, in order', () => {
    const out = chunk(['head', 'x'.repeat(9_000), 'tail'])
    expect(out).toEqual(['head', 'x'.repeat(4_000), 'x'.repeat(4_000), `${'x'.repeat(1_000)}\ntail`])
    expect(out.every((c) => c.length <= MAX_CHUNK)).toBe(true)
  })

  test('a long line inside a block is cut the same way', () => {
    expect(chunk([['x'.repeat(4_001)]])).toEqual(['x'.repeat(4_000), 'x'])
  })

  test('Review Focus 5: a line of exactly MAX_CHUNK characters stays whole', () => {
    expect(chunk(['x'.repeat(4_000)])).toEqual(['x'.repeat(4_000)])
    expect(chunk(['a', 'x'.repeat(4_000)])).toEqual(['a', 'x'.repeat(4_000)])
  })
})
```

`packages/telegram/test/ib-assumed-unknown.test.ts`: call `assumedDayBlocks` (from `../src/ib-assumed`) with one day `{ date: '2026-12-07', close: 100_000n, high: 120_000n, flag: null, rows: [{ side: 'sell', type: 'limit', kind: 'take-profit', price: null, shares: 5, outcome: 'uncertain', fillPrice: null, place: null, seen: null }] }`; take the day block (`blocks[0]` is an array) and assert its second line, in en, is exactly `'  uncertain   Sell limit 5 @ unknown (take-profit): the stored prices do not show it reached while the order was live. If it filled, book it as a take-profit fill.'`, and in ko contains `5주 @ 알 수 없음`; neither language's whole output (joined) contains `?`.

`packages/telegram/test/ib-reverse.test.ts`, new test `'a reverse day with no entry day leaves "since" out'`:
- `text({ ...REVERSE, reverseEnteredOn: null, reverseReason: null }).split('\n')` contains `'Mode: reverse day 1'`;
- `text({ ...REVERSE, reverseEnteredOn: null }).split('\n')` contains `'Mode: reverse day 1, because T went above N − 1'`;
- `text({ ...REVERSE, reverseEnteredOn: null, reverseReason: null }, 'ko').split('\n')` contains `'모드: 리버스 1일째'`;
- none of the three contains `?`.

`packages/telegram/test/ib-split-hold.test.ts`, new test `'a value missing from a hold leaves its line out; no line reads "?"'`, with `PREMARKET_HEAD_EN = "⚠️ Soxl  SOXL — this morning's pre-market price moved like a stock split from the last close, and the provider reports none. The run is paused."` and the file's answer line:
- `renderIbSplitHold({ ...view, trigger: 'premarket', prevClose: null }, 'en').split('\n')` equals `[PREMARKET_HEAD_EN, ANSWER]` where `ANSWER` is the file's existing `'No orders today. The run stays paused until you answer …'` line;
- `renderIbSplitHold({ ...view, prevDate: null }, 'en').split('\n')` equals `[NOBARS_HEAD_EN, 'No bars were found for the last two trading days.', ANSWER]`;
- for each of `{ ...view, trigger: 'premarket', lastDate: null }`, `{ ...view, prevDate: null }`, `{ ...view, lastDate: null, lastClose: null }` and both languages, the text does not contain `?`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test packages/telegram/test/ib-words.test.ts packages/telegram/test/ib-format-chunk.test.ts packages/telegram/test/ib-assumed-unknown.test.ts packages/telegram/test/ib-reverse.test.ts packages/telegram/test/ib-split-hold.test.ts`
Expected: `ib-words` passes already (every word exists today: it is a guard); the chunk test fails (one chunk of 9,004 characters), the unknown test fails (`@ ?`), the reverse test fails (`since ?`), the hold test fails (`?` in the premarket and closes lines).

- [ ] **Step 3: Implement**

- `modeLine` (`packages/telegram/src/ib.ts`): with `reverseEnteredOn === null` use `ib-mode-reverse-nosince` with `{ day, why }`; otherwise as today.
- `splitHoldText` (`packages/telegram/src/ib-skipped.ts`): in the `premarket` branch add the `ib-split-premarket` line only when `prevDate`, `prevClose`, `lastDate` and `lastClose` are all non-null; in the other branch the closes are "known" only when both closes and both dates are non-null (that also decides `moved`, so the head), else `ib-split-nobars` when both dates are non-null, else `ib-split-nobars-nodates`. No `'?'` literal is left in the file.
- `priced` (`packages/telegram/src/ib-assumed.ts`) becomes `priced(price: bigint | null, lang: Lang): string` answering `t('ib-value-unknown', lang)` for null; pass `lang` at its three uses.
- `chunk` (`packages/telegram/src/ib-format.ts`): inside `add`, a line longer than `MAX_CHUNK` first closes the current chunk (when there is one), then pushes `MAX_CHUNK`-character slices as chunks of their own and keeps the remainder as the current chunk; update the doc comment ("A single line longer than a chunk is cut every `MAX_CHUNK` characters").
- Add the two keys with the texts above.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test packages/telegram/test`
Expected: PASS (the whole folder, so the existing renderer tests stay green).

- [ ] **Step 5: Update the docs**

`docs/agentic_dev/strategies/ib/telegram.md`:
- "How an IB message goes out": after "is cut by line only when it is longer than a chunk" add "; a single line longer than a chunk is cut every 4000 characters". Add `packages/telegram/test/ib-format-chunk.test.ts` to that section's `- Tests:` line.
- "The orders message", item 6: add "`ib-mode-reverse-nosince` ("Mode: reverse day {day}{why}") when the plan has no entry day". After item 10 add one sentence: "No line prints `?`: a missing value is left out where the sentence reads without it, and a missing price in an assumed day's row reads `ib-value-unknown` ("unknown"). An order kind, remark, warning or day kind with no catalog word shows its code; `packages/telegram/test/ib-words.test.ts` fails when the engine has a value the catalog lacks." Add `packages/telegram/test/ib-words.test.ts` and `packages/telegram/test/ib-assumed-unknown.test.ts` to that section's `- Tests:` line.
- "Split hold, fraction and merge messages": add "A `premarket` hold missing a price or a day has no prices line; a closes hold missing a day reads as one with no bars."

- [ ] **Step 6: Verify the docs checker and typecheck**

Run: `bun test scripts/agentic-docs.test.ts && bun run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/telegram/src/ib.ts packages/telegram/src/ib-skipped.ts packages/telegram/src/ib-assumed.ts packages/telegram/src/ib-format.ts packages/telegram/src/i18n-ib.ts packages/telegram/src/i18n-ib-assumed.ts packages/telegram/test/ib-words.test.ts packages/telegram/test/ib-format-chunk.test.ts packages/telegram/test/ib-assumed-unknown.test.ts packages/telegram/test/ib-reverse.test.ts packages/telegram/test/ib-split-hold.test.ts docs/agentic_dev/strategies/ib/telegram.md
git commit -m "fix: IB Telegram texts print no '?', and a line over 4000 characters is cut"
```

---

### Task 2: the booked take-profit line compares shares (#242.10)

**Files:**
- Modify: `packages/telegram/src/ib-views.ts` (`IbOrdersEarly`)
- Modify: `packages/telegram/src/ib.ts` (`earlyLine`, `renderIbOrders`, `renderIbOrdersBlock`)
- Modify: `packages/telegram/src/i18n-ib.ts` (new keys `ib-orders-early-booked-part`, `ib-orders-early-booked-all`, after `ib-orders-early-booked`)
- Modify: `apps/server/src/domain/ib/day-log.ts` (`earlyOf`, `ordersViewOf`, new `bookedTakeProfitShares`)
- Modify: `apps/server/src/pipeline/ib-day-run.ts` (the `ordersViewOf` call), `apps/server/src/domain/ib/resend.ts` (`logPlan`'s `ordersViewOf` call), `apps/server/src/wire/ib-status.ts` (`earlyToday`)
- Modify tests: `packages/telegram/test/ib-orders-early.test.ts`, `packages/telegram/test/ib-orders-block-early.test.ts`, `apps/server/test/ib-orders-view-early-booked.test.ts`, `apps/server/test/wire-ib-status-orders.test.ts`, `apps/server/test/http-ib-early-orders.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/telegram.md`, `docs/agentic_dev/strategies/ib/telegram-days.md`

**Interfaces:**
- Produces: `IbOrdersEarly` booked variant `{ why: 'booked'; shares?: number }` (`shares`: the take-profit shares booked on that day, absent when not known).
- Produces: `bookedTakeProfitShares(fills: readonly Pick<IbFillRow, 'orderKind' | 'filledOn' | 'shares'>[], day: ISODate): number` — the sum of the shares of the fills with `orderKind === 'take-profit'` dated `day`.
- Produces: `earlyOf(plan, bookedShares?: number)`: where it answers booked today it answers `{ why: 'booked', shares: bookedShares }` when `bookedShares` is above 0, else `{ why: 'booked' }` as today.
- Produces: `ordersViewOf(run, cycle, plan, replacesSent = false, replacesProvisional = false, bookedShares?: number)`, passing `bookedShares` to `earlyOf`.

Rule: the renderer compares the booked shares with the take-profit order of the same message (`orders.find((o) => o.kind === 'take-profit')`). Booked shares at or above the order's shares: `ib-orders-early-booked-all`; below: `ib-orders-early-booked-part` with `left` = order shares − booked shares; no `shares`, or no take-profit order in the message: the existing `ib-orders-early-booked`.

Texts:
- `ib-orders-early-booked-part`: en `Today's take-profit already has a booked fill of {shares} shares. Place the take-profit below only for the {left} shares that order did not sell.` ko `오늘의 익절은 이미 {shares}주 체결이 기록되어 있습니다. 아래 익절 주문은 그 주문이 팔지 못한 {left}주에 대해서만 내세요.`
- `ib-orders-early-booked-all`: en `Today's take-profit already has a booked fill of {shares} shares, all the shares that order was for. Do not place the take-profit below.` ko `오늘의 익절은 이미 {shares}주 체결이 기록되어 그 주문의 수량을 모두 팔았습니다. 아래 익절 주문은 내지 마세요.`

- [ ] **Step 1: Write the failing renderer tests**

In `packages/telegram/test/ib-orders-early.test.ts` (its `VIEW` has a take-profit of 24 shares), new test `'booked with its shares: the part line, the all line, and the plain line without a take-profit order'`:
- `lines({ ...VIEW, early: { why: 'booked', shares: 10 } })[1]` is `"Today's take-profit already has a booked fill of 10 shares. Place the take-profit below only for the 14 shares that order did not sell."`;
- `shares: 24` and `shares: 30` both give `"Today's take-profit already has a booked fill of 24 shares, all the shares that order was for. Do not place the take-profit below."` (30 for the second);
- `lines({ ...VIEW, orders: [], early: { why: 'booked', shares: 10 } })[1]` is the existing plain booked line;
- the ko part line contains `10주` and `14주` and no `{`.

In `packages/telegram/test/ib-orders-block-early.test.ts` (take-profit of 24): `renderIbOrdersBlock({ ...v, early: { why: 'booked', shares: 3 } }, 'en').split('\n').at(-1)` equals `t('ib-orders-early-booked-part', 'en', { shares: 3, left: 21 })`.

- [ ] **Step 2: Run them to verify they fail**

Run: `bun test packages/telegram/test/ib-orders-early.test.ts packages/telegram/test/ib-orders-block-early.test.ts`
Expected: FAIL (the plain booked line comes back).

- [ ] **Step 3: Implement the renderer**

`earlyLine(e, orders, lang)` takes the message's orders (`v.orders` in `renderIbOrders`, `v.orders` in `renderIbOrdersBlock`) and applies the rule above; add the two keys.

- [ ] **Step 4: Write the failing server tests**

`apps/server/test/ib-orders-view-early-booked.test.ts`, new tests:
- `'bookedTakeProfitShares sums the take-profit fills of the day only'`: fills `[{ orderKind: 'take-profit', filledOn: '2026-12-09', shares: 3 }, { orderKind: 'take-profit', filledOn: '2026-12-09', shares: 2 }, { orderKind: 'take-profit', filledOn: '2026-12-08', shares: 7 }, { orderKind: 'quarter', filledOn: '2026-12-09', shares: 4 }, { orderKind: null, filledOn: '2026-12-09', shares: 1 }]` give `5` for `'2026-12-09'` and `0` for `'2026-12-10'`.
- `'the booked shares ride on the booked entry'`: `earlyOf(plan([], true), 74)` equals `{ why: 'booked', shares: 74 }`; `earlyOf(plan([], true), 0)` and `earlyOf(plan([], true))` equal `{ why: 'booked' }`; `ordersViewOf(run, cycle, plan([], true), false, false, 74).early` equals `{ why: 'booked', shares: 74 }`.

`apps/server/test/wire-ib-status-orders.test.ts` (take-profit order of 5): replace `BOOKED_LINE` with `"Today's take-profit already has a booked fill of 5 shares, all the shares that order was for. Do not place the take-profit below."` (both existing booked tests book 5). New test `'Review Focus 1: two take-profit fills of today add up'`: the `booked adds` setup with two fills of 3 and 2 shares (both `orderKind: 'take-profit'`, `filledOn: TODAY`) ends the block with the same all line; a third case with one fill of 2 shares ends with `"Today's take-profit already has a booked fill of 2 shares. Place the take-profit below only for the 3 shares that order did not sell."`.

`apps/server/test/http-ib-early-orders.test.ts`, the `"Resend" says it too` test: the second message contains `t('ib-orders-early-booked-all', 'en', { shares: s.tp.shares })` (import `t` from `@st/telegram/i18n`). If the resent plan's take-profit order has other shares than `s.tp.shares`, assert the line the rule gives for those numbers instead and say so in the test's comment.

- [ ] **Step 5: Run them to verify they fail**

Run: `bun test apps/server/test/ib-orders-view-early-booked.test.ts apps/server/test/wire-ib-status-orders.test.ts apps/server/test/http-ib-early-orders.test.ts`
Expected: FAIL (`bookedTakeProfitShares` is not exported; the plain booked line).

- [ ] **Step 6: Implement the server side**

- `bookedTakeProfitShares` and the `earlyOf` / `ordersViewOf` parameters in `apps/server/src/domain/ib/day-log.ts`.
- `apps/server/src/pipeline/ib-day-run.ts`: `ordersViewOf(run, cycle, plan, false, false, bookedTakeProfitShares(parts.fills, plan.date))`.
- `apps/server/src/domain/ib/resend.ts` (`logPlan`): pass `bookedTakeProfitShares(parts.fills, plan.date)` as the sixth argument.
- `apps/server/src/wire/ib-status.ts` (`earlyToday`): `const booked = bookedTakeProfitShares(parts.fills, today)`, `takeProfitBooked: booked > 0`, and `earlyOf({ … }, booked)`.

- [ ] **Step 7: Run the tests to verify they pass**

Run: `bun test packages/telegram/test apps/server/test/ib-orders-view-early-booked.test.ts apps/server/test/ib-orders-view-early.test.ts apps/server/test/wire-ib-status-orders.test.ts apps/server/test/http-ib-early-orders.test.ts apps/server/test/http-ib-early.test.ts`
Expected: PASS.

- [ ] **Step 8: Update the docs**

- `docs/agentic_dev/strategies/ib/telegram.md`, "The early take-profit line": `earlyOf` answers `{ why: 'booked', shares }` with the take-profit shares booked dated the plan's day (`bookedTakeProfitShares`, handed in by `ordersViewOf`'s callers) when there are some; the renderer then compares them with the message's take-profit order: `ib-orders-early-booked-all` (the two en texts above, quoted) at or above its shares, `ib-orders-early-booked-part` below, the plain `ib-orders-early-booked` with no shares or no take-profit order. Add `bookedTakeProfitShares` to the section's `- Code:` entry for `apps/server/src/domain/ib/day-log.ts`.
- `docs/agentic_dev/strategies/ib/telegram-days.md`, the `/orders` paragraph: "`earlyToday` also reads the take-profit shares booked dated today (`bookedTakeProfitShares` over `parts.fills`), which give the booked line with no candle, worded by shares as the orders message words it".

- [ ] **Step 9: Verify and commit**

Run: `bun test scripts/agentic-docs.test.ts && bun run typecheck`
Expected: PASS.

```bash
git add packages/telegram/src/ib-views.ts packages/telegram/src/ib.ts packages/telegram/src/i18n-ib.ts apps/server/src/domain/ib/day-log.ts apps/server/src/pipeline/ib-day-run.ts apps/server/src/domain/ib/resend.ts apps/server/src/wire/ib-status.ts packages/telegram/test/ib-orders-early.test.ts packages/telegram/test/ib-orders-block-early.test.ts apps/server/test/ib-orders-view-early-booked.test.ts apps/server/test/wire-ib-status-orders.test.ts apps/server/test/http-ib-early-orders.test.ts docs/agentic_dev/strategies/ib/telegram.md docs/agentic_dev/strategies/ib/telegram-days.md
git commit -m "fix: the IB booked take-profit line compares the booked shares with the order"
```

---

### Task 3: `ib-market-closed` when some runs were served (#251.12)

**Files:**
- Modify: `apps/server/src/pipeline/ib-market-closed.ts` (`marketClosedToday`, new type `IbClosedTell`)
- Modify: `apps/server/src/pipeline/ib-day.ts` (`ibMorningPass`; `anyUnserved` is replaced by `closedTell`)
- Modify: `packages/telegram/src/i18n-digest.ts` (new key `ib-market-closed-some`, after `ib-market-closed`)
- Modify test: `apps/server/test/ib-day-market-closed.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/telegram-days.md`, `docs/agentic_dev/strategies/ib/morning.md`

**Interfaces:**
- Produces: `export type IbClosedTell = 'ib-market-closed' | 'ib-market-closed-some'`; `marketClosedToday(deps: DayDeps, today: ISODate, tell: IbClosedTell | null): Promise<boolean>` sends `t(tell, lang, { date: today })` once a day (`noticeOnce`, same key `market-closed|{today}`) when `tell` is not null.
- Produces (private to `ib-day.ts`): `closedTell(deps, listed, today): Promise<IbClosedTell | null>` over every listed run (`listed`, not the pass's `runs`): null when none is unserved (`servedOrUnknown`), `ib-market-closed` when none is served, `ib-market-closed-some` when both kinds are there.

Text `ib-market-closed-some`:
- en: `⚠️ The outside calendar says the market is closed today ({date}), but the app's calendar says it is open. Orders went out earlier today for some Infinite Buying runs and not for the others. If the market is open, use "Resend to Telegram" on the page of each run that got none. If it is closed, cancel at your broker the orders that went out, add {date} to the app's calendar and redeploy before the next 04:30 New York, or the next trading day's orders wait for this day's close.`
- ko: `⚠️ 외부 캘린더는 오늘({date}) 휴장이라고 하지만 앱 캘린더는 개장일로 봅니다. 오늘 일부 무한매수 런의 주문은 이미 보냈고 나머지 런의 주문은 보내지 않았습니다. 개장일이라면 주문을 받지 못한 각 런의 페이지에서 "텔레그램으로 다시 보내기"를 누르세요. 휴장이라면 이미 보낸 주문을 증권사에서 취소하고, 다음 뉴욕 시간 04:30 전에 앱 캘린더에 이 날짜를 추가하고 다시 배포하세요. 그렇지 않으면 다음 거래일 주문이 이날 종가를 기다립니다.`

- [ ] **Step 1: Write the failing test**

In `apps/server/test/ib-day-market-closed.test.ts` (import `addIbRun` from `./ib-day-fixture`), new test `'Review Focus 2: a closed answer after one run was served and another was not: the some-runs text, once, from an early and from a retry pass'`, for each `kind` of `'early'` and `'retry'`:
- `let answer: Answer = { agree: true, error: 'down' }`; `const s = await ibDaySetup({ crossCheck: async () => answer })`; the first `early` pass equals `{ ...ZERO, sent: 1 }`;
- `await addIbRun(s.f, 'SOXL', 'So')`; `answer = CLOSED`; `const before = s.sent.length`;
- `runIbMorning(s.deps, { kind })` answers `'market-closed'`; `s.sent.slice(before)` equals `[t('ib-market-closed-some', 'en', { date: IB_TODAY })]`; a second pass of the same kind adds nothing.
- Once, outside the loop: `t('ib-market-closed-some', 'ko', { date: IB_TODAY })` contains `IB_TODAY` and no `{`.

- [ ] **Step 2: Run it to verify it fails**

Run: `bun test apps/server/test/ib-day-market-closed.test.ts`
Expected: FAIL (the message is `ib-market-closed`; the key is missing).

- [ ] **Step 3: Implement**

Add the key; change `marketClosedToday` and its doc comment (`tell` null: no IB run to serve, or every listed run already served today); in `ibMorningPass` replace `await anyUnserved(deps, runs, today)` with `await closedTell(deps, listed, today)` and delete `anyUnserved`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test apps/server/test/ib-day-market-closed.test.ts apps/server/test/ib-day.test.ts apps/server/test/ib-day-retry.test.ts apps/server/test/ib-day-final.test.ts`
Expected: PASS (the existing single-run cases still get `ib-market-closed`).

- [ ] **Step 5: Update the docs**

- `docs/agentic_dev/strategies/ib/telegram-days.md`, the `ib-market-closed` paragraph: add "`ib-market-closed-some` (same kind, `{date}`) instead when another listed run was served today: …" quoting the en text above, and that both go once a day under the one `noticeOnce` key.
- `docs/agentic_dev/strategies/ib/morning.md`, "the outside calendar" paragraph: "…with an IB run not served today (`servedToday`), worded `ib-market-closed-some` when some listed run was served today (`closedTell`, over every listed run)". In its `- Code:` line replace `anyUnserved` with `closedTell`.

- [ ] **Step 6: Verify and commit**

Run: `bun test scripts/agentic-docs.test.ts && bun run typecheck`
Expected: PASS.

```bash
git add apps/server/src/pipeline/ib-market-closed.ts apps/server/src/pipeline/ib-day.ts packages/telegram/src/i18n-digest.ts apps/server/test/ib-day-market-closed.test.ts docs/agentic_dev/strategies/ib/telegram-days.md docs/agentic_dev/strategies/ib/morning.md
git commit -m "fix: ib-market-closed says so when some IB runs were already served"
```

---

### Task 4: split messages: the gone line, the older line, the Korean dates (#238.5, #236.3, #238.8)

**Files:**
- Modify: `apps/server/src/wire/split-calendar-notice.ts` (`notifySplitCalendar`, `goneText`)
- Modify: `packages/telegram/src/i18n-split-calendar.ts` (`calendar-gone-sent`)
- Modify: `packages/telegram/src/splits.ts` (new `renderSplitRecordedRunsUnknown`, a shared `olderLine` used by `renderSplitRecorded` too)
- Modify: `apps/server/src/wire/split-notice.ts` (`makeSplitNotice`'s fallback)
- Modify: `packages/telegram/src/i18n-ib.ts` (ko of `ib-split-merged`, `ib-split-merge-ask`)
- Modify tests: `apps/server/test/split-calendar-notice-gone.test.ts`, `packages/telegram/test/ib-skipped-lines.test.ts`, `apps/server/test/split-notice-affected.test.ts`, `packages/telegram/test/splits-merge.test.ts`
- Docs: `docs/agentic_dev/shared/split-calendar-notice.md`, `docs/agentic_dev/shared/split-notice.md`, `docs/agentic_dev/strategies/ib/telegram.md`

**Interfaces:**
- Produces: `renderSplitRecordedRunsUnknown(v: Pick<SplitRecordedView, 'ticker' | 'effectiveOn' | 'numerator' | 'denominator' | 'replacedOwner' | 'refreshed' | 'amendedFrom' | 'older'>, lang: Lang): string` — the head, `split-recorded-runs-unknown`, then the `split-recorded-older` line when `older` has entries, joined by `\n`.

Decisions: the sent line no longer claims a reason, because the sender sends every run skipped today whatever its reason; it is worded by what is true ("had not gone out yet"). In one read only the first gone entry of a ticker carries it.

Texts:
- `calendar-gone-sent` (changed): en `The orders of {list} that had not gone out yet today were sent.` ko `오늘 아직 나가지 않았던 {list}의 주문을 보냈습니다.`
- `ib-split-merged` ko (changed): `{ticker}: {ownerOn}자로 직접 입력한 {num}대 {den} 분할은 가격 제공처가 보고한 {providerOn}의 분할과 같습니다. 답을 {providerOn}자로 옮기고 직접 입력한 분할은 삭제했습니다.`
- `ib-split-merge-ask` ko (changed): `{ticker}: 가격 제공처가 {providerOn}에 {num}대 {den} 분할을 보고했고, {ownerOn}자로 직접 입력한 분할도 있습니다. 같은 분할인지 런 페이지에서 정할 때까지 두 분할이 모두 반영되고 이 종목의 런에는 주문이 나가지 않습니다.`

- [ ] **Step 1: Write the failing tests**

- `packages/telegram/test/ib-skipped-lines.test.ts`, `calendar-gone-sent in both languages`: en `'The orders of #3 Ib that had not gone out yet today were sent.'`, ko `'오늘 아직 나가지 않았던 #3 Ib의 주문을 보냈습니다.'`.
- `apps/server/test/split-calendar-notice-gone.test.ts`: in `names the runs the read sent…` expect `` `${GONE} The orders of #3 Ib, #5 Two that had not gone out yet today were sent.` `` and `` `${GONE_KO} 오늘 아직 나가지 않았던 #3 Ib, #5 Two의 주문을 보냈습니다.` ``. New test `'two entries of one ticker gone in one read: only the first names the runs sent'`: `setup({ owner: ['AAA'] })`, seed two announced entries of AAA, `2026-12-20` and `2026-12-22`, made gone the way the file's `gone` helper does (`missed` 2), call `notifySplitCalendar(t.deps, '2026-12-16', new Map([['AAA', [{ id: 3, name: 'Ib' }]]]))`; it answers 2 and `t.sent` equals `` [`${GONE} The orders of #3 Ib that had not gone out yet today were sent.`, 'Split calendar: the split of AAA listed for 2026-12-22 is no longer on the list.'] ``.
- `apps/server/test/split-notice-affected.test.ts`, new test `'a notice whose runs cannot be listed still ends with the older line'`: `setup({ failList: 'ib' })`, `logged(() => s.notice(SPLIT, ctxOf(false, { older: [{ effectiveOn: '2026-10-05', numerator: 3, denominator: 2 }] })))`; `s.sent[0]![1].split('\n')` equals `[HEAD, RUNS_UNKNOWN, 'Also recorded 1 older split(s) without a notice: 2026-10-05 3-for-2.']`.
- `packages/telegram/test/splits-merge.test.ts`: the two ko expectations become `'TQQQ: 2026-12-03자로 직접 입력한 2대 1 분할은 가격 제공처가 보고한 2026-12-04의 분할과 같습니다. 답을 2026-12-04자로 옮기고 직접 입력한 분할은 삭제했습니다.'` and `'TQQQ: 가격 제공처가 2026-12-04에 2대 1 분할을 보고했고, 2026-12-03자로 직접 입력한 분할도 있습니다. 같은 분할인지 런 페이지에서 정할 때까지 두 분할이 모두 반영되고 이 종목의 런에는 주문이 나가지 않습니다.'`.

- [ ] **Step 2: Run them to verify they fail**

Run: `bun test packages/telegram/test/ib-skipped-lines.test.ts packages/telegram/test/splits-merge.test.ts apps/server/test/split-calendar-notice-gone.test.ts apps/server/test/split-notice-affected.test.ts`
Expected: FAIL on each changed text, on the second gone entry (it carries the line) and on the missing older line.

- [ ] **Step 3: Implement**

- Change the three catalog texts.
- `notifySplitCalendar`: keep a copy of `sent` for the gone loop and delete a ticker's entry (`normTicker`) after its first gone message is built, so a later gone entry of that ticker gets no line.
- `renderSplitRecordedRunsUnknown` in `packages/telegram/src/splits.ts`; `makeSplitNotice` uses it for `view === null` with `{ ...head, older: ctx.older }`. Drop the `t` import of `apps/server/src/wire/split-notice.ts` if nothing else in the file uses it.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test packages/telegram/test apps/server/test/split-calendar-notice-gone.test.ts apps/server/test/split-notice.test.ts apps/server/test/split-notice-affected.test.ts apps/server/test/split-calendar-job-send.test.ts`
Expected: PASS.

- [ ] **Step 5: Update the docs**

- `docs/agentic_dev/shared/split-calendar-notice.md`: the quoted `calendar-gone-sent` text becomes the new en text, and "when the read's sender sent runs on the ticker" gains "; in one read only the first gone entry of a ticker carries it".
- `docs/agentic_dev/shared/split-notice.md`, "Built in the `try`, rendered outside it": the fallback is `renderSplitRecordedRunsUnknown`: the head, `split-recorded-runs-unknown`, then the "older splits" line when the group has one. Add `packages/telegram/src/splits.ts` (`renderSplitRecordedRunsUnknown`) to its `- Code:` line (or the file's matching one).
- `docs/agentic_dev/strategies/ib/telegram.md`, "Split hold, fraction and merge messages": "The Korean of `ib-split-merged` and `ib-split-merge-ask` writes both days as `{day}자로`, as `ib-skipped-split-merge` does."

- [ ] **Step 6: Verify and commit**

Run: `bun test scripts/agentic-docs.test.ts && bun run typecheck`
Expected: PASS.

```bash
git add apps/server/src/wire/split-calendar-notice.ts packages/telegram/src/i18n-split-calendar.ts packages/telegram/src/splits.ts apps/server/src/wire/split-notice.ts packages/telegram/src/i18n-ib.ts apps/server/test/split-calendar-notice-gone.test.ts packages/telegram/test/ib-skipped-lines.test.ts apps/server/test/split-notice-affected.test.ts packages/telegram/test/splits-merge.test.ts docs/agentic_dev/shared/split-calendar-notice.md docs/agentic_dev/shared/split-notice.md docs/agentic_dev/strategies/ib/telegram.md
git commit -m "fix: split notices keep the older line, name the sent runs once, and write the merge days as 자로"
```

---

### Task 5: a sell-out short of the buys not counted yet says so (#244.3)

**Files:**
- Modify: `apps/server/src/domain/ib/entry.ts` (`checkWrite`, new private `uncountedBuys`)
- Modify: `apps/web/src/api.call.ts` (`ApiErrorCode`: add `'ib-negative-shares-uncounted'` after `'ib-negative-shares'`)
- Modify: `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (new key `ibErr.ib-negative-shares-uncounted` after `ibErr.ib-negative-shares`)
- Modify test: `apps/server/test/http-ib-fills-assumed-code.test.ts`
- Create: `apps/web/src/i18n/ibNegativeSharesUncounted.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/writes.md`

**Interfaces:**
- Produces: the domain code `ib-negative-shares-uncounted` (422 through `ibFail`, as every other domain refusal).
- `uncountedBuys(now: IbParts, cycle: IbCycleRow, day: ISODate): boolean` — `assumption(now, cycle)` has a `notCountedYet` day on or before `day`, and its `closePending.book` has a row whose `order.side` is `buy`.

Rule, in `checkWrite`'s catch, after the `ib-split-answer-first` and `ib-settle-first` turns and before the check's own code is thrown: a `DomainError` whose `kind` is `ib-negative-shares` becomes `ib-negative-shares-uncounted` when `uncountedBuys(now, cycle, day)`.

Text `ibErr.ib-negative-shares-uncounted`:
- en: `This change would leave the run with fewer than 0 shares: the buys of the day whose close is not stored yet are not counted. Book that day first with "Edit and book" on the Pending tab, or try again once its close is stored (from 17:00 New York).`
- ko: `이 변경을 적용하면 보유 수량이 0주 미만이 됩니다. 종가가 아직 저장되지 않은 날의 매수는 반영되지 않았습니다. 확인 대기 탭에서 "수정 후 기록"으로 그날을 먼저 기록하거나, 종가가 저장된 뒤(뉴욕 시간 17:00부터) 다시 시도하세요.`

- [ ] **Step 1: Write the failing tests**

`apps/server/test/http-ib-fills-assumed-code.test.ts`, new test `'a sell-out that needs the buys of the day not counted yet answers ib-negative-shares-uncounted'` (imports `A_DAY`, `A_NEXT`, `A_START`, `order`, `assumedHttp`, `fillBody`, `refused` as the file does; the clock is Wednesday 12-09 10:00, so 12-08 with sent orders and no close is the day not counted yet):

```ts
const s = await assumedHttp()
await s.fill('buy', 10, 300_000n, A_START)
await s.sent(A_NEXT, [order('buy', 'loc', 'main', 314_000n, 2)])
const before = s.stored()
expect(await s.addFill(fillBody('sell', 12, '32', A_NEXT, 'quarter'))).toEqual(refused('ib-negative-shares-uncounted'))
// Review Focus 3: a sell dated before that day keeps its own code
expect(await s.addFill(fillBody('sell', 12, '32', A_DAY, 'quarter'))).toEqual(refused('ib-negative-shares'))
expect(s.stored()).toEqual(before)
```

`apps/web/src/i18n/ibNegativeSharesUncounted.test.ts`, in the shape of `apps/web/src/i18n/ibEndMorningClosed.test.ts`: `lookup('en' | 'ko', 'ibErr.ib-negative-shares-uncounted')` equals the two texts above, and `errorText(new ApiError(422, 'ib-negative-shares-uncounted'), …, 'ibErr')` gives them.

- [ ] **Step 2: Run them to verify they fail**

Run: `bun test apps/server/test/http-ib-fills-assumed-code.test.ts apps/web/src/i18n/ibNegativeSharesUncounted.test.ts`
Expected: FAIL (`ib-negative-shares`; the key is missing).

- [ ] **Step 3: Implement**

`uncountedBuys` and the extra turn in `checkWrite`; the union member; the two catalog entries.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test apps/server/test apps/web/src`
Expected: PASS. Every existing test that expects `ib-negative-shares` must still pass; if one now gets the new code, its fixture really has a not-counted-yet day with a sent buy on or before the write's day: change that expectation and say so in the commit body.

- [ ] **Step 5: Update the docs**

`docs/agentic_dev/strategies/ib/writes.md`, "The order of a write's checks", item 2: before "otherwise the check's own code" add "otherwise `ib-negative-shares-uncounted` when the code is `ib-negative-shares` and the day not counted yet (`notCountedYet`, on or before the day written) has a sent buy, whose fill the books do not hold until that day is settled or its close is stored (`uncountedBuys`)". Add `apps/server/src/domain/ib/entry.ts` (`checkWrite`, `uncountedBuys`) to that section's `- Code:` line if the file is not named there yet, else add the symbol.

- [ ] **Step 6: Verify and commit**

Run: `bun test scripts/agentic-docs.test.ts && bun run typecheck`
Expected: PASS.

```bash
git add apps/server/src/domain/ib/entry.ts apps/web/src/api.call.ts apps/web/src/i18n/en.json apps/web/src/i18n/ko.json apps/server/test/http-ib-fills-assumed-code.test.ts apps/web/src/i18n/ibNegativeSharesUncounted.test.ts docs/agentic_dev/strategies/ib/writes.md
git commit -m "fix: a sell-out short of the buys not counted yet answers ib-negative-shares-uncounted"
```

---

### Task 6: the merge stops asking for an unchanged end; a reported pending split waits its hour (#228.13, #236.2)

**Files:**
- Modify: `apps/server/src/domain/ib/split-merge-run.ts` (`checkedClean`; `endsNow` is replaced by `endMorningOf`)
- Modify: `apps/server/src/market/split-group.ts` (`dueSplits`)
- Modify tests: `apps/server/test/ib-split-merge-nofunds.test.ts`, `apps/server/test/split-recorder-pending.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/split-pairs.md`, `docs/agentic_dev/shared/split-pending.md`

**Interfaces:**
- Produces: `endMorningOf(parts: IbParts, horizon: ISODate): ISODate | null` — the morning `endsCycleAfter(parts, latest, horizon, null)` finds (`ends.endsOn` or `blocked.endsOn`), null when it answers null or there is no cycle.
- `checkedClean`: `holds(p.merged, day) && endMorningOf(p.parts, horizon) === endMorningOf(p.merged, horizon)`.
- `dueSplits`: a reported day whose pending row has the same ratio (`sameRatio(row, event, 0)` from `apps/server/src/domain/split-calendar.ts`) follows the row's rule: due only with `opts.retryAll` or `nowMs - row.lastTriedAtMs >= PENDING_RETRY_MS`; a reported day with no row, or with a row of another ratio, stays due at once. A reported day left out this way still counts as pending (the recorder's `waiting` set already does that).

- [ ] **Step 1: Write the failing tests**

`apps/server/test/ib-split-merge-nofunds.test.ts`, new describe `'the automatic merge on a run whose latest cycle ended with no funds'`, test `'its cycle ends on the same morning with and without the merge: merged, not asked'`: the setup of the file's first test (clock `2026-12-14T15:00:00Z`, `startCycleOn(s, id, '2026-12-07')`, buy 200 at `100_000n` on 12-07, sell 200 at `5n` on 12-08, close of `PROVIDER`, owner's 2-for-1 on `OWNER`, `provider(s, PROVIDER)`), then

```ts
const deps = { repos: s.f.repos, now: nyNow('2026-12-14', '10:00') }
expect(await autoMergeSplit(deps, { ticker: 'TQQQ', effectiveOn: PROVIDER, numerator: 2, denominator: 1 }))
  .toEqual({ outcome: 'merged', pair: { ownerOn: OWNER, providerOn: PROVIDER, ratioNum: 2, ratioDen: 1 } })
expect(days(s)).toEqual([[PROVIDER, 'provider']])
```

(imports: `autoMergeSplit` from `../src/domain/ib/split-merge-run`, `nyNow` from `./ny-now-fixture`). The existing `'the merge would change a run's cycle end'` test in `apps/server/test/ib-split-merge.test.ts` stays `asked`.

`apps/server/test/split-recorder-pending.test.ts`, new test `'the request's own report of a pending day with the row's ratio waits for the hour like any pending row'`:

```ts
const s = await start()
s.f.pendingSplits.push(row({ lastTriedAtMs: NOW - 59 * 60_000 }))
expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 0, pending: 1 })
expect(s.calls).toEqual([])
expect(s.f.pendingSplits).toEqual([row({ lastTriedAtMs: NOW - 59 * 60_000 })])

const due = await start()
due.f.pendingSplits.push(row({ lastTriedAtMs: NOW - HOUR }))
expect(await due.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })
expect(due.calls).toHaveLength(1)

const swept = await start()
swept.f.pendingSplits.push(row({ lastTriedAtMs: NOW - 60_000 }))
expect(await swept.record('AAA', [SPLIT], { retryAll: true })).toEqual({ recorded: 1, pending: 0 })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `bun test apps/server/test/ib-split-merge-nofunds.test.ts apps/server/test/split-recorder-pending.test.ts`
Expected: FAIL (`asked`; the reported day is tried at once, `calls` has one entry).

- [ ] **Step 3: Implement** `endMorningOf`, the new `checkedClean` and the `dueSplits` rule; update `dueSplits`' doc comment ("A day the request reports … whatever `last_tried_at` says" becomes the rule above).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test apps/server/test/ib-split-merge.test.ts apps/server/test/ib-split-merge-nofunds.test.ts apps/server/test/ib-split-merge-ended.test.ts apps/server/test/ib-split-merge-closed.test.ts apps/server/test/http-ib-split-merge.test.ts apps/server/test/split-recorder-pending.test.ts apps/server/test/split-recorder-amend.test.ts apps/server/test/split-recorder.test.ts apps/server/test/split-recorder-pending-known.test.ts`
Expected: PASS.

- [ ] **Step 5: Update the docs**

- `docs/agentic_dev/strategies/ib/split-pairs.md`, "The automatic merge", the fourth bullet: "…pass the books check and the cycle-end check with the merge applied while its cycle ends on the same morning with and without it (`endMorningOf`: no end either way, or the same morning, so a run whose latest cycle ended with no funds merges)…"; in the `- Code:` line replace `endsNow` with `endMorningOf`; add `apps/server/test/ib-split-merge-nofunds.test.ts` to the `- Tests:` line if absent.
- `docs/agentic_dev/shared/split-pending.md`, "Read and retried at most once an hour": "A day the request reports with no row, or with a row of another ratio, is tried at once with the request's ratio and takes the row's `quiet`; a day it reports with the row's own ratio, like a row it does not report, joins only when `retryAll` is set or its last try is at least an hour old, and counts as pending meanwhile."

- [ ] **Step 6: Verify and commit**

Run: `bun test scripts/agentic-docs.test.ts && bun run typecheck`
Expected: PASS.

```bash
git add apps/server/src/domain/ib/split-merge-run.ts apps/server/src/market/split-group.ts apps/server/test/ib-split-merge-nofunds.test.ts apps/server/test/split-recorder-pending.test.ts docs/agentic_dev/strategies/ib/split-pairs.md docs/agentic_dev/shared/split-pending.md
git commit -m "fix: an unchanged cycle end no longer blocks a split merge, and a reported pending split waits its hour"
```

---

### Task 7: a released premarket hold gets its orders even when equal; the MR/VR after-answer window ends at the real close (#228.10, #251.11)

**Files:**
- Modify: `apps/server/src/domain/ib/resend.ts` (`IbResendOpts.evenIfSame`, `resendIfChanged`)
- Modify: `apps/server/src/wire/ib-waiting-send.ts` (`sendWaitingOrders`: new last parameter `resendSame`)
- Modify: `apps/server/src/wire/ib-after-split.ts` (`releaseExplainedHolds`, `makeIbAfterSplit`)
- Modify: `apps/server/src/pipeline/split-hold-jobs.ts` (`outsideMorningWindow`; `MARKET_CLOSE` removed)
- Modify tests: `apps/server/test/ib-after-split-release-sent.test.ts`, `apps/server/test/split-hold-jobs.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/split-after.md`, `docs/agentic_dev/strategies/ib/morning-resend.md`, `docs/agentic_dev/shared/run-split-holds-jobs.md`, `docs/agentic_dev/strategies/ib/morning.md`

**Interfaces:**
- `IbResendOpts.evenIfSame?: boolean` — with it, `resendIfChanged` does not answer null for `sentAgainst` `same`; the row is logged and sent as any other, and the replace line follows the existing rule (`replacesReached`), so equal orders go out without it.
- `sendWaitingOrders(deps, ticker, also = [], label = 'an unblocking event', resendSame: ReadonlySet<number> = new Set())` passes `{ sendProvisional: true, evenIfSame: resendSame.has(run.id) }` to `sendChangedOrders`.
- `releaseExplainedHolds(...)`: `Promise<(IbRunRow & { toldToCancel: boolean })[]>`, `toldToCancel` true for a released `premarket` hold with a sent row today (its message told the owner to cancel those orders). `makeIbAfterSplit` hands `sendWaitingOrders` the rows without `toldToCancel` and the set of ids that have it.
- `outsideMorningWindow`: `'after-close'` from `sessionCloseOf(today)` (import from `apps/server/src/domain/ib/order-day.ts`), so 13:00 on an early-close day.

- [ ] **Step 1: Write the failing tests**

`apps/server/test/ib-after-split-release-sent.test.ts`: give `heldAndSent` a third parameter `ordersJson = '[]'` used for its morning row. New test `'a premarket hold whose new orders equal the ones sent still gets them: one resend row, one message without the replace line, and nothing on a second record'`:
- `twin = await heldAndSent('premarket')`; `await twin.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })`; `const same = twin.f.ib.logs[1]!.ordersJson` (the orders the released run plans);
- `s = await heldAndSent('premarket', AT_09_40, same)`; `await s.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })`;
- `kinds(s)` equals `['morning', 'resend']`; `s.sent` has length 1; `s.sent[0]` contains `` `Infinite Buying orders for ${IB_TODAY}` ``; `s.sent[0]!.split('\n')` does not contain `REPLACE`;
- Review Focus 4: `await s.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })` again leaves `kinds(s)` and `s.sent.length` as they were.

`apps/server/test/split-hold-jobs.test.ts`, in `the day's orders after an answer`, new test `'on an early-close day the window ends at its 13:00 close'`: `const w = await planned(new Date('2026-12-24T18:30:00Z'))` (13:30 New York); `await answerNow(w, w.mrIds[0]!)`; `w.deps.today = () => '2026-12-24'`; `planMrAfterSplitAnswer(w.deps, w.mrIds[0]!)` answers `'after-close'`.

- [ ] **Step 2: Run them to verify they fail**

Run: `bun test apps/server/test/ib-after-split-release-sent.test.ts apps/server/test/split-hold-jobs.test.ts`
Expected: FAIL (`kinds` is `['morning']`, nothing sent; the early-close case answers `planned` or another value, not `after-close`).

- [ ] **Step 3: Implement** the option, the parameter, `toldToCancel`, and `sessionCloseOf` in `outsideMorningWindow` (its doc comment: "from the day's close (`sessionCloseOf`)"). Update the doc comments of `releaseExplainedHolds`, `makeIbAfterSplit` and `sendWaitingOrders` to name the forced send.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test apps/server/test/ib-after-split.test.ts apps/server/test/ib-after-split-release.test.ts apps/server/test/ib-after-split-release-sent.test.ts apps/server/test/ib-after-split-reference.test.ts apps/server/test/ib-after-split-amend.test.ts apps/server/test/ib-waiting-send.test.ts apps/server/test/ib-early-close.test.ts apps/server/test/ib-send-order.test.ts apps/server/test/split-hold-jobs.test.ts`
Expected: PASS.

- [ ] **Step 5: Update the docs**

- `docs/agentic_dev/strategies/ib/split-after.md`: step 1, a released `premarket` hold with a sent row today is marked `toldToCancel`; step 5's last sentence becomes "For a `premarket` hold with sent orders they go out even when they equal the last sent row (`evenIfSame`, its message told the owner to cancel them), with the replace line only when they differ."; the sender's signature becomes `sendWaitingOrders(deps, ticker, also?, label?, resendSame?)`.
- `docs/agentic_dev/strategies/ib/morning-resend.md`: "for orders that are the same as the last sent ones (`sentAgainst` `same`), unless `evenIfSame` (the send after a recorded split to a run whose `premarket` hold told the owner to cancel)".
- `docs/agentic_dev/shared/run-split-holds-jobs.md`: "`after-close` (from 16:00 New York)" becomes "`after-close` (from the day's close, `sessionCloseOf`: 16:00, 13:00 on an early-close day)", and the VR sentence's "between 07:30 and 16:00 New York" becomes "between 07:30 and the day's close".
- `docs/agentic_dev/strategies/ib/morning.md`, Known limits: delete "Also, in [the G11a followups](…):" and its one bullet "Other hard-coded 16:00s …" (the audit is done: the only 16:00 left is `IB_SESSION_END`, which `sessionCloseOf` reads).

- [ ] **Step 6: Verify and commit**

Run: `bun test scripts/agentic-docs.test.ts && bun run typecheck`
Expected: PASS.

```bash
git add apps/server/src/domain/ib/resend.ts apps/server/src/wire/ib-waiting-send.ts apps/server/src/wire/ib-after-split.ts apps/server/src/pipeline/split-hold-jobs.ts apps/server/test/ib-after-split-release-sent.test.ts apps/server/test/split-hold-jobs.test.ts docs/agentic_dev/strategies/ib/split-after.md docs/agentic_dev/strategies/ib/morning-resend.md docs/agentic_dev/shared/run-split-holds-jobs.md docs/agentic_dev/strategies/ib/morning.md
git commit -m "fix: a released premarket hold resends equal orders; the after-answer window ends at the real close"
```

---

### Task 8: the fill dialog's default date and the stored ticker (#142.1 call C-j, #142.11)

**Files:**
- Modify: `apps/server/src/domain/ib/view.ts` (`buildIbDetail`'s `fillDate`)
- Modify: `apps/server/src/domain/ib/runs.ts` (`parseIbCreate`)
- Modify tests: `apps/server/test/http-ib-runs-read.test.ts`, `apps/server/test/http-ib-runs-create.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/web-entries.md`, `docs/agentic_dev/strategies/ib/api.md`

**Interfaces:**
- `fillDate` = the later of `earlier(fillDay(i.now))` and `parts.cycles[0]!.startDate` (the first cycle's start, the date `landing` refuses `ib-before-start` below).
- `parseIbCreate`: `const ticker = normTicker(body.ticker)` (from `apps/server/src/domain/ticker.ts`) after the existing checks; `defaultIbSettings(ticker, …)` and the returned `ticker` use it.

- [ ] **Step 1: Write the failing tests**

`apps/server/test/http-ib-runs-read.test.ts`: in `'fillDate is the last trading day whose close has passed'` call `startCycleOn(s, id, '2026-12-01')` right after `newIbRun` (that test is about a run started earlier; import `startCycleOn` from `./ib-http-fixture`). New test `'fillDate is never before the first cycle's start: on a run's first day before the close it is that day'`: `ibSetup(TUE_AM)`, `newIbRun(s)` (starts 2026-12-08); the body matches `{ today: '2026-12-08', fillDate: '2026-12-08' }`.

`apps/server/test/http-ib-runs-create.test.ts`, new test `'a ticker sent as " soxl " is stored trimmed and upper-cased, with the SOXL defaults'`: `newIbRun(s, { ticker: ' soxl ' })`; `s.f.ib.runs[0]` matches `{ ticker: 'SOXL', volatilityPpm: 200_000, takeProfitPpm: 200_000 }`.

- [ ] **Step 2: Run them to verify they fail**

Run: `bun test apps/server/test/http-ib-runs-read.test.ts apps/server/test/http-ib-runs-create.test.ts`
Expected: FAIL (`fillDate` `2026-12-07`; ticker `' soxl '` with the TQQQ defaults).

- [ ] **Step 3: Implement** both lines.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test apps/server/test/http-ib-runs-read.test.ts apps/server/test/http-ib-runs-create.test.ts apps/server/test/ib-closed-as-of.test.ts apps/server/test/ib-reverse-save.test.ts`
Expected: PASS.

- [ ] **Step 5: Update the docs**

- `docs/agentic_dev/strategies/ib/web-entries.md`: "A new fill's date defaults to the server's `fillDate` (today once the day's close has passed, else the previous trading day, and never before the first cycle's start)".
- `docs/agentic_dev/strategies/ib/api.md`, the `POST /api/ib/runs` row: "the ticker as sent (the web trims and upper-cases it)" becomes "the ticker trimmed and upper-cased (`normTicker`)". Keep the edit length-neutral (the file is near its cap).

- [ ] **Step 6: Verify and commit**

Run: `bun test scripts/agentic-docs.test.ts && bun run typecheck`
Expected: PASS.

```bash
git add apps/server/src/domain/ib/view.ts apps/server/src/domain/ib/runs.ts apps/server/test/http-ib-runs-read.test.ts apps/server/test/http-ib-runs-create.test.ts docs/agentic_dev/strategies/ib/web-entries.md docs/agentic_dev/strategies/ib/api.md
git commit -m "fix: the IB fill date never precedes the run's start, and a new run's ticker is normalised"
```

---

### Task 9: the log check's assumed splits, and a fixed clock for the `/status` tests (#161.27, #240.7, #228.19)

**Files:**
- Modify: `apps/server/src/domain/ib/log-check.ts` (`checkLog`)
- Modify tests: `apps/server/test/ib-log-check.test.ts`, `apps/server/test/wire-ib-status.test.ts`, `apps/server/test/wire-ib-status-paused.test.ts`, `apps/server/test/wire-ib-status-waiting.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/day-log.md`

**Interfaces:**
- `checkLog`'s `now` keeps only the assumed splits dated on or before the row's day: `assumedSplits.filter((s) => s.effectiveOn <= row.tradeDate)` on the plan `planFor` answers (a split dated the row's day is in that morning's books).

- [ ] **Step 1: Write the failing test**

`apps/server/test/ib-log-check.test.ts`, new test `'the plan of now lists only the assumed splits dated on or before the row's day'`:

```ts
const { f, runId, row } = await morningLogged() // the row of 2026-12-08
await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-07', numerator: 2, denominator: 1 }, [])
await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-09', numerator: 2, denominator: 1 }, [])
const run = (await f.repos.ibRunRepo.get(runId))!
const res = checkLog(row, await loadIbParts(run, f.repos, '2026-12-09'))
expect(res.now.assumedSplits.map((s) => s.effectiveOn)).toEqual(['2026-12-07'])
```

- [ ] **Step 2: Run it to verify it fails**

Run: `bun test apps/server/test/ib-log-check.test.ts`
Expected: FAIL with `['2026-12-07', '2026-12-09']`. If the 12-09 split is not listed even before the fix (the parts leave it out), record it on `2026-12-08`'s next trading day the parts do read and keep the assertion's meaning: a split after the row's day is not listed.

- [ ] **Step 3: Implement** the filter in `checkLog` (one line where `now` is built; update the function's doc comment: "the assumed days and splits it stands on").

- [ ] **Step 4: Give the `/status` tests a fixed clock**

In the three `wire-ib-status*` files, every `makeCapture({ … })` without `now` gets `now: MORNING`, with `const MORNING = () => new Date('2026-11-10T15:00:00Z')` (10:00 New York on the harness's today, as `apps/server/test/wire-ib-status.test.ts` already defines) declared in `wire-ib-status-paused.test.ts` and `wire-ib-status-waiting.test.ts`. In `wire-ib-status.test.ts` the comment "by the hour this runs (the harness has no clock)" becomes "Yesterday is settled, so the day line is all this test reads." (keep the mark). No expectation may depend on the hour any more; if one changes at 10:00, make the test hold at that clock and say why in a comment.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `bun test apps/server/test/ib-log-check.test.ts apps/server/test/ib-log-check-early.test.ts apps/server/test/http-ib-log.test.ts apps/server/test/http-ib-log-assumed.test.ts apps/server/test/wire-ib-status.test.ts apps/server/test/wire-ib-status-paused.test.ts apps/server/test/wire-ib-status-waiting.test.ts apps/server/test/wire-ib-status-open.test.ts apps/server/test/wire-ib-status-orders.test.ts`
Expected: PASS. Then `grep -n "makeCapture(" apps/server/test/wire-ib-status*.test.ts | grep -v "now:"` prints nothing.

- [ ] **Step 6: Update the docs**

`docs/agentic_dev/strategies/ib/day-log.md`, the "**Assumptions.**" bullet: "…keeps only the days, the day not counted yet and the early days dated before the logged day (`assumedBefore`), and the assumed splits dated on or before it; they make the plan of now complete and are not compared."

- [ ] **Step 7: Verify and commit**

Run: `bun test scripts/agentic-docs.test.ts && bun run typecheck`
Expected: PASS.

```bash
git add apps/server/src/domain/ib/log-check.ts apps/server/test/ib-log-check.test.ts apps/server/test/wire-ib-status.test.ts apps/server/test/wire-ib-status-paused.test.ts apps/server/test/wire-ib-status-waiting.test.ts docs/agentic_dev/strategies/ib/day-log.md
git commit -m "fix: the IB log check lists only the splits of the row's day; the /status tests get a fixed clock"
```

---

### Task 10: whole-branch verification

- [ ] **Step 1:** `bun test` — Expected: PASS, the DB-gated files skipping.
- [ ] **Step 2:** `bun run typecheck` — Expected: no errors.
- [ ] **Step 3:** `bun test scripts/agentic-docs.test.ts` — Expected: PASS.
- [ ] **Step 4:** With the test database up (`docker run -d --name st-mariadb-test -e MARIADB_ROOT_PASSWORD=test -e MARIADB_DATABASE=st_test -p 127.0.0.1:3307:3306 mariadb:11` if it is not): `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` — Expected: PASS. No task changes a repository or SQL, so a failure here is a regression to trace, not a new case.
- [ ] **Step 5:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` — Expected: every story passes (the calendar-gone story `scripts/e2e-split-calendar-ibsz.ts` builds its expected text with `t('calendar-gone-sent', …)`, so it follows Task 4's wording).
- [ ] **Step 6:** `grep -rn "'?'" packages/telegram/src/ib*.ts` prints nothing; `grep -n "MARKET_CLOSE" apps/server/src/pipeline/split-hold-jobs.ts` prints nothing.

No commit: the controller merges.

---

## Items not built

- **#221.7b (dropped, verified harmless).** `takeBackReverseChange` (`apps/server/src/domain/ib/reverse-take-back.ts`) calls `readLocked`, so `ensureCycle`, before its closed check. For a closed run `ensureCycle` reads as of `asOfDay(run, target)` and `nextCycleAt` refuses any cycle that would start after `closedOn` (`docs/agentic_dev/strategies/ib/states.md`: "No cycle opens after the close date … so no read or write opens one"). The only cycle the take-back can open is one starting on or before the close date, which every read of the closed run (the run page, `openedParts`) opens first anyway ("Every IB read of a run whose answer the owner sees opens the next cycle first … except one starting after a closed run's close date"). The answer is 409 `ib-run-closed` either way, as `docs/agentic_dev/strategies/ib/reverse.md` documents.
- Nothing else was found already fixed at `f9daf308`: each item's code was read at HEAD and still behaves as its issue line says.

## Korean strings for #295

| Key | Where | New or changed | Korean |
| --- | --- | --- | --- |
| `ib-mode-reverse-nosince` | `packages/telegram/src/i18n-ib.ts` | new | `모드: 리버스 {day}일째{why}` |
| `ib-value-unknown` | `packages/telegram/src/i18n-ib-assumed.ts` | new | `알 수 없음` |
| `ib-orders-early-booked-part` | `packages/telegram/src/i18n-ib.ts` | new | `오늘의 익절은 이미 {shares}주 체결이 기록되어 있습니다. 아래 익절 주문은 그 주문이 팔지 못한 {left}주에 대해서만 내세요.` |
| `ib-orders-early-booked-all` | `packages/telegram/src/i18n-ib.ts` | new | `오늘의 익절은 이미 {shares}주 체결이 기록되어 그 주문의 수량을 모두 팔았습니다. 아래 익절 주문은 내지 마세요.` |
| `ib-market-closed-some` | `packages/telegram/src/i18n-digest.ts` | new | `⚠️ 외부 캘린더는 오늘({date}) 휴장이라고 하지만 앱 캘린더는 개장일로 봅니다. 오늘 일부 무한매수 런의 주문은 이미 보냈고 나머지 런의 주문은 보내지 않았습니다. 개장일이라면 주문을 받지 못한 각 런의 페이지에서 "텔레그램으로 다시 보내기"를 누르세요. 휴장이라면 이미 보낸 주문을 증권사에서 취소하고, 다음 뉴욕 시간 04:30 전에 앱 캘린더에 이 날짜를 추가하고 다시 배포하세요. 그렇지 않으면 다음 거래일 주문이 이날 종가를 기다립니다.` |
| `calendar-gone-sent` | `packages/telegram/src/i18n-split-calendar.ts` | changed | `오늘 아직 나가지 않았던 {list}의 주문을 보냈습니다.` |
| `ib-split-merged` | `packages/telegram/src/i18n-ib.ts` | changed | `{ticker}: {ownerOn}자로 직접 입력한 {num}대 {den} 분할은 가격 제공처가 보고한 {providerOn}의 분할과 같습니다. 답을 {providerOn}자로 옮기고 직접 입력한 분할은 삭제했습니다.` |
| `ib-split-merge-ask` | `packages/telegram/src/i18n-ib.ts` | changed | `{ticker}: 가격 제공처가 {providerOn}에 {num}대 {den} 분할을 보고했고, {ownerOn}자로 직접 입력한 분할도 있습니다. 같은 분할인지 런 페이지에서 정할 때까지 두 분할이 모두 반영되고 이 종목의 런에는 주문이 나가지 않습니다.` |
| `ibErr.ib-negative-shares-uncounted` | `apps/web/src/i18n/ko.json` | new | `이 변경을 적용하면 보유 수량이 0주 미만이 됩니다. 종가가 아직 저장되지 않은 날의 매수는 반영되지 않았습니다. 확인 대기 탭에서 "수정 후 기록"으로 그날을 먼저 기록하거나, 종가가 저장된 뒤(뉴욕 시간 17:00부터) 다시 시도하세요.` |
