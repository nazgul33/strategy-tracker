# IB: Screenshot intake, labels and possible-duplicate marks
Scope: how the fills of a broker screenshot become waiting rows of an IB run, and how each waiting row is matched, labelled and marked as a possible duplicate.
Read with: [pending.md](pending.md), [vision-review.md](vision-review.md), [States](states-more.md#waiting-screenshot-row).
Main code: `apps/server/src/domain/ib/capture.ts`, `apps/server/src/domain/ib/capture-match.ts`, `apps/server/src/domain/ib/pending-labels.ts`, `apps/server/src/domain/ib/pending-days.ts`, `apps/server/src/domain/ib/pending-dups.ts`, `apps/server/src/domain/ib/pending-list.ts`, `apps/server/src/db/repos-ib-pending.ts`

Routing (which run or strategy a screenshot is for, the Telegram strategy question, the upload route and the vision time limit) is shared: see [capture-and-bot.md](../../shared/capture-routing.md#one-routing-core-for-telegram-and-the-web) and, for the upload route, [capture-upload.md](../../shared/capture-upload.md#post-apicaptures-the-web-upload). This file starts where the routed fills reach an IB run (the capture event `ib-outcome`).

## The intake writes waiting rows and books nothing
`ingestIbCapture` takes the fills of one screenshot for one IB run:
1. Before the run lock, only the fills whose ticker is the run's ticker are taken; a stray fill never becomes a row under the wrong ticker.
2. Then, inside the run lock (`withRunLock`), the capture is claimed by the SHA-256 of the image (`claimCapture` with status `parsed`). A screenshot that already produced rows for the run is a `duplicate` whatever became of them (`ibPendingRepo.hasAnyForCapture`: a row in any status counts), and nothing else happens. A seen screenshot that produced no row is read again onto its capture.
3. The fills are matched against the run's booked fills, waiting rows and rejected rows (confirmed rows are not entries: their fills are among the booked ones), see [the matching](#matching-against-what-the-run-has). A dropped fill writes no row.
4. Each kept fill is labelled and its shown mark worked out before any row or image is written (see [the reply](#the-reply-to-a-screenshot)), so a failed read leaves no row; only the claim's capture row is written by then.
5. The kept fills are written as rows of `ib_pending_fills` with status `pending` (`capture_id`, side, shares, price, fee, `filled_on`, `date_read`, `dup_price`, `order_price` and status; `order_kind` is set by an edit and `broker_fill_id` only on a [broker row](../../platforms/orders-and-fills.md); no copy of what was read: that is the row's `capture_reads` row, see [vision-review.md](vision-review.md#a-waiting-row-remembers-what-was-read)). A fill with no date read gets the day the screenshot arrived (`today`) as `filled_on` and `date_read` false. An order price of 0 or one that cannot be read (a market order shows 0) is stored as null (`knownOrderPrice`). The fee read is stored in cents, null when none was read.
6. The image is stored (`storeCaptureImage`) only when at least one row was written.
7. With a `call` in its deps (the vision call that read the screenshot) every fill taken for this run is also recorded as a `capture_reads` row ([the record](../../shared/vision-records.md#a-read-capture_reads)), written by `ibPendingRepo.insertMany(rows, reads)` in the rows' transaction (a read that fails leaves no row): a kept fill is a `row` read linked to its waiting row (`pending_strategy` `ib`), a dropped fill a `duplicate` read that cites the entry it was dropped against (`matchIbFills` answers `drops`: the entry's kind `booked`, `waiting` or `rejected`, id, day, shares, price and order price) and has no row. The read keeps the order price as read (`order_price` with `order_price_read` true, a market order's 0 included), unlike the row. The claim sets `captures.vision_call_id` (a capture read again takes the newest call's); a `duplicate` screenshot writes no reads, and a screenshot whose fills were all dropped writes its reads with no row. Without a `call` nothing is recorded.

Nothing from a screenshot is booked by itself: its fill appears in `ib_fills` only through the press ([confirm-checked.md](confirm-checked.md#a-screenshot-day-is-one-write)).
- Code: `apps/server/src/domain/ib/capture.ts` (`ingestIbCapture`, `IbCaptureOutcome`), `apps/server/src/domain/capture-claim.ts` (`claimCapture`), `apps/server/src/domain/ib/capture-match.ts` (`knownOrderPrice`, `matchIbFills`), `apps/server/src/domain/capture-reads.ts` (`readOfFill`, `linkReads`), `apps/server/src/db/repos-ib-pending.ts` (`insertMany`, `hasAnyForCapture`), `apps/server/src/wire/capture-route.ts` (`ib-outcome`)
- Tests: `apps/server/test/ib-capture.test.ts`, `apps/server/test/ib-capture-reads.test.ts`, `apps/server/test/db-intake-reads.test.ts`, `apps/server/test/capture-route-scope.test.ts`, `apps/server/test/capture-route-pin.test.ts`, `apps/server/test/wire-capture-ib.test.ts`, `apps/server/test/wire-capture-queue-ib.test.ts`, `apps/server/test/db-ib-pending.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 3, "Intake")

## The figures vision read are bounded before the intake
`validateFill` (shared by the three strategies) leaves out of the extraction, like any unreadable row, a row with:
- a price of 0 (`0`, `0.00`, any run of zeros);
- a price with more than 9 digits before the point;
- shares above 1,000,000,000;
- a fee with more than 7 digits before the point (a fee of 0 stays allowed).

A screenshot with no valid row is `empty`. The rows left out are counted on the vision call's record (`vision_calls.invalid`, from the extraction's `refused`), not in the reply, and the intake does not throw on these figures.
- Code: `packages/ingest/src/extract.ts` (`validateFill`, `MAX_ORDERED_SHARES`, `PRICE_RE`, `FEE_RE`, `ZERO_RE`), `apps/server/src/wire/capture-route-record.ts` (`readCall`)
- Tests: `packages/ingest/test/extract.test.ts`

## The reply to a screenshot
The outcome is `duplicate` or `{ waiting, dropped, possibleDuplicates, labels }`:
- `waiting`: the rows written; `dropped`: the fills the matching dropped.
- `labels`: the count of each [label](#the-label-of-a-waiting-row) of the rows written.
- `possibleDuplicates`: the number of the new rows that the view will show marked as a possible duplicate, not the number of marks stored with them. `ingestIbCapture` works it out with `shownMarks` (the stored mark, else `currentMarks`, else `looseMarks`, see [the marks](#the-possible-duplicate-mark)) over the rows that wait on the new rows' days and the new rows (given the ids they will get: above every existing waiting id, in insert order), against the fills booked for those days, before any row is written. The labels are worked out the same way, over the same rows. `listIbPendingPlaced` calls the same function, so the reply and the view agree.

Telegram words the outcome with `ibCaptureMessage` ([the screenshot reply](telegram.md#the-screenshot-reply)). The web upload dialog shows the same counts (`ibOutcomeLines`), linking the run's Pending tab.
- Code: `apps/server/src/domain/ib/capture.ts` (`ingestIbCapture`), `apps/server/src/domain/ib/pending-dups.ts` (`shownMarks`), `apps/server/src/wire/ib-capture-message.ts` (`ibCaptureMessage`), `apps/web/src/uploadlines.ts` (`ibOutcomeLines`)
- Tests: `apps/server/test/ib-capture.test.ts`, `apps/server/test/wire-ib-capture-message.test.ts`, `apps/web/src/uploadlines.ib.test.ts`

## Waiting rows hold nothing
No job, no order computation and no cycle step reads `ib_pending_fills`. The run detail, the runs list, the dashboard and `/status` only count them (see [the counts](pending.md#the-counts)). A write that would end a cycle by also booking earlier assumed days reads the waiting rows' dates: a row on one of those days blocks that end (`rows-waiting`). A parked Telegram photo, unlike a waiting row, still holds the next cycle step of every active VR run.
- Code: `apps/server/src/db/repos-ib-pending.ts` (`countPending`), `apps/server/src/domain/ib/booking.ts` (`waitingDaysOf`), `apps/server/src/domain/ib/cycle-end.ts` (`settleFirstEnd`)

## Matching against what the run has
`matchIbFills` is IB's own, frozen matcher; it shares no code with VR's `matchVrFills`, and a change to VR's rules does not reach it. The fills are matched against the run's booked, waiting and rejected entries by side, date, shares, price and the order price read from the screenshot. An order price counts as known only when it is present and above 0 (a market order shows 0); a typed fill has none. An undated fill is matched on the day the screenshot arrived. In IB every LOC order of a side fills at the same close and every ladder row is one share, so an incoming fill and an entry of the same side, day, shares and price whose order prices are both known and differ is the normal case: it is kept unmarked (there is no mark for it).

- **Drops first**, and only drops use an entry up (one entry cancels one fill). Three passes over the incoming fills in a canonical order (by side, date, dated or not, shares, price, order price, fee; never the order of the rows in the screenshot): same side, date, shares and price with (1) both order prices known and equal, (2) the fill's known and the entry's unknown, (3) the fill's unknown, whatever the entry's. Entries are tried booked first, then waiting, then rejected (the matcher sorts them itself). Rejected rows drop like any other entry.
- **Marks** next, for every kept fill, under [VR's rule](../vr/capture.md#matching-against-what-the-run-already-has) that a mark drops nothing and uses no entry up. The first that finds an entry gives the mark, `dup_price` being that entry's price: (A) same side and date and both order prices known and equal, whatever the shares and price (the same order read twice with a misread, or a partial fill), against any entry, one already used by a drop and a rejected one included; (C) same side, date and shares, another price, either order price unknown, against an entry no drop used that is not a rejected one (a rejected row marks only where both order prices are known).
- **Twins** last: kept fills of one screenshot with the same side, date and known order price are most likely one row read twice; in canonical order the first of each group stays as it is and every other one still unmarked is marked, citing the first's price. A dropped fill does not lead a group. Nothing is dropped or used up by this.

The kept rows come back in screenshot order. A mark is the safe direction: the view makes a marked row on a `new` or `differs` line hand only, so the press books it only when the owner ticks it by hand, unless a typed fill [explains the mark](confirm-checked.md#a-day-with-screenshot-rows-pairs-its-rows-with-the-days-booked-fills).
- Code: `apps/server/src/domain/ib/capture-match.ts` (`matchIbFills`, `existingEntry`, `rowAsFill`, `IbExisting`, `IbMatch`)
- Tests: `apps/server/test/ib-capture-match.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 3, "Intake" rule 2), `docs/superpowers/specs/2026-11-26-vr-capture-design.md` ("VR intake" rule 2, the rules IB's copy started from)

## The label of a waiting row
A waiting row has one of six labels: `as-expected`, `differs`, `already-booked`, `not-expected`, `no-orders`, `not-checked` (`labelRows`). The label is computed on every read and never stored, whether the day is settled, assumed or flagged. Its inputs, per day of the rows:
- The orders of the row's day: [the stored plan](day-plan.md) of that trade date with its take-profit judged by the day's candles, whatever cycle it was fixed in. `loadDaysExpected` reads the parts through `ibDayPlanRepo.forDates`, the cancel marks through `ibDayCancelRepo.listFrom` and the candles through `priceBarRepo.barsOn`, one read each for all the days it labels, and judges each day with `judgeDay`. The stored closes are read from the same first day as `loadIbParts` (`closesFromOf`: 20 days before `assume_from`, the first cycle's start for a run created after migration 0023; a run with a null `assume_from` reads all stored closes; a first labelled day before that start, or less than 10 days after it, reads from 10 days before that day), so a day's `before` is the newest stored close before it however many days back, as `earlyDaysOf` finds it.
- What the day's stored close and high imply for each order: `ibAssumeDay` with the take-profit judgement, the prices read in the day's own share basis by `dayPrices`. The labels judge a day of any status or cycle that has a stored close.
- The fills booked for that day.

A day with no plan, a [cancelled day](day-cancel.md#a-cancelled-day-has-no-orders-for-any-reader), a plan with no order or one with a part that cannot be read is `no-orders` for every row (a day the labeller was not given counts so too). A day with orders and no stored close is `not-checked` (see [a day not checked yet](#a-day-not-checked-yet)). Fill prices never matter.
- Code: `apps/server/src/domain/ib/pending-labels.ts` (`labelRows`, `IB_PENDING_LABELS`, `IbDayExpected`), `apps/server/src/domain/ib/pending-days.ts` (`loadDaysExpected`), `apps/server/src/domain/ib/load.ts` (`closesFromOf`), `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`, `dayPrices`), `packages/strategies/src/ib/assume.ts` (`ibAssumeDay`)
- Tests: `apps/server/test/ib-pending-labels.test.ts`, `apps/server/test/ib-pending-labels-booked.test.ts`, `apps/server/test/ib-pending-labels-candles.test.ts`, `apps/server/test/ib-pending-days.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 3, "Labels")

## How a checked day's rows take its orders
Per day (`labelDay`), first the orders that the day's booked fills answer are set aside ([`answerOrders`](#loose-booked-fills): same side and order kind, and the order price when the fill has one; a fill with no order kind answers none); they are not available to a waiting row. Every other order matches at most one row. The day's rows are taken in ascending id, in these passes, each pass over every row still unlabelled:
1. A row with an order price takes the unused order of its side with that price that was assumed filled with its shares: `as-expected`.
2. A row with no order price takes an unused filled order of its side and shares, whatever its price or type: `as-expected`.
3. A row with an order price takes an unused order of its side with that price whatever its outcome, preferring the one with the row's own shares: `differs`.
4. A row with no order price takes the unused take-profit order of its side with its shares, whatever its outcome: `differs` (a limit order that no stored price of the day reached is counted as not filled).
5. A row with no order price still unlabelled takes the first unused order of its side with its shares, whatever its outcome or kind: `differs`, and it books with that order's kind.
6. A row that an answered order would have matched (same side and, for a row with an order price, that price, preferring the order with the row's shares; for a row with none, its shares) is `already-booked`, with that order. An answered order is not used up here: it labels every such row.
7. Any other row is `not-expected`.

The exact passes run over all rows first, so a row that only differs never takes the order another row matches exactly.
- Code: `apps/server/src/domain/ib/pending-labels.ts` (`labelDay`, `answerOrders`)
- Tests: `apps/server/test/ib-pending-labels.test.ts`, `apps/server/test/ib-pending-labels-booked.test.ts`

## A day not checked yet
The rows of a day with orders and no stored close stay `not-checked`, but they name an order for its kind only (`labelUnchecked`; `loadDaysExpected` keeps the day's stored orders as `orders` for it, as judged by its candles alone). After the orders that booked fills answer are set aside, in ascending id:
1. a row with an order price takes the unused order of its side with that price, preferring the one with its shares;
2. then a sell with no order price takes the unused take-profit order when its shares equal the row's.

The labelled `order` has `outcome` and `fillPrice` null, so that a take-profit fill confirmed before the close is booked as one and leaves the rest of its day assumed. A row that names no order has none.
- Code: `apps/server/src/domain/ib/pending-labels.ts` (`labelUnchecked`), `apps/server/src/domain/ib/pending-days.ts` (`loadDaysExpected`)
- Tests: `apps/server/test/ib-pending-labels-unchecked.test.ts`, `apps/server/test/ib-pending-unchecked.test.ts`

## The possible-duplicate mark
The mark stored on a waiting row (`dup_price`, written by the intake's matching) says what the run had when the screenshot arrived. Every read of the waiting rows (`listIbPendingPlaced`, for the view and the press) works the marks out again for the rows that carry none (a broker row of an account run joins no mark run and shows none), with the intake's own rule against the fills booked now (`currentMarks`: `matchIbFills` with the booked fills that are not screenshot fills (source `capture`) as the only entries, over the unmarked rows): a row the rule would drop is shown as a possible duplicate at its own price, one it would mark at the cited price. Nothing is stored. So a fill typed by hand, or booked as assumed, after the screenshot arrived marks the rows that equal it; a fill booked from another waiting row (a screenshot fill) marks nothing, as the intake already judged two waiting rows to be two fills. A re-read that comes in after a screenshot fill is booked is caught by the intake's stored mark. The view holds a marked row on a `new` or `differs` line back (hand only, unless the mark is explained); a hand tick still books it. A marked row never pairs with a look-alike a screenshot booked; how it pairs with other fills is in [confirm-checked.md](confirm-checked.md#a-day-with-screenshot-rows-pairs-its-rows-with-the-days-booked-fills).

The view shows, per row, the first that exists (`shownMarks`): the stored mark, else the `currentMarks` one, else the [loose mark](#loose-booked-fills). A row's `dupPrice` (`IbPendingView`) is that price, null for none; the view shows it as the `mark` tag.
- Code: `apps/server/src/domain/ib/pending-dups.ts` (`currentMarks`, `shownMarks`), `apps/server/src/domain/ib/pending-list.ts` (`listIbPendingPlaced`)
- Tests: `apps/server/test/ib-pending.test.ts`, `apps/server/test/ib-pending-confirm-marks.test.ts`

## Loose booked fills
A booked fill of a day that the app cannot tie to one sent order is *loose*, and marks the waiting rows of its day and side. `answerOrders` is the one place that decides which booked fill answers which order, so labels and marks cannot drift apart. In ascending fill id, a fill with a kind takes the first unanswered order of its side and kind (and its order price, when it has one). A fill is loose when:
- it has no order kind;
- no unanswered order is left for it; or
- the order it answers has another share count than the fill.

On a day with orders and no stored close, the fills are tied to the day's orders, with no outcome, as `labelUnchecked` does; only a day with no orders for the labeller (`no-orders` above) makes every booked fill loose. `looseMarks` gives every waiting row of that day and side the price of the oldest (lowest id) loose fill of that day and side; `listIbPendingPlaced` uses it only for a row with no stored mark and no `currentMarks` mark. A screenshot fill (source `capture`) still answers its order, so the labels do not change, but it is never loose itself: it marks nothing. Nothing is stored, and no label changes. On a checked day, a typed 24-share `main` fill still answers the main order, so its row reads `already-booked` and the row of the other order is `as-expected` and marked. So the two rows of a day the owner booked as one total are both shown as possible duplicates and the view holds them back.
- Code: `apps/server/src/domain/ib/pending-labels.ts` (`answerOrders`, `looseMarks`), `apps/server/src/domain/ib/pending-dups.ts` (`shownMarks`)
- Tests: `apps/server/test/ib-pending-loose.test.ts`, `apps/server/test/ib-pending-confirm-marks.test.ts`

## Known limits
- A day with no orders makes every booked fill that is not a screenshot fill loose, so each new row of that side is marked: `docs/superpowers/followups/2026-12-01-ib-vision-review-followups.md`; [the two-step day followups](../../../superpowers/followups/2026-12-31-ib-two-step-day-followups.md#known-limits).
- Screenshot dates are read as New York dates; a broker that dates fills in Korean time can show a fill a day late: `docs/superpowers/followups/2026-11-30-ib-screenshot-intake-followups.md`.
