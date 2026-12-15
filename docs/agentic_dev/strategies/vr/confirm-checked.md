# Value Rebalancing (VR): Confirm checked
Scope: the VR side of the shared pending review: the view of a run's waiting rows against its booked fills, group by group, and the press that writes each day's ticks, deletes and clears whole.
Read with: [the shared view and press](../../shared/pending-review.md), [capture-rows.md](capture-rows.md), [confirm-all.md](confirm-all.md), [api.md](api.md).
Main code: `apps/server/src/domain/vr/pending-view.ts`, `apps/server/src/domain/vr/confirm-checked.ts`, `apps/server/src/db/repos-vr-pending.ts`, `apps/server/src/http/routes/vr-pending.ts`

## The groups are the run's waiting rows by day and side
`vrViewGroups(run, deps, days?)` reads the run's waiting rows (`pendingViews`: marks, `edited`, the update link, the image flags), its fills and its latest cycle, and builds one group per (day, side) with a waiting row, oldest day first, buys before sells; `days` keeps only those days (the press rebuilds one day). `vrPendingView` answers `{ today, groups }`. A row with a date read is in the group of its `filledOn`. A row with no date read is in the group of the one day its screenshot's dated rows carry (`undatedDayOf` over every waiting row of the run), else of its stored `filledOn`. A group has `beforeCycle` when its day is before the latest cycle's `startDate` (no scope rule beyond the ticks: such a day is shown and can be pressed); `shots` lists the group's screenshots by capture id (`shotOrdinals`) with their row counts; `version` is `groupVersion(group, 'vr')`.
- Code: `apps/server/src/domain/vr/pending-view.ts` (`vrViewGroups`, `vrPendingView`, `VrViewDeps`)
- Tests: `apps/server/test/vr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D1, D2, D6, D-VR3)

## The left side is a waiting row, the right side a booked fill
The left side of a line is a waiting row, key `L<id>`, source `screenshot`, with the tags `mark` (what `dupOf` cites), `edited` and `undated` (`{ day, shot, placed }`: the group's day, the row's own screenshot ordinal, and whether the row was put on its screenshot's one dated day (`placed`) or stayed on its stored day; the web words the second case "no date read: tick it by hand"). An undated row is `handOnly: 'undated'` and has no order key. The right side holds every fill of the run on the group's day and side, key `R<id>`, source `typed` for a manual fill and `screenshot` for a captured one. `disabled`: `run-closed` on every left row and right fill of a closed run, else `after-today` on a row whose stored `filledOn` is after today. Both sides' `orderKey` is the order identity (`entryIdentity` of `vrEntryOf`: side, day, order type, ordered shares, order price, order time); the left `link` is `R<fillId>` of the fill the row updates (`loadUpdatedFills`, [the updating row](confirm-all.md#a-single-confirm-of-an-updating-row)). `linesOf` pairs them and sets the shared greying and `marked` hand-only rule ([shared](../../shared/pending-review.md#linesof-pairs-a-views-items-and-sets-the-shared-flags)); VR adds no rule of its own.
- Code: `apps/server/src/domain/vr/pending-view.ts` (`vrViewGroups`), `apps/server/src/domain/vr/capture-identity.ts` (`entryIdentity`, `vrEntryOf`), `apps/server/src/domain/vr/pending-updates.ts` (`loadUpdatedFills`)
- Tests: `apps/server/test/vr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D3, D4, D5, D9)

## The route answers the view
`GET /api/vr/runs/:id/pending/view` answers 200 `{ today, groups }` through `jsonBig` (prices and order prices arrive as decimal strings); 404 `not found` for an unknown or malformed id or a run of another strategy. It takes no lock.
- Code: `apps/server/src/http/routes/vr-pending.ts` (`vrPendingRouter`)
- Tests: `apps/server/test/vr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D18)

## The press is one day at a time, under the run's lock
`confirmCheckedVr(run, body, deps)` is `pressDays` ([the day loop](../../shared/pending-review.md)) with `stopAfterFailure: false`: a refused or stale day does not stop the next one. A day is one `withRunLock` hold and one transaction, in this order: the run is read again (`requireOpenVrRunNow`; a run closed since the press began refuses every ticked key `run-closed`); the day's groups are rebuilt (`vrViewGroups(fresh, deps, [day])`) and `checkTicks` finds the day stale or not; the bookings are the ticked left rows (buys before sells, then row id) and the deletes the ticked right fills (ascending id); each booking is `rowPatch` of the row with `filledOn` set to the group's day (an undated row books on its group's day and its `dateRead` stays false) and `fill-date-in-future` on the date; then the split gate once for the day (`vrFillSetSplits(fresh, [day], deps, { held: bookings.length > 0 })`: a delete-only day is refused `split-answered` only, as `deleteVrFill`), and the shares and size checks (`checkVrFillTotals`: `vr-negative-shares`, `vr-too-large`) on the run's fills less the deletes plus the bookings. A day with no booking and no delete skips both checks (a clear is no write of a fill).
- Code: `apps/server/src/domain/vr/confirm-checked.ts` (`confirmCheckedVr`), `apps/server/src/domain/vr/booking.ts` (`vrFillSetSplits`, `checkVrFillTotals`, `checkFillDate`), `apps/server/src/domain/vr/pending-support.ts` (`rowPatch`), `apps/server/src/domain/vr/closed.ts` (`requireOpenVrRunNow`)
- Tests: `apps/server/test/vr-confirm-checked.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D22, D-VR1)

