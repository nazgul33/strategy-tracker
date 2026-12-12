# VR: Waiting rows
Scope: the waiting rows of a VR run (the list and the marks it shows), editing a row, confirming it and rejecting it; the intake that writes them is in [capture.md](capture.md).
Read with: [capture.md](capture.md), [confirm-all.md](confirm-all.md), [books.md](books.md), [web.md](web.md), [api.md](api.md).
Main code: `apps/server/src/domain/vr/pending.ts`, `apps/server/src/domain/vr/pending-dups.ts`, `apps/server/src/db/repos-vr.ts`

## Waiting rows
`GET /api/vr/runs/:id/pending` lists the run's `pending` rows by trade date, then id, each with `captureId`, side, shares, price, `fee` (null: computed at confirm), `filledOn`, `dateRead`, `dateAfterToday` (the date is after today, New York, worked out at the read), `dupPrice` (the mark shown now, see below), `orderPrice`, `hasImage` (the screenshot is still stored) and `createdAt`. The run detail, the runs list and the dashboard carry `pendingCount`, the number of waiting rows.

The mark a row shows is worked out at each read: its stored `dup_price` when set, else the intake matcher run for that one row against the run's booked fills (not the waiting or rejected rows), so a fill typed after the screenshot arrived, or an edit that made the row equal to a booked fill, marks it. A row the matcher would drop shows its own price. Each `confirmed` row of the row's own capture leaves out one booked fill ([as Confirm all matches it](confirm-all.md#confirm-all-plan)), so the rows of one screenshot do not mark each other once one of them is booked. The stored mark is never rewritten.
- Code: `apps/server/src/domain/vr/pending.ts` (`listVrPending`), `apps/server/src/domain/vr/pending-dups.ts` (`vrShownMarks`, `loadShownMarks`), `apps/server/src/db/repos-vr.ts` (`countPending`)
- Tests: `apps/server/test/vr-pending.test.ts`, `apps/server/test/vr-pending-dups.test.ts`, `apps/server/test/http-vr-pending.test.ts`

## Editing a waiting row
`PUT /api/vr/runs/:id/pending/:pid` changes the side, shares, price, fee, date and order price of a row that still waits, under the run lock: the run is read again and a closed one is 409 `run-closed` first (a close that took the lock after the route read the run still refuses); the row must exist (404) and wait (409 `vr-not-pending`), then the body passes the format checks of a typed fill ([typing a fill](books.md#typing-a-fill): `invalid-side`, `invalid-shares`, `invalid-price`, `invalid-fee`, `invalid-date`). A fee that is absent, null or empty stays null. The write is guarded by the status (a row decided meanwhile is 409 `vr-not-pending`). `orderPrice` is read by `parseOrderPriceField`: absent keeps the stored order price, null, empty and 0 clear it, a positive USD string or number sets it, anything else is 422 `invalid-order-price`. An edit checks neither the date against today nor the shares, never changes `dup_price`, and sets `date_read` true (the body always carries a date, and a date the owner typed is a date read, so Confirm all takes a row that was undated).
- Code: `apps/server/src/domain/vr/pending.ts` (`editVrPending`, `loadPending`), `apps/server/src/domain/vr/order-price-field.ts` (`parseOrderPriceField`), `apps/server/src/db/repos-vr.ts` (`vrPendingRepo`)
- Tests: `apps/server/test/vr-pending-edit.test.ts`

## Confirming a row
`confirmVrPending` books a waiting row as a fill under exactly the rules of a typed fill, under the run lock: the run is read again and a closed one is 409 `run-closed` first; the row must exist (404) and wait (409 `vr-not-pending`); a body `seen: { marked }` that differs from whether the row is marked now (the shown mark above) is 409 `vr-pending-changed` and nothing is written; its values pass the format checks of a typed fill (a price of 0 read is `invalid-price`, a fee beyond the INT range `invalid-fee`, and a null fee becomes the automatic fee of the run's trade cost); then `fill-date-in-future`, the split gate (409 `split-held` on a held run for a row dated on or after the split's day, 409 `split-answered` after an answer for a row dated before it: the row stays waiting), `vr-negative-shares` and `vr-too-large`. One transaction flips the row to `confirmed` (only while it is still `pending`, else 409 `vr-not-pending` and nothing written) and inserts the fill with source `capture`, the row's order price and its identity (`orderType`, `orderedShares`, `orderTime`). A refused row stays waiting with its screenshot. The `seen` guard is the only duplicate check of a single confirm; a row that updates a booked fill replaces it ([the updating row](confirm-all.md#a-single-confirm-of-an-updating-row)); a body without `seen` (or with a non-boolean `marked`) is not checked.
- Code: `apps/server/src/domain/vr/pending.ts` (`confirmVrPending`), `apps/server/src/domain/vr/closed.ts` (`requireOpenVrRun`, `requireOpenVrRunNow`), `apps/server/src/domain/vr/booking.ts` (`parseVrFillBody`, `checkNewVrFill`), `apps/server/src/db/repos-vr.ts` (`vrPendingRepo`)
- Tests: `apps/server/test/vr-pending.test.ts`, `apps/server/test/db-vr-pending.test.ts`
- Spec: `docs/superpowers/specs/2026-11-26-vr-capture-design.md` (Pending fills on the VR run page)

## Rejecting a row
`rejectVrPending` flips a waiting row to `rejected` under the run lock (404 for no row, 409 `vr-not-pending` for a decided one; a closed run may still reject). A rejected row is kept: it keeps dropping, and, where both order prices are known (or by mark D), marking, the fills of later screenshots that equal it, so that on a shared brokerage account the other strategy's fills, rejected once, do not come back.
- Code: `apps/server/src/domain/vr/pending.ts` (`rejectVrPending`)
- Tests: `apps/server/test/vr-pending.test.ts`

## Confirm all
Confirm all, its plan and its refusals: [Confirm all](confirm-all.md#confirm-all).
