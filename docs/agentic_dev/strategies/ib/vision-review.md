# IB: Vision review records, kept screenshots and the keep question
Scope: what a waiting IB row remembers of the read, the decision each booking or reject writes, when a screenshot is kept or deleted, IB's use of the shared Vision review routes and page, and the keep question on the Pending tab.
Read with: [capture.md](capture.md), [pending.md](pending.md), [the shared page](../../shared/vision-review.md), [the shared decision writer](../../shared/vision-records.md#one-decision-writer).
Main code: `apps/server/src/domain/ib/pending-review.ts`, `apps/server/src/domain/ib/pending.ts`, `apps/server/src/db/repos-ib-pending.ts`, `apps/server/src/db/repos-vision.ts`, `apps/web/src/components/pending/useKeepAsk.ts`, `apps/web/src/visionreviewsources.ts`

The Vision review page and its entry are shared with mean reversion: see [vision-review.md](../../shared/vision-review.md#one-page-given-a-strategys-source). This file holds IB's own rules and IB's use of the page.

## A waiting row remembers what was read
What the model read for a waiting row is its `capture_reads` row (`pending_strategy` `ib`, `pending_id` the row's; [what the intake writes](../../shared/vision-records.md#what-the-intake-writes)), never changed by an edit: side, shares, price, fee and, for a fill with no date read, a null date (`date_read` on the row says the date was not on the screenshot; the row's own `filled_on` is then the day the intake gave it). A broker row ([pending.md](pending.md#a-broker-row)) and a row from before reads were recorded have no read. The row itself keeps no copy of the read. The view of the waiting rows does not return the values read.
- Code: `apps/server/src/db/repos-ib-pending.ts` (`insertMany`), `apps/server/src/db/schema-ib.ts` (`ibPendingFills`)
- Tests: `apps/server/test/db-ib-pending.test.ts`, `apps/server/test/ib-capture-reads.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-vision-review-design.md` ("How it works"), `docs/superpowers/specs/2026-12-13-shared-vision-review-design.md` (1)

## An edited row
A row is *edited* (`isIbEdited`; the view's `edited` tag) when it has a read and its side, shares, price, date or fee differs from what was read, by [the one rule](../../shared/vision-records.md#the-one-edited-rule) with the fee flag "the row's fee differs from the read's":
- a row with no read is never edited;
- a row that arrived without a date (the read's date null) does not count its date, so a booking that keeps the day the intake gave it is not an edit (and neither is a date typed over it);
- a fee that was read and is cleared, or was not read and is typed, is an edit (both empty is no difference).

The saved order kind is not compared (see [editing a waiting row](pending.md#editing-a-waiting-row)).
- Code: `apps/server/src/domain/ib/pending-review.ts` (`isIbEdited`), `apps/server/src/domain/ib/pending-list.ts` (`listIbPendingPlaced`)
- Tests: `apps/server/test/ib-pending-review.test.ts`

## Every decision writes one decision row
Every booking or clearing by the press, and every reject, of a waiting IB row that has a read writes one `vision_reviews` row for that read (`decisionOfRow`; [the shared decision](../../shared/vision-records.md#a-decision-vision_reviews)): `read_id`, `capture_id`, `run_id`, `outcome` (`confirmed` or `rejected`), the booked fill as `final_*` (its fee being the booked one, an automatic fee included; the order price the read's; all null for a reject; a row the press clears as `same` writes its own values, with the paired fill's fee when the row has none) and `fee_overridden` (a booking of a row whose fee was read and was then typed or cleared, or was not read and was typed; false for a reject). `edited` is not stored: it is `isEditedRead` of the read against the decision. A row with no read writes no decision (a requested keep is still raised).
- Code: `apps/server/src/domain/ib/pending-review.ts` (`decisionOfRow`, `recordOf`), `apps/server/src/domain/ib/confirm-checked.ts` (`ibScreenshotDay`), `apps/server/src/db/schema-vision.ts` (`visionReviews`)
- Tests: `apps/server/test/ib-pending-keep.test.ts`, `apps/server/test/ib-pending-review.test.ts`

## The decision and the keep are written in the decision's transaction
When the body asks to keep the screenshot (`keepImage: true`), the decision's transaction also raises `capture_images.keep`. The decision and the keep are written inside the decision's own transaction, after its guarded flip of the row matched (`writeRecord`, used by `writeDay` and `reject`), so a refused decision (a check of a typed fill, a row that is not waiting) keeps nothing and records nothing, and a decision that cannot be written leaves the row waiting. A missing image never blocks the decision: the keep is an `UPDATE`, so with no image it raises nothing and the decision is written all the same. A decision belongs to the run it is written for: one of another run is a caller's bug, refused before anything is written (`checkDecision`). The press (`writeDay`) writes a decision for every row it books or clears that has a read, and raises the keep flag for a booked row whose key is in `keep`; it locks no screenshot rows (nothing there takes them in an order that could cross).

The keep flag is only ever raised: no later decision, no press and no start-up sweep lowers it or deletes a kept image. Keeping changes nothing that is booked: the decision is refused or accepted exactly as without it. What follows is the same too: a press that wrote ends in [`afterWrite`](day-plan.md#what-a-write-of-the-owners-sends) (the first orders of a skipped day, or the plain notice), and a reject sends nothing.
- Code: `apps/server/src/db/repos-ib-pending.ts` (`checkDecision`, `writeDay`, `reject`), `apps/server/src/domain/vision-records.ts` (`writeRecord`, `freezeDecision`)
- Tests: `apps/server/test/ib-pending-keep.test.ts`, `apps/server/test/db-ib-pending-keep.test.ts`, `apps/server/test/http-ib-pending-keep.test.ts`

## The screenshot goes with its last decision unless kept
`dropIbImageIfDone(captureId, deps)` runs once a decision is committed: after a reject (still inside its lock) and after each day of a press once its lock is released. It is [the one image rule](../../shared/vision-records.md#the-one-image-rule) with IB's waiting-row check (`ibPendingRepo.hasPendingForCapture`): the image is deleted when no row of the capture waits, no set-aside read of it is listed, it is not kept (`captureImageRepo.isKept`) and not marked as a sample. Only the image goes: the capture's reads and decisions stay. A failure is only logged; the start-up sweep removes what was left at the next start.
- Code: `apps/server/src/domain/ib/pending.ts` (`dropIbImageIfDone`), `apps/server/src/domain/vision-records.ts` (`dropImageIfDone`), `apps/server/src/db/repos-ib-pending.ts` (`hasPendingForCapture`)
- Tests: `apps/server/test/ib-pending-keep.test.ts`, `apps/server/test/ib-pending.test.ts`

## The start-up sweep
The start-up screenshot sweep (`sweepOrphans(today)`) keeps every image with a waiting IB row, every kept image, every sample-marked one and every one with a listed set-aside read, and deletes the rest; it never deletes a read or a decision ([what it keeps and deletes](../../shared/capture-and-bot.md#the-start-up-sweeps)). An IB decision flips its row, writes its decision and raises the keep flag in one transaction, so a sweep sees all of it or none.
- Code: `apps/server/src/db/repos-vision.ts` (`sweepOrphans`), `apps/server/src/wire/boot-sweeps.ts` (`runBootSweeps`)
- Tests: `apps/server/test/db-vision-janitor.test.ts`, `apps/server/test/boot-sweeps.test.ts`

## IB's use of the Vision review routes
IB has no routes of its own: its page reads `GET /api/vision-reviews?strategy=ib` (the kept captures read by an IB call that have a decision) and `GET /api/vision-reviews/summary?strategy=ib`, deletes with `DELETE /api/vision-reviews/:captureId`, and from a card's test-sample popup calls `GET /api/vision-reviews/:captureId/sample-reads`, `POST` and `DELETE .../sample` and `POST .../mask`, all shared: [the routes](../../shared/vision-review.md#the-shared-routes-and-the-entry-shape), [the sample routes](../../shared/vision-samples.md#marking-and-masking-the-routes-and-the-popup). The delete removes the image only (the reads and decisions stay) and answers 409 `sample-marked` for a marked sample and 409 `rows-waiting` while a fill of that screenshot still waits. The picture is [`GET /api/captures/:id/image`](../../shared/vision-review.md#the-screenshot-route).
- Code: `apps/server/src/http/routes/vision-reviews.ts` (`visionReviewsRouter`), `apps/server/src/db/repos-vision.ts` (`listKept`, `discard`)
- Tests: `apps/server/test/http-vision-review.test.ts`, `apps/server/test/http-vision-review-waiting.test.ts`, `apps/server/test/db-vision-review-kinds.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-vision-review-design.md` ("How it works": "The page"), `docs/superpowers/specs/2026-12-13-shared-vision-review-design.md` (2)

## The keep question on the Pending tab
On the Pending tab (`apps/web/src/components/ib/IbPendingReview.tsx` with `apps/web/src/components/forms/KeepImagePrompt.tsx`, which mean reversion's `apps/web/src/components/mr/PendingReview.tsx` uses too) a reject first asks whether to keep the screenshot, when the row `hasImage` and its screenshot is not kept (`!imageKept`: the flag is only ever raised, so for a kept screenshot the question could change nothing, and the reject goes ahead at once with no `keepImage`). A row with no image and a row of a kept screenshot ask nothing. A row is booked by its tick and "Confirm checked": the confirm step of that press has a "Keep the screenshot for review" box for each ticked row that is `edited`, has a stored image and is not kept ([the confirm step](../../shared/pending-review-web.md#the-confirm-step)), and the press sends the ticked boxes as `keep`.
- Asking is not an action: nothing is busy and nothing is sent until a choice is made.
- "Keep for review" (`keepImageKeep`) sends the reject with `keepImage: true`; "Don't keep" (the catalog's `keepImageDiscard`) sends it with no `keepImage`. A screenshot that is not kept is deleted once its last fill is decided; the body text (`keepImageRejectBody`) says so.
- Closing the dialog (Escape, the close button) cancels and sends nothing.
- `ibApi.rejectPending(id, pendingId, keepImage)` in `apps/web/src/api.ib.ts` adds `keepImage` only when true.
- While a question is open no other reject and no Edit starts (`ask` and the edit handler check `asking`).

The question's state and guards (`keepAsk`, `asking`, `ask`, `closeAsk`, `choose`) are the shared hook `useKeepAsk` (`apps/web/src/components/pending/useKeepAsk.ts`, generic over a row with `hasImage`, `imageKept` and `edited`; mean reversion's and VR's Pending tabs use it too); `ask` also does nothing while a row action runs (`acting`).
- Code: `apps/web/src/components/pending/useKeepAsk.ts` (`useKeepAsk`), `apps/web/src/components/ib/IbPendingReview.tsx` (`IbPendingReview`), `apps/web/src/components/forms/KeepImagePrompt.tsx` (`KeepImagePrompt`), `apps/web/src/api.ib.ts` (`rejectPending`)
- Tests: `apps/web/src/components/ib/IbReview.test.tsx`, `apps/web/src/components/pending/ConfirmCheckedDialog.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-01-ib-vision-review-design.md` ("How it works": "The prompt")

## The page `#/ib/vision-review`
`#/ib/vision-review` is [the shared Vision review page](../../shared/vision-review.md#one-page-given-a-strategys-source) given IB's source, `IB_VISION_REVIEW` (`visionReviewFor('ib')`): `apps/web/src/routes.ts` parses it as `{ page: 'visionReview', strategy: 'mr' | 'vr' | 'ib' }` with `ib`, and an entry's run link is `#/ib/<id>`. Deleting an entry removes its picture (`DELETE /api/vision-reviews/:captureId`, `api.deleteVisionReview`). The entry card and the fields it marks as changed are the shared page's ([which fields are marked](../../shared/vision-review.md#which-fields-are-marked-changed)).
- Code: `apps/web/src/visionreviewsources.ts` (`IB_VISION_REVIEW`), `apps/web/src/App.tsx` (`VISION_REVIEW_OF`), `apps/web/src/routes.ts` (`parseHash`), `apps/web/src/api.ts` (`listVisionReviews`, `deleteVisionReview`)
- Tests: `apps/web/src/AppIb.test.tsx`, `apps/web/src/pages/VisionReview.test.tsx`, `apps/web/src/api.pending.test.ts`

## Known limits
- When the list of waiting rows empties while the keep question is open, the question disappears without being closed and can come back when rows return: `docs/superpowers/followups/2026-12-01-ib-vision-review-followups.md`.
- A date typed over a fill that arrived without one is not an edit (the shared rule cannot tell it from the day the intake gave).
- "Don't keep" on one fill followed by "Keep for review" on a later one keeps the screenshot with the first fill listed too: `docs/superpowers/followups/2026-12-01-ib-vision-review-followups.md`.

## Removed or legacy
- `ib_pending_fills.detected_side`, `detected_shares`, `detected_price`, `detected_fee`, `detected_filled_on`, `detected_at` and the table `ib_vision_reviews` were dropped by migration 0055; their values live in `capture_reads` and `vision_reviews`.
- `ibPendingRepo.confirmMany` (its decisions through `freezeDecision`) was "Confirm all"'s store; it is removed, and the press writes through `writeDay`.
- `ibPendingRepo.confirm` (one row's flip, fill, decision and closing in one transaction) had no caller once the press wrote through `writeDay`; it is removed.