## A refused day names its line
A row's own refusal (`rowPatch`: `invalid-price`, `invalid-fee`, and `fill-date-in-future`) names that row's key, the other ticked keys of the day are `pending-day-held` with `by`. A split gate refusal gives every ticked key the code (`split-held`, `split-answered`). A set-level refusal is named by `namedByPrefix` over the deletes and then the bookings in write order: the last operation of the shortest refused prefix carries `vr-negative-shares` or `vr-too-large`; with none, every key carries the day's code. Nothing of a refused or stale day is written; its ticks stay on the web.
- Code: `apps/server/src/domain/vr/confirm-checked.ts` (`confirmCheckedVr`), `apps/server/src/domain/pending-press.ts` (`namedByPrefix`, `DayRefused`)
- Tests: `apps/server/test/vr-confirm-checked.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D25, D26)

## A same line is cleared, and its typed fill takes the row's order identity
The `same` lines of every sent group are cleared: the row flips `confirmed` with a `confirmed` decision of its own values (its fee, else the booked fill's) and no new fill, and its fill is left as it is, except that a booked fill with no order identity (`entryIdentity` of `vrEntryOf('booked')` is null: a typed fill) gets the row's order price, order type, ordered shares and order time, as the row has them, when the row has an order identity itself (`entryIdentity` of the waiting row on the group's day is not null). The order price is the row's raw one: a null (a market order) replaces the fill's own order price, because `entryIdentity` reads a null price as `none`, not as unknown, so the fill then has the row's identity and a later screenshot of the order matches it. Its shares, price and fee are unchanged. Reason: VR's intake never drops a fill showing an order price against a typed fill with none, so without the copy every later screenshot of that day would bring the row back marked. A booked row writes `vrRecordOf(read, row, 'confirmed', patch, keep)` with `keep` raised for a key in the group's `keep`. Leaving a cleared row's fill out of its capture's other rows' marks needs no code: `withoutConfirmed` takes a confirmed row's fill out, cleared or booked.
- Code: `apps/server/src/domain/vr/confirm-checked.ts` (`confirmCheckedVr`), `apps/server/src/domain/vr/capture-identity.ts` (`entryIdentity`, `vrEntryOf`), `apps/server/src/domain/vr/pending-review.ts` (`vrRecordOf`), `apps/server/src/domain/vr/pending-dups.ts` (`withoutConfirmed`)
- Tests: `apps/server/test/vr-confirm-checked.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D23, D-VR4, call 9)

## The day's write is one transaction
`vrPendingRepo.writeDay(VrDayWrite)` in one transaction: flips the `confirm` rows and the `clear` rows (a guarded `UPDATE ... WHERE status = 'pending'`), deletes the `deleteFillIds` (this run's fills), inserts the `confirm` fills in order (buys first, so a same-day buy and sell both book), writes the `stamp` identities, then every record (`writeRecord`). A row no longer waiting or a fill gone is `VrPendingChangedError`: nothing is written and the day is `stale`. The ids of the new fills come back in `confirm` order. After the lock, `dropVrImageIfDone` runs for each capture whose rows the day decided; a failure there is logged per capture (one failing drop does not skip the others) and never refuses a written day (a `DomainError` after the commit would report a written day as refused).
- Code: `apps/server/src/db/repos-vr-pending.ts` (`getVrPendingRepos`, `writeDay`), `apps/server/src/domain/vr/repo-types.ts` (`VrDayWrite`, `VrPendingChangedError`), `apps/server/src/domain/vr/pending-support.ts` (`dropVrImageIfDone`)
- Tests: `apps/server/test/db-vr-confirm-checked.test.ts`, `apps/server/test/vr-confirm-checked.test.ts`, `apps/server/test/vr-fakes-write-day.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D24, D-VR2)

## The press route
`POST /api/vr/runs/:id/pending/confirm-checked` reads the body (`readPressBody(raw, 'vr')`: 422 `invalid-body`), 404 for an unknown run or one of another strategy, 409 `run-closed` before the first day, and answers 200 `{ days, ask: null }` through `jsonBig`. An error that is no refusal raises `PressAborted`; the route rethrows its cause (500) after the days before it were written.
- Code: `apps/server/src/http/routes/vr-pending.ts` (`vrPendingRouter`)
- Tests: `apps/server/test/http-vr-confirm-checked.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D18, D20, D21)
