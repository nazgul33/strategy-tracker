# MR: The Confirm checked view
Scope: the mean-reversion pending view that "Confirm checked" shows: the groups of every MR run with a waiting screenshot row or an open correction, the lines a row, a correction and a booked fill make, and what is greyed or hand only, and the press that writes the ticks, one day at a time in one database transaction.
Read with: [capture.md](capture.md), [capture-confirm.md](capture-confirm.md), [edits.md](edits.md), [api.md](api.md), [the shared view](../../shared/pending-review.md).
Main code: `apps/server/src/domain/mr-pending-view.ts`, `apps/server/src/domain/mr-pending-view-items.ts`, `apps/server/src/domain/pending-picks.ts`, `apps/server/src/domain/mr-confirm-checked.ts`, `apps/server/src/domain/mr-confirm-checked-steps.ts`

The shared rules (groups, pairing, kinds, the version, the body, the stale check, the day loop and the naming of a refused line) are in [the shared view](../../shared/pending-review.md); this file holds what MR feeds into them and how its press writes a day. The spec is `docs/superpowers/specs/2026-12-14-confirm-checked-design.md`.

## Runs and groups
`mrPendingView(deps, runId?)` answers `{ today, runs: [{ runId, name, ticker, status, costPpm, held, groups }] }` for every MR run with a waiting row or an open correction, by run id; `runId` keeps one run (an unknown or quiet run gives `runs: []`). `mrRunGroups(run, deps, days?, read?)` builds one run's groups, one per (day, side) with a waiting row or an open correction, oldest day first, buys before sells; `days` keeps only those days. `read` (`MrPageRead`) is the page's one read of every waiting row and open correction, which `mrPendingView` hands each run; without it (the press's one-day rebuild) the function reads them itself. The left side of a group is its waiting rows (`L<rowId>`) and its open corrections (`C<correctionId>`); the right side is every fill of the run on that day and side (`R<fillId>`). `version` is `groupVersion(group, 'mr')`, which leaves out every `pick` and the tags `needs-bucket`, `matches-order` and `merge-hint`. `held` is `{ buckets, total, shares }` (the buckets that are not empty, of how many, and their shares; null when the state cannot be read), from the one `loadStateOrNull` the page hands `mrRunGroups` (`MrPageRead.state`). A run whose state cannot be read is built with no bucket choices.
- Code: `apps/server/src/domain/mr-pending-view.ts` (`mrPendingView`, `mrRunGroups`, `MrPageRead`, `MrViewDeps`)
- Tests: `apps/server/test/mr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D1, D2, D3, D12, D18)

## A waiting row is a left side
A row's `orderKey` is `pendingEntryKey` over its read with the order type classified (the same string `fillEntryKey` gives a booked fill of that order), so a row and a fill of one order pair as the same order. Two different known orders never pair (decision 15): a fill of another order stays `booked only` beside a `new` row, and only a fill with no order key (a typed or seed fill, or a row with no read) pairs `differs` with the nearest row. A fill of source `capture` on a `booked-only` or `differs` line is hand only `from-screenshot` (decision 16): "Booked only", "Differs" and "Match screenshots" never delete or replace it, a hand tick does; a typed or seed fill stays tickable. MR has no possible-duplicate marks. `orderPrice` and `orderedShares` are the read's; `edited` is `isEditedRead` of the row against its read (a `PUT /api/pending/:id` changes the row, never the read). Tags: `matches-order` (a held bucket of its `pick` is marked `matchesOrder`), `merge-hint` (two or more waiting buys of the same capture), `needs-bucket`, `edited`, `undated`. `pick` is `{ needsBucket, held, mergeable, empty }` as `GET /api/pending` lists `heldBuckets`, `mergeableBuckets`, `emptyBuckets` and `needsBucket`; the bucket index in it and in a right fill's `bucket` is the 0-based index as stored (the web shows it plus one). A row with no read has no order key and is never undated.
- Code: `apps/server/src/domain/mr-pending-view-items.ts` (`rowItem`), `apps/server/src/domain/pending-picks.ts` (`pendingPicks`, `loadStateOrNull`), `apps/server/src/domain/pending-view.ts` (`MrPick`)
- Tests: `apps/server/test/mr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D4, D9, decisions 15 and 16)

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
Each open correction is a left side `C<id>` on its fill's day and side (the booked day and side for a fill that is gone), with the shares, price and fee its apply books (the proposed shares, else the fill's; the proposed price; the proposed fee, else the fill's fee, else the booked one), no order key and `link: R<fillId>`, so it pairs with its own fill first (an `update`, or `same` when the fill already equals the proposal), never with another fill that happens to equal it. A stale correction (`isCorrectionStale`) is greyed `correction-stale`; a closed run's is `run-closed`; a second open correction on a fill the first took has no right side and is greyed `correction-unpaired` (dismiss it), because the press refuses a correction taken without its fill; one whose link would cross another link leaves its fill free, on a `booked-only` line of its own, and is only hand only `crossed` (no `correction-unpaired`: the fill is not taken), and the press refuses it taken alone too. Its screenshot counts in the group's `shots`.
- Code: `apps/server/src/domain/mr-pending-view-items.ts` (`correctionItem`, `correctionPlace`)
- Tests: `apps/server/test/mr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D1, D15, D-MR5)

## GET /api/pending/view
The route answers `mrPendingView` through `jsonBig` (every price, mark price, note figure and the prices in `pick` are decimal strings); `?runId=` keeps one run, and a `runId` that is not a canonical positive id is 404 `not-found`.
- Code: `apps/server/src/http/routes/pending.ts` (`pendingRouter`)
- Tests: `apps/server/test/mr-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D18)

