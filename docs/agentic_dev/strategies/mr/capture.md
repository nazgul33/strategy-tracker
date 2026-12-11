# MR: Screenshot fills
Scope: what happens to a broker screenshot taken in for a mean-reversion run: the split by ticker, the capture row and re-sent screenshots, duplicates and conflicts, correction proposals, the pending row and its flags, confirm and reject (web and Telegram Yes / No), and the MR side of vision review.
Read with: [Booking](booking.md), [Edits, deletes and recalculation](edits.md), [Engine](engine.md), [States](states.md), [Web pages, pending fills](web-pending.md), [Telegram](telegram.md), [Routes](api.md), [capture-and-bot.md](../../shared/capture-and-bot.md), [vision-review.md](../../shared/vision-review.md).
Main code: `apps/server/src/domain/booking.ts`, `apps/server/src/domain/capture-claim.ts`, `apps/server/src/domain/capture-dedup.ts`, `apps/server/src/domain/capture-corrections.ts`, `apps/server/src/domain/pending-flags.ts`, `apps/server/src/domain/confirm-pending.ts`, `apps/server/src/domain/vision-review.ts`, `apps/server/src/wire/capture.ts`, `apps/server/src/wire/capture-pending-message.ts`.

## How a screenshot reaches an MR run
The shared routing ([capture-and-bot.md](../../shared/capture-and-bot.md)) hands an MR run the fills of its own ticker: a pinned run (any status) its own ticker's fills, a screenshot scoped to `mr` each ticker group whose ticker has exactly one active MR run. The take-in is `ingestCapture(runId, image, extract, deps)`, with `today` the day the screenshot arrived; its answer is the routing's `outcome` event. A read that failed or found no fill never reaches it.
- Code: `apps/server/src/wire/capture-route.ts` (`makeCaptureRouting`), `apps/server/src/domain/booking.ts` (`ingestCapture`)
- Tests: `apps/server/test/capture-route.test.ts`, `apps/server/test/wire-capture-routing.test.ts`
- Spec: `docs/superpowers/specs/2026-11-11-capture-auto-split-design.md`

