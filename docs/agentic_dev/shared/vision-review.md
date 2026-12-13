# Shared: Vision review page and entry
Scope: the Vision review page and its entry card that mean reversion and Infinite Buying share, the one set of server routes behind it (the list, the delete and the entry shape) and the screenshot route; each strategy's own decisions and keep rules are in its own topic.
Read with: [capture-and-bot.md](capture-and-bot.md), [web-shell.md](web-shell.md).
Main code: `apps/web/src/pages/VisionReview.tsx`, `apps/web/src/components/VisionReviewEntry.tsx`, `apps/web/src/visionreviewsources.ts`, `apps/server/src/http/routes/vision-reviews.ts`, `apps/server/src/http/routes/vision-review-entries.ts`, `apps/server/src/http/routes/vision-review.ts`

The strategies' own rules: mean reversion in `docs/agentic_dev/strategies/mr/capture-confirm.md`, Infinite Buying in `docs/agentic_dev/strategies/ib/vision-review.md`; what a decision writes and the rules for "edited" and for deleting an image: [vision-records.md](vision-records.md#one-decision-writer). Value Rebalancing has no Vision review page (`#/vr/vision-review` is a "not available yet" page, [web-shell.md](web-shell.md#not-available-yet-pages)).

## One page, given a strategy's source
`#/mr/vision-review` and `#/ib/vision-review` render the same page, `VisionReviewPage`, with `VisionReviewProps`: `source` (`list()`, the strategy's kept entries, and `remove(captureId)`, its delete) and `runHref(runId)` (the run page's address). `visionReviewFor(strategy)` builds the props for a strategy over one pair of routes: `list` is `GET /api/vision-reviews?strategy=<strategy>` (`api.listVisionReviews`), `remove` is `DELETE /api/vision-reviews/:captureId` (`api.deleteVisionReview`), the run links `#/<strategy>/<id>`; `MR_VISION_REVIEW` and `IB_VISION_REVIEW` are its results for `mr` and `ib` (`vr` is accepted by the route and by `visionReviewFor` and has no page yet). The app keys the page by strategy, so a switch to the other strategy's address mounts a new page and reads again; the source is fixed for the life of a page. The menu marks the strategy's Vision review section.
- Code: `apps/web/src/visionreviewsources.ts` (`VisionReviewProps`, `visionReviewFor`, `MR_VISION_REVIEW`, `IB_VISION_REVIEW`), `apps/web/src/api.ts` (`listVisionReviews`, `deleteVisionReview`), `apps/web/src/App.tsx` (`pageFor`), `apps/web/src/routes.ts` (`parseHash`)
- Tests: `apps/web/src/pages/VisionReview.test.tsx`, `apps/web/src/pages/IbVisionReview.test.tsx`, `apps/web/src/api.pending.test.ts`

## The page: list, Reload and delete
The page reads the list once when it opens and again on Reload (Reload is off while a delete runs); it shows "No screenshots kept for review yet. ..." (`visionReviewEmpty`) for an empty list. Delete is an inline confirm on the card ("Delete this screenshot and its detected-vs-corrected record? This cannot be undone.", Cancel and Delete; the server deletes the image only, but the card goes with it; Escape cancels unless the delete is in flight); one delete runs at a time and the list is read again after it. A delete answered 404 `not-found` counts as done (it is already gone). Every error shows exactly once: a delete's error in its card while that card is listed and idle, else at page level until dismissed; a failed read after a delete belongs to the card of that delete. Focus goes to the page heading when a finished delete or a dismissed error removed the focused element.
- Code: `apps/web/src/pages/VisionReview.tsx` (`VisionReviewPage`), `apps/web/src/visionreviewerrors.ts` (`visionReviewErrorText`)
- Tests: `apps/web/src/pages/VisionReviewDelete.test.tsx`, `apps/web/src/pages/VisionReviewErrors.test.tsx`, `apps/web/src/pages/VisionReviewReload.test.tsx`, `apps/web/src/components/VisionReviewFocus.test.tsx`

## The entry card
One card per kept screenshot: the ticker, a link "Run #{id}" to `runHref`, the time the screenshot was stored, its size in KB (at least 1) and Delete; the screenshot, which opens the full image in a new tab (`ScreenshotLink`); and a table with two rows per fill, "Vision read" (`detected`) and "Final" (`final`, a dash for a rejected fill), over the columns side, shares, date, price and fee. Each fill is labelled by its id with a badge Confirmed or Rejected and, for a confirmed fill, Edited or As read.
- Code: `apps/web/src/components/VisionReviewEntry.tsx` (`VisionReviewEntry`, `FillRows`), `apps/web/src/components/ScreenshotLink.tsx` (`ScreenshotLink`)
- Tests: `apps/web/src/components/VisionReviewEntry.test.tsx`

