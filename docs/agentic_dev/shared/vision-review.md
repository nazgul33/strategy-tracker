# Shared: Vision review page and entry
Scope: the Vision review page and its entry card that mean reversion and Infinite Buying share, the server's entry shape and the screenshot route; each strategy's own records, keep rules and list and delete routes are in its own topic.
Read with: [capture-and-bot.md](capture-and-bot.md), [web-shell.md](web-shell.md).
Main code: `apps/web/src/pages/VisionReview.tsx`, `apps/web/src/components/VisionReviewEntry.tsx`, `apps/web/src/visionreviewsources.ts`, `apps/server/src/http/routes/vision-review-entries.ts`, `apps/server/src/http/routes/vision-review.ts`

The strategies' own rules: mean reversion in `docs/agentic_dev/strategies/mr/capture.md`, Infinite Buying in `docs/agentic_dev/strategies/ib/vision-review.md`. Value Rebalancing has no Vision review page (`#/vr/vision-review` is a "not available yet" page, [web-shell.md](web-shell.md#not-available-yet-pages)).

## One page, given a strategy's source
`#/mr/vision-review` and `#/ib/vision-review` render the same page, `VisionReviewPage`, with `VisionReviewProps`: `source` (`list()`, the strategy's kept entries, and `remove(captureId)`, its delete) and `runHref(runId)` (the run page's address). `MR_VISION_REVIEW` reads `GET /api/vision-reviews` and deletes with `DELETE /api/vision-reviews/:captureId`, run links `#/mr/<id>`; `IB_VISION_REVIEW` reads `GET /api/ib/vision-reviews` and deletes with `DELETE /api/ib/vision-reviews/:captureId`, run links `#/ib/<id>`. The app keys the page by strategy, so a switch to the other strategy's address mounts a new page and reads again; the source is fixed for the life of a page. The menu marks the strategy's Vision review section.
- Code: `apps/web/src/visionreviewsources.ts` (`VisionReviewProps`, `MR_VISION_REVIEW`, `IB_VISION_REVIEW`), `apps/web/src/App.tsx` (`pageFor`), `apps/web/src/routes.ts` (`parseHash`)
- Tests: `apps/web/src/pages/VisionReview.test.tsx`, `apps/web/src/pages/IbVisionReview.test.tsx`

## The page: list, Reload and delete
The page reads the list once when it opens and again on Reload (Reload is off while a delete runs); it shows "No screenshots kept for review yet. ..." (`visionReviewEmpty`) for an empty list. Delete is an inline confirm on the card ("Delete this screenshot and its detected-vs-corrected record? This cannot be undone.", Cancel and Delete; Escape cancels unless the delete is in flight); one delete runs at a time and the list is read again after it. A delete answered 404 `not-found` counts as done (it is already gone). Every error shows exactly once: a delete's error in its card while that card is listed and idle, else at page level until dismissed; a failed read after a delete belongs to the card of that delete. Focus goes to the page heading when a finished delete or a dismissed error removed the focused element.
- Code: `apps/web/src/pages/VisionReview.tsx` (`VisionReviewPage`), `apps/web/src/visionreviewerrors.ts` (`visionReviewErrorText`)
- Tests: `apps/web/src/pages/VisionReviewDelete.test.tsx`, `apps/web/src/pages/VisionReviewErrors.test.tsx`, `apps/web/src/pages/VisionReviewReload.test.tsx`, `apps/web/src/components/VisionReviewFocus.test.tsx`

## The entry card
One card per kept screenshot: the ticker, a link "Run #{id}" to `runHref`, the time the screenshot was stored, its size in KB (at least 1) and Delete; the screenshot, which opens the full image in a new tab (`ScreenshotLink`); and a table with two rows per fill, "Vision read" (`detected`) and "Final" (`final`, a dash for a rejected fill), over the columns side, shares, date, price and fee. Each fill is labelled by its id with a badge Confirmed or Rejected and, for a confirmed fill, Edited or As read.
- Code: `apps/web/src/components/VisionReviewEntry.tsx` (`VisionReviewEntry`, `FillRows`), `apps/web/src/components/ScreenshotLink.tsx` (`ScreenshotLink`)
- Tests: `apps/web/src/components/VisionReviewEntry.test.tsx`

## Which fields are marked changed
A rejected fill has no marks. For a confirmed fill a field is marked (highlighted, with a "changed" pencil) when its read value differs from the booked one and either the read value is present or the fill is `edited`: a field the read left empty is marked only for an edited fill, so a fill that arrived with no date and was confirmed as it stands, and a fill decided before the read values were kept (every read value null), show no mark. The fee is marked only when `feeOverridden` (the owner typed or cleared it): a fee the app derived because vision read none is not a change, whatever else was edited.
- Code: `apps/web/src/components/VisionReviewEntry.tsx` (`changedFields`)

## The "auto" fee tag
The Final fee carries "auto" (`visionReviewFeeAuto`) when the fill was confirmed, the owner did not override the fee, vision read no fee and a fee was booked: the booked fee is the derived one. It is not shown when nothing at all was read (a fill decided before the read values were kept).
- Code: `apps/web/src/components/VisionReviewEntry.tsx` (`feeWasDerived`)

## The entry shape both strategies' routes answer
`visionReviewEntries(kept, reviews)` builds `{ entries }` for both list routes: one entry per kept capture in the order the repository gives (newest first, at most `KEPT_LIMIT` = 1000, the filter for the strategy's records in SQL so the limit counts that strategy's captures only), each `{ captureId, runId, ticker, createdAt, mime, byteLen, fills }` with the capture's frozen records oldest first (by `createdAt`, then id). A fill is `{ id, outcome, edited, feeOverridden, detected, final }`, `detected` and `final` being `{ side, shares, price, filledOn, fee }` and `final` null for a reject. A kept capture with no record of the strategy is left out. Prices are decimal strings.
- Code: `apps/server/src/http/routes/vision-review-entries.ts` (`visionReviewEntries`, `KEPT_LIMIT`), `apps/server/src/db/repos-vision.ts` (`listKept`, `listKeptIb`)
- Tests: `apps/server/test/vision-review.test.ts`

## The screenshot route
`GET /api/captures/:id/image` serves a stored screenshot of any strategy, kept or not: the bytes with the stored type as `Content-Type`, `Cache-Control: private, max-age=300` and `X-Content-Type-Options: nosniff`; 404 `not-found` for an id that is not a whole number or has no image. The web builds the address with `api.captureImageUrl` and uses it in an `<img>` and a link, never through the typed client.
- Code: `apps/server/src/http/routes/vision-review.ts` (`visionReviewRouter`), `apps/server/src/db/repos-vision.ts` (`getBytes`), `apps/web/src/api.ts` (`captureImageUrl`)

## Known limits
- Mean reversion's open points of the page: `docs/superpowers/followups/2026-11-17-pending-vision-review-followups.md`; Infinite Buying's: `docs/superpowers/followups/2026-12-01-ib-vision-review-followups.md`.
