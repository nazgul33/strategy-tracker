# IB queue cleanup, PR A (IB pending, server) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The design's PR A: IB screenshot marks, labels and look-alike rows follow what the owner sees (Cluster 1, rules 1 to 4), the press is the one way to book IB rows on the web (Cluster 2), a row dated after a closed run's close is greyed (#247.3), and the Vision review's Delete refuses while a row of the screenshot waits (#185.5, call C-i).

**Architecture:**
- **Order of work.** The domain tests that booked rows through the single confirm move onto a press helper first (no behaviour change). The four rules come next, because the scripts' new story for a look-alike row needs rule 4. Then the HTTP tests and scripts move onto the press, the single confirm, its `seen` and the list's `settledByHand` go, and the web button "Filled as assumed (N days)" goes.
- **The rules.** They change `pending-dups.ts`, `pending-labels.ts` and the IB view:
  - `IbBookedFill` gains `source`;
  - the loose rule ties fills to the sent orders before the close;
  - a bare row takes a free order before "already booked";
  - the pairing core gains a per-row `apart` list, which the IB view fills with the look-alike fills it must not pair (rule 4 as the owner amended it: no order price on one side, and the fill is not one the owner typed).
- **#247.3** is one greying rule in the IB view; **#185.5** is one shared predicate in `repos-vision.ts`.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle over MariaDB, React (web), bun:test.

**Spec:** `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md` (binding), with `docs/superpowers/decisions/2026-12-17-ib-queue-cleanup.md`.

## Global Constraints

- English only in code, comments and docs; UX strings in the en/ko catalogs (`apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`); every new or changed Korean string is listed in the PR body for #295.
- Anti-goals (spec): nothing books, deletes or clears a fill without the owner's tick; no new question on Telegram; no migration.
- Money stays bigint myriadths; stored timestamps are UTC `YYYY-MM-DD HH:MM:SS` strings.
- No source file over ~300 lines; split by responsibility if a change pushes one over.
- Agent docs: a behaviour change updates its topic file in the same commit; a removed route or symbol an agent might search for gets one line under `## Removed or legacy` of its topic; caps: topic 25,600 bytes, index 8,192; `bun test scripts/agentic-docs.test.ts` passes after every task.
- Commit style `feat|fix|docs|test|refactor|chore:`; stage explicit paths only (never `git add -A`).
- Commands: `bun test <path>`; DB-gated files `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test <path>`; `bun run typecheck`; `bun test scripts/agentic-docs.test.ts`; smoke `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` (repo root).
- `ibPendingRepo.confirm` (the repository method) stays: the repo cases and DB tests use it to make confirmed rows. Only the domain function and the route go.

## Review Focus

1. **A look-alike pair must never end with New booking a fill twice.** A row the view no longer pairs `new` is ticked by New unless it is hand only. Task 5 pins every look-alike case:
   - (a) beside a screenshot fill the row is `new` and unmarked, because the intake already judged the two to be two fills;
   - (b) beside an "Edit and book" fill it is `new` and hand only `marked`;
   - (f) beside an assumed fill it is `new` and hand only `marked`;
   - (c) beside a fill the owner typed it pairs `same` and is cleared;
   - (d) with equal known order prices it pairs `same`;
   - (e) a second look-alike of one typed fill is `new` and hand only `marked`: decision 14's explained mark never explains a mark for a row that looks like the typed fill, so New never ticks it.
2. **An "Edit and book" fill reads like a typed fill everywhere in the view today** (source `manual`, no order price). Only `ib_fills.settle_id` tells them apart. Task 5 reads it through the new `ibFillRepo.settleWrittenIds`, pinned for the fake and the real repository by the shared settle repo cases.
3. **A screenshot fill with a known order price and a bare row that looks like it stay apart**, and the row is unmarked, so New books it. Such a pair only exists for two fills of one screenshot (the intake drops a bare re-read of a waiting or booked entry), or for a row the owner edited. Task 5's case (a) pins the screenshot pair.
4. **A bare row on a day whose only free order of its shares was not placed or not filled now reads `differs` against that order, and books with its kind.** Task 4 pins the quarter sell that was not filled and the average buy that was not filled.
5. **Discard while a waiting row of MR or VR (not IB) points to the screenshot.** Task 11 pins all three strategies in the fakes and IB in the database; the MR and VR SQL is the shared predicate that `sweepOrphans` already runs in `apps/server/test/db-vision-janitor.test.ts`.

---

### Task 1: Book rows through the press in the domain tests

No behaviour change. This task moves every domain test that called `confirmIbPending` onto a press helper, so that Tasks 2 to 5 can test through the press and Task 7 can remove the function.

**Files:**
- Modify: `apps/server/test/ib-confirm-checked-fixture.ts` (add `bookRow`, `RowRefused`)
- Modify: `apps/server/test/ib-pending-confirm-fixture.ts` (`seenOf` becomes `shownOf`, a local type replaces `IbSeen`)
- Modify (swap the call): `apps/server/test/ib-pending-confirm.test.ts`, `apps/server/test/ib-pending-confirm-refusals.test.ts`, `apps/server/test/ib-pending-confirm-booked.test.ts`, `apps/server/test/ib-pending-confirm-day.test.ts`, `apps/server/test/ib-pending-confirm-ends.test.ts`, `apps/server/test/ib-pending-confirm-place.test.ts`, `apps/server/test/ib-pending-confirm-marks.test.ts`, `apps/server/test/ib-pending-keep.test.ts`, `apps/server/test/ib-pending-kind.test.ts`, `apps/server/test/ib-pending-unchecked.test.ts`, `apps/server/test/ib-pending-list-open.test.ts`, `apps/server/test/ib-pending.test.ts`, `apps/server/test/ib-confirm-checked-books.test.ts`, `apps/server/test/ib-cycle-lock.test.ts`, `apps/server/test/http-ib-end-write-failure-more.test.ts`
- Leave for Task 7: `apps/server/test/ib-pending-confirm-seen.test.ts` (deleted there), `apps/server/test/ib-pending-settled-by-hand.test.ts`

**Interfaces:**
- Produces, in `apps/server/test/ib-confirm-checked-fixture.ts`:

```ts
/** A press that did not book the row: `kind` is the day's `error`, else its first refused key's error, else its status; `ask:<kind>` for an ask. */
export class RowRefused extends DomainError { constructor(kind: string, readonly result: PressResult) }
/**
 * Books one waiting row as the page does with only its box ticked: the group whose lines hold `L<id>` is pressed alone
 * (`take: [L<id>]`, `keep: [L<id>]` when `keep`, `accept: { day: <group day>, ...accept }` when `accept`). The `same` lines of that group are cleared, as every press clears them.
 * Answers the id of the screenshot fill it stored. A row not in the view throws `DomainError('ib-not-pending')`; a day that is not `done`, or an ask, throws `RowRefused`;
 * a `PressAborted` is thrown again as its `cause`, so `codeOf` sees the original error.
 */
export async function bookRow(t: ConfirmSetup, id: number, o?: { keep?: boolean; accept?: Omit<PressAccept, 'day'> }): Promise<number>
```

  The fill id is the one fill of `t.f.ib.fills` with source `capture` whose id was not there before the press. A caller with its own clock passes `{ ...t, deps }`.
- Produces, in `apps/server/test/ib-pending-confirm-fixture.ts`: `export interface Shown { label: IbPendingLabel; kind: string | null; marked: boolean }` and `export async function shownOf(t, id): Promise<Shown>`, the old `seenOf` renamed and typed locally. `seenOf` is removed.

- [ ] **Step 1: Write `bookRow`, `RowRefused` and `shownOf`.** Then run `bun test apps/server/test/ib-confirm-checked.test.ts`. Expected: PASS, because nothing uses them yet.

- [ ] **Step 2: Swap the calls.** Each `confirmIbPending(t.run, id, t.deps, await seenOf(t, id), keep?, accept?)` becomes `bookRow(t, id, { keep, accept })`. Keep the assertions as they are, except for the table below. `expect(await seenOf(...)).toEqual(...)` becomes `shownOf`. Old accept values: `{ acceptCycleEnd: true }` stays `true`, and `PressAccept` takes it.

