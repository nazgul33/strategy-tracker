# Leftovers cleanup, PR 1 lane A: IB booking dead code and fill fields — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the dead options of the IB booking path (D1). Give the three fill parsers one home for `usd`, `MIN_DATE`, the side, shares, price and date checks and the checks of a given fee (U1, with the fee lifted under the owner's rule 2), so that IB fills gain the price cap and the earliest date (call L-k).
**Architecture:** D1 is a removal inside `apps/server/src/domain/ib/booking.ts`. U1 adds `apps/server/src/domain/fill-fields.ts` with three check helpers, `parseSideSharesPrice`, `parseFeeCents` and `parseFilledOn`, called in that order: every parser reads the fee between the price and the date, and the order of the error codes must not change. Each parser keeps only its own handling of a missing, null or `''` fee around `parseFeeCents`. Today's answers are pinned first; IB's one change gets its own failing test.
**Tech Stack:** Bun + TypeScript, Hono, bun:test with the in-memory fakes.
**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (PR 1: D1, U1; calls L-k), with `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`.
**Branch and worktree:** `chore/leftovers-pr1-a`, in its own worktree from `chore/leftovers-cleanup`; merged back by the controller.

## Global Constraints

- The index plan's Global Constraints hold (`docs/superpowers/plans/2026-12-20-leftovers-cleanup.md`).
- The only behaviour change is call L-k (Task 4). Tasks 1 and 3 change no answer of any route or function.
- `parsePendingEdit(body)`, `parseVrFillBody(body, costPpm)` and `parseIbFill(body, today)` keep their signatures and their check order: side, shares, price, fee, date, then their extras.
- Lane B also edits `apps/server/test/ib-pending.test.ts` (an `ibPendingRepo.confirm` seed in "a row that is not waiting"). This lane touches only the `bad` table of its `editIbPending` block.
- `tsc` does not flag unused imports (`tsconfig.base.json` has no `noUnusedLocals`): remove the ones a task leaves unused by reading.
- `docs/agentic_dev/strategies/ib/api.md` is at 24,672 bytes; this lane does not edit it.

## Review Focus

1. **The fee's none-values** (missing, null and `''`) answer differently per parser and must keep doing so. Task 2 pins them; they stay green through Tasks 3 and 4.
2. **The order of the codes**: side, shares, price, fee, date. Task 2 pins it with a body whose fee and date are both bad, and with `fee: ''` and a bad date.
3. **The price cap boundary**: `'900719925474.0991'` is accepted and one myriadth more is `invalid-price` (Tasks 2 and 4). VR's huge price with no fee stays `invalid-price`, never `invalid-fee`.
4. **IB's waiting-row edit** (`ANY_DAY`): a date after today stays accepted, and a date before 1970-01-01 becomes `invalid-date` (Task 4).
5. **The live catch paths after D1**: `rebookLater` still moves later fills, and `addIbFillWithOthers` still books through the batch `store` (Task 1, `apps/server/test/http-ib-rebook-later.test.ts`, `apps/server/test/http-ib-fills-also.test.ts`).

---

### Task 1: Remove the IB booking's dead options (D1: #301.1, #301.2, #297.32)

**Files:**
- Modify: `apps/server/src/domain/ib/booking.ts`
- Modify (test): `apps/server/test/ib-pending-confirm.test.ts`
- Modify (docs): `docs/agentic_dev/strategies/ib/writes-ends.md`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `FillOrigin` = `{ source: 'manual' | 'capture'; orderPrice: bigint | null; acceptCycleEnd?: true | string; refuseEarlyLoss?: boolean; acceptEarlyLoss?: boolean; rebookLater?: boolean }`.
  - `bookIbFillLocked(run: IbRunRow, body: unknown, origin: FillOrigin, deps: IbBookDeps): Promise<number | null>`. It stays exported. It still answers `number | null`, because `rebookOrThrow` does.
  - `bookIbFillsLocked(run, fills: DayFill[], origin, deps: IbBookDeps): Promise<number[] | null>`. `origin` keeps `store`.
  - `checkIbFillsLocked` is gone.
  - Unchanged: `DayFill.judged`, `dayRowsOf`, `checkedFills`, `WriteRead`.

