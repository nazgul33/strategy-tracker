# Confirm checked — Wave 3: Infinite Buying

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** IB's view (screenshot days and assumed days), its press with the asks, the oldest-first rule and "Nothing filled", the IB Pending tab on the view, Confirm all removed, and IB's demo stories.

**Spec:** `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D1, D4–D8, D-IB1–D-IB8, D21, D27, D30, D31, D37 IB, D43, D44, D46; decisions 7, 9, 12; calls 1, 2). Global Constraints, Review Focus, plan calls (P3, P4) and the coverage matrix: [the index](2026-12-14-confirm-checked.md). Shared interfaces: [wave 1](2026-12-14-confirm-checked-1-core.md).

Tasks: I1 ∥ I2; I3 after both; I4 after I3; I5 after I1 (∥ I3, I4); I6 after I4 and I5; I7 after I4 (∥ I5, I6). Wave gate at the end.

---

### Task I1: The IB view (D1, D4–D8, decision 6)

Implementer: `anthropic/claude-sonnet-5-5`, high.

**Files:**
- Create: `apps/server/src/domain/ib/pending-view.ts` (screenshot days), `apps/server/src/domain/ib/pending-view-assumed.ts` (assumed days, D7, D8), `apps/server/test/ib-pending-view.test.ts`
- Modify: `apps/server/src/http/routes/ib-pending.ts` (`GET /runs/:id/pending/view`, parts opened first as the list route does with `openedParts`)
- Docs: create `docs/agentic_dev/strategies/ib/confirm-checked.md` (the view; I3 and I4 add the press) with a row in `docs/agentic_dev/strategies/ib/README.md`; `docs/agentic_dev/strategies/ib/api.md`

**Interfaces — Consumes:** C2's view types and helpers; `listIbPendingPlaced` (`apps/server/src/domain/ib/pending-list.ts`); `assumption`, `isSettled` (`apps/server/src/domain/ib/assumed.ts`); `latestEnded` (`apps/server/src/domain/ib/entry.ts`).

**Interfaces — Produces:**

```ts
/** Groups of the run's waiting rows and of the latest cycle's assumed days, oldest first; `days` keeps only those days. `parts`: the caller's read (a write's `beginWrite`). */
export function ibViewGroups(run: IbRunRow, deps: IbPendingDeps, parts: IbParts, days?: readonly string[]): Promise<ViewGroup[]>
export function ibPendingView(run: IbRunRow, deps: IbPendingDeps, parts: IbParts): Promise<ViewAnswer>
/** The assumed day a group of `day` stands for (an open day of `assumption(parts, latest cycle)`, or its `closePending`), unsettled; null otherwise. */
export function assumedDayOf(parts: IbParts, day: string): IbAssumedDay | null
```

Building, pinned:
- A screenshot day (it has waiting rows): key `${day}`, `side: null`; buy lines first, then sell lines, each side through `linesOf` (pairing never crosses sides). Left `L<id>`: `orderKey` = `orderPrice > 0n ? orderPrice.toString() : null`; tags `ib-label` (`planShares` = the matched order's shares when the label is `differs` and the shares differ), `books-as` (`bookKind`), `grown` (`grownFrom`), `mark` (`dupPrice`), `edited`, `undated`; `handOnly: 'undated'` for `!dateRead`; `disabled`: `after-today`, `cycle-closed` (`cycleClosed`). Right `R<id>`: every fill of the run dated `day` (both sides), `orderKey` as the left's, `disabled: 'cycle-closed'` for a fill of a cycle that is not the latest or of a latest cycle that has ended. No `run-closed` greying for IB (judged per write).
- `replaced` (D7): when the day is an assumed day, every order of its `book` with `filled = outcome === 'filled'`. `unmatched`: when the day is unflagged and a row's matched order is not the take-profit (today's `settlesDay`), the `filled` orders no row names (today's `unmatchedFilled` of `apps/web/src/components/ib/ibPendingRowText.ts`, moved here).
- An assumed day with no waiting rows (D8): left `A<i>` for each `book[i]`, `badge: 'assumed'`, `source: 'assumed'`, `price` = its `fillPrice`, else its own order price; tag `assumed` (`outcome`, `type`, `kind`, `closeSays`: MOC filled `at-close`, LOC buy filled `close-le-limit`, limit sell not filled `high-lt-limit`, else null — the web words the rest with `apps/web/src/components/ib/ibAssumedText.ts`); `handOnly: 'not-judged'` when `outcome !== 'filled'` and for every order of a flagged day; `disabled: 'no-fill-price'` when it has neither a fill price nor an order price. `assumed` head: `close`, `high`, `flag`, `notCountedYet` (the `closePending` day), `nothing.handOnly` `'not-judged'` on a flagged day, `nothing.byNew` when unflagged, the close is stored and no order's outcome is `filled`.
- `version` = `groupVersion(g, 'ib')`; the route answers through `jsonBig`.

- [ ] **Step 1: Write the failing tests** in `apps/server/test/ib-pending-view.test.ts` (fixtures of `apps/server/test/ib-pending-confirm-fixture.ts` and `apps/server/test/ib-pending-fakes.ts`):
  - `one group per day with buy lines first, then sell lines, each line with its side`; `a buy row never pairs with a sell fill`.
  - `labels become tags (as expected, differs with the plan's shares, not expected) and books-as; grownFrom is a tag`.
  - `orderKey is the known order price above 0`.
  - `an assumed day with no rows lists every order of its book with badge assumed, the close's note, and the close and high in the head`.
  - `a flagged day shows its flag; its orders and Nothing filled are hand only`.
  - `an order whose outcome is not filled is hand only (not-judged)`.
  - `Nothing filled is ticked by New on an unflagged day whose close says nothing filled` (`nothing.byNew === true`).
  - `the day not counted yet is an assumed group; its MOC with no close is greyed no-fill-price`.
  - `a day with screenshot rows lists its assumed orders under replaced, with no boxes; unmatched names the assumed-filled orders no row names`.
  - `a row dated in an ended cycle and a fill of an ended cycle are greyed cycle-closed`.
  - `an assumed day once settled has no group`.
  - `the version covers the flag, the close and each order's outcome and fill price`.
  - `GET /api/ib/runs/:id/pending/view answers { today, groups }; 404 for a VR run` (through `apps/server/test/ib-http-fixture.ts`).
- [ ] **Step 2: Run them to see them fail** — `bun test apps/server/test/ib-pending-view.test.ts`.
- [ ] **Step 3: Implement** the two modules and the route.
- [ ] **Step 4: Run** the file, `bun test apps/server/test/ib-pending*.test.ts apps/server/test/http-ib-pending*.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: IB pending view with screenshot days and assumed days`.

---

### Task I2: `settleByHandLocked` and a settle that deletes (D-IB4)

Implementer: `anthropic/claude-sonnet-5-5`, medium. Review: **Opus** (a settle books fills). May run beside I1.

**Files:**
- Modify: `apps/server/src/domain/ib/settle.ts` (`settleByHand` = lock + body parse + `beginWrite` + `settleByHandLocked`), `apps/server/src/domain/ib/repo-types-settle.ts` (`settle(..., deleteIds?)`, `IbDayChangedError`), `apps/server/src/db/repos-ib-settle.ts`, `apps/server/test/ib-fakes-settle.ts`
- Tests: `apps/server/test/ib-settle-locked.test.ts`; a case in `apps/server/test/db-ib-settle.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/settles.md` (`settleByHandLocked`; a settle may delete the day's ticked fills)

**Interfaces — Produces:**

```ts
/** "Edit and book"'s write under the caller's lock and `beginWrite`: `parsed` are the day's fills read as typed fills (dated `day`); `deleteIds` are fills of `day` deleted in the same transaction and left out of the books checked. Answers the new fill ids. */
export function settleByHandLocked(read: WriteRead, day: string, parsed: readonly ParsedFill[], deps: IbBookDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd' | 'acceptEarlyLoss'>, deleteIds?: readonly number[]): Promise<number[]>
// IbSettledDayRepo
settle(runId: number, record: IbSettleRecord, days: { tradeDate: string; how: IbSettledHow }[], fills: NewIbFill[], deleteIds?: readonly number[]): Promise<{ settleId: number | null; fillIds: number[] }>
// a delete id that is gone: IbDayChangedError, nothing written
export class IbDayChangedError extends Error {}
```

- [ ] **Step 1: Write the failing tests.** `apps/server/test/ib-settle-locked.test.ts`: `settleByHandLocked under the caller's lock writes what settleByHand writes`; `deleteIds are deleted in the settle's write and left out of the books it checks`; `a delete id that is gone throws IbDayChangedError and writes nothing`. `apps/server/test/db-ib-settle.test.ts`: `settle with deleteIds deletes in the same transaction and rolls back when one is gone`.
- [ ] **Step 2: Run them to see them fail** — `bun test apps/server/test/ib-settle-locked.test.ts`; `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-ib-settle.test.ts`.
- [ ] **Step 3: Implement**; every `http-ib-settle*.test.ts` keeps passing unchanged.
- [ ] **Step 4: Run** the two, `bun test apps/server/test/http-ib-settle*.test.ts apps/server/test/ib-fakes-settle*.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `refactor: settleByHandLocked runs Edit and book under the caller's lock and can delete the day's fills`.

---

### Task I3: The IB press, screenshot days and the asks (D-IB1–D-IB3, D-IB6, D25, decision 9, call 2)

Implementer: `anthropic/claude-sonnet-5-5`, high. Review: **Opus**. After I1 and I2.

**Files:**
- Create: `apps/server/src/domain/ib/confirm-checked.ts` (the day loop and a screenshot day), `apps/server/src/domain/ib/confirm-checked-names.ts` (`namedRefusals` over deletes and bookings, built on C2's `namedByPrefix`; `rankOf` moved from `apps/server/src/domain/ib/pending-all.ts`, which re-exports it until I6)
- Modify: `apps/server/src/db/repos-ib-pending.ts` (`writeDay`), `apps/server/src/domain/ib/repo-types-pending.ts`, `apps/server/test/ib-pending-fakes.ts`, `apps/server/src/domain/ib/booking.ts` (export `deleteIbFillLocked`, `deleteIbFill` = lock + it; export the row building of `checkedFills` as `dayRowsOf` if the press reuses it), `apps/server/test/ib-pending-rank.test.ts` (import path)
- Tests: `apps/server/test/ib-confirm-checked.test.ts`, `apps/server/test/db-ib-confirm-checked.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/confirm-checked.md` (the press of a screenshot day, the asks), `docs/agentic_dev/strategies/ib/writes.md` (the early-sale check applies to every press day, D-IB2), `docs/agentic_dev/strategies/ib/writes-ends.md` (the press as a caller)

**Interfaces — Consumes:** I1's `ibViewGroups`, `assumedDayOf`; C2's press core; `beginWrite`, `landing`, `endWrite`, `wouldBeFills`; `guardWrite`, `checkEarlyLoss`, `canRebook`; `confirmBody`, `listIbPendingPlaced`, `recordOf`, `dropIbImageIfDone`.

**Interfaces — Produces:**

```ts
// repo-types-pending.ts, IbPendingRepo
/** One transaction: delete `deleteIds`, insert `confirm` fills in the order given, flip the `confirm` and `clear` rows with their records, write `closing`. Null (nothing written) when a row is not pending or a fill is gone. */
writeDay(runId: number, w: { deleteIds: number[]; confirm: { id: number; fill: NewIbFill; record: DecisionRecord }[]; clear: { id: number; record: DecisionRecord }[] }, closing?: IbClosing): Promise<number[] | null>
// confirm-checked.ts
export function confirmCheckedIb(run: IbRunRow, body: PressBody, deps: IbPendingDeps): Promise<PressResult>   // pressDays with stopAfterFailure: true
export function ibScreenshotDay(run: IbRunRow, read: WriteRead, day: string, group: PressGroup, accept: PressAccept | null, deps: IbPendingDeps, later: readonly string[]): Promise<DayCounts & { captures: number[] }>   // under the caller's lock
// confirm-checked-names.ts
export const rankOf: (side: 'buy' | 'sell', place: IbDayPlace) => number
export function namedRefusals(run: IbRunRow, read: WriteRead, ops: readonly IbDayOp[], dayCode: string, deps: IbReadDeps): RefusedKey[]
export type IbDayOp = { kind: 'delete'; key: string; fillId: number } | { kind: 'book'; key: string; body: unknown; orderPrice: bigint | null; judged: IbDayPlace | null }
```

One screenshot day, under `withRunLock(run.id)`, pinned (D-IB1):
1. `read = beginWrite(run, deps)`; `ibViewGroups(read.run, deps, read.parts, [day])`; `checkTicks`.
2. Bookings: ticked rows of `listIbPendingPlaced(run, deps, [day], read.parts)`, each `{ body: confirmBody(row, row.bookKind ?? undefined), orderPrice: row.orderPrice, judged }`, sorted by `rankOf(side, place)` then id. Deletes: ticked `R` ids ascending. Ops in write order: deletes, then bookings.
3. Per line: `parseIbFill` (named on its own line). `then` = the run's fills less the deletes plus `wouldBeFills(rows)`; `landing`.
4. `guardWrite(...)` with `acceptCycleEnd` only when `accept?.day === day`. `IbCycleEndsError` → `DayAsks({ day, kind: 'cycle-end', endsOn, seq, book, token, leaves, later })`, `later` = the body's days after `day`. `IbCycleEndBlockedError` → every ticked key `ib-cycle-end-blocked`. `IbFillAfterEndError`: when the day's only tick is one delete and there is no `same` line, `canRebook` → without `accept.rebookLater` on this day `DayAsks({ kind: 'rebook-later', endsOn, later })`, with it `deleteIbFillLocked(run, fillId, deps, { rebookLater: true })`; on any other day it is a plain refusal named by `namedRefusals` (call 2, KL2). Any other `DomainError` → `namedRefusals` with `check(prefix)` = `checkWrite` on that prefix; `IbClosedAfterError` adds `closedOn`.
5. `checkEarlyLoss(read.parts, after, cycle, { acceptEarlyLoss: accept?.day === day && accept.acceptEarlyLoss === true })` → `IbEarlyLostError` → `DayAsks({ day, kind: 'early-loss', dates })` (D-IB2: every press day).
6. `writeDay` with records `recordOf(read, row, 'confirmed', fill, keep)` for bookings and `recordOf(read, row, 'confirmed', <own values>, false)` for the `same` rows; nothing copied onto a cleared row's fill (call 9); null → `DayStale`. `endWrite(read.run, deps, read.target)`. After the lock: `dropIbImageIfDone` per decided capture.

- [ ] **Step 1: Write the failing tests.**
  `apps/server/test/ib-confirm-checked.test.ts`: `a screenshot day is written whole: deletes and bookings in one write, fills in rank order`; `a cleared same row flips confirmed with its decision and leaves its fill unchanged`; `the cycle-end ask stops the press before the day with endsOn, seq, book, token, leaves and later; nothing of the day written`; `the repeat with accept { day, acceptCycleEnd: token } books the day with the closing`; `a token accepted for another day does not count`; `a blocked end refuses the day ib-cycle-end-blocked`; `the early-loss ask: a delete that makes an early take-profit stop counting asks with its dates; acceptEarlyLoss on that day writes it`; `rebookLater on a day whose whole write is one delete: the ask, then the repeat moves the later fills`; `a day that also books, refused ib-fill-after-cycle-end, is a plain refusal named on its line with no ask` (call 2, KL2); `a set-level refusal is named by prefix in write order, the others held`; `a refused day stops the run's later days (not-run)`; `another write between the read and the press makes the day stale and stops the later days` (Review Focus 2); `a day after a closed run's close date is refused ib-run-closed-after with closedOn`; `a tick on a row greyed cycle-closed makes the day stale`; `a keep tick raises the keep flag in the day's write`; `a screenshot whose rows are all decided loses its image after the day`.
  `apps/server/test/db-ib-confirm-checked.test.ts`: `writeDay deletes, inserts in the order given, flips ticked and same rows with decisions and writes an accepted closing`; `writeDay rolls back on a row no longer waiting`.
- [ ] **Step 2: Run them to see them fail** — `bun test apps/server/test/ib-confirm-checked.test.ts`; `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-ib-confirm-checked.test.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the two, `bun test apps/server/test/ib-*.test.ts`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-ib-pending.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: IB Confirm checked writes a screenshot day whole and asks before an end or an early loss`.

---

### Task I4: Assumed days in the press, the route and the resend (D-IB4–D-IB7, decisions 7 and 12)

Implementer: `anthropic/claude-sonnet-5-5`, high. Review: **Opus**. After I3.

**Files:**
- Create: `apps/server/src/domain/ib/confirm-checked-assumed.ts`, `apps/server/test/ib-confirm-checked-assumed.test.ts`, `apps/server/test/http-ib-confirm-checked.test.ts`
- Modify: `apps/server/src/domain/ib/confirm-checked.ts` (an assumed group goes to `ibAssumedDay`), `apps/server/src/http/routes/ib-pending.ts` (`POST /runs/:id/pending/confirm-checked`)
- Docs: `docs/agentic_dev/strategies/ib/confirm-checked.md` (assumed days, oldest first, the resend), `docs/agentic_dev/strategies/ib/settles.md` (the press as a third way to settle), `docs/agentic_dev/strategies/ib/api.md`, `docs/agentic_dev/strategies/ib/pending.md` (the routes table)

**Interfaces — Consumes:** I2's `settleByHandLocked`; I1's `assumedDayOf`; I3's day loop. **Produces:**

```ts
/** The fills of the ticked book indexes as the assumption stands under the lock: side, shares, kind; price = the assumed fillPrice when filled, else the order's price; fee null; afterClose for a take-profit of a normal run assumed after the close. A ticked order with neither price: DayRefused [{ key: `A<i>`, error: 'ib-no-fill-price' }]. */
export function assumedSettleFills(run: IbRunRow, day: IbAssumedDay, filled: readonly number[]): ParsedFill[]
/** The earliest assumed day of the latest cycle before `day` that is neither settled nor settled earlier in this press; null when none. */
export function earlierUnsettled(parts: IbParts, day: string, settledInPress: ReadonlySet<string>): string | null
export function ibAssumedDay(run: IbRunRow, read: WriteRead, day: string, group: PressGroup, accept: PressAccept | null, deps: IbPendingDeps, ctx: { settledInPress: Set<string>; later: readonly string[] }): Promise<DayCounts>
```

Pinned: an assumed group with `settle` null and no delete is not sent by the web; if sent, it writes nothing and counts `done` with zeros. Oldest first (D-IB5) runs before `settleByHandLocked`: a refusal names the day's first ticked key (`A<i>`, or `N` for Nothing filled) with `{ error: 'ib-settle-oldest-first', on }`, the others held; days with screenshot rows are not held to it. `settleByHandLocked(read, day, fills, deps, accept-for-this-day, deleteIds)`; its `IbCycleEndsError` and `IbEarlyLostError` become asks as in I3; `IbDayChangedError` → `DayStale`. Counts: `settled: 1`, `booked` = fills, `deleted`. The route: `readPressBody(raw, 'ib')`; 404 for another strategy; no 409 for a closed run (per write); after the press, when any day booked, deleted or settled, `resendAfter(run, rd)` once (`resent`, `delivered`), else `NOT_RESENT`; `PressAborted` → the same resend when a day wrote, then rethrow the cause (500).

- [ ] **Step 1: Write the failing tests.**
  `apps/server/test/ib-confirm-checked-assumed.test.ts`: `an assumed day settles with the ticked orders at their assumed fill: the MOC at the close, the LOC at its fill price; the unticked limit counts as not filled; the day is manual with a settle record and Undo works`; `Nothing filled settles the day with no fills`; `assumedSettleFills refuses a ticked order with no fill price ib-no-fill-price`; `oldest first refuses a later day with on = the earlier day; settling the earlier day first in the same press lets it through`; `a flagged earlier day also holds a later day`; `days with screenshot rows are not held to oldest first`; `the cycle-end prompt on an assumed day's settle asks cycle-end`; `ticked right fills of an assumed day are deleted in the settle's transaction`; `an earlier day's write that changes a later assumed day's judgement makes it stale` (spec Risks).
  `apps/server/test/http-ib-confirm-checked.test.ts`: `404 for an unknown run, a VR run or a malformed id`; `422 invalid-body, including an A key in take`; `a closed IB run is judged per write, not 409`; `200 with days, ask, resent and delivered`; `the orders are sent again once after the press when a day wrote; not when nothing was written`; `a 500 after a day was written still sends the orders first`; `the single confirm route still answers 201` (call 5).
- [ ] **Step 2: Run them to see them fail** — `bun test apps/server/test/ib-confirm-checked-assumed.test.ts apps/server/test/http-ib-confirm-checked.test.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both, `bun test apps/server/test/ib-*.test.ts apps/server/test/http-ib-*.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: IB Confirm checked settles assumed days oldest first, with Nothing filled`.

---

### Task I5: The IB web (D-IB8, D30, D31, decision 7, call 1)

Implementer: `anthropic/claude-fable-5-2`. After I1; may run beside I3/I4 (fetch stubs).

**Files:**
- Create: `apps/web/src/components/ib/ibReviewAdapter.tsx`, `apps/web/src/components/ib/IbReview.test.tsx`
- Modify: `apps/web/src/components/ib/IbPendingPanel.tsx` (the view under what stays above it, D-IB8), `apps/web/src/api.ib.ts` (+ `pendingView(id)`, `confirmChecked(id, body)`; − `confirmAllPending`), `apps/web/src/api.ib.pending.types.ts`, `apps/web/src/components/ib/useIbPendingActions.ts`, `apps/web/src/components/ib/ibPendingRowText.ts` (− what moved to the server or is unused), `apps/web/src/api.ib.pending.test.ts`, `apps/web/src/testing/ibPending.ts`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (− `ib.confirmAll.*`, `ib.pendingRows.oneByOne`, `ib.pendingRows.notInConfirmAll*`, `ib.pendingRows.settledByHand`)
- Delete: `apps/web/src/components/ib/IbPendingRows.tsx`, `apps/web/src/components/ib/IbPendingRowTable.tsx`, `apps/web/src/components/ib/IbConfirmAllSummary.tsx`, `apps/web/src/components/pending/ConfirmAllSummary.tsx` and their tests (`IbPendingConfirmAll.test.tsx`, `IbPendingRows*.test.tsx`, `IbPendingRowTable*.test.tsx`, `IbConfirmAllSummaryClosed.test.tsx`, `ConfirmAllSummary.test.tsx`); move still-valid assertions (keep question, grown hint, kind) to `IbReview.test.tsx`; `IbAssumedDayTable` stays (`IbRunDayDetail`, `IbSimDayDetail` use it)
- Docs: `docs/agentic_dev/strategies/ib/web-pending.md`, `docs/agentic_dev/strategies/ib/web-entries.md`, `docs/agentic_dev/shared/pending-web.md` (the Confirm all frame goes)

**Interfaces — Consumes:** C4's `ReviewAdapter` (`askAccept`), C5's `PendingReview`; `useCycleEndAccept`, `IbEarlyLossStep`, the rebook question of `useFillWrite`, `IbAssumedDialog`, `IbPendingRowDialog`. **Produces:** `ibReviewAdapter(runId: number, opts): ReviewAdapter` (`testIdPrefix: 'ibReview'`; `groupHead` draws close, high, flag text and "Edit and book"; `askAccept` maps `cycle-end` → `{ day, acceptCycleEnd: token }`, `early-loss` → `{ day, acceptEarlyLoss: true }`, `rebook-later` → `{ day, rebookLater: true }`).

- [ ] **Step 1: Write the failing tests.** `IbReview.test.tsx`: `the IB Pending tab shows the view under the assume_from line, the not-counted-yet line with Edit and book, the early take-profit line, the settle result and Undo`; `Filled as assumed stays above the view and settles through the newest unflagged day` (call 1); `an assumed group's head shows close, high and the flag text, and Edit and book opens IbAssumedDialog`; `New ticks the filled assumed orders, and Nothing filled on a nothing-filled day`; `a cycle-end ask opens the cycle-end step and presses again with the token on that day`; `an early-loss ask opens IbEarlyLossStep and presses again with acceptEarlyLoss`; `a rebook-later ask presses again with rebookLater`; `resent and delivered are said as after a confirm`; `the oldest-first refusal reads "Settle {day} first: assumed days are settled oldest first."`; `Edit opens IbPendingRowDialog; Reject keeps the keep question`; `labels show as notes; no Confirm all and no per-row Confirm`. `apps/web/src/api.ib.pending.test.ts`: `pendingView GETs /api/ib/runs/7/pending/view`; `confirmChecked POSTs the body`.
- [ ] **Step 2: Run them to see them fail** — `bun test apps/web/src/components/ib/IbReview.test.tsx apps/web/src/api.ib.pending.test.ts`.
- [ ] **Step 3: Implement**, delete the replaced pieces, move the tests.
- [ ] **Step 4: Run** `bun test apps/web/src/components/ib apps/web/src/components/pending apps/web/src/pages/IbRun*.test.tsx apps/web/src/pages/IbPending*.test.tsx apps/web/src/catalog.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: IB Pending tab on the two-sided view with assumed days and Nothing filled`.

---

### Task I6: IB removals, docs and e2e moves (D27 IB, D39 IB, D46)

Implementer: `anthropic/claude-sonnet-5-5`, medium. After I4 and I5.

**Files:**
- Delete: `apps/server/src/domain/ib/pending-all.ts` (`confirmAllIbPending`, `confirmDay`, `IbConfirmAllResult`, `IbConfirmAllAborted`, the old `namedRefusals`); tests `apps/server/test/ib-pending-confirm-all.test.ts`, `apps/server/test/ib-pending-confirm-all-token.test.ts`, `apps/server/test/http-ib-pending-confirm-all.test.ts`, `apps/server/test/http-ib-pending-confirm-abort.test.ts`, and the Confirm-all cases of `ib-pending-confirm-day.test.ts`, `ib-pending-confirm-named.test.ts` (their naming cases move to `ib-confirm-checked.test.ts` if not already pinned there)
- Modify: `apps/server/src/http/routes/ib-pending.ts` (− `POST .../pending/confirm-all`); `scripts/e2e-ib-capture.ts`, `scripts/e2e-ib-capture-more.ts`, `scripts/e2e-ib-capture-keep.ts`, `scripts/e2e-ib-capture-total.ts`, `scripts/e2e-ib-fills-rows.ts` (view and press in place of Confirm all; same checks of what is booked)
- Docs: delete `docs/agentic_dev/strategies/ib/pending-all.md` (README row); update `docs/agentic_dev/strategies/ib/pending.md`, `capture.md`, `api.md`, `api-more.md`, `web-index.md`, `states-more.md`, `vision-review.md`, `README.md`; `docs/agentic_dev/strategies/ib/history.md` (Removed or legacy for the route and symbols); `docs/agentic_dev/testing/e2e-ib.md` and the other `e2e-ib*.md` files whose stories changed

- [ ] **Step 1: Find every caller** — `rg -n "confirmAllIbPending|confirmDay|IbConfirmAllResult|IbConfirmAllAborted|pending-all|confirm-all" apps scripts docs/agentic_dev` → only the pieces this task removes.
- [ ] **Step 2: Remove**, move the five e2e scripts, update the docs.
- [ ] **Step 3: Run** `bun test apps/server/test`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` → PASS; the step-1 search finds nothing outside `## Removed or legacy` sections.
- [ ] **Step 4: Commit** `refactor: remove IB Confirm all`.

---

### Task I7: IB demo stories (D37 IB)

Implementer: `anthropic/claude-sonnet-5-5`, high. After I4; may run beside I5 and I6.

**Files:**
- Create: `scripts/demo-pending-ib.ts`
- Modify: `scripts/demo-pending.ts` (runs the IB stories after VR's), `scripts/demo-pending-serve.ts` (sample answers for `DEMOK`), `docs/agentic_dev/testing/demo-pending.md`

Build with `makeIbKit` of `scripts/e2e-ib-kit.ts` and the steps of `scripts/demo-seed-kit.ts`, as `scripts/demo-seed.ts` does (the 04:30 job for each day, chosen closes and highs, uploads through `routeCapture`).
- `DEMOK`: an assumed day `P(4)` of three orders (a MOC buy and a LOC buy the close says filled, a limit sell it says did not); an earlier flagged day `P(5)` (no close stored: `no-close`), so pressing `P(4)` alone is refused oldest first; an assumed day `P(3)` whose close says nothing filled; a day `P(2)` of rows from two screenshots against a typed fill (`differs`) and a partly booked order (`update`), with plan tags.
- `DEMOL`: a day whose booking ends the cycle (the cycle-end ask; `scripts/e2e-ib-fills-end.ts` builds such an end); a day whose delete loses an early take-profit (the early-loss ask; `apps/server/test/http-ib-early-lost-confirm.test.ts` builds such a state).
- Checks through `GET /api/ib/runs/:id/pending/view`: `P(5)` has a flag and its boxes hand only; `P(4)` has three `A` lines, two ticked by New, the third hand only; `P(3)` has `nothing.byNew`; `P(2)` has `differs 1, update 1` and two shots; `DEMOL` presses (in the seed, against a copy of the body the web would send) answer `ask.kind` `cycle-end` and `early-loss` respectively without writing.

- [ ] **Step 1:** Write the stories and the checks.
- [ ] **Step 2: Run** `bun --no-env-file scripts/demo-pending.ts st_demo_pending` → VR and IB checks pass, a count printed; `bun test scripts/demo-pending-vision.test.ts scripts/demo-pending-serve.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 3: Commit** `feat: IB stories in the pending demo`.

---

## Wave 3 gate

- [ ] `bun test` · `bun run typecheck` · `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` · `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` — all PASS.
- [ ] Whole-wave review (Opus): every IB write of the press passes `beginWrite`, `landing`, `checkWrite`/`guardWrite`, `endWrite`; no ask is answered for a day other than the one it named; the resend runs once.