| File | Test | Change |
| --- | --- | --- |
| `ib-pending-confirm.test.ts` | `describe('confirmIbPending')` | Rename it to `describe('a row booked by the press')`. Delete `the screenshot is deleted with its last waiting row, and kept while another waits`, `a failing image delete is logged and the confirm stands`, `two confirms of one row at once book one fill` and `a second confirm of the same row answers ib-not-pending and books nothing`; the press pins each of them in `ib-confirm-checked.test.ts`. `describe('the core behind confirm')` stays as it is. |
| `ib-pending-confirm-refusals.test.ts` | `fill-date-in-future: a row dated after today`; both `ib-cycle-closed` tests; `describe('a row decided before the lock was taken')` | Delete them. A greyed row cannot be ticked: `ib-cycle-lock.test.ts` "is listed cycleClosed: true, and a tick on it makes the press day stale" and the view's `after-today` greying pin this. The other three tests keep their codes through `bookRow`. |
| `ib-pending-confirm-booked.test.ts` | `two single confirms in a row do the same` | Rename it to `two rows booked one press at a time do the same`. |
| same | `an already booked row can still be confirmed by hand, with the kind of its order` | Rename it to `an already booked row with the booked fill's own order price is cleared by the press, and nothing is booked twice`. This is rule 4's case (d): `exact` and the assumed fill have equal known order prices (314_000n), so the line stays a greyed `same`, before and after Task 5. Assert `(await pressTools(t).press({})).days[0]` toMatchObject `{ status: 'done', booked: 0, cleared: 1 }`, `exact` is `confirmed`, and `captured(t)` is `[]`. |
| `ib-pending-confirm-day.test.ts` | `a row that only differs gives the order ...` | Delete the `ib-pending-changed` line. Rename the test to `... so the press books it with no kind`. |
| `ib-pending-confirm-ends.test.ts` | `answers ib-cycle-ends and the row waits; with the flag ...` | The first call: `await codeOf(bookRow(t, id))` is `'ask:cycle-end'`, and the row is still `pending`. Then `bookRow(t, id, { accept: { acceptCycleEnd: true } })` books it. The other assertions stay. |
| same | `a take-profit sell-out ... 422 sale-before-close` | Use `bookRow({ ...t, deps }, id, { accept })`. The code stays `sale-before-close`. |
| `ib-pending-confirm-marks.test.ts` | `a row shown as a possible duplicate can still be confirmed by hand` | Rename it to `a row beside an equal fill the owner typed reads same, and the press clears it and books nothing`. This is rule 4's case (c): `t.fill` is an owner-typed fill (source `manual`, no order price, no settle record), so the line stays a greyed `same`, before and after Task 5. Assert the line kind `same` (`ibViewGroups`), `press({})` gives `cleared: 1, booked: 0`, and `t.shares()` stays 112. |
| `ib-pending-keep.test.ts` | `ib-pending-changed: the image is not kept, there is no decision and the row waits` | Delete it. Drop the `IbSeen` import. |
| `ib-pending-kind.test.ts` | `seen.kind is bookKind: ...` | Rename it to `a kind saved after the page was read is the kind the press books`. Delete the stale-seen `ib-pending-changed` assertion, keep the booking and its kind. The HTTP line `POST ${url}/${plain}/confirm` becomes `(await press(s).bookRow(plain)).body.days[0].status === 'done'`, with `press` from `ib-press-http-fixture.ts` (Task 6 adds `bookRow` there, so make this one line's change in Task 6). |
| `ib-pending-list-open.test.ts` | `m2: a single confirm and a press day load the run's parts once each` | Rename it to `m2: a press day loads the run's parts once`. Delete the `single` half and the `confirm` hook in `countLoads`. |
| `ib-cycle-lock.test.ts` | `a row dated before the run began ... its confirm answers ib-before-start` | Rename it to `... its press answers ib-before-start`. |
| `http-ib-end-write-failure-more.test.ts` | `a screenshot row confirmed: the fill id is answered and logged` | Delete it. The next test pins the same for the press. |

  Rule for anything the table does not name: if a moved test now throws `pending-view-changed` because its row sits on a greyed `same` line, rewrite it as in the `ib-pending-confirm-booked` row above (press `{}`, `cleared: 1`, nothing booked). Name each such test in the commit body. Task 5 then checks it against rule 4: when the fill is a look-alike that is neither owner-typed nor of the row's own known order price, the line becomes `new`, and the test is rewritten to case (b), a hand tick and a press that books the row.

- [ ] **Step 3: Run the moved files.**

Run: `bun test apps/server/test/ib-pending-confirm.test.ts apps/server/test/ib-pending-confirm-refusals.test.ts apps/server/test/ib-pending-confirm-booked.test.ts apps/server/test/ib-pending-confirm-day.test.ts apps/server/test/ib-pending-confirm-ends.test.ts apps/server/test/ib-pending-confirm-place.test.ts apps/server/test/ib-pending-confirm-marks.test.ts apps/server/test/ib-pending-keep.test.ts apps/server/test/ib-pending-kind.test.ts apps/server/test/ib-pending-unchecked.test.ts apps/server/test/ib-pending-list-open.test.ts apps/server/test/ib-pending.test.ts apps/server/test/ib-confirm-checked-books.test.ts apps/server/test/ib-cycle-lock.test.ts apps/server/test/http-ib-end-write-failure-more.test.ts`
Expected: PASS. Then `grep -rn "confirmIbPending" apps/server/test` lists only `ib-pending-confirm-seen.test.ts` and `ib-pending-settled-by-hand.test.ts`.

- [ ] **Step 4: Commit.**

```bash
git add apps/server/test/ib-confirm-checked-fixture.ts apps/server/test/ib-pending-confirm-fixture.ts apps/server/test/ib-pending-confirm.test.ts apps/server/test/ib-pending-confirm-refusals.test.ts apps/server/test/ib-pending-confirm-booked.test.ts apps/server/test/ib-pending-confirm-day.test.ts apps/server/test/ib-pending-confirm-ends.test.ts apps/server/test/ib-pending-confirm-place.test.ts apps/server/test/ib-pending-confirm-marks.test.ts apps/server/test/ib-pending-keep.test.ts apps/server/test/ib-pending-kind.test.ts apps/server/test/ib-pending-unchecked.test.ts apps/server/test/ib-pending-list-open.test.ts apps/server/test/ib-pending.test.ts apps/server/test/ib-confirm-checked-books.test.ts apps/server/test/ib-cycle-lock.test.ts apps/server/test/http-ib-end-write-failure-more.test.ts
git commit -m "test: book IB rows through the press in the domain tests (bookRow)"
```

### Task 2: Rule 1, a fill booked from a screenshot marks nothing later

**Files:**
- Modify: `apps/server/src/domain/ib/pending-labels.ts`: `IbBookedFill` becomes `Pick<IbFillRow, 'id' | 'side' | 'shares' | 'price' | 'filledOn' | 'orderKind' | 'orderPrice' | 'source'>`. In `looseMarks`, `answerOrders` still runs over every booked fill of the day, so labels and marks tie the same fills to orders; a fill with `source === 'capture'` is then left out of what marks. On a day with every fill loose, that means the fills that are not `capture`.
- Modify: `apps/server/src/domain/ib/pending-dups.ts`: `shownMarks` hands `currentMarks` only the booked fills whose `source !== 'capture'`. Doc comments of both say so.
- Modify tests:
  - `apps/server/test/ib-pending-labels-booked.test.ts`: `fill()` adds `source: 'manual' as const`.
  - `apps/server/test/ib-pending-labels-unchecked.test.ts` and `apps/server/test/ib-pending-labels-candles.test.ts`: the same, where they build booked fills.
  - `apps/server/test/ib-pending-view.test.ts` test `labels become tags ...` (the `grown` run): the row gets `dupPrice: 310_200n`, the stored mark the intake's rule A gives a re-read of a booked order. The expected tags stay.
  - `apps/server/test/ib-pending-grown.test.ts` `describe('a re-read of a partly booked order')`: every row whose order price is 314_000n gets `dupPrice: 310_200n`, for the same reason. The `other` row (305_500n) stays unmarked. The assertions stay.
- Docs: `docs/agentic_dev/strategies/ib/capture.md`:
  - "The possible-duplicate mark": "`currentMarks`, against the booked fills that are not screenshot fills (source `capture`): a fill typed by hand, or booked as assumed, after the screenshot arrived marks the rows that equal it; a fill booked from another waiting row marks nothing, as the intake already judged two waiting rows to be two fills. A re-read that comes in after a screenshot fill is booked is caught by the intake's stored mark."
  - "Loose booked fills": a screenshot fill still answers its order but is never loose itself.
  - Known limits: delete line 111 (a confirm by hand of a not expected or partial fill).
  - `docs/agentic_dev/strategies/ib/pending.md` `grownFrom`: "a row with a stored or shown mark".

- [ ] **Step 1: Write the failing tests** in `apps/server/test/ib-pending-confirm-marks.test.ts`, new `describe('a fill booked from a screenshot marks nothing later (rule 1)')`. Both use `bothBuys` (copy the helper from `ib-pending-loose.test.ts`: 100 shares, `DAY_ORDERS`, close 300_000n).

```ts
test('a row booked by the press does not mark an equal waiting row; a typed fill of the same order does', async () => {
  const t = await bothBuys()
  const main = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
  const bare = await t.pending({ shares: 12, price: 300_000n }, false)
  await bookRow(t, main)
  expect(await view(t)).toEqual([{ id: bare, label: 'as-expected', dupPrice: null, kind: 'average' }])

  const typed = await bothBuys()
  const bare2 = await typed.pending({ shares: 12, price: 300_000n })
  await typed.fill('buy', 12, 300_000n, A_DAY, 'main')
  expect((await view(typed))[0]).toMatchObject({ id: bare2, dupPrice: 300_000n })
})

test('a re-read of a row booked from a screenshot still reads already booked, and its stored mark stays', async () => {
  const t = await bothBuys()
  const main = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
  await bookRow(t, main)
  const reread = await t.pending({ shares: 12, price: 300_500n, orderPrice: 314_000n, dupPrice: 300_000n, captureId: 8 })
  expect(await view(t)).toEqual([{ id: reread, label: 'already-booked', dupPrice: 300_000n, kind: 'main' }])
})

test('a screenshot fill with no kind is not loose: it marks no row of its day and side', async () => {
  const t = await bothBuys()
  const row = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
  await t.f.repos.ibFillRepo.insert({ runId: t.runId, side: 'buy', shares: 24, price: 299_000n, fee: 0, filledOn: A_DAY, source: 'capture', orderKind: null, orderPrice: null })
  expect((await view(t))[0]).toMatchObject({ id: row, dupPrice: null })
})
```

- [ ] **Step 2: Run them.** `bun test apps/server/test/ib-pending-confirm-marks.test.ts`. Expected: the first and third FAIL (marked 300_000n and 299_000n); the second PASSes.
- [ ] **Step 3: Implement** the two filters and the type change.
- [ ] **Step 4: Verify.** `bun test apps/server/test` (PASS, with the listed test edits), `bun run typecheck` and `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 5: Commit**: `fix: a fill booked from an IB screenshot marks no waiting row (rule 1)`.

### Task 3: Rule 2, booked fills are tied to the sent orders before the close

**Files:**
- Modify: `apps/server/src/domain/ib/pending-labels.ts` `looseMarks`. Per day:
  - a checked day with `rows` uses `answerOrders(rows, ofDay).loose`, as today;
  - a day with `checked === false` and a non-empty `orders` uses `answerOrders(orders.map((order) => ({ order, outcome: null, fillPrice: null })), ofDay).loose`;
  - any other day (missing from `days`, no sent orders, the row unreadable) counts every booked fill as loose.
  - Rule 1's `capture` filter applies after this. Rewrite the doc comment to say so.
- Modify test `apps/server/test/ib-pending-loose.test.ts`: `a day with orders and no close stored: every booked fill is loose, a kind or not` is replaced in Step 1.
- Docs: `docs/agentic_dev/strategies/ib/capture.md`:
  - "Loose booked fills": "On a day with sent orders and no stored close, the fills are tied to the day's sent orders, with no outcome, as `labelUnchecked` does; only a day with no sent orders makes every booked fill loose."
  - Known limits: delete line 112 (the midday take-profit); line 113 reads "A day with no sent orders makes every booked fill that is not a screenshot fill loose, so ...".

- [ ] **Step 1: Write the failing tests** (replace the old test):

```ts
test('a day with orders and no close stored: a booked fill is tied to the sent orders; only one it cannot tie marks the rows', async () => {
  const t = await bothBuys()
  await t.sent(A_NEXT, DAY_ORDERS)
  const buy = await t.pending({ shares: 10, price: 320_000n, orderPrice: 305_500n, filledOn: A_NEXT })
  await t.fill('buy', 12, 321_000n, A_NEXT, 'main')
  expect(await view(t)).toEqual([[buy, 'not-checked', null]])
  await t.fill('buy', 5, 319_000n, A_NEXT)
  expect(await view(t)).toEqual([[buy, 'not-checked', 319_000n]])
})

test('a take-profit booked at midday does not mark the day\'s other sells (#174.2)', async () => {
  const t = await bothBuys()
  await t.sent(A_NEXT, DAY_ORDERS)
  const quarter = await t.pending({ side: 'sell', shares: 25, price: 331_000n, orderPrice: 331_000n, filledOn: A_NEXT })
  await t.fill('sell', 75, 362_000n, A_NEXT, 'take-profit')
  expect(await view(t)).toEqual([[quarter, 'not-checked', null]])
})

test('a fill whose kind no sent order has is still loose before the close', async () => {
  const t = await bothBuys()
  await t.sent(A_NEXT, DAY_ORDERS)
  const buy = await t.pending({ shares: 10, price: 320_000n, orderPrice: 305_500n, filledOn: A_NEXT })
  await t.fill('buy', 3, 318_000n, A_NEXT, 'ladder')
  expect(await view(t)).toEqual([[buy, 'not-checked', 318_000n]])
})
```

- [ ] **Step 2: Run them.** `bun test apps/server/test/ib-pending-loose.test.ts`. Expected: the first two FAIL (marked 321_000n and 362_000n); the third PASSes.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** `bun test apps/server/test` and `bun test scripts/agentic-docs.test.ts` (PASS).
- [ ] **Step 5: Commit**: `fix: tie IB booked fills to the sent orders before the close (rule 2)`.

### Task 4: Rule 3, a row with no order price takes a free order first

**Files:**
- Modify: `apps/server/src/domain/ib/pending-labels.ts` `labelDay`. After the take-profit pass and before the already-booked pass, add one pass: each row that has no order price and no label yet takes the first unused order (in the order sent) of its side and its shares, whatever its outcome or kind, as `differs`. It uses the existing `take`, which works over the orders the booked fills did not answer. `labelRows`' doc comment says the same. `labelUnchecked` does not change: the design names `labelDay` only.
- Modify tests (expectations the new pass changes):
  - `apps/server/test/ib-pending-labels.test.ts`:
    - `no order price on the row: ...`: `row(3, 'sell', 25, null)` becomes toMatchObject `{ label: 'differs', row: { order: { kind: 'quarter' }, outcome: 'not-filled' } }`. Delete the comment "a row without an order price is never differs" and keep the line for `row(2, 'buy', 5, null)` (`not-expected`).
    - `each order matches at most one row: two rows for one order`: the `bare` labels become `['as-expected', 'differs']`.
    - `rows with an order price take their orders before rows with none, whatever the ids`: `labels.get(2)?.label` becomes `'differs'`, and `swapped.get(1)?.label` becomes `'differs'`.
  - `apps/server/test/ib-pending-labels-booked.test.ts`:
    - `a booked fill with a kind and an order price answers that order ...`: `row(2, 'buy', 12, null)` becomes toMatchObject `{ label: 'differs', row: { order: { kind: 'average' } } }`;
    - `a booked fill with no order kind answers nothing ...`: `[2, 'differs', 'average', 305_500n]`;
    - `a row that matches no answered order is not expected`: `[2, 'differs', 'quarter', 331_000n]`; rename the test to `... a row with no order price takes a free order of its shares instead`.
  - `apps/server/test/ib-pending-confirm-booked.test.ts` `waitingThenBooked`:
    - the first labels become `[[exact, 'as-expected'], [bare, 'differs']]`;
    - after the settle, `[[exact, 'already-booked', 'main'], [bare, 'differs', 'average']]`;
    - rename `every row is already booked, ...` to `the exact row is already booked, the bare one takes the free average order; the books stay as they were`.
- Docs:
  - `docs/agentic_dev/strategies/ib/capture.md` "How a checked day's rows take its orders": after pass 4, add "5. A row with no order price still unlabelled takes the first unused order of its side with its shares, whatever its outcome or kind: `differs`, and it books with that order's kind." Renumber the rest, and add the tests file names if new.
  - `docs/agentic_dev/strategies/ib/states-more.md`: the `already-booked` row of the label table reads "... and, for a row with no order price, no unused order of its side and shares is left".

- [ ] **Step 1: Write the failing test** in `ib-pending-labels.test.ts`:

```ts
it('a row with no order price takes a free order of its shares whatever its outcome, before it reads already booked', () => {
  // The quarter sell of 25 was not filled; the take-profit of 75 is uncertain.
  expect(one(row(1, 'sell', 25, null))).toMatchObject({ label: 'differs', row: { order: { kind: 'quarter', shares: 25 }, outcome: 'not-filled' } })
  // Main is filled (as expected); the second bare 12-share buy takes the average order, not filled.
  const both = labelRows([row(2, 'buy', 12, null), row(3, 'buy', 12, null)], DAYS, [])
  expect(both.get(2)?.label).toBe('as-expected')
  expect(both.get(3)).toMatchObject({ label: 'differs', row: { order: { kind: 'average' }, outcome: 'not-filled' } })
  // The take-profit pass comes first: a bare 75-share sell takes the take-profit.
  expect(one(row(4, 'sell', 75, null))).toMatchObject({ label: 'differs', row: { order: { kind: 'take-profit' } } })
})
```

- [ ] **Step 2: Run it.** `bun test apps/server/test/ib-pending-labels.test.ts`. Expected: FAIL (`not-expected`).
- [ ] **Step 3: Implement the pass. Update the listed expectations and docs.**
- [ ] **Step 4: Verify.** `bun test apps/server/test` and `bun test scripts/agentic-docs.test.ts` (PASS).
- [ ] **Step 5: Commit**: `fix: an IB row with no order price takes a free order before already booked (rule 3)`.

### Task 5: Rule 4, look-alikes stay apart unless the app can tell

The rule, as amended by the owner (spec, Cluster 1, rule 4, at `27d0409f`):
- In the IB view, a waiting row and a booked fill **look alike** when they have the same side, shares and price, and the same fee where the row read one. This is the core's `identical` test.
- A look-alike pair where an order price is missing on either side (`orderKey` null) is never paired, in any step.
- The exception is a fill the owner typed: source `manual`, no order price, and written by no settle record. It still pairs `same` and is cleared.
- Pairs with equal known order prices, pairs that only resemble each other, and MR and VR do not change.

The explained mark of decision 14 counts only fills the owner typed, never a fill that looks like the row. So New never ticks a look-alike of a typed fill, and an "Edit and book" fill explains nothing.

**Files:**
- Modify: `packages/core/src/pending-pairing.ts`:
  - `PairItem` gains `apart?: readonly string[]`, documented as "right keys this left item never pairs with";
  - in `pairGroup`, every step (links 1b, the three identical passes, same order, nearest) skips a pair whose left `apart` holds the right key;
  - no other rule changes.
- Modify: `apps/server/src/domain/pending-view.ts`: `ViewItem` gains `apart?: readonly string[]`; `linesOf`'s `pairItem` passes it through. It is not part of the version hash (`ViewItem` is not hashed).
- Modify: `apps/server/src/domain/ib/repo-types-fills.ts`: `IbFillRepo` gains:

```ts
/** The ids of the run's fills that a settle or closing record wrote (`settle_id` set): "Edit and book", the press's settle of an assumed day, "Filled as assumed", an accepted end. */
settleWrittenIds(runId: number): Promise<Set<number>>
```

- Modify: `apps/server/src/db/repos-ib.ts` (`select id from ib_fills where run_id = ? and settle_id is not null`) and `apps/server/test/ib-fakes.ts` (the run's fills whose id is a key of `settleFake.fillSettle`). The `IbFillRow` shape does not change.
- Modify: `apps/server/src/domain/ib/pending-view.ts`:

```ts
/** Decision 14's typed fill: one the owner typed, with source manual, no order price and no settle record (an "Edit and book" fill is not one). */
const ownerTyped = (f: IbFillRow, settled: ReadonlySet<number>): boolean
/** Rule 4: the same side, shares and price, and the same fee where the row read one. */
const looksAlike = (row: Pick<IbPendingView, 'side' | 'shares' | 'price' | 'fee'>, f: IbFillRow): boolean
/** Decision 14 narrowed by rule 4: a mark is explained by a typed fill (`typed`: its R keys) at the mark's price with the row's shares, when that fill does not look like the row. */
const explainsIbMark = (typed: ReadonlySet<string>) => (mark: MarkTag, fills: readonly ViewSide[], row: ViewSide): boolean
```

  - `ibViewGroups` reads `settleWrittenIds(run.id)` once per call.
  - For each side, each left item's `apart` is the `R<id>` of every fill `f` of the day and side where `looksAlike(row, f) && (orderKeyOf(row.orderPrice) === null || orderKeyOf(f.orderPrice) === null) && !ownerTyped(f, settled)`.
  - `linesOf` gets `explainsIbMark(typedKeys)`, where `typedKeys` is the R keys of the day's `ownerTyped` fills.
  - `isTypedFill` is no longer imported here, and it stays in `pending-view.ts` for its other users.
- Create: `apps/server/test/ib-pending-twins.test.ts`
- Modify: `packages/core/test/pending-pairing.test.ts`, `apps/server/test/ib-settle-repo-cases.ts` (runs on the fake and, DB-gated, the real repository)
- Existing tests: for every other test the new rule moves, check it against cases (a) to (f) below. If its fill is a look-alike that is not owner-typed and not of the row's own known order price, the expectation becomes `new` beside `booked-only`, with the mark the cases give. Name each in the commit body.

  The checked ones that keep their expectations:
  - `ib-pending-view.test.ts`, `orderKey is the known order price above 0 ...` and `a fill a screenshot booked is hand only ...`: they are not look-alikes (other shares and price);
  - the `explains` test there (rows at other prices than their marks);
  - Task 1's two rewritten tests (cases (c) and (d)).
- Docs:
  - `docs/agentic_dev/shared/pending-review.md`:
    - "Pairing is one pure function": add "a left item's `apart` lists right keys it never pairs with, in any step (the IB view's rule 4; MR and VR leave it empty)";
    - the `linesOf` section: `ViewItem`'s `apart`;
    - the explained-mark sentence: IB counts "a fill the owner typed (no settle record) that does not look like the row".
  - `docs/agentic_dev/strategies/ib/confirm-checked.md`, "A day with screenshot rows pairs ...":
    - add the look-alike rule ("A waiting row and a booked fill that look alike ... while an order price is missing on either side never pair, unless the fill is one the owner typed (`ownerTyped`: source `manual`, no order price, not written by a settle record, `ibFillRepo.settleWrittenIds`), which pairs `same` and is cleared. The row is then `new`: unmarked beside a screenshot fill (New books it), hand only `marked` beside an assumed or "Edit and book" fill");
    - rewrite the decision 14 sentence to the narrowed `explainsIbMark`;
    - `Code:` adds `ownerTyped`, `looksAlike`, and `apps/server/src/domain/ib/repo-types-fills.ts` (`settleWrittenIds`);
    - `Tests:` adds `apps/server/test/ib-pending-twins.test.ts`.
  - `docs/agentic_dev/strategies/ib/capture.md` "The possible-duplicate mark": add one sentence that a marked row beside its look-alike fill is shown apart, linking to [confirm-checked.md](confirm-checked.md#a-day-with-screenshot-rows-pairs-its-rows-with-the-days-booked-fills).
  - `docs/agentic_dev/strategies/ib/settles.md` "The settle record": add "`ibFillRepo.settleWrittenIds` lists the fills a record wrote (the view tells an "Edit and book" fill from a typed one by it)".
  - `docs/agentic_dev/strategies/ib/pending.md` Known limits: delete line 1 (two equal fills confirmed one at a time).

- [ ] **Step 1: Write the failing tests.**

  `packages/core/test/pending-pairing.test.ts`:

```ts
test('a left item never pairs with a right key it holds apart: identical, same order and nearest all pass it by', () => {
  const r = pairGroup('buy', [{ ...item('L1', 300_000n, 12), apart: ['R1'] }], [item('R1', 300_000n, 12)])
  expect(r.lines.map((l) => [l.kind, l.left, l.right])).toEqual([['new', 'L1', null], ['booked-only', null, 'R1']])
  const keyed = pairGroup('buy', [{ ...item('L1', 300_500n, 12, 'o1'), apart: ['R1'] }, item('L2', 299_000n, 3)], [item('R1', 300_000n, 12, 'o1')])
  expect(keyed.lines.find((l) => l.right === 'R1')).toMatchObject({ kind: 'differs', left: 'L2' })
})
```

  `apps/server/test/ib-settle-repo-cases.ts`, in `settleRepoCases`:

```ts
test('settleWrittenIds lists the fills a settle record wrote, not a typed or a screenshot fill', async () => {
  const r = await make()
  const { runId, cycleId } = await newRun2(r)
  await r.ibFillRepo.insert(fill(runId, '2027-01-04', 1, { source: 'manual', orderPrice: null }))
  await r.ibFillRepo.insert(fill(runId, '2027-01-04', 1, { source: 'capture' }))
  const { fillIds } = await r.ibSettledDayRepo.settle(runId, { cycleId, how: 'manual', endedCycle: false }, [day('2027-01-05', 'manual')], [fill(runId, '2027-01-05', 2, { source: 'manual', orderPrice: null })])
  expect(await r.ibFillRepo.settleWrittenIds(runId)).toEqual(new Set(fillIds))
})
```

  `apps/server/test/ib-pending-twins.test.ts` (fakes):
  - `bothBuys` as in `ib-pending-loose.test.ts`: 100 shares, `DAY_ORDERS`, a close of 300_000n that fills the main and the average LOC buy of 12;
  - `pressTools`, `L` and `R` from `ib-confirm-checked-fixture.ts`;
  - `const lines = (g: ViewGroup) => g.lines.map((l) => [l.kind, l.left?.key ?? null, l.right?.key ?? null])`;
  - the intake as `apps/server/test/ib-capture.test.ts`'s `setup` calls it: `ingestIbCapture(t.run, img, fills, { repos: { ...t.f.repos, captureRepo: fakeRepos().repos.captureRepo }, today: WED })`.

```ts
test('(a) twins: two equal rows with no order price; the first press books one, the second is new, unmarked and ticked by New, and the next press books it', async () => {
  const t = await bothBuys()
  const p = pressTools(t)
  const first = await t.pending({ shares: 12, price: 300_000n })
  const second = await t.pending({ shares: 12, price: 300_000n }, false)
  expect((await p.press({ [A_DAY]: { take: [L(first)] } })).days[0]).toMatchObject({ status: 'done', booked: 1, cleared: 0 })
  const fill = t.f.ib.fills.find((f) => f.source === 'capture')!
  const [g] = await p.groups()
  expect(lines(g!)).toEqual([['new', L(second), null], ['booked-only', null, R(fill.id)]])
  const left = g!.lines[0]!.left!
  expect([left.handOnly, left.disabled, left.tags.some((x) => x.t === 'mark')]).toEqual([null, null, false])
  expect((await p.press({ [A_DAY]: { take: [L(second)] } })).days[0]).toMatchObject({ status: 'done', booked: 1, cleared: 0 })
  expect(t.f.ib.fills.filter((f) => f.source === 'capture').map((f) => [f.shares, f.price, f.orderKind])).toEqual([[12, 300_000n, 'main'], [12, 300_000n, 'average']])
})

test('(b) "Edit and book" booked main only; a 기간체결 screenshot of the two buys leaves one row, new and hand only marked beside it; a hand tick books it as a second fill', async () => {
  const t = await bothBuys()
  await settleByHand(t.run, A_DAY, { fills: [{ side: 'buy', shares: 12, price: '30.00', orderKind: 'main' }] }, t.deps)
  const main = t.f.ib.fills.find((f) => f.filledOn === A_DAY)!
  const read = { side: 'buy', ticker: A_TICKER, shares: 12, price: '30.00', date: A_DAY } as const
  expect(await intake(t, [read, read])).toMatchObject({ waiting: 1, dropped: 1, possibleDuplicates: 1 })
  const row = (await t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending'))[0]!.id
  const p = pressTools(t)
  const [g] = await p.groups()
  expect(lines(g!)).toEqual([['new', L(row), null], ['booked-only', null, R(main.id)]])
  expect(g!.lines[0]!.left!.handOnly).toBe('marked')
  expect(g!.lines[0]!.left!.tags.find((x) => x.t === 'mark')).toEqual({ t: 'mark', price: 300_000n, kind: null, on: null, shares: null })
  expect((await p.press({ [A_DAY]: { take: [L(row)] } })).days[0]).toMatchObject({ status: 'done', booked: 1, cleared: 0 })
  expect(t.f.ib.fills.filter((f) => f.filledOn === A_DAY).map((f) => [f.source, f.orderKind, f.shares, f.price])).toEqual([['manual', 'main', 12, 300_000n], ['capture', 'average', 12, 300_000n]])
})

test('(c) the owner types the same fill with no order price after the upload: the row pairs same and the press clears it, booking nothing', async () => {
  const t = await bothBuys()
  const row = await t.pending({ shares: 12, price: 300_000n })
  const typed = await t.fill('buy', 12, 300_000n, A_DAY, 'main')
  const p = pressTools(t)
  expect(lines((await p.groups())[0]!)).toEqual([['same', L(row), R(typed)]])
  expect((await p.press({})).days[0]).toMatchObject({ status: 'done', booked: 0, cleared: 1 })
  expect(t.f.ib.fills.filter((f) => f.filledOn === A_DAY).map((f) => f.id)).toEqual([typed])
})

test('(d) equal known order prices still pair same: "Filled as assumed" books the row\'s own order and the press clears the row', async () => {
  const t = await bothBuys()
  const row = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
  await settleAsAssumed(t.run, A_DAY, t.deps)
  const mainFill = t.f.ib.fills.find((f) => f.source === 'assumed' && f.orderPrice === 314_000n)!
  const p = pressTools(t)
  expect(lines((await p.groups())[0]!)).toContainEqual(['same', L(row), R(mainFill.id)])
  expect((await p.press({})).days[0]).toMatchObject({ status: 'done', booked: 0, cleared: 1 })
})

test('(e) two look-alike rows and one typed fill with no kind: one pairs same, the other is new and hand only marked, and its mark is not explained', async () => {
  const t = await bothBuys()
  await t.pending({ shares: 12, price: 300_000n })
  await t.pending({ shares: 12, price: 300_000n }, false)
  await t.fill('buy', 12, 300_000n, A_DAY)
  const [g] = await pressTools(t).groups()
  expect(g!.lines.map((l) => l.kind).sort()).toEqual(['new', 'same'])
  const left = g!.lines.find((l) => l.kind === 'new')!.left!
  expect(left.handOnly).toBe('marked')
  expect(left.tags.some((x) => x.t === 'mark' && x.explained === true)).toBe(false)
})

test('(f) a bare row beside an assumed fill of its look (known order price on the fill only) is new and hand only marked', async () => {
  const t = await bothBuys()
  const row = await t.pending({ shares: 12, price: 300_000n })
  await settleAsAssumed(t.run, A_DAY, t.deps)
  const [g] = await pressTools(t).groups()
  const line = g!.lines.find((l) => l.left?.key === L(row))!
  expect([line.kind, line.right, line.left!.handOnly]).toEqual(['new', null, 'marked'])
})
```

  `intake(t, fills)` is the local helper named above, over `img(1)` (`{ base64: Buffer.from('ib-twins-1').toString('base64'), mime: 'image/png' }`). Imports: `settleByHand` and `settleAsAssumed` (`../src/domain/ib/settle`), `ingestIbCapture`, `fakeRepos` (`./booking-fakes`), `A_TICKER`, `WED`.

- [ ] **Step 2: Run them.**
  - `bun test packages/core/test/pending-pairing.test.ts apps/server/test/ib-pending-twins.test.ts apps/server/test/ib-fakes-settle.test.ts`. Expected: FAIL for the core test, `settleWrittenIds`, (a), (b) and (e). (a) fails because the second row is `same` and the next press is stale; (b) because the row is `same`; (e) because the mark is explained and the row is not hand only. (c), (d) and (f) PASS: they pin what must not move.
  - `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-ib-settle.test.ts`. Expected: FAIL (no `settleWrittenIds`).
- [ ] **Step 3: Implement** the core field, the pass-through, the repository method on both sides, `ownerTyped`, `looksAlike`, the `apart` lists and the narrowed `explainsIbMark`.
- [ ] **Step 4: Verify.** `bun test packages apps/server/test` (PASS), the DB command above (PASS), `bun run typecheck` and `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 5: Commit**: `fix: IB look-alike rows and fills stay apart unless the owner typed the fill (rule 4)`.

### Task 6: Book rows through the press in the HTTP tests and the scripts

**Files:**
- Modify: `apps/server/test/ib-press-http-fixture.ts` (`bookRow`), `apps/server/test/ib-assumed-http-fixture.ts` (delete `seenOf`)
- Modify: `apps/server/test/http-ib-pending-place.test.ts`, `apps/server/test/http-ib-early-lost-confirm.test.ts`, `apps/server/test/http-ib-settle-undo.test.ts`, `apps/server/test/http-ib-settle-blocked.test.ts`, `apps/server/test/http-ib-fills-one-step.test.ts`, `apps/server/test/http-ib-delivered.test.ts`, `apps/server/test/http-ib-settle-place.test.ts`, `apps/server/test/http-ib-cycle-end.test.ts`, `apps/server/test/http-ib-pending-keep.test.ts`, `apps/server/test/ib-pending-kind.test.ts` (its HTTP line)
- Modify: `scripts/e2e-ib-capture-kit.ts` (`pressRow`; delete `seenOf`), `scripts/e2e-ib-capture.ts`, `scripts/e2e-ib-capture-more.ts`, `scripts/e2e-ib-capture-keep.ts`, `scripts/e2e-ib-capture-total.ts`, `scripts/e2e-ib-candles-more.ts`, `scripts/e2e-ib-fills-rows.ts`, `scripts/demo-pending-ib-kit.ts` (delete `seenOf`), `scripts/demo-pending-ib.ts`, `scripts/demo-seed-capture.ts`
- Docs: `docs/agentic_dev/testing/e2e-ib.md`, `docs/agentic_dev/testing/e2e-ib-more.md`, `docs/agentic_dev/testing/demo-pending.md`, `docs/agentic_dev/testing/tools.md`

**Interfaces:**
- `press(s)` in `ib-press-http-fixture.ts` gains `bookRow(pid: number, accept?: Record<string, unknown>, keep?: boolean): Promise<{ status: number; body: any }>`. It reads the view, takes the group whose lines hold `L<pid>`, and POSTs `{ groups: [{ day, version, take: [{ key }], delete: [], keep: keep ? [key] : [] }], accept: accept === undefined ? null : { day, ...accept } }`.
- `scripts/e2e-ib-capture-kit.ts` gains `export async function pressRow(k: IbKit, rowId: number, o?: { keep?: boolean; accept?: Record<string, unknown> }): Promise<Response>`, the same body over `call(k, 'POST', '/pending/confirm-checked', …)`.

- [ ] **Step 1: HTTP tests.** Each `s.req('POST', …/pending/<pid>/confirm, { seen, keepImage?, acceptCycleEnd? })` becomes `press(s).bookRow(pid, accept, keep)`. Status 201 becomes `200` with `body.days[0]` toMatchObject `{ status: 'done', booked: 1 }`. A read of `body.fillId` becomes the newest `capture` fill in `s.f.ib.fills`. Per file:
  - `http-ib-early-lost-confirm.test.ts`, first `it`: rename it to `a press of a row that loses another day's early sale asks early-loss with its dates; with acceptEarlyLoss it books`. Assert `body.ask` toEqual `{ day: <row's day>, kind: 'early-loss', dates: [<the early day>] }` and nothing stored, then `bookRow(pid, { acceptEarlyLoss: true })` is done.
  - `http-ib-fills-one-step.test.ts`: the capture leg asserts `asked.body.ask` toMatchObject `{ kind: 'cycle-end' }`, then `bookRow(pid, { acceptCycleEnd: asked.body.ask.token })` is done. Rename the test to `a press of a capture row, an edit and "Edit and book" each ask once ...`.
  - `http-ib-settle-blocked.test.ts`: rename `a confirm sends …` and `a confirm answers resent: false …` to `a press …`. `resent` is read from the press body.
  - `http-ib-delivered.test.ts`: rename the first test of `describe('confirm and confirm-checked …')` to `a press of one row: delivered true …; both false when nothing changed`, with the same three runs through `bookRow`.
  - `http-ib-cycle-end.test.ts`: delete `POST /pending/:pid/confirm with no seen answers 422 …` and `POST /pending/:pid/confirm answers 409 ib-cycle-ends …`. The press test above them stays.
  - `http-ib-pending-keep.test.ts`: delete `describe('POST /api/ib/runs/:id/pending/:pid/confirm with keepImage')` (six tests). The reject and confirm-checked describes stay.
  - `http-ib-confirm-checked.test.ts` `the single confirm route still answers 201`: Task 7 changes it, so leave it here.

- [ ] **Step 2: Scripts.** The press answer's `days[0]` replaces the 201 and `fillId` checks. The new fill is read from `fillsOf(k)`.
  - `e2e-ib-capture.ts`: line ~148 becomes `pressRow(k, rLadder.id)`, with `resent === true` read from the press answer. Delete the "confirming it again -> 409" check.
  - `e2e-ib-capture-more.ts`: line ~106 becomes `pressRow(k, sellRow.id)`, and its answer's day is `refused` with `error: 'ib-settle-first'`. Line ~131 becomes `pressRow`, and the day is `done`.
  - `e2e-ib-capture-keep.ts`: delete the stale-`seen` 409 step (line ~72). Line ~80 becomes `pressRow(k, mainRow.id, { keep: true })`; line ~188 becomes `pressRow`.
  - `e2e-ib-capture-total.ts`: delete the stale-`seen` step (line ~89) and its header line. Line ~98 becomes `pressRow`. The row is hand only `marked`; a hand tick books it.
  - `e2e-ib-candles-more.ts` line ~122: `pressRow(k, waiting.id)`. The answer still has `resent === false`.
  - `e2e-ib-fills-rows.ts`:
    - Drop the `settledByHand` conditions and their words (lines ~46 and ~58).
    - Delete the "confirm with no seen -> 422" step (line ~107).
    - Line ~120 becomes `pressRow`.
    - The view check at line ~111 changes. Since Task 5, the average row and the main fill booked by "Edit and book" look alike, the fill has no order price and is not owner-typed (it has a settle record), so they no longer pair. Its words: "the view of day 2 shows the waiting row `new` and hand only `marked` beside the main fill booked by hand (`booked-only`), and sends nothing". Assert:
      - the day's lines are `[['new', L<row>, null], ['booked-only', null, R<main fill>]]`;
      - `lines[0].left.handOnly === 'marked'`;
      - `lines[0].left.disabled === null`.
    - The step at line ~115 ("The confirm by hand books the average fill") becomes case (b): a hand tick and a press. `pressRow(k, row.id)` answers day `{ status: 'done', booked: 1, cleared: 0 }`, `resent: true, delivered: true`, and the same message `settled`. The fill is source `capture`, kind `average`, dated `F(2)`, `average.shares` @ 400000, and no row waits. The ledger is unchanged, so the later steps read the same books.
  - `demo-pending-ib.ts` line ~57: `press(d, st.id, [pressGroup(groupOf(await viewGroups, d2), { take: [`L${row.id}`] })])` (use the kit's view read). Check that `days[0].status === 'done'`. Change the comment "confirmed one by one" to "booked by a press of that row alone".
  - `demo-seed-capture.ts` line ~94: POST `/ib/runs/:id/pending/confirm-checked` with the main row's group alone, `take` and `keep` `[L<id>]`. Check 200 and `done`.
  - Delete `seenOf` from both kits.

- [ ] **Step 3: Docs.**
  - `testing/e2e-ib.md`: replace "confirmed with a `seen` body, and a confirm whose `seen` is out of date answering 409 `ib-pending-changed`" with "booked by a press of that row alone". The keep step reads "booked by a press with its keep tick" and has no stale-`seen` refusal. The `Code:` line drops `seenOf` and adds `pressRow`.
  - `testing/e2e-ib-more.md`:
    - line 18: "its press is stored before the close";
    - line 61: delete "and now `settledByHand`". The view shows the row `new` and hand only `marked` beside the main fill booked by hand (`booked-only`; the two look alike and the fill is no fill the owner typed), and a hand tick and a press book it (source `capture`, kind average);
    - line 62: "booked by a press" in place of "confirmed with `seenOf`".
  - `testing/demo-pending.md` DEMOK: "booked from the first screenshot by a press of that row alone".
  - `testing/tools.md` G: "an edited one booked by a press with its keep tick".

- [ ] **Step 4: Verify.**

Run: `bun test apps/server/test/http-ib-pending-place.test.ts apps/server/test/http-ib-early-lost-confirm.test.ts apps/server/test/http-ib-settle-undo.test.ts apps/server/test/http-ib-settle-blocked.test.ts apps/server/test/http-ib-fills-one-step.test.ts apps/server/test/http-ib-delivered.test.ts apps/server/test/http-ib-settle-place.test.ts apps/server/test/http-ib-cycle-end.test.ts apps/server/test/http-ib-pending-keep.test.ts apps/server/test/ib-pending-kind.test.ts` (PASS), `bun run typecheck` (PASS), `bun test scripts/agentic-docs.test.ts` (PASS) and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` (every check passes). This is the first smoke run after rules 1 to 4: a script check of a label, a mark or a line kind that Tasks 2 to 5 changed is updated to the new rule (never the other way), and each one is named in the commit body.

Also build both demo databases: `bun scripts/demo-seed.ts st_demo_planA --at 2026-12-16T10:00:00-05:00` and `bun --no-env-file scripts/demo-pending.ts st_demo_planb --at 2026-12-16T10:00:00-05:00`. Each must pass all its checks. Then drop both databases on the test MariaDB.

- [ ] **Step 5: Commit** (stage the files listed above by path): `test: book IB rows through the press in the HTTP tests, the smoke and the demo seeds`.

### Task 7: Remove the IB single confirm, `seen` and `settledByHand`

**Files:**
- Modify: `apps/server/src/domain/ib/pending.ts`: delete `confirmIbPending`, `IbSeen`, `parseSeen` and the imports only they used (`bookIbFillLocked`, `beginWrite`, `listIbPendingPlaced`, `IB_PENDING_LABELS`, `IbPendingLabel`, `IbWriteAccept`). The doc comment of `confirmBody` becomes "A waiting row read as a typed fill, for the press: …".
- Modify: `apps/server/src/http/routes/ib-pending.ts`: delete the `/runs/:id/pending/:pid/confirm` route and its comment block. The router comment becomes "list, view, edit, press, reject".
- Modify: `apps/server/src/http/routes/ib-entries.ts`: remove `'ib-pending-changed'` from `CONFLICTS`.
- Modify: `apps/server/src/domain/ib/pending-list.ts`: delete the `settledByHand` field and its doc, the `ibSettledDayRepo.listForRun` read in `Promise.all`, and `byHand`.
- Modify (web): `apps/web/src/api.ib.ts`: delete `confirmPending` from the interface and the client. `apps/web/src/api.call.ts`: remove `'ib-pending-changed'`. `apps/web/src/i18n/en.json` and `ko.json`: delete `ibErr.ib-pending-changed`.
- Delete: `apps/server/test/ib-pending-confirm-seen.test.ts`, `apps/server/test/http-ib-pending-confirm.test.ts`
- Modify tests:
  - `apps/server/test/ib-pending-settled-by-hand.test.ts`: the first test becomes `a row of a day settled with "Edit and book" is an ordinary row: the press books it`, through `bookRow`. Drop `settledByHand` from both tests.
  - `apps/server/test/http-ib-pending.test.ts`: drop `settledByHand` from the key list and the row.
  - `apps/server/test/ib-pending.test.ts`: drop `settledByHand: false` from the row.
  - `apps/server/test/http-ib-confirm-checked.test.ts`: see Step 1.
  - `apps/web/src/api.ib.pending.test.ts`: delete the six `confirmPending` rows and the three tests that call it (lines ~72, ~98, ~111).
  - `apps/web/src/api.ib.accept.test.ts`: delete the three `confirmPending` rows.
- Docs (wording as the app reads after PR A):
  - `docs/agentic_dev/strategies/ib/pending.md`:
    - delete the `POST /:pid/confirm` table row, the `settledByHand` bullet and its Tests line's file names that are gone;
    - rename "The bodies of a confirm and a reject" to `## The body of a reject` (`parseKeepImage`; Tests `http-ib-pending-keep.test.ts`);
    - replace "A confirm books the row as a typed fill" with `## What a booked row stores`: the press books a ticked row under the typed-fill rule ([the press](confirm-checked.md#a-screenshot-day-is-one-write)); the fill is source `capture`, the row's order price, `bookKind`, the fee read or the automatic one (`confirmBody`, `withFee`), and the judged place as today. `Code:` keeps `confirmBody`, `listIbPendingPlaced`, `labelUnchecked`, `loadDaysExpected`. Tests: the remaining `ib-pending-confirm*.test.ts` files and `http-ib-pending-place.test.ts`.
    - delete "A confirm checks what the page showed";
    - "What a confirmed fill settles" becomes `## What a booked row settles`, with `writeDay` in place of `ibPendingRepo.confirm`;
    - in the 409 paragraph, delete `ib-pending-changed` and the single-confirm `ib-cycle-ends` and `ib-early-sale-lost` sentences (the press asks instead);
    - in `dateAfterToday`, "a row dated after today is greyed `after-today` in the view";
    - Add `## Removed or legacy`: "`POST /api/ib/runs/:id/pending/:pid/confirm` (`confirmIbPending`, `parseSeen`, `IbSeen`, body `{ seen, keepImage, acceptCycleEnd, acceptEarlyLoss }`, 409 `ib-pending-changed`) and the list's `settledByHand` are gone: the press books a row ([confirm-checked.md](confirm-checked.md#a-screenshot-day-is-one-write)); that address answers 404."
  - `docs/agentic_dev/strategies/ib/api-more.md`: delete the route row; drop `parseSeen` and `confirmIbPending` from `Code:` and `http-ib-pending-confirm.test.ts` from `Tests:`.
  - `docs/agentic_dev/strategies/ib/api.md` line 9: drop `ib-pending-changed` from the `CONFLICTS` list.
  - `docs/agentic_dev/strategies/ib/states-more.md` line 125: "a press booking its day whole ([day whole](confirm-checked.md#a-screenshot-day-is-one-write))", code `ibScreenshotDay`. Line 139 `Code:` drops `confirmIbPending` and `confirm`.
  - `docs/agentic_dev/strategies/ib/capture.md` line 18: "a fill appears in `ib_fills` only through the press ([confirm-checked.md](confirm-checked.md#a-screenshot-day-is-one-write))". Line 94: "The view holds marked rows back (hand only); a hand tick still books them."
  - `docs/agentic_dev/strategies/ib/settles.md` line 94: "The press stores each row with the judged place ...: [what a booked row stores](pending.md#what-a-booked-row-stores) and [how the press ranks a day's rows](confirm-checked.md#a-screenshot-day-is-one-write)."
  - `docs/agentic_dev/strategies/ib/writes.md`:
    - line 37: "a press booking a waiting row";
    - line 43: delete "a single confirm (`confirmIbPending`, `refuseEarlyLoss`)", and line 44 `Code:` drops `pending.ts (confirmIbPending)`;
    - Known limits line 84: "a press or "Edit and book" of a screenshot sale";
    - Known limits line 86: "the early-loss check covers the typed-fill routes, the press and "Edit and book" only".
  - `docs/agentic_dev/strategies/ib/confirm-checked.md` line 42: "read as `confirmBody` reads them" in place of "as a single confirm reads them".
  - `docs/agentic_dev/strategies/ib/vision-review.md`: line 25 "Every booking by the press or reject …"; line 57 delete the `confirmPending` sentence; line 61 `Code:` drops `confirmPending`.
  - `docs/agentic_dev/shared/pending-web.md` line 19: "a reject" (no web caller confirms one row), only if the IB adapter no longer calls `ask(row, 'confirm')`. Check with grep, and leave VR's use if VR calls it.

- [ ] **Step 1: Write the failing test.** In `http-ib-confirm-checked.test.ts`, the test `the single confirm route still answers 201` becomes:

```ts
test('the single confirm route is gone: 404, and nothing is booked', async () => {
  const s = press(await assumedHttp(WED_AM))
  await s.hold(100)
  const row = await s.pending({ shares: 1, price: 310_000n })
  const res = await s.req('POST', `/api/ib/runs/${s.runId}/pending/${row}/confirm`, { seen: { label: 'no-orders', kind: null, marked: false } })
  expect(res.status).toBe(404)
  expect((await s.f.repos.ibPendingRepo.get(s.runId, row))!.status).toBe('pending')
})
```

- [ ] **Step 2: Run it.** `bun test apps/server/test/http-ib-confirm-checked.test.ts`. Expected: FAIL (201).
- [ ] **Step 3: Remove the code and update the tests and docs** listed above.
- [ ] **Step 4: Verify.** `bun test apps/server/test apps/web/src/api.ib.pending.test.ts apps/web/src/api.ib.accept.test.ts` (PASS), `bun run typecheck` (PASS) and `bun test scripts/agentic-docs.test.ts` (PASS). Then `grep -rn "confirmIbPending\|parseSeen\|settledByHand\|ib-pending-changed" apps packages scripts` must find nothing outside `docs/`.
- [ ] **Step 5: Commit**: `feat: remove the IB single confirm route, its seen check and the list's settledByHand`.

### Task 8: Remove the web "Filled as assumed (N days)" button

**Files:**
- Modify: `apps/web/src/components/ib/IbPendingPanel.tsx`:
  - delete the button `ibFilledAsAssumed`, its modal, `settle`, `ask`, `asking`, `busy`, `error`, `result`, `settling`, `unflagged`, `through` and `useCycleEndAccept` (with its `cycleEndDialog`);
  - `blocked` becomes `viewBusy || undoing`, and the view's `disabled` becomes `undoing`;
  - the result note shows `handResent` only;
  - the header comment drops "Filled as assumed".
- Modify: `apps/web/src/components/ib/ibAssumedText.ts`: delete `assumedThrough`, `settleResultTexts` and `resultItem`. `needsReread` and `countText` stay.
- Modify: `apps/web/src/api.ib.ts`: delete `settleAsAssumed` from the client and the interface. `apps/web/src/api.ib.assumed.types.ts`: delete `IbSettleResultDto` if nothing else uses it. `apps/web/src/testing/ibAssumed.ts`: delete `IB_SETTLE_RESULT`.
- Modify catalogs (en and ko): delete `ib.assumed.filledAs`, `filledAsOne`, `filledAsConfirm`, `resultBooked`, `resultItem`, `resultItemNone`, `resultItemOne`, `resultLeft`, `resultNothing`. Reword `ib.blocked.unsettledClose`:
  - en: `The cycle looks finished, but the close of {day} is not stored yet. "Edit and book" can settle that day now, and "Confirm checked" on the Pending tab once its close is stored. The next cycle's orders go out once the day is settled or its close is stored.`
  - ko: `사이클이 끝난 것으로 보이지만 {day} 종가가 아직 저장되지 않았습니다. "수정 후 기록"으로 그날을 지금 확정할 수 있고, 종가가 저장된 뒤에는 확인 대기 탭의 "선택 항목 확인"으로 확정할 수 있습니다. 다음 사이클의 주문은 그날이 확정되거나 종가가 저장되면 나갑니다.`
  - Update its ko assertion in `apps/web/src/components/ib/IbOrdersPanelBlocked.test.tsx`.
- Server: `POST /api/ib/runs/:id/assumed` stays. The smoke scripts (`scripts/e2e-ib-assumed-days.ts` and nine others), the server tests and API callers use it; it is the Telegram button's write over HTTP.
- Web tests:
  - Delete `apps/web/src/components/ib/IbPendingPanelCycleEnd.test.tsx`.
  - `IbPendingPanel.test.tsx`:
    - delete `counts the unflagged days on the button`, `"Filled as assumed" asks first, ...`, `keeps the result when the page hands it the days that are left`, `says that nothing was left when the server booked no day`, `words a refusal in the question, ...`, `words a failure that leaves the booking in doubt ...`, `two presses of "Confirm" in a row send one request` and `a booking by hand clears the result of an earlier "Filled as assumed"`;
    - in the other tests, drop the `ibFilledAsAssumed` lines.
  - `IbPendingPanelLogged.test.tsx`: drop the settle leg of its first test.
  - `IbPendingPanelRows.test.tsx`:
    - `SETTLES` becomes `['ibEditAndBook-2026-12-07']`;
    - `reads the view again after "Filled as assumed" and after "Edit and book"` keeps the "Edit and book" half;
    - `keeps every box ... after a settle` drives the settle by an "Edit and book" save;
    - `keeps the settle buttons disabled while a row action runs, and the view while a settle runs` keeps its first half only.
  - `IbReview.test.tsx`:
    - the id order loses `ibFilledAsAssumed`, and the settle-result part is driven by an "Edit and book" save whose answer has `resent: true`;
    - delete `Filled as assumed stays above the view and settles through the newest unflagged day`.
  - `IbPendingPanelUndo.test.tsx`:
    - drop the `ibFilledAsAssumed` assertions;
    - delete `while a settle runs, the Undo cannot start`;
    - `the answer and the error are dropped when any other action of the panel starts` uses an "Edit and book" save.
  - `IbPendingPanelResent.test.tsx`:
    - delete `"Filled as assumed" says that the changed orders were sent ...` and `any other refusal leaves the page as it is`;
    - `words the line in Korean` uses an "Edit and book" save.
  - `IbReviewRead.test.tsx` lines ~36 and ~47: assert on `ibReview` instead.
  - `IbReviewAsks.test.tsx`: `OWN` loses `'ibFilledAsAssumed'`; delete `while "Filled as assumed" runs, nothing of the view can be ticked or pressed`.
  - `apps/web/src/pages/IbRunPending.test.tsx`:
    - delete `"Filled as assumed" re-reads the detail ...`;
    - `a settle that fails in doubt re-reads the detail, by the button and by the dialog; ...` keeps the dialog half;
    - `"Open Pending" on the Pending tab keeps the panel as it is ...` gets its result note from an "Edit and book" save.
  - `ibAssumedText.test.ts`: delete the `assumedThrough` and `settleResultTexts` describes. In `countText`, use `ib.assumed.banner` and its `One` form, with the strings in `en.json`.
  - `apps/web/src/api.ib.test.ts`: delete the `settleAsAssumed` row and its two tests.
  - `apps/web/src/api.ib.accept.test.ts`: delete its two `settleAsAssumed` rows.
- Docs:
  - `docs/agentic_dev/strategies/ib/web-pending.md`:
    - delete the "Filled as assumed ({n} days)" bullet;
    - the result bullet reads "what an "Edit and book" made here did (`resentText`)";
    - the busy paragraph drops "Filled as assumed" and "while a settle … runs";
    - `Code:` drops `assumedThrough` and `settleResultTexts`; `Tests:` drops `IbPendingPanelCycleEnd.test.tsx`;
    - add under `## Removed or legacy`: "The button "Filled as assumed ({n} days)" (`ibFilledAsAssumed`, `ib.assumed.filledAs*`, `assumedThrough`, `settleResultTexts`, `ibApi.settleAsAssumed`, `IbSettleResultDto`) is gone from the web (owner decision 4 of `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`); Telegram's button and `POST /api/ib/runs/:id/assumed` stay."
  - `docs/agentic_dev/strategies/ib/web-entries.md`:
    - in the caller list of `useCycleEndAccept`, delete "`IbPendingPanel` ("Filled as assumed")";
    - in `Tests:`, delete `IbPendingPanelCycleEnd.test.tsx`;
    - its Known limits at HEAD do not name the single confirm, so leave them as they are.
  - `docs/agentic_dev/strategies/ib/settles.md`:
    - line 7: "Three ways settle an assumed day: "Filled as assumed" (the Telegram button, and `POST /api/ib/runs/:id/assumed`), "Edit and book" and the press";
    - line 50: "After either settle, by the Telegram button or the route, or "Edit and book" on the web";
    - the "Filled as assumed" section says it has no web button.
  - `docs/agentic_dev/strategies/ib/api.md` line 66: note "no web caller; Telegram's button calls the domain function".

- [ ] **Step 1: Write the failing test.** Add `has no "Filled as assumed" button, whatever days are assumed` to `IbPendingPanel.test.tsx`: a detail with two unflagged assumed days gives `byId('ibFilledAsAssumed')` null. Run `bun test apps/web/src/components/ib/IbPendingPanel.test.tsx`. Expected: FAIL.
- [ ] **Step 2: Remove the code, update the tests, the catalogs and the docs.**
- [ ] **Step 3: Verify.** `bun test apps/web` (PASS), `bun run typecheck` (PASS), `bun test scripts/agentic-docs.test.ts` (PASS).
- [ ] **Step 4: Commit**: `feat: remove the web "Filled as assumed" button of the IB Pending tab`.

### Task 9: Pin owner decision 5

In code at HEAD, owner decision 5 already holds:
- `settleAsAssumed` books assumed fills only, so it moves no figure, and it has no early-loss check.
- `addIbCorrection` never calls `checkEarlyLoss`.
- No `rebookLater` or `alsoFills` path reaches either.

What is not pinned is a correction that makes an early sale stop counting without an ask.

**Files:**
- Test: `apps/server/test/http-ib-early-lost.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/writes.md` ("The early sale that stops counting": the last-but-one sentence reads ""Filled as assumed" (which moves no figure), the Telegram settles and a correction are written and the sale stops counting: the day shows `misfit` with "Edit and book", and nothing asks (owner decision 5 of `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`)"; add this test to its `Tests:`)

- [ ] **Step 1: Write the test** in `describe('a typed fill that makes an early take-profit stop counting')`, or in a new describe `a correction that makes it stop counting`:

```ts
it('a "fix shares and price" answer to a split dated before the early day is written with no ask, and the early sale reads misfit', async () => {
  const s = await wednesday()
  s.f.cal.seed([{ ticker: A_TICKER, effectiveOn: TUE }])
  const res = await s.addCorrection({ kind: 'manual', effectiveOn: TUE, shares: s.tp.shares - 1, avgPrice: '31' })
  expect(res.status).toBe(201)
  expect((await s.detail()).plan.early).toMatchObject([{ date: WED, why: 'misfit' }])
})
```

  If the fixture refuses the correction for a reason other than the early sale (read the 422's code), change the shares or the price, never the two assertions. The test must show that no 409 `ib-early-sale-lost` is answered.
- [ ] **Step 2: Run it.** `bun test apps/server/test/http-ib-early-lost.test.ts`. Expected: PASS at once (the rule holds). If it fails with `ib-early-sale-lost`, stop and report: the design's assumption is wrong.
- [ ] **Step 3: Update `writes.md`. Commit**: `test: pin that a correction lets an early sale stop counting without asking`.

### Task 10: #247.3, a row dated after a closed run's close is greyed `run-closed`

**Files:**
- Modify: `apps/server/src/domain/ib/pending-view.ts`:
  - `leftItem(p: Placed, ordinal: number, today: ISODate, cycleClosedOn: (day: ISODate) => boolean, runClosedOn: ISODate | null): ViewItem` (the old `closedOn` parameter renamed);
  - `disabled` is `after-today`, else `run-closed` when `runClosedOn !== null && p.day > runClosedOn`, else `cycle-closed`, else null;
  - `ibViewGroups` passes `run.status === 'closed' ? run.closedOn : null`.
  - Right fills are not greyed (none can be dated after the close).
- Create: `apps/server/test/ib-pending-view-closed.test.ts`
- Modify tests:
  - `apps/server/test/ib-confirm-checked.test.ts`: `a day after a closed run's close date is refused ib-run-closed-after with closedOn` becomes `a row after a closed run's close date is greyed run-closed, and a tick on it makes the day stale`, expecting `{ status: 'stale', refused: [{ key: L(row), error: 'pending-view-changed' }] }`; the row stays pending.
  - `apps/server/test/http-ib-confirm-checked.test.ts`: `a closed IB run is judged per write, not 409` becomes `a closed IB run is judged per day, not 409: a row after its close is greyed and its tick makes the day stale`, with `days[0]` toMatchObject `{ day: A_NEXT, status: 'stale', refused: [{ key: `L${row}`, error: 'pending-view-changed' }] }`.
  - `apps/server/test/http-ib-closed-pending.test.ts`:
    - test 1 becomes `a waiting row dated 2026-12-10 is greyed run-closed in the view and a tick on it books nothing; reject answers 204`, through `press(s).bookRow(pid)` (200, the day `stale`);
    - test 2: `postAll` no longer ticks the greyed row, so `res.body.days.map((d) => d.day)` is `[C]`, the C day is `done` with `booked: 1`, and `later` stays pending. Rename it accordingly.
- Docs: `docs/agentic_dev/strategies/ib/confirm-checked.md`, the `disabled` sentence: "`after-today`, else `run-closed` (dated after a closed run's close date, by the group's day), else `cycle-closed`". Replace "no run-closed greying (judged per write)" with "the right side has no run-closed greying". "The route and the resend": "A closed run is not 409: a row after its close is greyed, and every write is still judged (`ib-run-closed-after`)." `docs/agentic_dev/strategies/ib/closed-run.md`: add one line to the section on writes of a closed run, linking to it, if that section speaks of waiting rows.

- [ ] **Step 1: Write the failing test** `apps/server/test/ib-pending-view-closed.test.ts`:

```ts
test('a row dated after a closed run\'s close date is greyed run-closed by its group\'s day; a row on or before it is not; after-today comes first', async () => {
  const t = await threeDays()
  const onClose = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
  const after = await t.pending({ filledOn: A_NEXT, shares: 1, price: 320_000n }, false)
  const future = await t.pending({ filledOn: '2026-12-10', shares: 1, price: 320_000n, captureId: 9 }, false)
  await t.f.repos.ibRunRepo.updateStatus(t.runId, 'closed', null, A_DAY)
  const run = (await t.f.repos.ibRunRepo.get(t.runId))!
  const gs = await ibViewGroups(run, t.deps, await t.partsAt(WED))
  const disabled = (id: number) => gs.flatMap((g) => g.lines).find((l) => l.left?.key === `L${id}`)!.left!.disabled
  expect([disabled(onClose), disabled(after), disabled(future)]).toEqual([null, 'run-closed', 'after-today'])
})
```

- [ ] **Step 2: Run it.** `bun test apps/server/test/ib-pending-view-closed.test.ts`. Expected: FAIL (`null` for `after`).
- [ ] **Step 3: Implement. Update the three test files and the docs.**
- [ ] **Step 4: Verify.** `bun test apps/server/test` and `bun test scripts/agentic-docs.test.ts` (PASS).
- [ ] **Step 5: Commit**: `fix: grey an IB waiting row dated after its closed run's close (#247.3)`.

### Task 11: #185.5, the Vision review's Delete refuses while a row of the screenshot waits

**Files:**
- Modify: `apps/server/src/db/repos-vision.ts`:
  - add a module function `waitingRowQueries(tx: DbOrTx, captureId: AnyMySqlColumn | number)`, which returns the three `select 1` subqueries (`mr_pending_fills`, `vr_pending_fills`, `ib_pending_fills`, status `pending`, that capture) `sweepOrphans` builds today;
  - `sweepOrphans` uses it with the column;
  - `discard` uses it with the id, after the `not-found` and `sample-marked` checks and inside the same transaction: if any of the three exists, it answers `'rows-waiting'` and deletes nothing.
  - The return type becomes `'deleted' | 'not-found' | 'sample-marked' | 'rows-waiting'`. Update the comment over `discard`.
- Modify: `apps/server/src/domain/repo-types.ts` (the `discard` type).
- Modify: `apps/server/src/http/routes/vision-reviews.ts`: `rows-waiting` answers 409 `{ error: 'rows-waiting' }`. Update the comment.
- Modify fakes:
  - `apps/server/test/vision-fakes.ts`: `makeVisionFakes(captureImages, records, waiting: (captureId: number) => Promise<boolean> = async () => false)`, and `discard` answers `'rows-waiting'` after the sample check when `await waiting(captureId)`;
  - `apps/server/test/http-fakes.ts` passes `async (id) => (await pendingRepo.hasLiveForCapture(id)) || (await vrFakes.repos.vrPendingRepo.hasPendingForCapture(id)) || (await ibFakes.repos.ibPendingRepo.hasPendingForCapture(id))` (a closure; the fakes are created later in the function);
  - `apps/server/test/booking-fakes.ts` `discard` checks its own MR `pending` the same way;
  - `apps/server/test/day-fakes.ts` keeps `'not-found'`.
- Modify: `apps/server/test/db-ib-pending-keep.test.ts`, test `a decision is written whether or not the screenshot is still stored, ...`: `discard(cap)` (now refused while `second` waits) becomes `repos.captureImageRepo.deleteFor(cap)`; the assertions stay.
- Web:
  - `apps/web/src/api.call.ts` adds `'rows-waiting'`;
  - `apps/web/src/api.ts` doc of `deleteVisionReview` adds "409 `rows-waiting` while a fill of it still waits";
  - `apps/web/src/visionreviewerrors.ts` maps `rows-waiting` to `t('visionReviewErr.rowsWaiting')`;
  - catalogs: en `"visionReviewErr.rowsWaiting": "Fills of this screenshot are still waiting on a Pending tab. Book or reject them first."`, ko `"visionReviewErr.rowsWaiting": "이 스크린샷의 체결이 아직 확인 대기 중입니다. 먼저 기록하거나 반려하세요."`;
  - `apps/web/src/visionreviewerrors.test.ts` adds `expect(visionReviewErrorText(new ApiError(409, 'rows-waiting'), en)).toBe(en('visionReviewErr.rowsWaiting'))`.
- Docs:
  - `docs/agentic_dev/shared/vision-review.md` line 37: add "409 `rows-waiting` while a waiting row of any strategy points to the capture, the rule `sweepOrphans` applies (`waitingRowQueries`)";
  - `docs/agentic_dev/shared/vision-records.md` line 45: `discard` answers `rows-waiting` too; add `waitingRowQueries` to its `Code:`;
  - `docs/agentic_dev/strategies/ib/vision-review.md` Known limits: delete line 72 (deleting an entry while fills wait).

- [ ] **Step 1: Write the failing tests.**
  - `apps/server/test/http-vision-review.test.ts`: `DELETE answers 409 rows-waiting while a fill of that screenshot waits, for MR, VR and IB, and deletes nothing`. Keep capture 1; insert one waiting row pointing to it in each strategy in turn, through each fake's repository. Each time expect 409 `{ error: 'rows-waiting' }` and `f.captureImages` length 1. Then decide (reject) the row, and the next DELETE answers 200.
  - `apps/server/test/db-vision-review-kinds.test.ts` (DB-gated): `discard answers rows-waiting while an IB row of the capture waits, and deletes once it is decided`. Use `capture('ib', true)` and `repos.ibPendingRepo.insertMany([{ runId, captureId, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null }])`. Expect `'rows-waiting'` and the image still there. Then `ibPendingRepo.reject(runId, id, { record: { decision: null, keepCaptureId: null } })`, and `discard` answers `'deleted'`.
- [ ] **Step 2: Run them.** `bun test apps/server/test/http-vision-review.test.ts` (FAIL: 200) and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-vision-review-kinds.test.ts apps/server/test/db-ib-pending-keep.test.ts apps/server/test/db-vision-janitor.test.ts` (FAIL on the new test).
- [ ] **Step 3: Implement**, then update the fakes, the web and the docs.
- [ ] **Step 4: Verify.** The same commands PASS; `bun test apps/web/src/visionreviewerrors.test.ts`, `bun run typecheck` and `bun test scripts/agentic-docs.test.ts` PASS.
- [ ] **Step 5: Commit**: `fix: the Vision review's Delete refuses while a row of the screenshot waits (#185.5)`.

### Task 12: Whole-branch check and the design record

**Files:**
- Modify: `docs/agentic_dev/strategies/ib/history.md`. Add one bullet after "Confirm checked on the IB Pending tab ...": "- IB queue cleanup, PR A (screenshot marks, loose fills, labels and look-alike rows follow what the owner sees; the press is the one way to book a row on the web, the single confirm and the web "Filled as assumed" button removed; a row after a closed run's close greyed; the Vision review's Delete waits for the rows): spec `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`, decisions `docs/superpowers/decisions/2026-12-17-ib-queue-cleanup.md`, plan `docs/superpowers/plans/2026-12-17-ib-queue-cleanup-a-pending.md`."

- [ ] **Step 1:** `grep -rn -i "single confirm\|confirmIbPending\|parseSeen\|settledByHand\|ibFilledAsAssumed\|filledAs\b" docs/agentic_dev`. Each hit must be inside a `## Removed or legacy` section or name VR or MR.
- [ ] **Step 2:** Run each and confirm it passes:
  - `bun test`
  - `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`
  - `bun run typecheck`
  - `bun test scripts/agentic-docs.test.ts`
  - `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`
- [ ] **Step 3:** List every new or changed Korean string for the PR body (#295): `ib.blocked.unsettledClose`, `visionReviewErr.rowsWaiting`.
- [ ] **Step 4: Commit**: `docs: IB queue cleanup PR A in the IB design record`.