- [ ] **Step 1: Confirm the dead code** (verified over `apps/`, `packages/` and `scripts/` while writing this plan; re-run and expect the same):
  - `rg -n "origin\.store|store:" apps packages scripts`: a `FillOrigin` `store` is set only by `apps/server/test/ib-pending-confirm.test.ts`; the `store:` in `apps/server/src/domain/ib/booking-also.ts` is the batch origin's.
  - The one `FillOrigin` built in `src` is `addIbFill`'s `{ source: 'manual', orderPrice: null, refuseEarlyLoss: true, ...accept }`, and `readAccept` (`apps/server/src/domain/ib/write-errors.ts`) copies only `acceptCycleEnd`, `acceptEarlyLoss` and `rebookLater`.
  - `rg -n "judged" apps/server/src`: `FillOrigin.judged` is read once and set nowhere. `DayFill.judged`, `IbDayOp.judged`, the `placeOfFill` input and `listIbPendingPlaced`'s answer stay.
  - `rg -n "bookIbFillLocked\(|bookIbFillsLocked\(|checkIbFillsLocked" apps packages scripts docs/agentic_dev`: `bookIbFillLocked` is called by `addIbFill` and that test, never with `read`; `bookIbFillsLocked` only by `addIbFillWithOthers`, never with `given`; `checkIbFillsLocked` only at its definition.
- [ ] **Step 2: Run the covering tests.** Run `bun test apps/server/test/ib-pending-confirm.test.ts apps/server/test/http-ib-fills.test.ts apps/server/test/http-ib-fills-also.test.ts apps/server/test/http-ib-rebook-later.test.ts apps/server/test/ib-booking-cycle-end.test.ts apps/server/test/ib-cycle-lock.test.ts apps/server/test/http-ib-early-lost.test.ts`. Expected: PASS.
- [ ] **Step 3: Remove** from `booking.ts`:
  - `FillOrigin.store`; the `if (origin.store !== undefined) throw e` line; the store choice, which becomes `const id = await deps.repos.ibFillRepo.insert(fill, closing)`; `if (id === null) return null` (`insert` answers `Promise<number>`); and "(no `store`)" in the `rebookLater` comment.
  - `FillOrigin.judged` and `judged: origin.judged` in the `placeOfFill` call.
  - `bookIbFillLocked`'s `read` and `bookIbFillsLocked`'s `given`: both always call `beginWrite`.
  - `checkIbFillsLocked` with its doc comment, and the comment lines on `origin.store`, `read` and `given`.

  In the test file, remove "a store that stores nothing answers null and writes nothing" and its imports `bookIbFillLocked` and `withRunLock`.
- [ ] **Step 4: Run Step 2 again, plus `bun run typecheck`.** Expected: PASS, with one test fewer.
- [ ] **Step 5: Update the docs.** In `docs/agentic_dev/strategies/ib/writes-ends.md`, section "rebookLater: ...", replace "(`bookIbFillLocked` without a `store`, `editIbFill`, `deleteIbFill`)" with "(`bookIbFillLocked`, `editIbFill`, `deleteIbFill`)". No other agent doc names the removed symbols. `docs/agentic_dev/strategies/ib/settles.md` ("A typed fill (`bookIbFillLocked`) follows `placeOfFill` with no `judged`") stays true.
- [ ] **Step 6: Commit.** Run `bun test scripts/agentic-docs.test.ts` (expect PASS). Then `git add apps/server/src/domain/ib/booking.ts apps/server/test/ib-pending-confirm.test.ts docs/agentic_dev/strategies/ib/writes-ends.md` and `git commit -m "refactor: drop the IB booking's unused store, judged, read, given and checkIbFillsLocked"`.

### Task 2: Pin today's answers of the three fill parsers

