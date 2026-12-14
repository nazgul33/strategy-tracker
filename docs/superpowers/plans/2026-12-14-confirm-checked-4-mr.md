# Confirm checked — Wave 4: Mean reversion

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A day of MR's press in one database transaction, the MR edit route, corrections and replaces as in-place edits, the global MR view and press, the MR Pending page and run tab on the view (Corrections list absorbed), and MR's demo stories.

**Spec:** `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D1, D5, D6, D12, D15, D23, D-MR1–D-MR6, D30, D31, D37 MR, D43, D44; decisions 8, 13; calls 3, 6, 7, 8, 9; Known limits 1 and 3). Global Constraints, Review Focus, plan calls (P1, P2) and the coverage matrix: [the index](2026-12-14-confirm-checked.md). Shared interfaces: [wave 1](2026-12-14-confirm-checked-1-core.md).

**Spec contradiction, resolved here:** D-MR2 step 4 says a cleared `same` row's identity is written onto a fill that has none; D23 and call 9 say MR copies nothing onto the fill of a cleared row. This plan follows D23 and call 9 (D23 owns the rule; the reason given there is MR-specific). Confirm with the controller before M5 if in doubt.

Tasks: M1 first; M2 ∥ M3 after M1; M4 after M2 (∥ M3); M5 after M3 and M4; M6 after M4 (∥ M5); M7 after M5. Wave gate at the end.

---

### Task M1: `inTransaction` and its DB proof (D-MR1)

Implementer: `anthropic/claude-sonnet-5-5`, high. Review: **Opus** (all-or-nothing of a day rests on it).

**Files:**
- Create: `apps/server/src/db/transaction.ts`, `apps/server/test/db-mr-confirm-checked.test.ts`, `apps/server/test/mr-transaction-fake.test.ts`
- Modify: `apps/server/src/db/repos.ts` (`getRepos(db: DbOrTx, ...)`; the `get*Repos` it calls accept `DbOrTx` where the MR write surface uses them), `apps/server/src/domain/repo-types.ts` (`InTransaction`), `apps/server/src/http/app.ts` (`HttpDeps.inTransaction`, required), every `HttpDeps` literal (`apps/server/src/main.ts`, `scripts/e2e-harness.ts`, `scripts/demo-seed.ts`, `scripts/measure-ib-routes.ts`, `scripts/demo-pending.ts`, `apps/server/test/http-fakes.ts` `makeDeps`, and any other `bun run typecheck` names), `apps/server/test/booking-fakes.ts` (`fakeRepos` gains `inTransaction`: a deep copy of every table before `fn`, restored when `fn` throws), `apps/server/src/domain/recompute.ts` (export `deleteFillUnlocked`)
- Docs: `docs/agentic_dev/strategies/mr/capture-confirm.md` (the transaction; the known limit it closes), `docs/agentic_dev/shared/runs-and-locks.md` (a lock hold may wrap one transaction), `docs/superpowers/followups/2026-12-13-shared-vision-review-followups.md` (the closed item marked done)

**Interfaces — Produces:**

```ts
// apps/server/src/domain/repo-types.ts
export type InTransaction = <T>(fn: (repos: RepoSurface) => Promise<T>) => Promise<T>
// apps/server/src/db/transaction.ts
export function makeInTransaction(db: Db, opts?: Parameters<typeof getRepos>[1]): InTransaction   // db.transaction((tx) => fn(getRepos(tx, opts)))
// apps/server/src/domain/recompute.ts
export async function deleteFillUnlocked(runId: number, fillId: number, deps: BookingDeps): Promise<{ fill: FillRow; deltaCents: number; orphanedIds: number[] }>
```

A repository that opens its own `db.transaction` inside `fn` runs as a savepoint of the outer one (Drizzle over mysql2). If the binding cannot be made to hold (a write escapes the transaction in the DB test), stop and report: the spec's fallback needs the owner's say (spec Risks).

- [ ] **Step 1: Write the failing tests.**
  `apps/server/test/db-mr-confirm-checked.test.ts` (DB-gated): `inTransaction commits every write of fn`; `a refused third step leaves state, fills, ledger, orders and pending rows as they were` → seed an MR run with two buckets and fills; inside `inTransaction`: `deleteFillUnlocked` of a bucket's newest fill, `rebookFillUnlocked` of another fill, then throw `new DomainError('no-empty-bucket')`; compare `mr_fills`, `mr_ledger`, `mr_orders`, `mr_pending_fills` and the stored state before and after: equal; `a repository's own transaction inside fn rolls back with it` (`pendingRepo.decide` with a record, then a throw: the row is still pending, no decision row).
  `apps/server/test/mr-transaction-fake.test.ts`: `the fakes' inTransaction restores every table when fn throws`; `commits when fn resolves`.