## What the extractor hands over
The extractor (shared by the three strategies) gives each fill a side, ticker, shares, price and, when read, a fee, a date and three order values. Mean reversion relies on these rules of it: the ticker loses a trailing `.N`, `.O` or `.A` exchange code (`SOXL.N` reads `SOXL`, `BRK.B` stays); the date is kept only when it is a `YYYY-MM-DD` that is a real day within 45 days of the read's day (the prompt is told the day, to resolve dates without a year), and is otherwise dropped while the fill is kept; `orderType` (the order-type column as shown) is kept when it is 1 to 32 characters after trimming, `orderPrice` when it matches the price pattern once commas are stripped (`0.0000` is kept), `orderedShares` when it is a whole number from 1 to 1 000 000 000. A value that fails its test is dropped and never makes the fill invalid. The fill's own shares, price and fee are read only from a string or a number (commas stripped), and shares only as digits (`0x10` and `1e3` drop the fill); a fill with a boolean, an array, an object or a null in shares or price is dropped by `normalizeFill`, and so is one with a boolean, an array or an object in a fee; a null or absent fee means no fee and keeps the fill. The date-range view shows a bare `매수` / `매도` as the order type and no order price or ordered shares. The read asks for at most 4096 output tokens.
- Code: `packages/ingest/src/extract.ts` (`normalizeFill`, `extractFills`, `validateFill`), `apps/server/src/wire/capture-route.ts` (`makeCaptureRouting`)
- Tests: `packages/ingest/test/extract.test.ts`, `packages/ingest/test/extract-order.test.ts`
- Spec: `docs/superpowers/specs/2026-11-15-trade-date-edit-and-capture-design.md` (Ingest), `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (1, Amendments)

## The capture row and a re-sent screenshot
`ingestCapture` hashes the image (SHA-256 of its base64 text) and, under the run lock, runs from the claim through the pending inserts, so two screenshots of the same trades for one run cannot both insert them. `claimCapture` looks up the `captures` row of this run and hash:
- It has a `pending` row in `mr_pending_fills` or an `open` correction in `mr_fill_corrections`: the upload is `duplicate` and nothing is written.
- It has neither (its rows were rejected or confirmed, its read failed, or it yielded only duplicates or conflicts): the row is reused, its status set to `parsed` (`unparseable` for a failed read) and the new rows attach to it. When it already has a `confirmed` row and the read yields fresh rows, the outcome carries `bookedEarlier`.
- There is none: a new row is inserted with that status; an insert that loses a race is `duplicate`.

After the claim a read that is not ok answers `rejected` (only a direct caller gets there: the routing stops a failed read earlier).
- Code: `apps/server/src/domain/booking.ts` (`ingestCapture`, `sha256`), `apps/server/src/domain/capture-claim.ts` (`claimCapture`)
- Tests: `apps/server/test/capture-claim.test.ts`, `apps/server/test/booking-capture-reupload.test.ts`
- Spec: `docs/superpowers/specs/2026-11-15-capture-reupload-design.md`, `docs/superpowers/specs/2026-11-15-fill-corrections-design.md` (Capture flow)

## Duplicates and conflicts
`matchCapturedFills` compares the fills read with the run's booked fills and its `pending` rows (a rejected row does not count, so a rejected trade comes back when captured again), each read fill dated `date ?? today`:
1. Exact: the key `side|ticker|shares|price|date`, the price canonical (`58.32` equals `58.3200`), counted as a multiset over the booked fills and pending rows. A read fill whose key still has a count is a duplicate: it is dropped and uses up one count and its loose twin. This pass runs over the whole list first, so a fill whose price differs can never take an exact match's place.
2. Loose: a remaining fill whose `side|ticker|shares|date` matches a remaining booked fill or pending row (booked fills first) is a conflict, the same trade read at another price: it gets no pending row, carries the read price and fee and cites the fill or the row.
3. Any other fill is fresh.

A fee difference never matters, and a different date is a different trade. With nothing fresh and no conflict the answer is `duplicate`, and the capture row stays `parsed`.
- Code: `apps/server/src/domain/capture-dedup.ts` (`matchCapturedFills`)
- Tests: `apps/server/test/booking-capture-dedup.test.ts`, `apps/server/test/db-capture.test.ts`
- Spec: `docs/superpowers/specs/2026-11-15-capture-dedup-design.md`, `docs/superpowers/specs/2026-11-15-capture-conflict-and-trade-date-design.md`

## Corrections proposed from a screenshot
`recordCorrections` runs right after the match, in the lock, and turns each conflict that cites a booked fill into a correction proposal: an `mr_fill_corrections` row with the fill, the capture, a snapshot of the fill (side, ticker, shares, date, price, fee), the read price as `proposed_price` and the read fee as `proposed_fee` (null: keep the booked fee). Among the corrections for the same fill and proposed price that are `open` or `dismissed`, only those whose snapshot still matches the fill count: an open one is reused (no second row), else a dismissed one blocks a new one (a dismissal means "the booked price is right"), else a new `open` row is inserted. An `applied` correction never blocks, a hand edit of the fill makes the earlier rows stale so that they block nothing, and another proposed price is another correction. A cited fill that is gone is marked `fill-gone` and nothing is inserted. A conflict with a pending row gets no correction: the operator fixes that row's price. Applying and dismissing: [Edits](edits.md#applying-or-dismissing-a-correction).
- Code: `apps/server/src/domain/capture-corrections.ts` (`recordCorrections`), `apps/server/src/domain/correction-types.ts` (`isCorrectionStale`), `apps/server/src/db/repos.ts` (`listBlocking`)
- Tests: `apps/server/test/booking-capture-corrections.test.ts`
- Spec: `docs/superpowers/specs/2026-11-15-fill-corrections-design.md`, `docs/superpowers/specs/2026-11-15-fill-corrections-followups-design.md`

## The pending row
Each fresh fill becomes an `mr_pending_fills` row with status `pending`: the run, the capture, the side, ticker, shares, price and fee read (cents; null when none was read) and `filled_on`, the date read or else today. The vision snapshot is written with it and never changed: `detected_side`, `detected_shares`, `detected_price`, `detected_filled_on` (null when no date was read, not the substitute), `detected_fee`, `detected_order_type`, `detected_order_price`, `detected_ordered_shares` and `detected_at` (the day of the read; its presence marks a row that has a snapshot). `fee_override` stays null until a confirm writes it. The row's ticker is shown only: booking checks it against the run's and stores the run's. Once at least one row was inserted the screenshot is stored (`storeCaptureImage`, see [capture-and-bot.md](../../shared/capture-and-bot.md)); a capture with no row (duplicates or conflicts only) stores none.
- Code: `apps/server/src/domain/booking.ts` (`ingestCapture`), `apps/server/src/db/schema.ts` (`mrPendingFills`)
- Tests: `apps/server/test/booking-capture-order.test.ts`, `apps/server/test/capture-image.test.ts`
- Spec: `docs/superpowers/specs/2026-11-16-pending-vision-review-design.md` (Data model), `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (2)