## A day is one lock and one transaction
`confirmCheckedMr(runId, body, deps)` (`deps`: `MrPressDeps`, the booking deps with `inTransaction` and `defaultCostPpm`) hands `pressDays` the body (MR goes on after a stale or refused day). Each day is `withRunLock(runId)`, then `deps.inTransaction`, on whose repositories everything of the day runs (they replace `deps.repos`): `requireOpenRun` (a close since the press began refuses every ticked key `run-closed`, and the day `run-closed`), `mrRunGroups(run, deps, [day])`, `checkTicks` (stale when a version, a key or a `notAlone` box does not hold), the plan of the ticks, the four steps. A `DayStale` or `DayRefused` thrown anywhere rolls the whole day back, so a refused third step leaves the deletes and in-place edits of the first two unwritten ([the transaction](capture-confirm.md#a-day-on-one-database-transaction)). The notices, the image drops and the answer come after the commit and the lock ([after a day](#after-a-day)). No repository that retries on a deadlock may be used on the day's path.
- Code: `apps/server/src/domain/mr-confirm-checked.ts` (`confirmCheckedMr`, `MrPressDeps`), `apps/server/src/domain/pending-press.ts` (`pressDays`, `checkTicks`)
- Tests: `apps/server/test/mr-confirm-checked.test.ts`, `apps/server/test/mr-confirm-checked-days.test.ts`, `apps/server/test/db-mr-confirm-checked.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D22, D-MR1, D-MR2)

## What a tick does
The ticks of each line decide its step (`planDay`): L and R of an `update` or `differs` line replace the fill in place (a row) or apply the correction (C and R); R alone deletes the fill, and on a correction's line also dismisses the correction; L alone books (an `update` line's L alone books it twice); a `same` line's row is cleared with no tick. A correction taken without its own fill's box, or a bucket pick (`bucketIdx` or `bucketIntent`, not null) sent with a replace's or an apply's left key refuses that line `invalid-body` (both keys of a replace or an apply), the day's other ticked keys `pending-day-held`. A booking's pick is the tick's `bucketIdx` and `bucketIntent`; an undated row ticked is booked on its group's day, and its decision records that day. A `same` line of a correction is left as it is.
- Code: `apps/server/src/domain/mr-confirm-checked.ts` (`planDay`)
- Tests: `apps/server/test/mr-confirm-checked.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D19, D-MR2, D-MR5)

## The four steps
`runDaySteps` runs, in this order: (1) the deletes, highest fill id first, `deleteFillUnlocked` (`no-fill`, `not-last`, `split-answered` and the replay's codes), each followed by `dismissCorrectionUnlocked` on a correction's line (its `rejected` decisions are in the same transaction); (2) the in-place edits by fill id: `applyCorrectionUnlocked` (writes `confirmed` for each read citing the correction) or `replaceInPlace` (a replace keeps the fill's id, bucket and date, the price as `formatUsd` writes it: 12.3456 stays exact; `not-last` does not apply to either, so a correction or a replace on an older fill of its bucket works); (3) the bookings, buys before sells, then by row id, `confirmPendingUnlocked` with the tick's bucket pick, `filledOn` the group's day and `keepImage` from `keep`; (4) the clears: each `same` row flips `confirmed` (`pendingRepo.decide(id, 'confirmed', undefined, record)`), its `confirmed` decision carrying the row's own values (the row's fee, else the fill's), and nothing is written onto the fill ([the cleared flip](capture-confirm.md#a-cleared-same-row)). The deletes run before any booking can add a newer fill to their bucket, and a same-day buy books before a same-day sell, so the sell finds its bucket. The counts are `booked`, `deleted`, `applied` (corrections and replaces), `cleared`.
- Code: `apps/server/src/domain/mr-confirm-checked-steps.ts` (`runDaySteps`, `DayPlan`), `apps/server/src/domain/mr-replace.ts` (`replaceInPlace`), `apps/server/src/domain/corrections.ts` (`applyCorrectionUnlocked`, `dismissCorrectionUnlocked`), `apps/server/src/domain/recompute.ts` (`deleteFillUnlocked`)
- Tests: `apps/server/test/mr-confirm-checked.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D-MR2, D23)

## A refused or stale step
A step that throws names its own line (`lineStep`): a `DomainError` (`choose-bucket`, `bucket-changed`, `ticker-mismatch`, `not-last`, the split gate's codes, the replay's codes) or a booking code the core throws as a plain error (`no-empty-bucket`, `invalid-bucket`) refuses the day (`DayRefused`, the day's `error` that code) with the line's key, or both keys of a replace or an apply, carrying it and every other ticked key `pending-day-held` with `by` the first named one; the answer is 200, never an HTTP 409. A row or a correction that is no longer waiting (`pending-not-pending`, `correction-not-open`, or a flip that reports nothing changed) makes the day stale (`pending-view-changed`), never a 500. Any other error rolls the day back and ends the press (`PressAborted`). A later day's bucket choices are not in the version, so an earlier day of the same press that books or deletes does not make it stale; the write checks them.
- Code: `apps/server/src/domain/mr-confirm-checked-steps.ts` (`lineStep`), `apps/server/src/domain/pending-press.ts` (`heldBy`, `DayRefused`, `DayStale`, `PressAborted`)
- Tests: `apps/server/test/mr-confirm-checked.test.ts`, `apps/server/test/mr-confirm-checked-days.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D25, D26, D-MR2)

## After a day
Once the transaction has committed and the lock is released, every cancelled leg, sell attribution and orphaned leg the day's steps collected is sent with `notifyBookingOutcome` (through the main repositories, in step order; a refused or stale day sends none), then `dropImageIfDone` runs for each capture whose waiting rows the day booked, replaced or cleared, each in its own try and catch (a failure is logged and never refuses the written day). A screenshot whose rows are all decided loses its image unless a tick kept it (`keep` raises the flag in the decision's own write) or another row of it still waits; an applied or dismissed correction's screenshot is not dropped, as the single apply does not.
- Code: `apps/server/src/domain/mr-confirm-checked.ts` (`confirmCheckedMr`), `apps/server/src/domain/booking-notify.ts` (`notifyBookingOutcome`), `apps/server/src/domain/vision-records.ts` (`dropImageIfDone`, `imageRuleDeps`)
- Tests: `apps/server/test/mr-confirm-checked-days.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D23, D24, D-MR6)

## The press route
`POST /api/runs/:id/pending/confirm-checked`: the run is looked up first: an unknown run, an IB or VR run id and a malformed id are 404 `{ error: 'not found' }`, before the body is read; then `readPressBody(raw, 'mr')` (422 `invalid-body`, a settle, an `A` key, `accept` and a malformed pick included); a closed run is 409 `run-closed` before the first day. The answer is 200 `{ days, ask: null }` through `jsonBig`, a refused or stale day inside it. An error that is no refusal is 500 `internal` after the days before it were written (`PressAborted` carries its cause).
- Code: `apps/server/src/http/routes/pending.ts` (`pendingRouter`)
- Tests: `apps/server/test/http-mr-confirm-checked.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D18, D20, D21)

## Known limits
- A correction whose link would cross another link cannot be applied from the view: it is hand only `crossed` and the press refuses it without its fill's box; dismiss it and take the screenshot again: [the followups file](../../../superpowers/followups/2026-12-14-confirm-checked-followups.md).
- A sell on a later day whose bucket only a buy earlier in the same press creates cannot be offered that bucket by the page: the write refuses it `choose-bucket` when two buckets then fit, and a second press books it. A replace keeps the fill's bucket. Both and the rest: [the followups file](../../../superpowers/followups/2026-12-14-confirm-checked-followups.md).