- [ ] **Step 2: Run them to see them fail** — `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-mr-confirm-checked.test.ts`; `bun test apps/server/test/mr-transaction-fake.test.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both, `bun test apps/server/test`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: MR writes can run in one database transaction (inTransaction)`.

---

### Task M2: The MR edit route (D-MR4, decision 13)

Implementer: `anthropic/claude-sonnet-5-5`, medium. After M1; may run beside M3.

**Files:**
- Create: `apps/server/src/domain/pending-edit.ts`, `apps/server/test/mr-pending-edit.test.ts`, `apps/server/test/http-pending-edit.test.ts`
- Modify: `apps/server/src/domain/repo-types.ts` (`PendingRepo.update`), `apps/server/src/db/repos.ts`, `apps/server/test/booking-fakes.ts`, `apps/server/src/http/routes/pending.ts` (`PUT /pending/:id` → 204)
- Docs: `docs/agentic_dev/strategies/mr/capture-confirm.md` (the edit route), `docs/agentic_dev/strategies/mr/api.md`

**Interfaces — Produces:**

```ts
export function editPendingFill(id: number, body: unknown, deps: BookingDeps): Promise<void>   // under the row's run lock
// PendingRepo: only a row still pending; false otherwise
update(id: number, patch: { side: 'buy' | 'sell'; shares: number; price: bigint; fee: number | null; filledOn: string }): Promise<boolean>
```

Codes: 404 `not-found`; 409 `not-pending`, `run-closed`; 422 `invalid-side`, `invalid-shares`, `invalid-price`, `invalid-fee`, `invalid-date` — the format checks a manual fill gets in `apps/server/src/http/routes/fills.ts` (reuse them; move them into a shared parser if they are inline). A fee absent, null or `''` is stored null. The read in `capture_reads` is never touched.

