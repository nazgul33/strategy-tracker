# Value Rebalancing (VR): Confirm checked
Scope: the VR side of the shared pending review: the view of a run's waiting rows against its booked fills, group by group (the press is added by a later change).
Read with: [the shared view and press](../../shared/pending-review.md), [capture-rows.md](capture-rows.md), [confirm-all.md](confirm-all.md), [api.md](api.md).
Main code: `apps/server/src/domain/vr/pending-view.ts`, `apps/server/src/http/routes/vr-pending.ts`

## The groups are the run's waiting rows by day and side
`vrViewGroups(run, deps, days?)` reads the run's waiting rows (`pendingViews`: marks, `edited`, the update link, the image flags), its fills and its latest cycle, and builds one group per (day, side) with a waiting row, oldest day first, buys before sells; `days` keeps only those days (the press rebuilds one day). `vrPendingView` answers `{ today, groups }`. A row with a date read is in the group of its `filledOn`. A row with no date read is in the group of the one day its screenshot's dated rows carry (`undatedDayOf` over every waiting row of the run), else of its stored `filledOn`. A group has `beforeCycle` when its day is before the latest cycle's `startDate` (no scope rule beyond the ticks: such a day is shown and can be pressed); `shots` lists the group's screenshots by capture id (`shotOrdinals`) with their row counts; `version` is `groupVersion(group, 'vr')`.
- Code: `apps/server/src/domain/vr/pending-view.ts` (`vrViewGroups`, `vrPendingView`, `VrViewDeps`)
- Tests: `apps/server/test/vr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D1, D2, D6, D-VR3)

## The left side is a waiting row, the right side a booked fill
The left side of a line is a waiting row, key `L<id>`, source `screenshot`, with the tags `mark` (what `dupOf` cites), `edited` and `undated` (`{ day, shot }`: the group's day and the row's own screenshot ordinal). An undated row is `handOnly: 'undated'` and has no order key. The right side holds every fill of the run on the group's day and side, key `R<id>`, source `typed` for a manual fill and `screenshot` for a captured one. `disabled`: `run-closed` on every left row and right fill of a closed run, else `after-today` on a row whose stored `filledOn` is after today. Both sides' `orderKey` is the order identity (`entryIdentity` of `vrEntryOf`: side, day, order type, ordered shares, order price, order time); the left `link` is `R<fillId>` of the fill the row updates (`loadUpdatedFills`, [the updating row](confirm-all.md#a-single-confirm-of-an-updating-row)). `linesOf` pairs them and sets the shared greying and `marked` hand-only rule ([shared](../../shared/pending-review.md#linesof-pairs-a-views-items-and-sets-the-shared-flags)); VR adds no rule of its own.
- Code: `apps/server/src/domain/vr/pending-view.ts` (`vrViewGroups`), `apps/server/src/domain/vr/capture-identity.ts` (`entryIdentity`, `vrEntryOf`), `apps/server/src/domain/vr/pending-updates.ts` (`loadUpdatedFills`)
- Tests: `apps/server/test/vr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D3, D4, D5, D9)

## The route answers the view
`GET /api/vr/runs/:id/pending/view` answers 200 `{ today, groups }` through `jsonBig` (prices and order prices arrive as decimal strings); 404 `not found` for an unknown or malformed id or a run of another strategy. It takes no lock.
- Code: `apps/server/src/http/routes/vr-pending.ts` (`vrPendingRouter`)
- Tests: `apps/server/test/vr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D18)
