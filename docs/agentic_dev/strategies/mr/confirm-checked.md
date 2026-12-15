# MR: The Confirm checked view
Scope: the mean-reversion pending view that "Confirm checked" shows: the groups of every MR run with a waiting screenshot row or an open correction, the lines a row, a correction and a booked fill make, and what is greyed or hand only. The press that writes the ticks is not here yet.
Read with: [capture.md](capture.md), [capture-confirm.md](capture-confirm.md), [edits.md](edits.md), [api.md](api.md), [the shared view](../../shared/pending-review.md).
Main code: `apps/server/src/domain/mr-pending-view.ts`, `apps/server/src/domain/mr-pending-view-items.ts`, `apps/server/src/domain/pending-picks.ts`

The shared rules (groups, pairing, kinds, the version) are in [the shared view](../../shared/pending-review.md); this file holds what MR feeds into them. The spec is `docs/superpowers/specs/2026-12-14-confirm-checked-design.md`.

## Runs and groups
`mrPendingView(deps, runId?)` answers `{ today, runs: [{ runId, name, ticker, status, groups }] }` for every MR run with a waiting row or an open correction, by run id; `runId` keeps one run (an unknown or quiet run gives `runs: []`). `mrRunGroups(run, deps, days?)` builds one run's groups, one per (day, side) with a waiting row or an open correction, oldest day first, buys before sells; `days` keeps only those days. The left side of a group is its waiting rows (`L<rowId>`) and its open corrections (`C<correctionId>`); the right side is every fill of the run on that day and side (`R<fillId>`). `version` is `groupVersion(group, 'mr')`, which leaves out every `pick` and the tags `needs-bucket`, `matches-order` and `merge-hint`. A run whose state cannot be read is built with no bucket choices.
- Code: `apps/server/src/domain/mr-pending-view.ts` (`mrPendingView`, `mrRunGroups`, `MrViewDeps`)
- Tests: `apps/server/test/mr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D1, D2, D3, D12, D18)

## A waiting row is a left side
A row's `orderKey` is `pendingEntryKey` over its read with the order type classified (the same string `fillEntryKey` gives a booked fill of that order), so a row and a fill of one order pair as the same order. `orderPrice` and `orderedShares` are the read's; `edited` is `isEditedRead` of the row against its read (a `PUT /api/pending/:id` changes the row, never the read). Tags: `matches-order` (a held bucket of its `pick` is marked `matchesOrder`), `merge-hint` (two or more waiting buys of the same capture), `needs-bucket`, `edited`, `undated`. `pick` is `{ needsBucket, held, mergeable, empty }` as `GET /api/pending` lists `heldBuckets`, `mergeableBuckets`, `emptyBuckets` and `needsBucket`; the bucket index in it and in a right fill's `bucket` is the 0-based index as stored (the web shows it plus one). A row with no read has no order key and is never undated.
- Code: `apps/server/src/domain/mr-pending-view-items.ts` (`rowItem`), `apps/server/src/domain/pending-picks.ts` (`pendingPicks`, `loadStateOrNull`), `apps/server/src/domain/pending-view.ts` (`MrPick`)
- Tests: `apps/server/test/mr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D4, D9)

## Greyed boxes
A left row is `disabled` with the first that holds of `run-closed` (a closed run), `missing` (no ticker, a side that is not buy or sell, shares 0 or less, a price 0 or less), `ticker-mismatch` (not the run's ticker), `after-today` (the group's day is after today). Every right fill of a closed run is `run-closed`. A fill that is not the newest of its bucket (the highest fill id of the run in that bucket) is greyed `not-last` on a `booked-only` line; on an `update`, `differs` or correction line it gets `notAlone: 'not-last'` instead, because the in-place edit such a line may stand for is not refused `not-last`. A fill already greyed (`same`, `run-closed`) keeps its reason.
- Code: `apps/server/src/domain/mr-pending-view-items.ts` (`rowItem`, `fillItem`, `newestOfBuckets`, `markNotLast`)
- Tests: `apps/server/test/mr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D5, D15)

## An undated row
A waiting row stores no `date_read` (no schema change), so a row is undated when its read has no date and its stored date is still the New York day of its `createdAt`; an edit to another date makes it dated. An undated row is hand only (`handOnly: 'undated'`) and sits in the group of the one day the dated rows of its screenshot carry (the tag `undated` has `placed: true`); with none or two such days, or with no screenshot, it stays on its stored day (`placed: false`; `shot` is 0 for a row with no screenshot). It is greyed `after-today` by the group's day.
- Code: `apps/server/src/domain/mr-pending-view-items.ts` (`isUndatedRow`), `apps/server/src/domain/mr-pending-view.ts` (`mrRunGroups`)
- Tests: `apps/server/test/mr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D6)

## An open correction is an update line
Each open correction is a left side `C<id>` on its fill's day and side (the booked day and side for a fill that is gone), with the shares, price and fee its apply books (the proposed shares, else the fill's; the proposed price; the proposed fee, else the fill's fee, else the booked one), no order key and `link: R<fillId>`, so it pairs with its own fill first (an `update`, or `same` when the fill already equals the proposal), never with another fill that happens to equal it. A stale correction (`isCorrectionStale`) is greyed `correction-stale`; a closed run's is `run-closed`. Its screenshot counts in the group's `shots`.
- Code: `apps/server/src/domain/mr-pending-view-items.ts` (`correctionItem`, `correctionPlace`)
- Tests: `apps/server/test/mr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D1, D15, D-MR5)

## GET /api/pending/view
The route answers `mrPendingView` through `jsonBig` (every price, mark price, note figure and the prices in `pick` are decimal strings); `?runId=` keeps one run, and a `runId` that is not a canonical positive id is 404 `not-found`.
- Code: `apps/server/src/http/routes/pending.ts` (`pendingRouter`)
- Tests: `apps/server/test/mr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D18)