## Which fields are marked changed
A rejected fill has no marks. For a confirmed fill a field is marked (highlighted, with a "changed" pencil) when its read value differs from the booked one and either the read value is present or the fill is `edited`: a field the read left empty is marked only for an edited fill, so a fill that arrived with no date and was confirmed as it stands shows no mark. The fee is marked only when `feeOverridden` (the owner typed or cleared it): a fee the app derived because vision read none is not a change, whatever else was edited.
- Code: `apps/web/src/components/VisionReviewEntry.tsx` (`changedFields`)

## The "auto" fee tag
The Final fee carries "auto" (`visionReviewFeeAuto`) when the fill was confirmed, the owner did not override the fee, vision read no fee and a fee was booked: the booked fee is the derived one. It is not shown when nothing at all was read (a fill decided before the read values were kept).
- Code: `apps/web/src/components/VisionReviewEntry.tsx` (`feeWasDerived`)

## The shared routes and the entry shape
Mounted by `visionReviewsRouter`; every address needs the session.
- `GET /api/vision-reviews?strategy=mr|ib|vr` answers `{ entries }`; any other value, or none, is 400 `invalid-strategy`. `captureImageRepo.listKept(strategy, limit)` lists the kept images whose capture was read by a call of that strategy (`captures.vision_call_id` to `vision_calls.strategy`) and that have a decision, newest first by the image's time (at most `KEPT_LIMIT` = 1000, the filter in SQL so the limit counts that strategy's captures only). Then `visionReviewEntries(kept, reads, decisions)` builds one entry per capture, in the order the repository gives, from the capture's reads (`captureReadRepo.listForCaptures`) and their latest decisions (`visionDecisionRepo.latestForReads`): each `{ captureId, runId, ticker, createdAt, mime, byteLen, fills }`, `fills` being the decided reads oldest decision first (a read decided twice shows its latest decision only). A fill is `{ id, outcome, edited, feeOverridden, detected, final }`: `id` the read's, `detected` the read's `{ side, shares, price, filledOn, fee }` (the date null when none was read), `final` the booked values in that shape (null for a reject), `edited` `isEditedRead` of the read against the booked values (false for a reject). A kept capture with no decided read is left out. Prices are decimal strings.
- `DELETE /api/vision-reviews/:captureId` deletes a kept capture's image and nothing else: the calls, reads and decisions stay (`captureImageRepo.discard`). 200 `{ ok: true }`; 404 `not-found` for a malformed id, an image that is not kept (still the evidence of a waiting row) or no image; 409 `sample-marked` while the capture is marked as a test sample. It takes no run lock.

IB's own copies of these routes (`/api/ib/vision-reviews`) are gone: the IB page reads and deletes through these.
- Code: `apps/server/src/http/routes/vision-reviews.ts` (`visionReviewsRouter`), `apps/server/src/http/routes/vision-review-entries.ts` (`visionReviewEntries`, `KEPT_LIMIT`), `apps/server/src/db/repos-vision.ts` (`listKept`, `discard`)
- Tests: `apps/server/test/http-vision-review.test.ts`, `apps/server/test/db-vision-review-kinds.test.ts`, `apps/server/test/db-vision-review.test.ts`
- Spec: `docs/superpowers/specs/2026-12-13-shared-vision-review-design.md` (2)

## The screenshot route
`GET /api/captures/:id/image` serves a stored screenshot of any strategy, kept or not: the bytes with the stored type as `Content-Type`, `Cache-Control: private, max-age=300` and `X-Content-Type-Options: nosniff`; 404 `not-found` for an id that is not a whole number or has no image. The web builds the address with `api.captureImageUrl` and uses it in an `<img>` and a link, never through the typed client.
- Code: `apps/server/src/http/routes/vision-review.ts` (`visionReviewRouter`), `apps/server/src/db/repos-vision.ts` (`getBytes`), `apps/web/src/api.ts` (`captureImageUrl`)
- Tests: `apps/server/test/http-vision-review.test.ts`

## Known limits
- Mean reversion's open points of the page: `docs/superpowers/followups/2026-11-17-pending-vision-review-followups.md`; Infinite Buying's: `docs/superpowers/followups/2026-12-01-ib-vision-review-followups.md`.
