# IB: Vision review records, kept screenshots and the keep question
Scope: what a waiting IB row remembers of the read, the record each decision freezes, when a screenshot is kept or deleted, the IB Vision review routes and page, and the keep question on the Pending tab.
Read with: [capture.md](capture.md), [pending.md](pending.md), [the shared page](../../shared/vision-review.md).
Main code: `apps/server/src/domain/ib/pending-review.ts`, `apps/server/src/domain/ib/pending.ts`, `apps/server/src/db/repos-ib-pending.ts`, `apps/server/src/db/repos-ib-vision.ts`, `apps/server/src/db/repos-vision.ts`, `apps/server/src/http/routes/ib-vision-review.ts`, `apps/web/src/components/ib/useKeepAsk.ts`, `apps/web/src/visionreviewsources.ts`

The Vision review page and its entry are shared with mean reversion: see [vision-review.md](../../shared/vision-review.md#one-page-given-a-strategys-source). This file holds IB's own rules and IB's use of the page.

## A waiting row remembers what was read
`ib_pending_fills` has `detected_side`, `detected_shares`, `detected_price`, `detected_fee`, `detected_filled_on` and `detected_at`, written by `ibPendingRepo.insertMany` from the values the row is stored with (`detected_at` is the database's now) and never changed by an edit. For a fill with no date read, `detected_filled_on` is the day the intake gave it (`date_read` says the date was not on the screenshot). A row from before migration `0026` has them all null. The list of waiting rows does not return the values read.
- Code: `apps/server/src/db/repos-ib-pending.ts` (`insertMany`), `apps/server/src/db/schema-ib.ts` (`ibPendingFills`)
- Tests: `apps/server/test/db-ib-pending.test.ts`, `apps/server/test/migration-sql-ib-vision.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-vision-review-design.md` ("How it works")

## An edited row
A row is *edited* (`isIbEdited`; the list's `edited`) when it has `detected_at` and its side, shares, price, date or fee differs from what was read:
- a row with no `detected_at` is never edited;
- a row that arrived without a date and keeps the day the intake gave it is not edited;
- a fee that was read and is cleared, or was not read and is typed, is an edit (both empty is no difference).

The saved order kind is not compared (see [editing a waiting row](pending.md#editing-a-waiting-row)).
- Code: `apps/server/src/domain/ib/pending-review.ts` (`isIbEdited`)
- Tests: `apps/server/test/ib-pending-review.test.ts`

## Every decision freezes one record
Every confirm or reject of a waiting IB row freezes one record in `ib_vision_reviews` (`reviewOf`; unique by `pending_fill_id`, indexed by `capture_id`):
- `run_id`, `capture_id`, `pending_fill_id`, `ticker`;
- `outcome`: `confirmed` or `rejected`;
- `detected_*` (side, shares, price, date, fee): the row's read values; the date null when the screenshot gave none; all null for a row from before migration `0026`;
- `final_*`: the booked fill, its fee being the booked one, an automatic fee included; all null for a reject;
- `edited`;
- `fee_overridden`: a confirm of a row whose fee was read and was then typed or cleared, or was not read and was typed (false for a reject and for a row from before `0026`);
- `created_at`.
- Code: `apps/server/src/domain/ib/pending-review.ts` (`reviewOf`), `apps/server/src/db/schema-ib.ts` (`ibVisionReviews`)
- Tests: `apps/server/test/ib-pending-review.test.ts`, `apps/server/test/migration-sql-ib-vision.test.ts`

## Record and keep are written in the decision's transaction
When the body asks to keep the screenshot (`keepImage: true`), the decision's transaction also raises `capture_images.keep`. Record and keep are written inside the decision's own transaction, after its guarded flip of the row matched (`freeze`, used by `confirm`, `confirmMany` and `reject`), so a refused decision (a check of a typed fill, a `seen` out of date, a row that is not waiting) keeps nothing and records nothing. `freeze` takes the screenshot's `capture_images` row with `SELECT ... FOR UPDATE` first, as `ibVisionReviewRepo.discard` does, so a decision racing a discard of the same screenshot waits for it instead of deadlocking. "Confirm all" (`confirmMany`) locks the `capture_images` rows of all its rows once, up front, in ascending `capture_id` (`SELECT ... ORDER BY capture_id FOR UPDATE`), so two presses on different runs that share screenshots ranked in opposite orders take their locks in one order and cannot deadlock; `freeze` then finds its row already locked by the transaction. The image row can be gone because a discard committed first, or because it was never stored (an archive failure swallowed at intake, for example): the decision then writes no record and no keep, and everything else of it (the flip, the fill, the closing) stands. A record must belong to the row it freezes: a record of another run or row is a caller's bug, refused before anything is written (`checkReview`). "Confirm all" (`confirmMany`) writes a record for every row it books and never keeps.

The keep flag is only ever raised: no later decision, no "Confirm all" and no start-up sweep lowers it or deletes a kept image. Keeping changes nothing that is booked: the decision is refused or accepted, and orders are sent again, exactly as without it.
- Code: `apps/server/src/db/repos-ib-pending.ts` (`freeze`, `checkReview`, `confirm`, `confirmMany`, `reject`), `apps/server/src/db/repos-ib-vision.ts` (`discard`)
- Tests: `apps/server/test/ib-pending-keep.test.ts`, `apps/server/test/db-ib-pending-keep.test.ts`, `apps/server/test/http-ib-pending-keep.test.ts`, `apps/server/test/ib-pending-fakes.test.ts`

## The screenshot goes with its last decision unless kept
`dropImageIfDone(captureId, deps)` runs once a decision is committed: after a confirm (once its lock is released), after a reject (still inside its lock) and after each day of "Confirm all" once its lock is released. When no row of the capture waits (`ibPendingRepo.hasPendingForCapture`) and the image is not kept (`captureImageRepo.isKept`), it deletes the capture's IB records (`ibVisionReviewRepo.deleteFor`) and then its image. A failure is only logged; the start-up sweep removes what was left at the next start.
- Code: `apps/server/src/domain/ib/pending.ts` (`dropImageIfDone`), `apps/server/src/db/repos-ib-pending.ts` (`hasPendingForCapture`), `apps/server/src/db/repos-vision.ts` (`isKept`, `deleteFor`), `apps/server/src/db/repos-ib-vision.ts` (`deleteFor`)
- Tests: `apps/server/test/ib-pending-keep.test.ts`

## The start-up sweep
The start-up screenshot sweep (`sweepOrphans`) keeps every image with a waiting IB row and every kept image, and deletes the IB records of a capture left with no image and no waiting IB row ([what it keeps and deletes](../../shared/capture-and-bot.md#the-start-up-sweeps)). An IB decision flips its row, freezes its record and raises the keep flag in one transaction, so a sweep sees all of it or none.
- Code: `apps/server/src/db/repos-vision.ts` (`sweepOrphans`), `apps/server/src/wire/boot-sweeps.ts` (`runBootSweeps`)
- Tests: `apps/server/test/db-vision-janitor.test.ts`, `apps/server/test/boot-sweeps.test.ts`

## The IB Vision review routes
Mounted by `apps/server/src/http/routes/ib.ts`; every address needs the session.
- `GET /api/ib/vision-reviews` answers `{ entries }`, one per kept capture that has an IB record (`captureImageRepo.listKeptIb`, newest first by the image's time; the filter is in the SQL), in [the shared entry shape](../../shared/vision-review.md#the-entry-shape-both-strategies-routes-answer) (`visionReviewEntries`, at most `KEPT_LIMIT` captures). Prices are bigint figures as strings (`jsonBig`).
- `DELETE /api/ib/vision-reviews/:captureId` answers 200 `{ ok: true }` and removes a kept capture's IB records and its image together in one transaction (`ibVisionReviewRepo.discard`, which locks the image row first). It answers 404 `not-found` for a malformed id and for a capture that is not kept, has no IB record or does not exist, and deletes nothing then.

The picture is [`GET /api/captures/:id/image`](../../shared/vision-review.md#the-screenshot-route), shared by both pages.
- Code: `apps/server/src/http/routes/ib-vision-review.ts` (`ibVisionReviewRouter`), `apps/server/src/http/routes/vision-review-entries.ts` (`visionReviewEntries`, `KEPT_LIMIT`), `apps/server/src/db/repos-vision.ts` (`listKeptIb`), `apps/server/src/db/repos-ib-vision.ts` (`listForCaptures`, `discard`)
- Tests: `apps/server/test/http-ib-vision-review.test.ts`, `apps/server/test/db-vision-review-kinds.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-vision-review-design.md` ("How it works": "The page")

## The two strategies' lists stay apart
IB's two routes neither list nor delete a capture without an IB record; mean reversion's do the same for a capture without an MR record (`captureImageRepo.discard` answers false; [MR's list and delete](../mr/capture-confirm.md#mrs-vision-review-list-and-delete)).
- Code: `apps/server/src/db/repos-vision.ts` (`listKept`, `listKeptIb`, `discard`), `apps/server/src/db/repos-ib-vision.ts` (`discard`)
- Tests: `apps/server/test/http-vision-review.test.ts`, `apps/server/test/db-vision-review-kinds.test.ts`

## The keep question on the Pending tab
On the Pending tab (`apps/web/src/components/ib/IbPendingRows.tsx` with `apps/web/src/components/forms/KeepImagePrompt.tsx`, which mean reversion's `apps/web/src/components/forms/PendingTable.tsx` uses too) a reject, and a confirm of a row the list shows as `edited`, first ask whether to keep the screenshot, when the row `hasImage` and its screenshot is not kept (`!row.imageKept`: the flag is only ever raised, so for a kept screenshot the question could change nothing, and the action goes ahead at once with no `keepImage`). A confirm of an unedited row, "Confirm all", a row with no image and a row of a kept screenshot ask nothing.
- Asking is not an action: nothing is busy and nothing is sent until a choice is made.
- "Keep for review" (`keepImageKeep`) sends the action with `keepImage: true`; "Don't keep" (the catalog's `keepImageDiscard`) sends it with no `keepImage`. A screenshot that is not kept is deleted once its last fill is decided; the two body texts (`keepImageRejectBody`, `keepImageEditedBody`) say so.
- Closing the dialog (Escape, the close button) cancels and sends nothing.
- The confirm sends [`seen`](web-pending.md#confirm-reject-and-confirm-all-on-the-web) from the row as it was when the button was pressed, before the question. `ibApi.confirmPending(id, row, keepImage)` in `apps/web/src/api.ib.ts` (a fourth argument carries the cycle-end acceptance) adds `keepImage` only when true; `rejectPending` does the same.
- While a question is open no row action, Edit or Confirm all starts (`ask`, the edit handler and the Confirm all button check `asking`).

The question's state and guards (`keepAsk`, `asking`, `ask`, `closeAsk`, `choose`) are the hook `useKeepAsk`; `ask` also does nothing while a row action runs (`acting`).
- Code: `apps/web/src/components/ib/useKeepAsk.ts` (`useKeepAsk`), `apps/web/src/components/ib/IbPendingRows.tsx` (`IbPendingRows`), `apps/web/src/components/forms/KeepImagePrompt.tsx` (`KeepImagePrompt`), `apps/web/src/api.ib.ts` (`confirmPending`, `rejectPending`)
- Tests: `apps/web/src/components/ib/IbPendingRowsKeep.test.tsx`, `apps/web/src/components/ib/IbPendingRowsKeepHeld.test.tsx`, `apps/web/src/components/ib/IbPendingRowsKeepKept.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-01-ib-vision-review-design.md` ("How it works": "The prompt")

## The page `#/ib/vision-review`
`#/ib/vision-review` is [the shared Vision review page](../../shared/vision-review.md#one-page-given-a-strategys-source) given IB's source, `IB_VISION_REVIEW` (its `source: { list, remove }` reads and deletes through IB's routes): `apps/web/src/routes.ts` parses it as `{ page: 'visionReview', strategy: 'mr' | 'ib' }` with `ib`, and an entry's run link is `#/ib/<id>`. Deleting an entry removes its records and its picture (`DELETE /api/ib/vision-reviews/:captureId` through `ibApi`). The entry card and the fields it marks as changed are the shared page's ([which fields are marked](../../shared/vision-review.md#which-fields-are-marked-changed)).
- Code: `apps/web/src/visionreviewsources.ts` (`IB_VISION_REVIEW`), `apps/web/src/App.tsx` (`IB_VISION_REVIEW`), `apps/web/src/routes.ts` (`parseHash`), `apps/web/src/api.ib.ts` (`listVisionReviews`, `deleteVisionReview`)
- Tests: `apps/web/src/pages/IbVisionReview.test.tsx`, `apps/web/src/api.ib.visionreview.test.ts`

## Known limits
- When the list of waiting rows empties while the keep question is open, the question disappears without being closed and can come back when rows return: `docs/superpowers/followups/2026-12-01-ib-vision-review-followups.md`.
- Deleting an entry while fills of that screenshot still wait removes the picture those rows show: `docs/superpowers/followups/2026-12-01-ib-vision-review-followups.md`.
- An edited fill that arrived without a date has its date marked as changed also when only another field was changed: `docs/superpowers/followups/2026-12-01-ib-vision-review-followups.md`.
- "Don't keep" on one fill followed by "Keep for review" on a later one keeps the screenshot with the first fill listed too: `docs/superpowers/followups/2026-12-01-ib-vision-review-followups.md`.