- [ ] **Step 1: Write the failing tests.** `mr-pending-edit.test.ts`: `stores side, shares, price, fee and date on a waiting row`; `an absent, null or empty fee is stored null`; `the read stays: edited and the decision's fee_overridden come from the row against its read`; `a confirm after an edit books the stored values` (Telegram's Yes path); `a row no longer waiting is not-pending; a closed run is run-closed`. `http-pending-edit.test.ts`: `PUT /api/pending/:id answers 204`; `404 not-found`; `409 not-pending and run-closed`; `422 for each invalid field`.
- [ ] **Step 2: Run them to see them fail** — `bun test apps/server/test/mr-pending-edit.test.ts apps/server/test/http-pending-edit.test.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both, `bun test apps/server/test/http-pending-*.test.ts apps/server/test/booking-*.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: PUT /api/pending/:id stores an edit of an MR waiting row`.

---

### Task M3: Unlocked splits and the replace in place (D-MR2 step 2, D15, calls 6 and 7)

Implementer: `anthropic/claude-sonnet-5-5`, high. Review: **Opus** (money: rebooks, ledger, the four-decimal price). After M1; may run beside M2 and M4.

**Files:**
- Create: `apps/server/src/domain/mr-replace.ts`, `apps/server/test/mr-replace.test.ts`
- Modify: `apps/server/src/domain/recompute.ts` (`RebookEdit` identity fields written through `fillRepo.update`), `apps/server/src/domain/repo-types.ts` (`FillPatch` gains `orderType`, `orderPrice`, `orderedShares`, `orderTime`), `apps/server/src/db/repos.ts`, `apps/server/test/booking-fakes.ts`, `apps/server/src/domain/corrections.ts` (`applyCorrectionUnlocked`, `dismissCorrectionUnlocked`; `applyCorrection` and `dismissCorrection` = lock + them), `apps/server/src/domain/confirm-pending.ts` (`confirmPendingUnlocked`; `confirmPendingFill` = peek, lock, `requireOpenRun`, it, image drop, notices; `ticker-mismatch` thrown as `DomainError` inside, the route's answer unchanged)
- Docs: `docs/agentic_dev/strategies/mr/edits.md` (the Unlocked functions; "A bulk confirm all exists for VR and IB only" in "A closed run is a record" reworded), `docs/agentic_dev/strategies/mr/capture-confirm.md`

**Interfaces — Produces:**

```ts
export interface RebookEdit { fillId: number; shares: number; priceStr: string; feeCents: number | null; filledOn?: string; orderType?: SellOrderType | null; orderPrice?: bigint | null; orderedShares?: number | null; orderTime?: string | null }
export function applyCorrectionUnlocked(row: CorrectionRow, deps: BookingDeps): Promise<{ deltaCents: number; cancelledIds: number[] }>   // codes correction-not-open, correction-stale
export function dismissCorrectionUnlocked(row: CorrectionRow, deps: BookingDeps): Promise<void>
export function confirmPendingUnlocked(pending: PendingRow, run: RunRow, overrides: ConfirmOverrides | null, deps: BookingDeps, opts?: { keepImage?: boolean }): Promise<BookedOutcome>
/** The fill rebooked to the row's shares, price (`formatUsd(row.price)`) and fee (null: automatic at the run's cost), keeping its id, bucket and date, with the row's order identity as a booking of the row would store it; the row flips confirmed with its decision; ledger reason `capture-replace`. */
export function replaceInPlace(row: PendingRow, fill: FillRow, deps: BookingDeps, opts?: { keepImage?: boolean }): Promise<{ cancelledIds: number[] }>
```

- [ ] **Step 1: Write the failing tests** in `apps/server/test/mr-replace.test.ts`: `replaceInPlace keeps the fill's id, bucket and date and writes the row's shares, price, fee and order identity; the row flips confirmed with its decision; the adjust row says capture-replace`; `a price of 12.3456 is kept exact` (stored `123_456n`, not `123_400n`); `a null row fee books the automatic fee at the run's cost`; `a fill that is not the newest of its bucket is replaced (not-last does not apply)`; `applyCorrectionUnlocked applies a correction on a fill that is not the newest of its bucket` (call 6); `rebookFillUnlocked writes identity fields only when given`.
- [ ] **Step 2: Run it to see it fail** — `bun test apps/server/test/mr-replace.test.ts`.
- [ ] **Step 3: Implement**; every existing booking, rebooking and correction test passes unchanged.
- [ ] **Step 4: Run** `bun test apps/server/test/mr-replace.test.ts apps/server/test/booking*.test.ts apps/server/test/rebooking*.test.ts apps/server/test/correction*.test.ts apps/server/test/corrections.test.ts apps/server/test/http-pending-*.test.ts apps/server/test/http-corrections.test.ts apps/server/test/http-fill-*.test.ts`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-corrections.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `refactor: MR confirm and correction steps run under a caller's lock; replace a fill in place`.

---

### Task M4: The MR view (D1, D5, D6, D12, D15, plan call P1)

Implementer: `anthropic/claude-sonnet-5-5`, high. After M2 (the edited flag reads stored edits); may run beside M3.

**Files:**
- Create: `apps/server/src/domain/mr-pending-view.ts` (and `apps/server/src/domain/mr-pending-view-items.ts` if it passes ~300 lines), `apps/server/test/mr-pending-view.test.ts`
- Modify: `apps/server/src/http/routes/pending.ts` (`GET /pending/view`, optional `?runId=`; the bucket choice reading moved into a helper both routes use)
- Docs: create `docs/agentic_dev/strategies/mr/confirm-checked.md` (the view; M5 adds the press) with a row in `docs/agentic_dev/strategies/mr/README.md`; `docs/agentic_dev/strategies/mr/api.md`

**Interfaces — Produces:**

```ts
export function mrRunGroups(run: RunRow, deps: BookingDeps & { defaultCostPpm: number }, days?: readonly string[]): Promise<ViewGroup[]>
export function mrPendingView(deps: BookingDeps & { defaultCostPpm: number }, runId?: number): Promise<MrViewAnswer>
```

Building, pinned:
- Runs: every MR run with a waiting row or an open correction, ascending id; `runId` keeps one.
- Left `L<id>`: `orderKey` = `pendingEntryKey(row, read && { ...read, orderType: read.orderType === null ? null : classifyOrderType(read.orderType) })` so it compares with `fillEntryKey` of a booked fill (`apps/server/src/domain/capture-identity.ts`); `orderedShares` from the read; tags `matches-order` (as the pending route's held choices mark it today), `merge-hint` (two or more waiting buys of the same capture), `needs-bucket`, `edited`, `undated`; `pick` as the pending route computes `heldBuckets`, `mergeableBuckets`, `emptyBuckets`, `needsBucket`; `disabled`: `missing` (ticker empty, side not buy/sell, shares ≤ 0, price ≤ 0 — plan call P1), `ticker-mismatch`, `after-today`, `run-closed`; `handOnly: 'undated'` when the read has no date and the row's date is still the New York date of its `createdAt` (P1); the group day of an undated row by `undatedDayOf`.
- Left `C<id>` for each open correction, on its fill's day and side (the booked day and side for a fill gone): shares `proposedShares ?? fill.shares`, price `proposedPrice`, fee `proposedFee`, `link: R<fillId>`, `orderKey` null; `disabled: 'correction-stale'` when stale.
- Right `R<id>`: the run's fills on the day and side, `bucket`, `source`; after pairing (`finish`), a fill that is not the newest of its bucket gets `disabled: 'not-last'` on a `booked-only` line, `notAlone: 'not-last'` on an `update` or `differs` line (correction lines included); a closed run greys every right fill `run-closed`.
- `version` = `groupVersion(g, 'mr')`.

- [ ] **Step 1: Write the failing tests** in `apps/server/test/mr-pending-view.test.ts`: `groups by run, then day oldest first, buys before sells; runId filters`; `a run with only an open correction appears`; `an open correction is an update line linking its fill`; `a stale correction is greyed correction-stale`; `a correction on a fill that is not the newest of its bucket has its right box notAlone not-last and its left box tickable` (call 6); `a booked-only fill that is not the newest of its bucket is greyed not-last with its bucket`; `an update or differs line's right fill that is not the newest is notAlone not-last`; `a row equal to a booked fill is same`; `a row with a field not read is greyed missing; another ticker greyed ticker-mismatch`; `an undated row still on its intake day is hand only on its screenshot's day; once edited to another date it is dated` (P1); `the left side carries pick and needs-bucket; the version ignores them` (call 8); `matches-the-order and merge-hint are tags`; `GET /api/pending/view answers { today, runs } and filters by runId`.
- [ ] **Step 2: Run it to see it fail** — `bun test apps/server/test/mr-pending-view.test.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it, `bun test apps/server/test/http-pending-*.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: MR pending view across runs, with corrections as update lines`.

---

### Task M5: The MR press (D-MR1–D-MR3, D-MR5, D-MR6, D23, D24)

Implementer: `anthropic/claude-sonnet-5-5`, high. Review: **Opus**. After M3 and M4.

**Files:**
- Create: `apps/server/src/domain/mr-confirm-checked.ts` (the day and the route's entry), `apps/server/src/domain/mr-confirm-checked-steps.ts` (the four steps), `apps/server/test/mr-confirm-checked.test.ts`, `apps/server/test/http-mr-confirm-checked.test.ts`
- Modify: `apps/server/src/http/routes/pending.ts` (mounted at `/api`: `POST /runs/:id/pending/confirm-checked`; if the file passes ~300 lines, move the view and the press into `apps/server/src/http/routes/pending-review.ts` mounted the same way), `apps/server/test/db-mr-confirm-checked.test.ts` (a full-press case)
- Docs: `docs/agentic_dev/strategies/mr/confirm-checked.md` (the press), `docs/agentic_dev/strategies/mr/capture-confirm.md` (the cleared flip), `docs/agentic_dev/strategies/mr/api.md`, `docs/agentic_dev/shared/vision-records.md`

**Interfaces — Consumes:** M1 `InTransaction`, `deleteFillUnlocked`; M3's Unlocked functions and `replaceInPlace`; M4's `mrRunGroups`; C2's press core. **Produces:**

```ts
export interface MrPressDeps extends FillBookingDeps { inTransaction: InTransaction; defaultCostPpm: number }
export function confirmCheckedMr(runId: number, body: PressBody, deps: MrPressDeps): Promise<PressResult>
```

One day, pinned: `withRunLock(runId)` → `inTransaction(repos => …)` with `deps.repos` replaced by `repos` throughout; `requireOpenRun` (a close since the press began: every ticked key `run-closed`); `mrRunGroups(run, …, [day])`; `checkTicks`. Each line's ticks decide its step: L and R on `update`/`differs` → replace (step 2); C and R → apply (step 2); R alone on a correction line → delete and dismiss (step 1); R alone → delete (step 1); L alone → booking (step 3); C without R, or a bucket pick with a replace's or apply's left key → that line refused `invalid-body` (plan call P2). Steps in D-MR2's order: (1) deletes, highest fill id first, `deleteFillUnlocked` (+ `dismissCorrectionUnlocked`); (2) in-place edits by fill id, `applyCorrectionUnlocked` / `replaceInPlace`; (3) bookings, buys before sells then row id, `confirmPendingUnlocked` with `{ bucketIdx, bucketIntent, filledOn: <group day> }` and `keepImage` from `keep`; (4) clears: each `same` row `pendingRepo.decide(id, 'confirmed', undefined, record)` with a `confirmed` decision of its own values, nothing written onto the fill. A `DomainError` from a step → `DayRefused` naming that step's line, the others `pending-day-held`. Outcomes (cancelled, attribution, orphaned) are collected and sent with `notifyBookingOutcome` after the transaction commits and the lock is released; then `dropImageIfDone` per decided capture. Counts: `booked`, `deleted`, `applied` (corrections and replaces), `cleared`. Route: `readPressBody(raw, 'mr')` (422), an MR run (404 otherwise), open (409 `run-closed`), `pressDays(..., { stopAfterFailure: false })`, `PressAborted` → 500.

- [ ] **Step 1: Write the failing tests.**
  `apps/server/test/mr-confirm-checked.test.ts` (fakes with `inTransaction`): `the step order: deletes highest id first, in-place edits, bookings buys before sells, clears` (a recording repo); `a correction applied rebooks the fill and writes confirmed for each citing read`; `a correction on a fill that is not the newest of its bucket is applied` (call 6); `a correction's right alone deletes the fill and dismisses the correction with rejected decisions in the same transaction`; `a replace in place keeps the fill's id and bucket, with 12.3456 kept exact` (call 7); `not-last refuses a delete only: a tick on an older booked-only fill makes the day stale, while a replace or a correction on that fill still works`; `choose-bucket and bucket-changed are named on their line, the day's other keys held`; `a bucket pick sent with a replace's left key is refused invalid-body on that line` (KL3, P2); `same cleared: confirmed with its decision, the fill unchanged` (calls 3, 9); `notices go out after the commit` (D-MR6: none for a refused day); `a keep tick raises the keep flag, and a screenshot whose rows are all decided loses its image after the day` (D23, D24); `a refused third step rolls back the first two`; `an undated row ticked is booked on the group's day and its decision records that day` (call 4); `a sell on a later day whose bucket only an earlier buy of the same press creates is refused choose-bucket; a second press books it` (KL1); `an earlier day's booking that changes a later day's bucket choices does not make the later day stale` (call 8); `a stale version writes nothing`; `a row edited between the read and the press makes the day stale` (Review Focus 2); `a same-day buy and sell: the buy books first and the sell finds its bucket` (Review Focus 4).
  `apps/server/test/http-mr-confirm-checked.test.ts`: `404 for an unknown run, a VR run or a malformed id`; `422 invalid-body, including a settle or an A key in an MR body`; `409 run-closed`; `200 with days and ask null`; `500 after a day was written`.
  `apps/server/test/db-mr-confirm-checked.test.ts` (add): `a day refused at its booking step leaves its deletes and replaces unwritten`.
- [ ] **Step 2: Run them to see them fail** — `bun test apps/server/test/mr-confirm-checked.test.ts apps/server/test/http-mr-confirm-checked.test.ts`; `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-mr-confirm-checked.test.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the three, `bun test apps/server/test`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: MR Confirm checked writes each day in one transaction`.

---

### Task M6: The MR web (D-MR3–D-MR5, D30, D31, decisions 8 and 13)

Implementer: `anthropic/claude-fable-5-2`. After M4; may run beside M5 (fetch stubs).

**Files:**
- Create: `apps/web/src/components/forms/mrReviewAdapter.tsx`, `apps/web/src/components/forms/MrReview.test.tsx`
- Modify: `apps/web/src/pages/Pending.tsx` (the view of every MR run, a run head each), `apps/web/src/pages/RunDetail.tsx` (the Pending tab: the view with `?runId=`), `apps/web/src/components/forms/PendingReviewDialog.tsx` (the Edit dialog: the screenshot beside Side, Shares, Price, Fee, Date and Save, which `PUT`s `/api/pending/:id`), `apps/web/src/api.ts` (+ `pendingView(runId?)`, `confirmChecked(runId, body)`, `updatePending(id, input)`), `apps/web/src/api.pending.types.ts`, `apps/web/src/api.pending.test.ts`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`, `apps/web/src/pages/RunDetailCorrections.test.tsx` and other page tests that drew the table
- Delete: `apps/web/src/components/forms/PendingTable.tsx`, `PendingTableHead.tsx`, `PendingRow.tsx`, `CorrectionList.tsx`, `DefaultFeePrompt.tsx` and their tests (`PendingTable*.test.tsx`, `PendingRow*.test.tsx`, `CorrectionList.test.tsx`, `DefaultFeePrompt.test.tsx`, `PendingDefaultFee.test.tsx`), plus `apps/web/src/pendingvalues.ts`, `apps/web/src/pendingchoice.ts`, `apps/web/src/components/forms/pendingDecision.ts`, `apps/web/src/components/forms/pendingHints.ts` and their tests when nothing else imports them (check with `rg`)
- Docs: `docs/agentic_dev/strategies/mr/web-pending.md` (the view replaces the table and the Corrections list), `docs/agentic_dev/strategies/mr/README.md`

**Interfaces — Produces:** `mrReviewAdapter(opts: { onEdit(row): void; onReject(row): void; onDismiss(correctionId: number): void; picks; setPick }): ReviewAdapter` (`testIdPrefix: 'mrReview'`; `leftCells` draws `BucketSelect`, live for a booking, fixed to "Bucket N, as booked" when both boxes of an `update`/`differs` line or a correction are ticked; `blocks` answers "Choose a bucket" while a ticked sell with `needs-bucket` has no pick; the run's ticker on the MR Pending page).

- [ ] **Step 1: Write the failing tests.** `MrReview.test.tsx`: `each left row has its bucket picker; a click on it does not toggle the box`; `a ticked sell that needs a bucket keeps Confirm checked disabled and says Choose a bucket until one is picked or the row is unticked` (D-MR3); `a replace fixes the picker to "Bucket N, as booked"` (KL3); `the picker offers only the buckets of the read` (KL1); `a correction line's boxes are linked and Dismiss posts /api/corrections/:id/dismiss`; `there is no Corrections list on the Pending page or the run's Pending tab`; `Edit opens the dialog with the screenshot beside the fields; Save PUTs /api/pending/:id and the view is read again`; `there are no inline value fields and no "Use the auto fee?" prompt; an empty fee saves null`; `the Pending page shows a run head per MR run; the run page's tab asks for its runId`; `a closed run's 409 does not stop the next run's press` (Review Focus 5); `Reject keeps the keep question`. `apps/web/src/api.pending.test.ts`: `pendingView GETs /api/pending/view and /api/pending/view?runId=3`; `confirmChecked POSTs /api/runs/3/pending/confirm-checked`; `updatePending PUTs /api/pending/9`.
- [ ] **Step 2: Run them to see them fail** — `bun test apps/web/src/components/forms/MrReview.test.tsx apps/web/src/api.pending.test.ts`.
- [ ] **Step 3: Implement**, delete the replaced pieces.
- [ ] **Step 4: Run** `bun test apps/web/src/components/forms apps/web/src/pages apps/web/src/api.pending.test.ts apps/web/src/catalog.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: MR Pending page and run tab on the two-sided view; Corrections list absorbed`.

---

### Task M7: MR demo stories (D37 MR)

Implementer: `anthropic/claude-sonnet-5-5`, medium. After M5.

**Files:** create `scripts/demo-pending-mr.ts`; modify `scripts/demo-pending.ts` (runs MR's stories after IB's), `scripts/demo-pending-serve.ts` (sample answers for `DEMOM`), `docs/agentic_dev/testing/demo-pending.md`.

Stories, through the real routes (MR runs, fills, the capture pipeline):
- `DEMOM`: rows from two screenshots on `P(2)`; an open correction of a grown order (a screenshot-booked fill of 3 of 5 shares, read again with 5: an `update` line); a second correction on a fill that is not the newest of its bucket; an older fill of a two-fill bucket that no row shows (`booked only`, greyed `not-last`); a row 0.03 from a typed fill (`differs`, to be replaced in place) and a row next to a filled bucket (booked as a new fill with the picker); a typed fill equal to a waiting row (`same`); a sell that needs a bucket; a row whose price was not read (the fake reads `0`; greyed `missing` until edited — if the intake refuses a 0 price, use a row whose shares were not read).
- `DEMON`: a buy on `P(2)` into an empty bucket and a sell on `P(1)` that only that buy's bucket could take (Known limit 1: two presses).
- Checks through `GET /api/pending/view`: two run heads; `DEMOM`'s `P(2)` buy group has `update ≥ 2` (the corrections), `differs ≥ 1`, `same 1`, `booked-only ≥ 1` with one right box `not-last`, one right box `notAlone`; the sell has `needs-bucket`; the missing row is greyed.

- [ ] **Step 1:** Write the stories and checks.
- [ ] **Step 2: Run** `bun --no-env-file scripts/demo-pending.ts st_demo_pending` → VR, IB and MR checks pass; `bun test scripts/demo-pending-vision.test.ts scripts/demo-pending-serve.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 3: Commit** `feat: MR stories in the pending demo`.

---

## Wave 4 gate

- [ ] `bun test` · `bun run typecheck` · `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` · `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` — all PASS.
- [ ] Whole-wave review (Opus): every write of an MR press day goes through the transaction's repositories (no `deps.repos` captured from outside `fn`); prices reach `rebookFillUnlocked` as `formatUsd` text.
