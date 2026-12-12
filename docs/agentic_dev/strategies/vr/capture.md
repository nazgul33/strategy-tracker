# VR: Screenshot fills
Scope: how fills read from a screenshot become waiting rows of a VR run, how they are matched against what the run has, edited, confirmed, rejected and confirmed all, how long the screenshot lives, and the hold waiting fills put on the next cycle step.
Read with: [books.md](books.md), [method.md](method.md), [states.md](states.md), [web.md](web.md), [telegram.md](telegram.md), [api.md](api.md).
Main code: `apps/server/src/domain/vr/capture.ts`, `apps/server/src/domain/vr/capture-match.ts`, `apps/server/src/domain/vr/pending.ts`, `apps/server/src/db/repos-vr.ts`, `apps/server/src/db/schema-vr.ts`, `apps/server/src/pipeline/vr-day.ts`

## How a screenshot reaches a VR run
VR fills are typed in on the run page ([books.md](books.md#typing-a-fill)) or arrive by screenshot: a Telegram photo or a web upload. Every screenshot names a run or a strategy; the routing (a pinned id and its lookup, [one routing core](../../shared/capture-and-bot.md#one-routing-core-for-telegram-and-the-web); a strategy's screenshot, each ticker to one active run, [scoped by strategy](../../shared/capture-and-bot.md#scoped-by-strategy-each-ticker-to-one-active-run)), the Telegram photo queue and its strategy question, the vision read and its limits are shared (`docs/agentic_dev/shared/capture-and-bot.md`). For VR, a screenshot handed in for the strategy `vr` is matched against the `active` VR runs. The VR intake gets the fills of the run's ticker, and the routing reports a `vr-outcome` event (run, ticker, outcome). VR fills are never confirmed on Telegram: they wait on the run page's Pending tab.
- Code: `apps/server/src/wire/capture-route.ts` (`activeCandidates`, `pinnedCandidate`, `makeCaptureRouting`)
- Tests: `apps/server/test/capture-route-vr.test.ts`
- Spec: `docs/superpowers/specs/2026-11-26-vr-capture-design.md` (Routing; superseded in part by `docs/superpowers/specs/2026-11-29-strategy-menus-design.md`)

## The intake
`ingestVrCapture` keeps only the fills whose ticker equals the run's ticker exactly (a stray fill never becomes a row under the wrong ticker) and, under the run lock:
1. claims the screenshot ([same screenshot again](#same-screenshot-again)); a duplicate answers `duplicate` and writes nothing;
2. reads the entries: the run's booked fills, its waiting rows and its rejected rows (confirmed rows are not entries: their fills are among the booked ones);
3. matches the fills against them ([matching](#matching-against-what-the-run-already-has)) and writes the kept ones as `vr_pending_fills` rows with status `pending`, in one transaction;
4. stores the screenshot only when at least one row was written (an image over 8 MiB is not stored and a failed store is logged; neither blocks the rows).

Nothing from a screenshot is booked by itself: a waiting row becomes a `vr_fills` row (source `capture`) only when it is confirmed. A row carries the fill's side, shares and price, the fee read (in cents; null when none was read: it is computed from the run's trade cost at confirm), the date read or, for a fill with no date in the screenshot, the day the screenshot arrived (`receivedOn` of a parked Telegram photo, else today) with `date_read` false, the possible-duplicate price `dup_price` (null when not marked) and the order price read (null when the view shows none or shows 0). A fill dated after today is kept as read. The outcome is `duplicate` or `{ waiting, dropped, possibleDuplicates }` (rows written, fills dropped, rows written with a mark).
- Code: `apps/server/src/domain/vr/capture.ts` (`ingestVrCapture`, `VrCaptureOutcome`), `apps/server/src/domain/capture-image.ts` (`storeCaptureImage`, `MAX_IMAGE_BYTES`), `apps/server/src/db/repos-vr.ts` (`insertMany`)
- Tests: `apps/server/test/vr-capture.test.ts`
- Spec: `docs/superpowers/specs/2026-11-26-vr-capture-design.md` (VR intake)

## Same screenshot again
The screenshot is known by the SHA-256 of its base64 text, per run (a `captures` row of the run with that hash). When this screenshot already produced at least one row for the run, in any status (waiting, confirmed or rejected), it is refused as a duplicate, whatever became of the rows: an edited row, or an undated fill sent again on a later day, could otherwise come back as a new row. A screenshot that produced no row (every fill dropped: its `captures` row stays, status `parsed`, with no image) is read again on its existing `captures` row.
- Code: `apps/server/src/domain/capture-claim.ts` (`claimCapture`), `apps/server/src/domain/vr/capture.ts` (`ingestVrCapture`), `apps/server/src/db/repos-vr.ts` (`hasAnyForCapture`)
- Tests: `apps/server/test/vr-capture.test.ts`
- Spec: `docs/superpowers/specs/2026-11-26-vr-capture-design.md` (VR intake, rule 1)

## Matching against what the run already has
VR screenshot fills are matched against the run's booked, waiting and rejected entries by side, date, shares, price and the order price read from the screenshot (the price of the broker's order, the rung price for a ladder order). An order price counts as known only when it is present and above 0 (a market order shows 0); a typed fill has none. An undated fill is matched on the day the screenshot arrived. Mean reversion's matcher (`apps/server/src/domain/capture-dedup.ts`) is not used by VR. For an incoming fill and an entry with the same side and date:

| | order prices both known and equal, or either unknown | both known and different |
| --- | --- | --- |
| same shares and price | dropped (see the group count and the market order below) | kept, marked |
| same shares, other price | kept, marked (citing the entry's price) | kept, plain: another rung |
| other shares | plain when either is unknown; marked when both are known and equal | kept, plain |

How the code settles it:
- **Drops first**, and only drops use an entry up (one entry cancels one fill). Three passes over the incoming fills in a canonical order (by side, date, dated or not, shares, price, order price, fee; never the order of the rows in the screenshot, so the result does not depend on it): same side, date, shares and price with (1) both order prices known and equal, (2) the fill's known and the entry's unknown, (3) the fill's unknown. Entries are tried booked first, then waiting, then rejected (the matcher sorts them itself), an entry with no order price before one with it. A market fill comes before a fill with no order price in the canonical order, so that it takes the entries with no order price first. Rejected rows drop like any other entry.
- **The group count** limits pass 3 against an entry whose order price is known. After passes 1 and 2, the fills of a lot (side, date, shares, price) that carry no order price drop against such entries only when they are at least as many as the unused entries of the lot with a known order price (a multi-day view of five rungs at one price drops all five); with fewer, the fill may be a new rung and is marked instead (see mark D). An entry with no order price always takes such a fill.
- **A market fill** (an order price that reads 0, not an empty or unreadable one) drops only against an entry with no order price (a typed fill, or a market fill stored with none). Against an unused entry of the same lot with a known order price it is marked (mark D).
- **Marks** next, for every kept fill: a mark never drops a fill and never uses an entry up, so several fills can be marked against one entry. The first that finds an entry gives the mark, `dup_price` being that entry's price: (A) same side and date and both order prices known and equal, whatever the shares and price (the same order read twice with a misread, or a partial fill), against any entry, one already used by a drop and a rejected one included; (B) same side, date, shares and price with both order prices known and different, against an entry no drop used, rejected ones included; (near day) same side, shares, price and known order price as an entry dated another day within `MARK_TRADING_DAYS` (5) trading days either way (`tradingDaysApart`, counted with the NYSE calendar; weekends and holidays do not count), against any entry (a misread date, or an undated fill sent the next day); (C) same side, date and shares, another price, either order price unknown, against an entry no drop used that is not a rejected one (a rejected row marks only where both order prices are known, mark D excepted); (D) same side, date, shares and price, the fill's order price unknown or market, against an entry no drop used whose order price is known, a rejected one included.
- **An impossible price** last among the marks, for a fill no entry marked: a buy read above its own known order price, or a sell read below it, cannot have filled at that limit (a swapped or misread figure), and is marked with `dup_price` its own price. An order price of 0 or unknown is exempt.
- **Twins** at the end: fills of one screenshot with the same side, date and known order price are most likely one row read twice (the broker shows one row per order); in canonical order the first of each group leads, a fill that was dropped included, and every other one still unmarked is marked, citing the leader's price. Nothing is dropped or used up by this.

The kept rows come back in screenshot order. Rule B (same side, day, shares and price under different known order prices) is marked for VR; IB has its own, frozen copy of the matcher without it and without the later rules ([IB's matching](../ib/capture.md#matching-against-what-the-run-has)). A mark is the safe direction: Confirm all never books a marked row.
- Code: `apps/server/src/domain/vr/capture-match.ts` (`matchVrFills`, `knownOrderPrice`, `KIND_ORDER`, `tradingDaysApart`, `MARK_TRADING_DAYS`)
- Tests: `apps/server/test/vr-capture-match.test.ts`, `apps/server/test/vr-capture-match-passes.test.ts`, `apps/server/test/vr-capture.test.ts`
- Spec: `docs/superpowers/specs/2026-11-26-vr-capture-design.md` (VR intake, rule 2)

## Waiting rows
`GET /api/vr/runs/:id/pending` lists the run's `pending` rows by trade date, then id, each with `captureId`, side, shares, price, `fee` (null: computed at confirm), `filledOn`, `dateRead`, `dateAfterToday` (the date is after today, New York, worked out at the read), `dupPrice` (the mark shown now, see below), `orderPrice`, `hasImage` (the screenshot is still stored) and `createdAt`. The run detail, the runs list and the dashboard carry `pendingCount`, the number of waiting rows.

The mark a row shows is worked out at each read: its stored `dup_price` when set, else the intake matcher run for that one row against the run's booked fills (not the waiting or rejected rows), so a fill typed after the screenshot arrived, or an edit that made the row equal to a booked fill, marks it. A row the matcher would drop shows its own price. Each `confirmed` row of the row's own capture leaves out one booked fill equal to it in side, shares, price, date and order price, so the rows of one screenshot do not mark each other once one of them is booked. The stored mark is never rewritten.
- Code: `apps/server/src/domain/vr/pending.ts` (`listVrPending`), `apps/server/src/domain/vr/pending-dups.ts` (`vrShownMarks`, `loadShownMarks`), `apps/server/src/db/repos-vr.ts` (`countPending`)
- Tests: `apps/server/test/vr-pending.test.ts`, `apps/server/test/vr-pending-dups.test.ts`, `apps/server/test/http-vr-pending.test.ts`

## Editing a waiting row
`PUT /api/vr/runs/:id/pending/:pid` changes the side, shares, price, fee, date and order price of a row that still waits, under the run lock: the run is read again and a closed one is 409 `run-closed` first (a close that took the lock after the route read the run still refuses); the row must exist (404) and wait (409 `vr-not-pending`), then the body passes the format checks of a typed fill ([typing a fill](books.md#typing-a-fill): `invalid-side`, `invalid-shares`, `invalid-price`, `invalid-fee`, `invalid-date`). A fee that is absent, null or empty stays null. The write is guarded by the status (a row decided meanwhile is 409 `vr-not-pending`). `orderPrice` is read by `parseOrderPriceField`: absent keeps the stored order price, null, empty and 0 clear it, a positive USD string or number sets it, anything else is 422 `invalid-order-price`. An edit checks neither the date against today nor the shares, never changes `dup_price`, and sets `date_read` true (the body always carries a date, and a date the owner typed is a date read, so Confirm all takes a row that was undated).
- Code: `apps/server/src/domain/vr/pending.ts` (`editVrPending`, `loadPending`), `apps/server/src/domain/vr/order-price-field.ts` (`parseOrderPriceField`), `apps/server/src/db/repos-vr.ts` (`vrPendingRepo`)
- Tests: `apps/server/test/vr-pending-edit.test.ts`

## Confirming a row
`confirmVrPending` books a waiting row as a fill under exactly the rules of a typed fill, under the run lock: the run is read again and a closed one is 409 `run-closed` first; the row must exist (404) and wait (409 `vr-not-pending`); a body `seen: { marked }` that differs from whether the row is marked now (the shown mark above) is 409 `vr-pending-changed` and nothing is written; its values pass the format checks of a typed fill (a price of 0 read is `invalid-price`, a fee beyond the INT range `invalid-fee`, and a null fee becomes the automatic fee of the run's trade cost); then `fill-date-in-future`, the split gate (409 `split-held` on a held run for a row dated on or after the split's day, 409 `split-answered` after an answer for a row dated before it: the row stays waiting), `vr-negative-shares` and `vr-too-large`. One transaction flips the row to `confirmed` (only while it is still `pending`, else 409 `vr-not-pending` and nothing written) and inserts the fill with source `capture` and the row's order price. A refused row stays waiting with its screenshot. The `seen` guard is the only duplicate check of a single confirm; a body without `seen` (or with a non-boolean `marked`) is not checked.
- Code: `apps/server/src/domain/vr/pending.ts` (`confirmVrPending`), `apps/server/src/domain/vr/closed.ts` (`requireOpenVrRun`, `requireOpenVrRunNow`), `apps/server/src/domain/vr/booking.ts` (`parseVrFillBody`, `checkNewVrFill`), `apps/server/src/db/repos-vr.ts` (`vrPendingRepo`)
- Tests: `apps/server/test/vr-pending.test.ts`, `apps/server/test/db-vr-pending.test.ts`
- Spec: `docs/superpowers/specs/2026-11-26-vr-capture-design.md` (Pending fills on the VR run page)

## Rejecting a row
`rejectVrPending` flips a waiting row to `rejected` under the run lock (404 for no row, 409 `vr-not-pending` for a decided one; a closed run may still reject). A rejected row is kept: it keeps dropping, and, where both order prices are known (or by mark D), marking, the fills of later screenshots that equal it, so that on a shared brokerage account the other strategy's fills, rejected once, do not come back.
- Code: `apps/server/src/domain/vr/pending.ts` (`rejectVrPending`)
- Tests: `apps/server/test/vr-pending.test.ts`

## Confirm all
`confirmAllVrPending` refuses a closed run first (409 `run-closed`, nothing read; a close that lands mid-press ends the press with 409 `run-closed`, the rows booked before it staying booked), then reads the waiting rows once (unlocked) and books those that need no second look: not marked as a possible duplicate and with a date read from the screenshot (a guessed date is what makes the same fill look new in a later screenshot). It confirms them one at a time through the single confirm, each in its own hold of the run lock, buys before sells (so a same-day buy and sell both book), then by trade date, then id. A row refused with a domain code (`split-held` for a row of a held run, for one) is listed `{ id, error }` and the press goes on (a row gone meanwhile reads `vr-not-pending`); any other error ends the press with 500, the rows booked before it staying booked. A row dated after today is not skipped: it is refused with `fill-date-in-future`. The answer is `{ confirmed, refused, skippedDuplicates, skippedUndated }`: `skippedDuplicates` counts the marked rows, `skippedUndated` the unmarked rows without a date read; skipped and refused rows stay waiting.
- Code: `apps/server/src/domain/vr/pending.ts` (`confirmAllVrPending`)
- Tests: `apps/server/test/vr-pending.test.ts`, `apps/server/test/http-vr-pending.test.ts`
- Spec: `docs/superpowers/specs/2026-11-26-vr-capture-design.md` (Pending fills on the VR run page)

## The screenshot lives while a row waits
A VR screenshot is stored only when its intake wrote a row, and is deleted once the last waiting row of its capture is confirmed or rejected (`dropImageIfDone`, after the decision is committed; a failure is only logged). The start-up screenshot sweep keeps an image that has a waiting VR row and deletes one with none (`docs/agentic_dev/shared/capture-and-bot.md`). VR has no "keep for review" and no Vision review page ([addresses](web.md#addresses)).
- Code: `apps/server/src/domain/vr/pending.ts` (`dropImageIfDone`), `apps/server/src/db/repos-vr.ts` (`hasPendingForCapture`), `apps/server/src/db/repos-vision.ts` (`sweepOrphans`)
- Tests: `apps/server/test/vr-pending.test.ts`
- Spec: `docs/superpowers/specs/2026-11-26-vr-capture-design.md` (Screenshots)

## Waiting fills hold the next cycle step
A cycle records its opening shares and Pool and anchors its ladder on them, so it never opens on books known to be incomplete. When the morning job finds the run with a waiting row (`countPending` above 0) or any Telegram photo parked and unanswered, or claimed and not yet taken in, within the last 24 hours (`countOpen` with `CHOICE_TTL_MS`: in any chat and whatever strategy it turns out to be for, since it may become fills dated before the cycle's start), it holds every step that acts on the books: it opens no cycle 1, rolls no cycle and sends no buy instruction. It sends `vr-cycle-held` (with the number of waiting rows) or, with none waiting, `vr-cycle-held-question`, once a day (a second run the same day sends nothing: [once a day](method.md#the-messages-go-out-once-a-day)) until both are clear, naming the due day and the re-anchor day once the step is overdue; a day with nothing due (mid-cycle with shares held, or a cycle that started today) sends nothing. Where the hold falls among the morning's checks, and how a held run counts: [the morning job's decision](method.md#the-morning-jobs-decision), [the morning job](method.md#the-morning-job-serves-the-active-vr-runs). The schedule stays anchored ([rolling a cycle](method.md#rolling-a-cycle-and-the-schedule)), and the manual morning trigger opens the cycle as soon as nothing waits. Waiting rows hold nothing else.
- Code: `apps/server/src/pipeline/vr-day.ts` (`decide`, `processVrRun`), `apps/server/src/db/repos-capture-choice.ts` (`countOpen`), `apps/server/src/domain/capture-choice.ts` (`CHOICE_TTL_MS`)
- Tests: `apps/server/test/vr-day-hold.test.ts`
- Spec: `docs/superpowers/specs/2026-11-26-vr-capture-design.md` (Waiting fills hold the cycle)

## Known limits
One line each; the details are in `docs/superpowers/followups/2026-11-26-vr-capture-followups.md`.
- A view without an order price (the multi-day view, typed fills) keeps the old rules: a second same-day screenshot has its new rung fills marked, and an equal later fill is dropped when the fills of its lot are at least as many as the lot's entries (else it is marked).
- Several rungs filled at one price: a second screenshot that does not repeat the earlier rows gets its new rows marked.
- A misread of both the fill price and the order price in a second image comes back plain; a misread date more than 5 trading days off brings every row back as new.
- A twin group can end with every row marked.
- A mistaken reject is permanent (no undo); the order price of a booked fill cannot be corrected here (a waiting row's can).
- A mark can cite a rejected row, which no screen lists.
- A shown mark reads the booked fills only: a waiting or rejected row of an earlier screenshot marks at intake (stored) but not later; a row read without an order price may come back unmarked.
- A screenshot uploaded after a roll whose fill is dated before the new cycle's start counts in neither the new ladder nor its opening numbers, like a late typed fill.