## Flags on a pending row
- `needsBucket`: a dry run of the sell matcher (`rowsNeedingBucket`, which writes nothing) finds that the sell would answer `choose-bucket` now. Never for a buy or a row dated after today; a failing read is logged and flags nothing. It runs in the capture's lock after the screenshot is stored, and again on every `GET /api/pending`, per run with that run's current state (no flag when the run is gone): a hint that can go stale, since the booking decides again.
- Bucket choices (`heldBuckets`, `mergeableBuckets` on each row of `GET /api/pending`): what tells one bucket from another, so a required choice can be made from the list. Each entry has `index`, `shares`, `buyPrice` and `boughtOn` (the bucket's buy price in myriadths and its buy date). On a sell row `heldBuckets` also has `target` and `stop` (the sell-limit and stop orders planned for that bucket and dated the row's `filledOn`, open or stale; an open one over a stale one, then the later; null when none) and `matchesOrder`; on a buy row `mergeableBuckets` has them null and false. `matchesOrder` is computed on the server from the screenshot's order evidence: a bucket has an order of that day whose kind is the typed kind (when typed), whose limit equals the order price (when it is above 0) and whose shares equal the ordered shares (when read); nothing is marked when no order price above 0 and no ordered shares were read, nor when every one of several buckets fits. The same orders read serves `needsBucket`; a row dated after today, a buy row, or a failing read has no order data. A run whose state cannot be read is logged (`pending bucket state failed`) and its rows are listed with empty bucket lists and `needsBucket` false; the other runs are unaffected.
- `dateAfterToday`: the row's date is after today. The date is kept as read (`filled_on` and `detected_filled_on`), and a confirm is refused with `fill-date-in-future` until it is changed.
- `mergeHint`: a buy row of a capture that produced two or more buy rows, whatever their dates; the operator picks the bucket on the web.
- A substituted date: no date was read (`detectedFilledOn` null), so the row carries today.

