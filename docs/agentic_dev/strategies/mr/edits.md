# MR: Edits, deletes and recalculation
Scope: the changes to a mean-reversion run's fill history after booking: editing and deleting a fill, recalculating the run from its fills, applying or dismissing a correction proposed from a screenshot, and why no order is reopened.
Read with: [Booking](booking.md), [Engine](engine.md), [Screenshot fills](capture.md), [States](states.md), [Web pages](web.md), [Routes](api.md).
Main code: `apps/server/src/domain/recompute.ts`, `apps/server/src/domain/corrections.ts`, `apps/server/src/domain/correction-types.ts`, `apps/server/src/http/routes/fills.ts`, `apps/server/src/http/routes/corrections.ts`.

Every change here rebuilds the state from the fill history ([The state follows the fill history](booking.md#the-state-follows-the-fill-history)) under the run lock, writes nothing when the replay refuses, and retires the legs of a bucket it empties ([Retiring the legs of an emptied bucket](booking.md#retiring-the-legs-of-an-emptied-bucket)); its notices go out once the lock is released.

## Editing a fill
`PUT /api/runs/:id/fills/:fillId` takes `qty`, `priceCents`, `feeCents` (a whole number of at least 0, or `null` to recompute from the cost) and an optional ISO `filledOn`; any other body answers 400 `invalid-body`, then an unknown run 404 `no-run`, a malformed fill id 422 `no-fill`. `rebookFill`, under the run lock: an unknown fill `no-fill`; a date changed to one after today `fill-date-in-future` ([Fills dated after today](booking.md#fills-dated-after-today)); a price that does not parse or is not above 0, shares that are not a positive integer or a fee that is not a whole number of at least 0: `invalid-fill`. Side and bucket never change; buys and sells alike can be edited. The patched history is replayed (a refusal answers 422 with its code, nothing written), the orders a retirement needs are read, then the state is saved, the fill updated, one `adjust` row booked when the cash moved (`fill-edit`, or the caller's reason) and the legs retired when the edit emptied the fill's bucket and the bucket's newest fill is a sell (a sell edited up to the shares left, a buy edited down to what was sold); the leg that flips is `matchForcedLeg`'s pick. An edit that leaves the bucket held changes no order. The answer is `{ ok: true, deltaCents }` (rebuilt minus stored cash); there is no cash guard.
- Code: `apps/server/src/domain/recompute.ts` (`rebookFill`, `rebookFillUnlocked`), `apps/server/src/http/routes/fills.ts` (`fillsRouter`)
- Tests: `apps/server/test/rebooking.test.ts`, `apps/server/test/http-fill-edit.test.ts`, `apps/server/test/http-fill-edit-legs.test.ts`, `apps/server/test/rebooking-legs.test.ts`
- Spec: `docs/superpowers/specs/2026-11-13-fill-edit-delete-design.md`, `docs/superpowers/specs/2026-11-15-trade-date-edit-and-capture-design.md`, `docs/superpowers/specs/2026-11-15-fill-corrections-design.md` (Sell edits)

## Deleting a fill
`DELETE /api/runs/:id/fills/:fillId` (a malformed fill id 422 `no-fill`, then an unknown run 404 `no-run`) calls `deleteFill` under the run lock: an unknown fill `no-fill`; a fill that is not the highest id of its own bucket `not-last` (a later fill of the bucket depends on it, so the newest fill of every bucket can be deleted and no other). The rest of the history is replayed (a refusal answers 422 and writes nothing), the orders are read when the fill is a buy whose removal empties its bucket, then the state is saved, the fill deleted, one `adjust` row (`fill-delete`) booked when the cash moved, and the legs retired (cause: buy removed). The answer is `{ ok: true, deletedFillId, deltaCents }`.
- Code: `apps/server/src/domain/recompute.ts` (`deleteFill`), `apps/server/src/http/routes/fills.ts` (`fillsRouter`)
- Tests: `apps/server/test/rebooking-delete.test.ts`, `apps/server/test/rebooking-delete-legs.test.ts`, `apps/server/test/http-fill-delete-legs.test.ts`
- Spec: `docs/superpowers/specs/2026-11-14-bucket-last-fill-delete-design.md`

## Orders are never reopened
No write reopens an order. When an edit or a delete makes a bucket held again (a sell edited down, a sell deleted), its filled and cancelled legs stay so, and the bucket has no live legs until the next morning plans them. A fill does not store its order id.
- Code: `apps/server/src/domain/recompute.ts` (`rebookFill`, `deleteFill`)
- Tests: `apps/server/test/rebooking-legs.test.ts`
- Spec: `docs/superpowers/specs/2026-11-16-cut-loss-and-sim-drafts-design.md` (Sibling cancel)

## Recalculating a run
`POST /api/runs/:id/recalc` (404 `no-run`; a replay refusal 422 with its code) calls `recalcRunState` under the run lock: it replays the whole history, saves the result and books one `adjust` row (`recalc`) when the stored cash differs, and answers `{ ok: true, deltaCents, fillCount }`. It never touches fills, orders or pending rows. Only a seed makes the stored cash differ from the derived one (for older runs see [Removed or legacy](#removed-or-legacy)); a pool edit moves both together ([Changing the pool](engine.md#changing-the-pool)). So the first recalculation of a seeded run may book one large `adjust` (the one-time re-anchoring to "pool minus history"); a straight run answers 0 and books nothing.
- Code: `apps/server/src/domain/recompute.ts` (`recalcRunState`), `apps/server/src/http/routes/fills.ts` (`fillsRouter`)
- Tests: `apps/server/test/recalc.test.ts`
- Spec: `docs/superpowers/specs/2026-11-14-partial-sell-history-design.md` (Recalc and drift), `docs/superpowers/specs/2026-11-14-recalc-followups-design.md`

## Applying or dismissing a correction
A correction is a price and fee proposed for a booked fill from a screenshot ([Corrections proposed from a screenshot](capture.md#corrections-proposed-from-a-screenshot)). `GET /api/corrections` lists the `open` ones with `stale`: the fill is gone, or its side, ticker, shares, date, price or fee differs from the snapshot taken with the proposal. `POST /api/corrections/:id/apply` (`applyCorrection`): an unknown id 404 `correction-not-found`; under the run lock the row is read again; not `open` 409 `correction-not-open`; fill gone or stale 409 `correction-stale`; else the fill is edited as above (`rebookFillUnlocked`) with the proposed price, the proposed fee or else the booked one, its own shares and date, reason `capture-correction` with the correction id (a replay refusal: 422), and the correction becomes `applied`; the answer is `{ ok: true, deltaCents }`. It patches the target fill only, never booking a new one, and since it changes no share count it cannot empty a bucket. `POST /api/corrections/:id/dismiss` (`dismissCorrection`, under the run lock) makes an `open` correction `dismissed` and changes nothing else (404 `correction-not-found`, 409 `correction-not-open`). A stale correction can be dismissed, not applied.
- Code: `apps/server/src/domain/corrections.ts` (`applyCorrection`, `dismissCorrection`, `listOpenCorrections`), `apps/server/src/domain/correction-types.ts` (`isCorrectionStale`), `apps/server/src/http/routes/corrections.ts` (`correctionsRouter`)
- Tests: `apps/server/test/corrections.test.ts`, `apps/server/test/http-corrections.test.ts`, `apps/server/test/fake-corrections.test.ts`
- Spec: `docs/superpowers/specs/2026-11-15-fill-corrections-design.md` (Apply / Dismiss)

## Removed or legacy
- `deleteLastFill`, `fillRepo.deleteLast` and `fillRepo.lastId`: replaced by `deleteFill` and its per-bucket rule.
- `immutable-field`: no server path throws it any more (sells are editable); the web catalog still has `fillErr.immutable-field`.
- A run whose pool was edited before a pool edit moved the stored cash still carries the difference of those edits (the pool moved, the cash did not) until its first recalculation books it as one `adjust`, once.

## Known limits
- A rebuild (edit, delete, recalculation) books every held bucket as `held` and recomputes its age from its buy date, so a `force_sell` bucket reads `held` until the next morning's `advanceDay`; see `docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md` ("Doc and code disagree").
- An age is computed by `ageBuckets` against today, which already counts today as a trading day, and the morning's `advanceDay` adds 1 more. So a rebuild, or a new buy booked into an empty bucket, on a trading day before the 07:30 New York plan ages the bucket one day too many, and it can turn `force_sell` a day early; after the plan, or on a day the market is closed, the age is right. See `docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md` ("Doc and code disagree").
