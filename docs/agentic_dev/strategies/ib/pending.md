# IB: Waiting screenshot rows and confirm
Scope: the routes of an IB run's waiting screenshot rows (view, edit, press, reject), what a booked row stores and the counts of waiting rows; the press that books a day of rows is in [confirm-checked.md](confirm-checked.md).
Read with: [confirm-checked.md](confirm-checked.md), [capture.md](capture.md), [vision-review.md](vision-review.md), [web-entries.md](web-entries.md), [States](states-more.md#waiting-screenshot-row).
Main code: `apps/server/src/http/routes/ib-pending.ts`, `apps/server/src/domain/ib/pending.ts`, `apps/server/src/domain/ib/pending-list.ts`, `apps/server/src/domain/ib/booking.ts`, `apps/server/src/db/repos-ib-pending.ts`, `apps/web/src/components/ib/IbPendingReview.tsx`

How rows arrive, their labels and their marks: [capture.md](capture.md). What a decision records and whether the screenshot is kept: [vision-review.md](vision-review.md).

## The routes under `/api/ib/runs/:id/pending`
| Route | Answer |
| --- | --- |
| `GET /api/ib/runs/:id/pending/view` | 200 `{ today, groups }`, the view the Pending tab presses, one group per day with waiting rows or an assumed day; takes no lock ([the view](confirm-checked.md#a-group-is-one-day-both-sides)) |
| `PUT /:pid` | 204, the row edited ([edit](#editing-a-waiting-row)) |
| `POST /confirm-checked` | 200 `{ days, ask, resent, delivered }`, the press ([the route](confirm-checked.md#the-route-and-the-resend)) |
| `POST /:pid/reject` | 204 |

Every route answers 404 `{ error: 'not found' }` for an unknown run, a run of another strategy or a malformed id, and a row of another run or an unknown row id is 404 too. A row that is not waiting any more is 409 `ib-not-pending`, the 409 of these routes (`ibFail` in `apps/server/src/http/routes/ib-entries.ts`). On the edit and reject routes any other refusal is 422 with the code of a typed fill. The press answers 200 whatever a day's fate: each day's refusal, stale mark or ask is inside the answer ([the route](confirm-checked.md#the-route-and-the-resend)); a row that cannot be booked is greyed in the view, and ticking one makes the day stale. Prices in the answers are bigint figures as strings (`jsonBig`). The screenshot is deleted once its last waiting row is decided, unless it is kept (`dropIbImageIfDone`, see [vision-review.md](vision-review.md#the-screenshot-goes-with-its-last-decision-unless-kept)).
- Code: `apps/server/src/http/routes/ib-pending.ts` (`ibPendingRouter`), `apps/server/src/http/routes/ib-entries.ts` (`ibRouteHelpers`, `ibFail`, `CONFLICTS`), `apps/server/src/http/routes/ib.ts` (`ibPendingRouter`)
- Tests: `apps/server/test/http-ib-pending.test.ts`, `apps/server/test/http-ib-confirm-checked.test.ts`

## The waiting rows the view and the press read
`listIbPendingPlaced` reads every waiting row of the run by day, then id (labelled and marked together, see [capture.md](capture.md)). The view uses them for its left sides: `leftItem` puts each fact on the side or in a tag ([the view](confirm-checked.md#a-group-is-one-day-both-sides)). The press uses them for its bookings (`judged`, `market`). For each row:
- `label` is the tag `ib-label`, with `planShares` when it `differs`, and `edited` is the tag `edited` (see [vision-review.md](vision-review.md#an-edited-row); the values read are not returned);
- `orderKind` is the tag `saved-kind` `{ kind }`, present only when there is one. The edit dialog's "Which order" starts at it;
- `bookKind` is the tag `books-as`: what a booking of the row stores: the saved kind, else the matched order's, else none (null);
- `grownFrom` is the tag `grown`. A row with a stored or shown mark and with a known order price, where the booked fills of the same day, side and order price add up to fewer shares than the row (and to more than none), gets that sum (`grownHints`): a re-read of a partly booked order. The web row says `ib.pendingRows.grown` ("{booked} shares of this order are already booked; taking this row books {n} more. Edit the booked fill to {n} and reject this row instead."), unless its line of the pending review is the `update` that pairs it with that booked fill. Only a hint: the matcher, the mark and the label are unchanged, and a press still books the row's full shares on top of the booked ones. Nothing is stored;
- `cycleClosed` is `disabled` `cycle-closed`: its date is on or after the first cycle's start and before the latest cycle's start, or the latest cycle has ended (worked out with the parts loaded for the order day, `latestEnded` with the cycle's newest settle record): it cannot be booked. The view's route opens the next cycle first, under the run lock, and then reads with the parts that open returned (`openedParts`; `ibPendingView`'s `parts`: one load), so a row dated the end morning M is in the new cycle and is open. `inEndedCycleOf` stays pure: where the replay finds the latest cycle ended on M with a next cycle to open (`nextCycleAt`: not waiting, funded) and no cycle opened yet, a row dated before M is closed and one dated on or after M is not; any other ended latest cycle (a record that locks it, an end the order day has not reached, no funds for the next) closes every row. A run with no cycle reads true for every row. A row dated before the run began is in no cycle, and the press refuses it `ib-before-start`;
- `order` is the tag `ib-order` `{ side, type, kind, price, shares, outcome, fillPrice }`, present only when there is one. It feeds the edit dialog's first "Which order" option and the row's order notes. It is the order the row matches: side, type, kind, price, shares, the assumed `outcome` and `fillPrice` (both null for a `not-checked` row that names an order); there is none for `not-expected`, `no-orders` and a `not-checked` row that names none;
- `dupPrice` is the tag `mark`, with no kind, day or shares. `dateRead: false` is the tag `undated`. `dateAfterToday` is `disabled` `after-today`. `orderPrice`, `fee`, `hasImage` and `imageKept` are the side's own fields.

The tags are part of the group's version (`groupVersion`). A stored close or candle that changes a row's matched order or its outcome makes a press from the page read before it stale, as a changed label does. A press made from a page loaded before the tags were deployed is refused once as stale; the owner reads the view again.

`imageKept`: the row's capture has an image whose `keep` flag is raised, read with the images by `captureImageRepo.keptIds` in `listIbPendingPlaced`. A decision on such a row records as before, and the screenshot stays kept whatever `keepImage` says.
- Code: `apps/server/src/domain/ib/pending-list.ts` (`listIbPendingPlaced`, `inEndedCycleOf`, `IbPendingView`), `apps/server/src/domain/ib/pending-view.ts` (`leftItem`), `apps/server/src/domain/pending-view.ts` (`ViewTag`, `groupVersion`), `apps/server/src/domain/ib/pending-grown.ts` (`grownHints`), `apps/server/src/http/routes/ib-pending.ts` (`ibPendingRouter`), `apps/server/src/domain/ib/read-open.ts` (`openedParts`), `apps/server/src/db/repos-vision.ts` (`keptIds`)
- Tests: `apps/server/test/ib-pending-grown.test.ts`, `apps/server/test/ib-pending-view-tags.test.ts`
- Tests: `apps/server/test/ib-pending.test.ts`, `apps/server/test/ib-assumption-once.test.ts`, `apps/server/test/ib-pending-list-open.test.ts`, `apps/server/test/ib-pending-settled-by-hand.test.ts`, `apps/server/test/http-ib-pending.test.ts`

## Editing a waiting row
`PUT /:pid` edits a row under the run lock and answers 204. The row must be waiting (404, 409 `ib-not-pending`). The body is read as a typed fill (`parseIbFill`, with any date from `1970-01-01` on allowed, so that a row dated after today can be moved back, and the box `afterClose` not read: a waiting row has no place): side, shares, price, fee (absent, null or an empty string clears it) and `filledOn`, with the typed fill's 422 codes. `orderKind` is read as a typed fill reads it: absent or null stores null, a kind of `ORDER_KINDS` stores it, any other value is 422 `invalid-order-kind`. The kind is the owner's statement of what the fill is, so it does not make the row `edited` and is not in the vision review record. An edit does not change `dateRead` (a row that arrived without a date is hand only in the view) nor what was read (the row's `capture_reads` row).
- Code: `apps/server/src/domain/ib/pending.ts` (`editIbPending`, `loadIbPending`), `apps/server/src/domain/ib/booking.ts` (`parseIbFill`, `ORDER_KINDS`), `apps/server/src/db/repos-ib-pending.ts` (`update`)
- Tests: `apps/server/test/ib-pending-kind.test.ts`, `apps/server/test/http-ib-pending.test.ts`

## The body of a reject
`POST /:pid/reject` takes an optional body `{ keepImage }`: `keepImage: true` keeps the screenshot (`parseKeepImage`: only `true` does; no body or any other value does not).
- Code: `apps/server/src/domain/ib/pending.ts` (`parseKeepImage`)
- Tests: `apps/server/test/http-ib-pending-keep.test.ts`

## What a booked row stores
The press books a ticked row under the typed-fill rule ([the press](confirm-checked.md#a-screenshot-day-is-one-write)): every check of a typed fill applies (`checkWrite`, `ib-settle-first` included; the order of the checks is in [writes.md](writes.md#the-order-of-a-writes-checks)) and a refusal leaves the row waiting. It books a marked, undated, settled-by-hand or otherwise labelled row, while a `cycleClosed` row is greyed `cycle-closed` in the view and a row dated after today `after-today`, so a tick on either makes the day stale and nothing is booked. A write that is judged anyway can still refuse a ticked row with the code of a typed fill: `ib-before-start` (`landing`'s first check) for a row dated before the run began, which reads `cycleClosed` once the latest cycle has ended. The fill has:
- source `capture` and the row's order price;
- the row's `bookKind` as its order kind: the kind the owner saved on the row, else the kind of the order the row is labelled against (named by `as-expected`, `differs`, `already-booked` and a `not-checked` row that names an order), else none. A saved kind wins and may be set on any row, with or without a matched order; labels and marks do not read it;
- the fee read, or the automatic fee at the cycle's fee rate when none was read (`confirmBody`, `withFee`);
- the place the assumption gives the order the row is labelled against, when that order was assumed filled and the book kind is its kind (`judged`, from `listIbPendingPlaced`), else the place of a typed fill, never the box (see [settles.md](settles.md#how-each-path-sets-a-fills-place) on a fill's place). A take-profit row of a day not checked yet (no stored close) takes the place of the day's candle judgement (`judgeDay`, run with the day's `before`) when its matched order is the judged one (identity) and a candle showed it filled (`labelUnchecked`, `judgement` of `loadDaysExpected`); its label stays `not-checked`, with no outcome or fill price. Any other row of that day gets the typed rule.

The row turns `confirmed` in the same transaction as the fill's insert, the decision of its read and, for `keepImage`, the keep flag (`ibPendingRepo.writeDay`, whose guarded update `WHERE status = 'pending'` finds a row that stopped waiting). The press holds each day to the early-sale check ([the early sale that stops counting](writes.md#the-early-sale-that-stops-counting); [the asks](confirm-checked.md#the-press-asks-before-an-end-an-early-loss-and-a-move)). After the lock is released, `dropIbImageIfDone` runs, then the route sends the changed orders.
- Code: `apps/server/src/domain/ib/pending.ts` (`confirmBody`), `apps/server/src/domain/ib/booking.ts` (`withFee`, `WriteRead`), `apps/server/src/domain/ib/pending-list.ts` (`listIbPendingPlaced`), `apps/server/src/domain/ib/pending-labels.ts` (`labelUnchecked`), `apps/server/src/domain/ib/pending-days.ts` (`loadDaysExpected`), `apps/server/src/db/repos-ib-pending.ts` (`writeDay`)
- Tests: `apps/server/test/ib-pending-confirm-place.test.ts`, `apps/server/test/ib-pending-confirm.test.ts`, `apps/server/test/ib-pending-confirm-refusals.test.ts`, `apps/server/test/ib-pending-confirm-booked.test.ts`, `apps/server/test/ib-pending-kind.test.ts`, `apps/server/test/http-ib-pending-place.test.ts`
- Spec: `docs/superpowers/specs/2026-12-09-ib-safe-candles-design.md` (decision 7)

## What a booked row settles
No `ib_settled_days` mark is written. As a typed fill does, the booked fill settles its day while it is there, unless its order kind is `take-profit`, which stands in for that day's take-profit order only and leaves the rest of the day assumed. After a press, the orders of the order day are sent again when they changed, as after the two settles (`sendChangedOrders`); the answer carries `resent`, and the send never rejects. A press that ends the cycle books the cycle's open assumed days with it and writes a `close` record through `ibPendingRepo.writeDay`'s closing, in the same transaction as the rows' flips (the cycle end: [writes-ends.md](writes-ends.md#ibclosing-an-accepted-end-in-the-writes-transaction)).
- Code: `apps/server/src/wire/ib-orders.ts` (`sendChangedOrders`), `apps/server/src/http/routes/ib-entries.ts` (`resendAfter`), `apps/server/src/db/repos-ib-pending.ts` (`writeDay`), `apps/server/src/db/repos-ib-settle.ts` (`writeClosing`)
- Tests: `apps/server/test/ib-pending-confirm-ends.test.ts`, `apps/server/test/ib-pending-confirm-day.test.ts`

## A reject
`rejectIbPending`, under the run lock: the row must be waiting (404, 409 `ib-not-pending`); `ibPendingRepo.reject` flips it to `rejected` with the guarded update and writes its decision (and the keep flag for `keepImage`) in one transaction; then `dropIbImageIfDone` runs, still inside the lock. A rejected row stays an entry of later matching (see [capture.md](capture.md)).
- Code: `apps/server/src/domain/ib/pending.ts` (`rejectIbPending`), `apps/server/src/db/repos-ib-pending.ts` (`reject`)
- Tests: `apps/server/test/ib-pending-keep.test.ts`, `apps/server/test/http-ib-pending.test.ts`

## The counts
`waitingCount` (the number of waiting rows, `ibPendingRepo.countPending`) is on the IB run detail and in the runs list, next to `pendingCount` (open assumed days). These follow them:
- the run page's banners and the Pending tab's count ([the run page](web.md#the-run-page), [its tabs](web.md#the-run-pages-tabs));
- the runs list's badges ([the runs list](web.md#the-runs-list));
- `#/ib/pending` ([the IB Pending page](web.md#the-ib-pending-page));
- the dashboard's waiting figure of an IB run ([dashboard.md](../../shared/dashboard.md#shares-cash-and-waiting-of-each-strategy));
- `/status` ([telegram-days.md](telegram-days.md#status-and-orders)).
- Code: `apps/server/src/domain/ib/runs.ts` (`loadIbDetail`, `loadIbSummaries`), `apps/server/src/domain/ib/view.ts` (`buildIbDetail`, `buildIbSummary`), `apps/server/src/domain/dashboard.ts` (`ibWaiting`), `apps/server/src/wire/ib-status.ts` (`ibStatusBlocks`), `packages/telegram/src/ib-status.ts` (`renderIbStatus`), `apps/web/src/pages/IbRun.tsx` (`openCount`), `apps/web/src/pages/IbRuns.tsx` (`waitingCount`), `apps/web/src/pages/IbPending.tsx` (`waitingCount`)
- Tests: `apps/server/test/http-ib-runs-assumed.test.ts`, `apps/server/test/dashboard-ib.test.ts`, `apps/web/src/pages/IbPending.test.tsx`, `apps/web/src/pages/IbRunPending.test.tsx`

## Where the rows are shown and uploaded
The rows are shown on the run's Pending tab in [the pending review](../../shared/pending-review-web.md), a group per day, and booked by "Confirm checked"; the row links, the edit dialog and the keep question are shared with VR: [the shared pending pieces](../../shared/pending-web.md). "Upload screenshot" is on an IB run's page (pinned to the run) and on `#/ib/pending` (strategy `ib`). How the Pending tab lays the rows out by day: [web-pending.md](web-pending.md#the-view-a-group-per-day); its settles and buttons: [web-pending.md](web-pending.md#the-pending-tab-assumed-days-and-the-settles); the keep question: [vision-review.md](vision-review.md).
- Code: `apps/web/src/components/ib/IbPendingReview.tsx` (`IbPendingReview`), `apps/web/src/components/ib/ibReviewAdapter.tsx` (`ibReviewAdapter`), `apps/web/src/pages/IbRun.tsx` (`UploadDialog`), `apps/web/src/pages/IbPending.tsx` (`UploadDialog`)
- Tests: `apps/web/src/components/ib/IbReview.test.tsx`, `apps/web/src/components/ib/IbPendingPanelRows.test.tsx`, `apps/web/src/pages/IbPendingUpload.test.tsx`, `apps/web/src/pages/IbRunUpload.test.tsx`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 3, "The Pending tab")

## Known limits
- A fill dated after today is never "as expected", so the view greys it (`after-today`): `docs/superpowers/followups/2026-11-30-ib-screenshot-intake-followups.md`.

## Removed or legacy
- `POST /api/ib/runs/:id/pending/:pid/confirm` (`confirmIbPending`, `parseSeen`, `IbSeen`, body `{ seen, keepImage, acceptCycleEnd, acceptEarlyLoss }`, 409 `ib-pending-changed`) and the list's `settledByHand` are gone: the press books a row ([confirm-checked.md](confirm-checked.md#a-screenshot-day-is-one-write)); that address answers 404. The web client's `confirmPending` and the catalog key `ibErr.ib-pending-changed` went with them.
- `GET /api/ib/runs/:id/pending` (`listIbPending`, `listIbPendingDays`, and the `dates` of `listIbPendingPlaced`) is gone (owner decision 5 of `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md`). The view's `ib-order` and `saved-kind` tags carry what the tab read it for, and that address answers 404. The web client's `listPending` went with it ([web-pending.md](web-pending.md#removed-or-legacy)).