A row with any of these is sent on Telegram without Yes / No buttons, with one line per reason (`capture-date-substituted`, `capture-date-after-today`, `capture-needs-bucket`, `capture-buys-several`) pointing to the web Pending view.
- Code: `apps/server/src/domain/pending-flags.ts` (`rowsNeedingBucket`, `readPendingBuckets`), `apps/server/src/domain/pending-buckets.ts` (`heldChoices`, `mergeableChoices`), `apps/server/src/domain/sell-attribute.ts` (`sellNeedsChoice`), `apps/server/src/wire/capture-pending-message.ts` (`pendingMessage`), `apps/server/src/http/routes/pending.ts` (`pendingRouter`)
- Tests: `apps/server/test/pending-flags.test.ts`, `apps/server/test/pending-buckets.test.ts`, `apps/server/test/http-pending-bucket-choices.test.ts`, `apps/server/test/booking-capture-order.test.ts`, `apps/server/test/http-pending-routes.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (5, 6, Amendments), `docs/superpowers/specs/2026-11-25-buy-add-to-bucket-design.md`

## What Telegram says about a capture
`ingestCapture` answers `duplicate`, `rejected`, `{ pending }` or `{ pending, conflicts }` (either may carry `bookedEarlier`) or `{ conflicts }`. Telegram answers `duplicate` with `duplicate-capture` (every fill is booked or pending already) and `rejected` as an empty read. For the others, in this order: `capture-conflicts-head` when there are both rows and conflicts; one line per conflict (`capture-conflict` for a booked fill whose correction is listed in Pending, `capture-conflict-dismissed` when that correction was dismissed before, `capture-conflict-gone` when the fill no longer exists, `capture-conflict-pending` for a pending row); `capture-booked-earlier` when the reused capture had a booked row (the warning is per capture, not per fill); then one message per row (`capture-booked`, with its date).
- Code: `apps/server/src/wire/capture.ts` (`makeCaptureHandlers`)
- Tests: `apps/server/test/wire-capture-photo.test.ts`, `apps/server/test/wire-capture-routing.test.ts`
- Spec: `docs/superpowers/specs/2026-11-15-capture-conflict-and-trade-date-design.md` (Reporting), `docs/superpowers/specs/2026-11-15-fill-corrections-design.md` (Telegram)

## Confirming a pending fill
`confirmPendingFill(id, overrides, deps, { keepImage })`, from `POST /api/pending/:id/confirm` (body `{ overrides, keepImage }`) or a Telegram Yes. A first read finds the row among the pending ones (none: `pending-not-found-or-not-pending`, 409 `not-pending` on the web), then the overrides are checked: `side` is `buy` or `sell` (`invalid-side`) and `feeCents` a whole number of at least 0 or `null` (`invalid-fee`), both 422 on the web. Under the run lock the row is read again; its ticker must be the run's (`ticker-mismatch`, 409); then `bookUnlocked` books it with source `capture`, writing a requested keep (`setKeep`, passed as `beforeWrite`) once every refusal has passed and right before the row's flip (when that write fails the confirm fails as a whole, nothing booked): the overridden or read side, shares, price and date, the fee (`feeCents` absent: the read fee; a number: it; `null`: recomputed from the cost), the given `bucketIdx` (none: automatic), the row's order values for a sell (which the fill then stores: [What a booked fill remembers](booking-orders.md#what-a-booked-fill-remembers)), and the fee-override kind (`none`, `cleared`, `set`) the row is flipped with. A side override switches the booking to the other branch. A booking refusal (a bad or future date included) writes nothing, the keep flag too: the row stays pending, the screenshot is not kept by that call, and the answer is 422 with its code; a lost flip race alone refuses after the keep, which stays raised. A later confirm or reject decides the keep. Still in the lock, after the booking, the review record is written ([The MR side of vision review](#the-mr-side-of-vision-review)); a failure there is logged and the confirm answers `{ ok: true, archived: false }`. The booking notices follow once the lock is released.
- Code: `apps/server/src/domain/confirm-pending.ts` (`confirmPendingFill`), `apps/server/src/domain/booking.ts` (`BookInput`), `apps/server/src/http/routes/pending.ts` (`pendingRouter`)
- Tests: `apps/server/test/booking-confirm-overrides.test.ts`, `apps/server/test/confirm-keep-order.test.ts`, `apps/server/test/http-pending-confirm.test.ts`
- Spec: `docs/superpowers/specs/2026-11-16-pending-vision-review-design.md` (Server surface), `docs/superpowers/specs/2026-11-12-manual-fill-ticker-design.md`, `docs/superpowers/decisions/2026-11-22-followup-issues.md` (ruling 10)

## Rejecting a pending fill
`rejectPendingFill`, from `POST /api/pending/:id/reject` (body `{ keepImage }`) or a Telegram No: a row that is not pending answers null (409 `not-pending`). Under the run lock the row is read again, a requested keep is written first, the row flips to `rejected` (a lost race: null), then the review record is written; a failure there answers `archived: false`. What a later read of the same trade does: [Duplicates and conflicts](#duplicates-and-conflicts).
- Code: `apps/server/src/domain/confirm-pending.ts` (`rejectPendingFill`)
- Tests: `apps/server/test/vision-review-reject.test.ts`, `apps/server/test/http-pending-routes.test.ts`
- Spec: `docs/superpowers/specs/2026-11-16-pending-vision-review-design.md` (Lifecycle)

## Telegram Yes and No
An unflagged row is sent with two buttons, Yes (`yes:<id>`) and No (`no:<id>`); the answer goes to the chat the button was pressed in. Yes confirms with no overrides and never keeps the screenshot, then answers `booked` with the bucket the booking wrote on the row (`booked-no-bucket` should it be missing); a refusal answers its own line (`CONFIRM_ERROR_KEYS`: `confirm-err-choose-bucket`, `confirm-err-fill-date-in-future`, `confirm-err-already-handled` and the rest; any other code `confirm-err-unknown`). No rejects without keeping the screenshot and answers `rejected-line`, or `confirm-err-already-handled`.
- Code: `apps/server/src/wire/capture.ts` (`makeCaptureHandlers`, `CONFIRM_ERROR_KEYS`), `packages/telegram/src/bot.ts` (`buildPendingKeyboard`)
- Tests: `apps/server/test/wire-capture-confirm.test.ts`
- Spec: `docs/superpowers/decisions/2026-11-22-followup-issues.md` (ruling 7)

## The MR side of vision review
Every confirm and reject of a row that has a capture writes one frozen `mr_vision_reviews` record (`freezeReview`; insert-or-ignore, unique by `pending_fill_id`): run, capture, row, ticker, `outcome` (`confirmed` or `rejected`), the detected side, shares, price, date and fee from the snapshot, the final ones (the booked values; all null for a reject), `edited` and `fee_overridden`. Then, in the same lock span: a requested keep (written by the booking itself, after its refusals and before the pending row's flip) is sticky and never lowered; when the capture has no `pending` row left and is not kept, its screenshot and its `mr_vision_reviews` records are deleted. So a Keep on the last row of a screenshot still shows what happened to the rows resolved before it.

`edited` (`isEdited`) is false for a reject and for a row without a snapshot (`detected_at` null). Otherwise it is true when the side, shares, price or date differs from the detected value (a value vision missed and the operator filled in counts), or when the fee differs and counts: the fee counts only when the confirm carried `feeCents`, and a `feeCents` of `null` (recompute) counts only when vision read a fee. `fee_overridden` is true whenever the confirm carried `feeCents`, `null` included, and false for a reject.

At boot `refreezeKept` rebuilds the record of each resolved row of a kept screenshot that has none (a crash between the flip and the freeze) from the row's booked values and its `fee_override` (`none` or null: no override; `cleared`: `null`; `set`: the booked fee), so it comes out as the live confirm wrote it, with the boot time as `created_at`. A screenshot whose rejected row is read again keeps its first bytes and its keep flag, and its records of both readings stay.
- Code: `apps/server/src/domain/vision-review.ts` (`resolveReview`, `freezeReview`, `isEdited`, `refreezeKept`), `apps/server/src/wire/boot-sweeps.ts` (`runBootSweeps`)
- Tests: `apps/server/test/vision-review.test.ts`, `apps/server/test/vision-review-fee.test.ts`, `apps/server/test/refreeze-kept.test.ts`, `apps/server/test/db-vision-review.test.ts`
- Spec: `docs/superpowers/specs/2026-11-16-pending-vision-review-design.md` (Lifecycle), `docs/superpowers/specs/2026-11-23-emptied-bucket-legs-and-test-split-design.md` (#77)

## MR's Vision review list and delete
The shared page ([vision-review.md](../../shared/vision-review.md)) reads MR's entries from `GET /api/vision-reviews`: one per kept screenshot that has an `mr_vision_reviews` record (`listKept`, the filter in SQL), in the shared entry shape. `DELETE /api/vision-reviews/:captureId` deletes, in one transaction, the MR records and the screenshot of a kept capture that has an MR record and answers `{ ok: true }`; a screenshot that is not kept (still the evidence of a pending row, swept by the lifecycle above), one with no MR record, an unknown id and a malformed one answer 404 `not-found` with nothing deleted. The delete takes no run lock.
- Code: `apps/server/src/http/routes/vision-review.ts` (`visionReviewRouter`), `apps/server/src/db/repos-vision.ts` (`listKept`, `discard`)
- Tests: `apps/server/test/vision-review.test.ts`, `apps/server/test/db-vision-review.test.ts`
- Spec: `docs/superpowers/specs/2026-11-16-pending-vision-review-design.md` (Server surface)

## Removed or legacy
- A pending row from before the snapshot (`detected_at` null) has no detected values: `GET /api/pending` gives it `detected: null` and it is never `edited`. A row decided before `fee_override` existed has it null and rebuilds as "no override".
- `captureRepo.hasHash` and the insert of a `duplicate` capture row are gone: `findByHash` and the reuse of the row replace them.

## Known limits
Details: `docs/superpowers/followups/2026-11-17-pending-vision-review-followups.md`, `docs/superpowers/specs/2026-11-15-capture-reupload-design.md` (Known limitations).
- The target, stop and order match of a bucket choice are read for the row's stored date; a date typed on the web row does not change them until the list is read again, and a manual fill dialog option has the buy price and date only.
- The block on a date vision did not read is the web's: a hand-written confirm without `filledOn` books the substituted date.
- `fee_overridden` means "an override was present": a hand-written `feeCents: null` on a row with no fee read records `fee_overridden` true with `edited` false.
- A re-sent screenshot whose fills were confirmed is read again; only the dedup key, which holds the date, stops a second booking, so a date read missing or otherwise brings the trade back as a fresh row (with the `capture-booked-earlier` warning).
- A second, different screenshot that reuses an open correction does not keep its own capture live: sent again, it is read again and repeats the conflict line.
- The Vision review delete takes no run lock: a kept screenshot whose rejected row was captured again can lose its image while the new pending row still points at it (that row then reads `hasImage: false`).