**Files:**
- Create (test): `apps/server/test/fill-fields.test.ts`

**Interfaces:**
- Consumes: `parsePendingEdit` (`apps/server/src/domain/pending-edit.ts`), `parseVrFillBody` (`apps/server/src/domain/vr/booking.ts`), `parseIbFill` (`apps/server/src/domain/ib/booking.ts`).
- Produces: `BASE`, `NO_FEE`, `TODAY`, `parsers` and `codeOf` in that file. Task 4 adds to it.

What the code does today. The rows follow each parser's check order.

| Check | pending edit | VR | IB | Fate |
| --- | --- | --- | --- | --- |
| side is `buy`/`sell`, else `invalid-side` | yes | yes | yes | lifted |
| shares: `isInt32`, above 0, else `invalid-shares` | yes | yes | yes | lifted |
| price: `usd(…, 'invalid-price')`, above 0 | yes | yes | yes | lifted |
| price at most `BigInt(Number.MAX_SAFE_INTEGER)`, else `invalid-price` | yes | yes | no | lifted; IB gains it (Task 4) |
| fee missing / null / `''` | null / null / null | auto / auto / `invalid-fee` | null / null / `invalid-fee` | stays per parser |
| given fee: `usd(…, 'invalid-fee')`, at least 0, `centsFromUsd`, `isInt32` | in branch | after both branches (covers the auto fee) | in branch | lifted (`parseFeeCents`, owner's rule 2); VR keeps its `isInt32` for the auto fee |
| `filledOn`: `isIsoDate`, else `invalid-date` | yes | yes | yes | lifted |
| `filledOn` on or after `MIN_DATE` (`1970-01-01`) | yes | yes | no | lifted; IB gains it (Task 4) |
| extras | none | `orderPrice` (`invalid-order-price`) | `invalid-order-kind`, `fill-date-in-future`, `afterClose` (`invalid-body`) | stay |

The three `usd` bodies are identical. VR's `parseCashFields` also uses `MIN_DATE`. IB's `usd` (`apps/server/src/domain/ib/entry.ts`) also serves `parseIbCorrection` in `apps/server/src/domain/ib/corrections.ts`.

- [ ] **Step 1: Write the pins** in `apps/server/test/fill-fields.test.ts`:

```ts
import { describe, test, expect } from 'bun:test'
import { DomainError, type ISODate } from '@st/core'
import { parsePendingEdit } from '../src/domain/pending-edit'
import { parseVrFillBody } from '../src/domain/vr/booking'
import { parseIbFill } from '../src/domain/ib/booking'

const BASE = { side: 'buy', shares: 10, price: '12.3456', fee: '0.25', filledOn: '2026-11-11' }
const { fee: _fee, ...NO_FEE } = BASE
const TODAY: ISODate = '2026-12-31'
const GOOD = { side: 'buy', shares: 10, price: 123_456n, fee: 25, filledOn: '2026-11-11' }
const parsers = { pending: (b: unknown) => parsePendingEdit(b), vr: (b: unknown) => parseVrFillBody(b, 700), ib: (b: unknown) => parseIbFill(b, TODAY) }
/** The code a parse throws, or 'ok'. */
function codeOf(parse: (b: unknown) => unknown, body: unknown): string {
  try { parse(body); return 'ok' } catch (e) { if (e instanceof DomainError) return e.kind; throw e }
}
const at = (over: Record<string, unknown>) => ({ ...BASE, ...over })
const SAME: [string, unknown][] = [
  ['invalid-side', at({ side: 'hold' })], ['invalid-side', at({ side: undefined })], ['invalid-side', null],
  ['invalid-shares', at({ shares: 0 })], ['invalid-shares', at({ shares: 1.5 })], ['invalid-shares', at({ shares: '3' })], ['invalid-shares', at({ shares: 2 ** 31 })], ['ok', at({ shares: 2 ** 31 - 1 })],
  ['invalid-price', at({ price: '0' })], ['invalid-price', at({ price: 12 })], ['invalid-price', at({ price: 'abc' })], ['invalid-price', at({ price: '1.23456' })], ['invalid-price', at({ price: undefined })],
  ['ok', at({ price: '0.0001' })], ['ok', at({ price: '900719925474.0991' })],
  ['invalid-fee', at({ fee: '-0.01' })], ['invalid-fee', at({ fee: 'x' })], ['invalid-fee', at({ fee: 3 })], ['invalid-fee', at({ fee: '21474836.48' })], ['ok', at({ fee: '21474836.47' })],
  ['invalid-date', at({ filledOn: '2026-02-30' })], ['invalid-date', at({ filledOn: 20261111 })], ['invalid-date', at({ filledOn: undefined })], ['ok', at({ filledOn: '1970-01-01' })],
  ['invalid-shares', at({ shares: 0, price: '0', fee: 'x', filledOn: 'x' })], ['invalid-price', at({ price: '0', fee: 'x', filledOn: 'x' })], ['invalid-fee', at({ fee: 'x', filledOn: 'x' })],
]

describe('the three fill parsers', () => {
  for (const [name, parse] of Object.entries(parsers)) for (const [want, body] of SAME) test(`${name}: ${JSON.stringify(body)} -> ${want}`, () => expect(codeOf(parse, body)).toBe(want))

  test('pending edit: a missing, null or empty fee is null; the cap; the earliest date', () => {
    for (const body of [NO_FEE, { ...NO_FEE, fee: null }, { ...NO_FEE, fee: '' }]) expect(parsePendingEdit(body).fee).toBeNull()
    expect(parsePendingEdit(at({ orderKind: 'bogus', orderPrice: '-1' }))).toEqual(GOOD)
    expect([at({ fee: '', filledOn: 'x' }), at({ price: '900719925474.0992' }), at({ filledOn: '1969-12-31' })].map((b) => codeOf(parsers.pending, b))).toEqual(['invalid-date', 'invalid-price', 'invalid-date'])
  })

  test("VR: a missing or null fee is the run's automatic fee, an empty one invalid-fee; the cap; the earliest date; the order price", () => {
    for (const body of [NO_FEE, { ...NO_FEE, fee: null }]) expect(parseVrFillBody(body, 700).fee).toBe(9)
    expect(parseVrFillBody(BASE, 700)).toEqual(GOOD)
    expect('orderPrice' in parseVrFillBody(BASE, 700)).toBe(false)
    expect(parseVrFillBody(at({ orderPrice: null }), 700).orderPrice).toBeNull()
    expect([{ ...NO_FEE, fee: '' }, at({ fee: '', filledOn: 'x' }), { ...NO_FEE, shares: 2_000_000_000, price: '1000' }, at({ price: '900719925474.0992' }),
      { ...NO_FEE, price: '900719925474.0992' }, at({ filledOn: '1969-12-31' }), at({ orderPrice: '-1' }), at({ filledOn: 'x', orderPrice: '-1' })].map((b) => codeOf(parsers.vr, b)))
      .toEqual(['invalid-fee', 'invalid-fee', 'invalid-fee', 'invalid-price', 'invalid-price', 'invalid-date', 'invalid-order-price', 'invalid-date'])
  })

  test('IB: a missing or null fee is null, an empty one invalid-fee; the kind, the future date and the box', () => {
    for (const body of [NO_FEE, { ...NO_FEE, fee: null }]) expect(parseIbFill(body, TODAY).fee).toBeNull()
    expect(parseIbFill(BASE, TODAY)).toEqual({ ...GOOD, orderKind: null, afterClose: undefined })
    expect(parseIbFill(at({ orderKind: 'main', afterClose: true }), TODAY)).toMatchObject({ orderKind: 'main', afterClose: true })
    expect([{ ...NO_FEE, fee: '' }, at({ fee: '', filledOn: 'x' }), at({ orderKind: 'bogus' }), at({ filledOn: '2027-01-01' }), at({ afterClose: 'yes' }),
      at({ filledOn: 'x', orderKind: 'bogus' }), at({ filledOn: '2027-01-01', orderKind: 'bogus' }), at({ filledOn: '2027-01-01', afterClose: 'yes' })].map((b) => codeOf(parsers.ib, b)))
      .toEqual(['invalid-fee', 'invalid-fee', 'invalid-order-kind', 'fill-date-in-future', 'invalid-body', 'invalid-date', 'invalid-order-kind', 'fill-date-in-future'])
  })
})
```

  The 9 is `feeCents(123_456n, 10, 700)`: 864,192,000 / 10^8, rounded half up. IB's answers for a price over the cap and for a date before 1970 are left out on purpose: Task 4 changes them.
- [ ] **Step 2: Run** `bun test apps/server/test/fill-fields.test.ts`. Expected: PASS on today's code. If a pin fails, the pin has the code wrong: correct the pin to the code's answer, never the code, and name it in the lane's report.
- [ ] **Step 3: Commit.** Run `git add apps/server/test/fill-fields.test.ts` and `git commit -m "test: pin the three fill parsers' answers before lifting their checks"`.

### Task 3: One home for `usd`, `MIN_DATE` and the side, shares, price, fee and date checks (U1: #297.27)

**Files:**
- Create: `apps/server/src/domain/fill-fields.ts`
- Modify: `apps/server/src/domain/pending-edit.ts`, `apps/server/src/domain/vr/booking.ts`, `apps/server/src/domain/ib/entry.ts`, `apps/server/src/domain/ib/booking.ts`, `apps/server/src/domain/ib/corrections.ts`
- Modify (docs): `docs/agentic_dev/strategies/vr/books.md`, `docs/agentic_dev/strategies/mr/capture-confirm.md`

**Interfaces:**
- Consumes: Task 2's pins.
- Produces, in `apps/server/src/domain/fill-fields.ts`:
  - `export const MIN_DATE = '1970-01-01'`
  - `export function usd(v: unknown, code: string): bigint`. Reads a string with `parseUsd` from `@st/core/money`. Anything else, or a failed parse, is `DomainError(code)`.
  - `export function parseSideSharesPrice(body: any): { side: 'buy' | 'sell'; shares: number; price: bigint }`. In order: `invalid-side`, `invalid-shares` (`isInt32` and above 0), `invalid-price` (`usd`, above 0, at most `BigInt(Number.MAX_SAFE_INTEGER)`).
  - `export function parseFeeCents(v: unknown): number`. A fee that was given, in whole cents: `usd(v, 'invalid-fee')`, then `invalid-fee` when negative, then `centsFromUsd`, then `invalid-fee` when not `isInt32`. The caller decides first what a missing, null or `''` fee means and calls it only for a given one.
  - `export function parseFilledOn(body: any): ISODate`. Passes when `isIsoDate(body?.filledOn)` holds and the date is not before `MIN_DATE`; else `invalid-date`.
  - `apps/server/src/domain/ib/entry.ts` no longer exports `usd`.

- [ ] **Step 1: Run the covering tests.** Run `bun test apps/server/test/fill-fields.test.ts apps/server/test/mr-pending-edit.test.ts apps/server/test/http-pending-edit.test.ts apps/server/test/vr-pending-edit.test.ts apps/server/test/http-vr-fills.test.ts apps/server/test/http-vr-cash.test.ts apps/server/test/http-vr-pending.test.ts apps/server/test/vr-pending.test.ts apps/server/test/vr-confirm-checked.test.ts apps/server/test/http-ib-corrections.test.ts apps/server/test/ib-pending.test.ts apps/server/test/http-ib-fills.test.ts`. Expected: PASS.
- [ ] **Step 2: Create `fill-fields.ts`** with the five exports above. Lift the bodies from `parsePendingEdit`. Imports: `DomainError`, `isIsoDate` and `type ISODate` from `@st/core`; `parseUsd` and `centsFromUsd` from `@st/core/money`; `isInt32` from `./int32`.
- [ ] **Step 3: Move the callers onto it.** Each fee keeps only its own none-handling around `parseFeeCents`:
  - `parsePendingEdit`: `parseSideSharesPrice(body)`; `fee = body?.fee === undefined || body.fee === null || body.fee === '' ? null : parseFeeCents(body.fee)`; then `const filledOn = parseFilledOn(body)`. Its local `usd` and `MIN_DATE` go, with the unused `isIsoDate`, `parseUsd`, `centsFromUsd` and `isInt32` imports (`DomainError` stays for `editPendingFill`).
  - `parseVrFillBody`: `parseSideSharesPrice(body)`; `fee = body?.fee === undefined || body.fee === null ? feeCents(price, shares, costPpm) : parseFeeCents(body.fee)`; its `if (!isInt32(fee)) throw new DomainError('invalid-fee')` stays after it for the automatic fee; then `parseFilledOn(body)`, then `parseOrderPriceField`. Its local `usd` and `MIN_DATE` go, with the unused `parseUsd` and `centsFromUsd` imports; `parseCashFields` imports `MIN_DATE` from `../fill-fields` and keeps `isIsoDate`.
  - `parseIbFill`: `fee = body?.fee === undefined || body.fee === null ? null : parseFeeCents(body.fee)`, with the unused `centsFromUsd` import dropped (`feeCents` and `isInt32` stay for `withFee`). Its own side, shares, price and date lines stay as they are; Task 4 replaces them.
  - `usd` and its `parseUsd` import leave `apps/server/src/domain/ib/entry.ts`; IB's `booking.ts` (for its price line until Task 4) and `corrections.ts` import `usd` from `../fill-fields`.
- [ ] **Step 4: Run Step 1 again, plus `bun run typecheck`.** Expected: PASS with no pin edited.
- [ ] **Step 5: Update the docs.**
  - `docs/agentic_dev/strategies/vr/books.md`, "Typing a fill", is the one home of the shared checks (the shared index is at 8,172 of 8,192 bytes, so no new shared topic). After the list, one sentence: side, shares, price, a given fee and `filledOn` are read by `parseSideSharesPrice`, `parseFeeCents` and `parseFilledOn` (`apps/server/src/domain/fill-fields.ts`), which the MR waiting-row edit reads too ([editing a waiting row](../mr/capture-confirm.md#editing-a-waiting-row)); what a missing, null or `''` fee means is each parser's own. `Code:` gains `apps/server/src/domain/fill-fields.ts` (`parseSideSharesPrice`, `parseFeeCents`, `parseFilledOn`, `usd`, `MIN_DATE`); `Tests:` gains `apps/server/test/fill-fields.test.ts`.
  - `docs/agentic_dev/strategies/mr/capture-confirm.md`, "Editing a waiting row": the side, shares, price, given fee and `filledOn` wording becomes a link to [typing a fill](../vr/books.md#typing-a-fill) with their codes in order. This fixes a doc slip, the missing price cap. The none-rule stays here (absent, `null` or `''` is null: the automatic fee at booking). `Code:` gains `apps/server/src/domain/fill-fields.ts` (`parseSideSharesPrice`, `parseFeeCents`, `parseFilledOn`).
- [ ] **Step 6: Commit.** Run `bun test scripts/agentic-docs.test.ts` (expect PASS). Then `git add apps/server/src/domain/fill-fields.ts apps/server/src/domain/pending-edit.ts apps/server/src/domain/vr/booking.ts apps/server/src/domain/ib/entry.ts apps/server/src/domain/ib/booking.ts apps/server/src/domain/ib/corrections.ts docs/agentic_dev/strategies/vr/books.md docs/agentic_dev/strategies/mr/capture-confirm.md` and `git commit -m "refactor: one home for the fill fields' usd, MIN_DATE and side, shares, price, fee and date checks"`.

### Task 4: IB fills take the price cap and the earliest date (call L-k)

**Files:**
- Modify: `apps/server/src/domain/ib/booking.ts` (`parseIbFill`)
- Modify (test): `apps/server/test/fill-fields.test.ts`, `apps/server/test/ib-pending.test.ts` (the `bad` table of `editIbPending`), `apps/server/test/http-ib-fills.test.ts` (the `bad` table and the `ib-too-large` test)
- Modify (docs): `docs/agentic_dev/strategies/ib/writes.md`, `docs/agentic_dev/strategies/ib/pending.md`, `docs/agentic_dev/strategies/ib/api-more.md`, `docs/agentic_dev/strategies/vr/books.md`

**Interfaces:**
- Consumes: `parseSideSharesPrice` and `parseFilledOn` (Task 3).
- Produces: `parseIbFill(body: any, today: ISODate): ParsedFill`, same shape, now refusing a price above `Number.MAX_SAFE_INTEGER` myriadths (`invalid-price`) and a date before `1970-01-01` (`invalid-date`). This reaches every reader of a typed IB fill: `addIbFill`, `editIbFill`, `alsoFills` (`bookIbFillsLocked`), `settleByHand` (`apps/server/src/domain/ib/settle.ts`), `editIbPending` (`apps/server/src/domain/ib/pending.ts`) and the press (`dayThen`, `namedRefusals` in `apps/server/src/domain/ib/confirm-checked-names.ts`).

- [ ] **Step 1: Write the failing tests.**
  - In `apps/server/test/fill-fields.test.ts`, add:

```ts
describe('IB fills take the price cap and the earliest date of the other parsers (call L-k)', () => {
  test('a price above Number.MAX_SAFE_INTEGER myriadths is invalid-price', () => {
    expect(codeOf(parsers.ib, at({ price: '900719925474.0992' }))).toBe('invalid-price')
  })
  test('a date before 1970-01-01 is invalid-date, still before the order kind', () => {
    expect(codeOf(parsers.ib, at({ filledOn: '1969-12-31' }))).toBe('invalid-date')
    expect(codeOf(parsers.ib, at({ filledOn: '1969-12-31', orderKind: 'bogus' }))).toBe('invalid-date')
  })
})
```

  - Add `['invalid-price', { price: '900719925474.0992' }]` and `['invalid-date', { filledOn: '1969-12-31' }]` to the `bad` table of `apps/server/test/ib-pending.test.ts`, and the same two rows to the `bad` table of `apps/server/test/http-ib-fills.test.ts`.
  - In `apps/server/test/http-ib-fills.test.ts`, rewrite "a book too large for the safe integer range answers ib-too-large and changes nothing": its price `'99999999999999999999'` is over the cap and would answer `invalid-price`. After `held()`, `await seedIbFill(s, id, 'buy', 200, 10_000n, '2026-12-03')`, take `before` after that seed, post `{ side: 'sell', shares: 200, price: '900719925474.0991', fee: '0', filledOn: '2026-12-04' }`, and expect `{ status: 422, body: { error: 'ib-too-large' } }` with unchanged fills. (200 × 9,007,199,254,740,991 / 100 cents takes the cash past the safe range while shares (3) and cash (152,000 cents before) stay positive.) It passes before and after the change.
- [ ] **Step 2: Run** `bun test apps/server/test/fill-fields.test.ts apps/server/test/ib-pending.test.ts apps/server/test/http-ib-fills.test.ts`. Expected FAIL: the new parse cases answer `ok`, the `editIbPending` rows `'resolved'`, and the HTTP rows `ib-negative-cash` (price) and `ib-before-start` (date) on POST and PUT.
- [ ] **Step 3: Implement.** `parseIbFill` runs `const { side, shares, price } = parseSideSharesPrice(body)`, its fee line from Task 3 unchanged, `const filledOn = parseFilledOn(body)`, then the kind, `filledOn > today` and `afterClose` checks as now, returning `filledOn`. Drop the now unused `isIsoDate` and `usd` imports from `booking.ts`.
- [ ] **Step 4: Run Step 2 again, then the paths that reach the change, and typecheck.** Run `bun test apps/server/test/ib-settle-locked.test.ts apps/server/test/http-ib-settle-by-hand.test.ts apps/server/test/ib-confirm-checked.test.ts apps/server/test/http-ib-fills-also.test.ts apps/server/test/ib-pending-confirm-refusals.test.ts apps/server/test/http-ib-pending.test.ts`, then `bun run typecheck`. Expected: PASS, with Task 2's pins unchanged.
- [ ] **Step 5: Update the docs.**
  - `docs/agentic_dev/strategies/ib/writes.md`, "The order of a write's checks": after the typed fill's chain, how `parseIbFill` reads a body: side, shares and price as every typed fill (`parseSideSharesPrice`, the price at most `Number.MAX_SAFE_INTEGER` myriadths, [typing a fill](../vr/books.md#typing-a-fill)); the fee (absent or null is none, filled in at the landing cycle's rate by `withFee`; any other value, `''` included, is read by `parseFeeCents`, so `''` is `invalid-fee`); the date (`parseFilledOn`, on or after `1970-01-01`); `invalid-order-kind`, `fill-date-in-future`, `afterClose` (`invalid-body`). Every path reads a typed fill so: the add with its `alsoFills`, the edit, "Edit and book", the waiting-row edit (no future check) and the press. `Code:` gains `apps/server/src/domain/fill-fields.ts` (`parseSideSharesPrice`, `parseFeeCents`, `parseFilledOn`); `Tests:` gains `apps/server/test/fill-fields.test.ts`.
  - `docs/agentic_dev/strategies/ib/pending.md`, "Editing a waiting row": change "with any date allowed so that a row dated after today can be moved back" to "with any date from `1970-01-01` on allowed, so that a row dated after today can be moved back".
  - `docs/agentic_dev/strategies/ib/api-more.md`, the `PUT /api/ib/runs/:id/pending/:pid` row: change "(any date allowed, `afterClose` not read)" to "(any date from 1970-01-01, `afterClose` not read)".
  - `docs/agentic_dev/strategies/vr/books.md`: the shared-checks sentence of Task 3 names IB's typed fill as a reader too, linking [the order of a write's checks](../ib/writes.md#the-order-of-a-writes-checks).
- [ ] **Step 6: Commit.** Run `bun test scripts/agentic-docs.test.ts` (expect PASS). Then `git add apps/server/src/domain/ib/booking.ts apps/server/test/fill-fields.test.ts apps/server/test/ib-pending.test.ts apps/server/test/http-ib-fills.test.ts docs/agentic_dev/strategies/ib/writes.md docs/agentic_dev/strategies/ib/pending.md docs/agentic_dev/strategies/ib/api-more.md docs/agentic_dev/strategies/vr/books.md` and `git commit -m "fix: IB fills take the price cap and the earliest date the other parsers have"`.

### Task 5: The lane's full checks

**Files:** none. Any fix goes in a follow-up commit.
**Interfaces:** Consumes Tasks 1 to 4. Produces a lane ready for the controller's merge.

- [ ] **Step 1:** `bun test`. Expected: all pass. The DB-gated files self-skip.
- [ ] **Step 2:** `bun run typecheck`. Expected: no errors.
- [ ] **Step 3:** `bun test scripts/agentic-docs.test.ts`. Expected: PASS, with every topic file under 25,600 bytes. The five IB, VR and MR topic files edited here each grow by under 1 KB.
- [ ] **Step 4:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. Expected: all pass, in a fresh `st_t_*` database.
- [ ] **Step 5:** From the repo root, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. Expected: pass; the smoke's typed IB fills are within range. If it fails, rerun it once for the known flake #258 and record it.
- [ ] **Step 6: Report**: the commits; the one behaviour change (L-k), for the PR body; any pin corrected in Task 2; no Korean string changed; lane B edits other hunks of `apps/server/test/ib-pending.test.ts`.
