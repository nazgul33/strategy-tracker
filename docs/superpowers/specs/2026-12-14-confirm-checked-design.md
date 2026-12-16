# Confirm checked: one two-sided review of pending fills for MR, VR and IB — design

Date: 2026-12-14. Branch `feat/confirm-checked`, from `main` at 6ce640c0. Owner: the app's single user.

The owner's decisions are final (section "The owner's decisions"). Every other choice is settled here with a one-line reason; the ones the controller settled after the first draft are marked "(call)" and listed at the end. The owner drew two versions of the view and approved the second as drawn; this spec follows it and describes it in words.

## Intent

The owner places every order at his broker, often unlike the app's plan on purpose. The same evening he uploads broker screenshots; vision reads them into waiting rows, and he books them. Two things hurt today:

- **VR loses fills.** A VR day can have about 30 orders per side, spread over several screenshots. VR's "Confirm all" keeps only the newest screenshot of each (day, side) and replaces every other booked fill of that day and side with its rows (ruling 6, R1, R3 and R4 of `docs/superpowers/decisions/2026-12-12-vr-fixes.md`). The rows of the older screenshots stay waiting, and booked fills they showed are deleted.
- **Three ways to book.** MR has per-row Confirm and Reject with a bucket select, and a separate Corrections list. VR has per-row Confirm and a replace-by-day "Confirm all" with a preview. IB has per-row Confirm, "Confirm all as expected" and the assumed-day settles. The owner wants one checkbox-driven way to book in all three.

This design puts every waiting screenshot row of a trade day beside the fills already booked for it, pairs them line by line, and lets the owner tick what to book (left) and what to delete (right). One press, "Confirm checked", writes the ticks day by day.

## Goals

1. One view, the same in all three strategies, that replaces the web "Confirm all" buttons and MR's Corrections list.
2. All screenshots of a day count together: no row is left waiting and no booked fill is deleted unless the owner ticks it.
3. Buttons that tick the usual choices, with the hard cases left to a hand tick.
4. A press that is all or nothing per day, names the line a refused day failed on, and keeps that day's ticks.
5. A local test server with demo data of all three strategies, for the owner to try in a browser before the PR.

## Non-goals

- Telegram: no new button and no new text. MR's Yes and No buttons and IB's "Filled as assumed" button stay as they are.
- Changing the intake matchers (MR `matchCapturedFills`, VR `matchVrCapture`, IB's frozen copy), their marks or VR's shown records.
- A schema change: no migration is needed (every status, column and table used exists).
- Editing or moving a booked fill from the view (the Fills tab keeps that); the VR Rejected and Set aside lists (they stay under the view).

## Anti-goals

- No booked fill is deleted without a tick on its own box. A button press is a tick the owner sees before he confirms.
- Never book a row from a page that showed something else: every group carries a version (D11).
- No partial day: a day's deletes, bookings, settles and clears are written together or not at all.

## Constraints

- Bun + TypeScript, Hono, Drizzle over MariaDB, React and Tailwind; money in bigint myriadths, fees in integer cents; no source file over about 300 lines; `packages/*` never import `apps/*`.
- Every write of a run takes its run lock (`withRunLock`, not re-entrant). IB writes go through `beginWrite`, `landing`, `checkWrite` and `guardWrite` (`docs/agentic_dev/strategies/ib/writes.md`).
- MR's booking writes (state, fill, ledger, order flips) are not one transaction today (the known limit in `docs/agentic_dev/strategies/mr/capture-confirm.md`). A day of the press has to be (D-MR1).
- All user-facing copy goes through the en/ko catalogs (`apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`).
- The agent-docs rules of `AGENTS.md`: a behaviour change updates its topic file in the same commit; size caps.

## The owner's decisions (final)

1. **One view, all three strategies.** It replaces the web "Confirm all" buttons.
   - It groups by trade day and side. MR's Pending page covers every run, so it groups by run first.
   - Only groups that have a waiting screenshot row appear, plus IB assumed days.
2. **Two sides.**
   - LEFT, "Screenshots (take)": every waiting screenshot row of the group, from all screenshots together. A tick means book this fill.
   - RIGHT, "Booked (delete)": the fills already booked for that day and side, not the whole history. A tick means delete this fill.
   - Each side is ordered by price: buys high to low, sells low to high.
   - A narrow middle column shows the line's kind and what the line will do with the current ticks (book, replace, delete, keep, stays waiting). It warns "books it twice" when an update's left side is ticked without its right side.
3. **Pairing** puts lines side by side in one row.
   - Only the same side pairs. There is no distance limit.
   - Order: identical rows first; then the same order (same order price and ordered shares; for VR the ruling-14 link); then the remaining rows by nearest fill price, closest pair first.
   - Lines never cross: both columns stay in price order, and a pair that would cross a line already drawn is skipped.
   - Unpaired rows are "new" (left) or "booked only" (right).
4. **Kinds:** `same` (identical, already booked); `update` (same order, more shares or another fill price); `differs` (paired by nearest price only); `new`; `booked only`.
5. **Buttons**, the same set in all three strategies, at the top and as links per group.
   - "New (n)", "Updates (n)", "Differs (n)" and "Booked only (n)" are toggles that show their count and a mixed state. "Updates" and "Differs" tick both sides of their lines.
   - "Match screenshots" turns all four on, so the day ends up exactly as the screenshots show. "Clear".
   - The view opens with New and Updates on.
   - Never ticked by a button and left out of the counts (hand tick only): possible-duplicate rows; rows with no date read; IB assumed orders the close says did not fill or cannot judge; MR fills that are not the newest of their bucket, which cannot be deleted at all (MR `deleteFill` `not-last`): a greyed box with the reason.
6. **Plan tags.** IB labels ("as expected", "differs", "not expected") and MR's "matches the order" stay as a small note on a row. No button uses them.
7. **IB assumed days**, one checkbox per assumed order.
   - On a day with no screenshot rows, the assumed orders are LEFT candidates with an "assumed" badge. "New" ticks the ones the close says filled.
   - Ticked orders are booked at their assumed fill (the order price, or the close for MOC); unticked ones count as not filled.
   - The day settles whole, like "Edit and book". Changed price or shares still go through "Edit and book".
   - Safeguards carry over: the cycle-end prompt; flagged days are shown with their flag; settling is oldest first (a later day with an earlier unticked assumed day is refused with a worded reason).
   - A day that has screenshot rows lists its assumed orders greyed, with no checkboxes, as replaced by the screenshot rows.
8. **MR specifics.** Each left row keeps its bucket picker. A correction (a screenshot showing a booked order with more shares) becomes an `update` line: ticking both sides applies it. The view absorbs the Corrections list.
9. **IB deletes** run the checks of a hand delete today (cycle end, early take-profit loss, `rebookLater`); the confirm step asks as it does now.
10. **"Confirm checked (n)"**, with one confirm step that lists per group what it books and deletes.
    - It works day by day, oldest first. Each day's deletes and bookings go through together, all or nothing.
    - A refused day names the line it failed on, and its ticks stay. Later days go on, except in IB, where a refused day stops the later days of that run.
    - Unticked rows stay waiting. `same` rows leave the waiting list on Confirm.
11. **The owner's test environment comes before the PR:** a local test server with demo data for all three strategies, with pending rows from two screenshots, booked fills including hand-typed ones, IB assumed days, and a fake vision endpoint, so the owner can try it in a browser.
12. **"Nothing filled".** Each IB assumed-day group gets a "Nothing filled" day box.
    - It is exclusive with the order boxes: ticking an order unticks it, and ticking it unticks the orders.
    - "New" ticks it on an unflagged day whose close says no order filled. On a flagged day it is hand only.
    - A day with neither stays assumed. The body sends `settle: { filled: [] }`.
13. **MR editing.** "Edit" opens a dialog with the screenshot beside the fields and Save, which stores the edit (D-MR4); the line pairs again after Save. The inline fields and the "Use the auto fee?" prompt go; an empty fee is the automatic fee.

## Approaches considered (where pairing runs)

- **A. A pure function in `packages/core`, called by a new GET view route per strategy (chosen).** The server holds what pairing needs (marks, order identities, VR's update links, IB's labels and assumption, MR's corrections); one implementation serves both the view and the press's version check; the web renders lines and keeps ticks.
- B. Pairing in the web from the existing list routes. Three list shapes to merge on the client; the server cannot prove what the page showed; the browser would decide which `same` rows the press clears.
- C. Pairing inside each strategy's domain. Three copies of one rule, where the owner wants one behaviour.

## Design

### A. Groups and lines

**D1. A group.**
- MR and VR: one (run, trade day, side) with at least one waiting screenshot row. An MR open correction counts as a waiting screenshot row of its fill's day and side. Reason: decision 1.
- IB: one (run, trade day) with a waiting row, or an assumed day of the latest cycle (flagged or not, and the day not counted yet). Its buy lines come first, then its sell lines, each side in decision 2's order, each line with a side badge; pairing runs per side. Reason: an IB day is booked and settled whole, and its assumed orders mix sides (the owner's second drawing has one IB group per day).

**D2. Group order.** Runs by id (the MR and VR Pending pages); within a run, days oldest first; MR and VR buys before sells within a day. Reason: it is the order the press writes in, and IB's oldest-first rule then reads top down.

**D3. The right side** holds every booked fill of the run dated the group's day with the group's side (both sides for IB), whatever its source. Reason: decision 2.

**D4. A line** is `{ kind, left, right, note }`; `left` is null for `booked only`, `right` null for `new`. Each side carries:
- `key`: `L<rowId>` (a waiting row), `C<correctionId>` (an MR correction), `A<index>` (an IB assumed order, its index in the day's `book`), `R<fillId>` (a booked fill);
- the figures: the order price, the shares (VR and MR left also the ordered shares when read, shown "filled / ordered"), the fill price, the fee ("auto" when null);
- on the left, the screenshot ordinal within the group ("shot 1", "shot 2", by capture id) or the badge "assumed"; on the right, the source ("screenshot", "typed", "assumed"), or for MR the bucket ("bucket 4");
- `tags`, small notes no button reads: IB's label ("as expected", "differs from the plan: the plan has 4 sh", "not expected") and "books as {kind}"; IB's `grownFrom` hint; MR's "matches the order", `mergeHint` and `needsBucket`; VR's and IB's mark text; "edited" when the row differs from its read (`isEditedRead`);
- `handOnly`: why no button ticks it (D13), or null;
- `disabled`: why its box cannot be ticked at all (D5), or null;
- on the right only, `notAlone`: why the box cannot be ticked without the left box of its line (D5), or null.

**D5. Greyed boxes** (`disabled`, the reason shown under the side and as the box's description):
- both boxes of a `same` line ("already booked"; decision 10 clears its row on Confirm);
- a left row dated after today (`after-today`: edit the date first);
- an IB row dated in an ended cycle, and an IB fill of an ended cycle (`cycle-closed`);
- an MR row with a field vision did not read and nobody filled (`missing`: edit it first), or whose ticker is not the run's (`ticker-mismatch`);
- an MR stale correction (`correction-stale`: dismiss it);
- a closed MR or VR run's left rows and every right fill (`run-closed`);
- an MR fill that is not the newest of its bucket (`not-last`: "can't delete: not the newest fill of bucket 3"; decision 5) on a `booked only` line. On an `update` or `differs` line, and on a correction line, the same fill gets `notAlone` `not-last` instead: its box is greyed while the left box is unticked, and ticks only together with it, because MR's replace and a correction's apply are in-place edits that `not-last` does not refuse (D-MR2) (call);
- an IB assumed order with no price to book it at: a MOC order the close does not price, on the day not counted yet (`no-fill-price`: "use Edit and book").
Reason: each of these is refused by the write today, so the box could only produce a refusal.

**D6. An undated row** (no date read) is shown in the group of the trade day that every dated row of its screenshot carries, when they carry exactly one, with the note "no date read: put on {day} with the other rows of shot {n}"; otherwise on its stored date (the day the screenshot arrived). It is hand only. A tick books it on the group's day: the press stores that day as its date (`date_read` stays false; the decision records the day booked). (call) Reason: the approved drawing places it so, and a multi-screenshot day would otherwise scatter its undated rows onto the upload day.

**D7. IB assumed orders on a day with screenshot rows** are listed at the end of the day's group, greyed, with no box, under "Assumed, replaced by the screenshot rows" (`pendingView.ib.replaced`): each order with "assumed filled, replaced" or "assumed not filled, replaced". When a row of the day would settle it (today's `settlesDay`), the line "Assumed filled, with no screenshot row: {list}" stays (today's `ib.pendingRows.unmatched`). Reason: decision 7; the warning keeps today's safeguard.

**D8. IB assumed days with no screenshot rows** list every order of the day's `book` on the left (badge "assumed"; the order cells: side, type, order price; shares; the assumed fill price; the assumed fee) with the note of what the close says ("at close", "close ≤ limit", "high < limit"). The group head shows the close and the high, and the flag text of a flagged day. "Edit and book" (`IbAssumedDialog`) stays as a link on the group. Reason: decision 7.

### B. Pairing

**D9. One pure function**, `pairGroup(side, left, right)` in `packages/core/src/pending-pairing.ts`, exported as `@st/core/pending-pairing`, with no I/O. Each item is `{ key, price, shares, fee, orderKey, link }` (`fee` in cents, null for a row with no fee):
- `orderKey`: the strategy's order identity as a string, or null when not known;
- `link`: an explicit update link to a right key, or null.
The strategies build the items:
- VR: `orderKey` from `fillIdentity` and `entryIdentity` (side, date, order type, ordered shares, order time, `orderPriceKey`); `link` from `updatedFillsOf` (the ruling-14 link, `updatesFill`).
- MR: `orderKey` from `pendingEntryKey` and `fillEntryKey`; a correction's `link` is its fill.
- IB: `orderKey` is the known order price above 0 (IB rows and fills store no ordered shares, so the order price stands for the order).
Reason: one rule for all three (decision 3), fed with what each strategy already computes.

**D10. The steps.** Each step works over the items not yet paired, and skips a pair that would cross a line already drawn:
1. Sort both columns: buys by price high to low, sells low to high; ties by order key, then shares, then key. The positions come from this sort and never change.
1b. Links: every left item with a `link` pairs with that right item first, when it is free and the pair crosses nothing; kind `same` when the two are identical by step 2's test, else `update`. A linked left item never pairs with any other right item. (call, from the M4 review) Reason: an MR correction (and a VR row that updates a fill) names its fill; letting step 2 pair it with another identical fill showed the correction as already booked and offered its own fill for deletion.
2. Identical: same shares and price, the same fee when the row has one (a row with no fee, the automatic fee, counts as equal on fee), and order keys equal or either one null. Three passes, each for each left item in column order taking the first free right item: (a) equal non-null order keys; (b) both keys null; (c) either key null. Kind `same`. (call) Reason: clearing a row whose read fee differs would lose the fee the broker charged; pass (a) first keeps a row with a known order from taking a typed fill that another row's own order matches.
3. Same order: `link` first, then equal non-null order keys. For each left item in column order, the first free right item. Kind `update`, also when only the fee differs (note "fee $0.39 → $0.41").
4. Nearest: every free (left, right) candidate, by absolute price difference, then share difference, then left position, then right position. A candidate is drawn when both are free and it crosses nothing. Kind `differs`.
5. The rest: free left items are `new`, free right items `booked only`.

Two pairs (l1, r1) and (l2, r2) cross when `l1`'s price comes strictly before `l2`'s in the side's order and `r1`'s strictly after `r2`'s, or the reverse. Items of equal price in one column never cross each other: either order of them is price order. (call, from the C1 review) Reason: IB fills of one close are many one-share rows at one price; with positional crossing a typed fill among them came out `booked only` beside a `new` row it equals.

The lines come back as one sequence in which both columns stay sorted: the drawn pairs are anchors, ordered by left price, then right price, then the column positions of step 1; between two anchors the free items of both columns are merged by price in the side's order (left first on a tie).

**D11. Why notes.** A `new` row whose nearest free fill was skipped because the line would cross gets the group note "{price} is nearest to {price}, but that line would cross {pair}, so it stays new." A same-order pair skipped for crossing also makes its left row hand only (`crossed`): booking it alone would book the order twice. Reason: the owner's second drawing explains every skipped nearest pair, and a crossed update must not be ticked by a button.

**The owner's example** (buys; order price, then shares and fill price):

| Left (screenshot) | Right (booked) | Kind | Why |
| --- | --- | --- | --- |
| order 31.30, 18 @ 31.30 | order 31.32, 15 @ 31.32 | `differs` | different orders; nearest pair, 0.02 apart |
| (empty) | no order, 5 @ 31.05 (typed) | `booked only` | |
| (empty) | order 30.90, 4 @ 30.90 | `booked only` | |
| order 30.50, 5 @ 30.50 | order 30.50, 5 @ 30.45 | `update` | the same order, another fill price ("fill +$0.05") |
| order 30.10, 3 @ 30.10 | (empty) | `new` | its nearest free fill, 30.90, would cross the 30.50 line |
| order 29.90, 1 @ 29.90 | order 29.90, 1 @ 29.90 | `same` | identical |
| order 29.75, 2 @ 29.75 | (empty) | `new` | hand only: a possible duplicate of a fill booked on another day |

Without order prices on either side, the 30.50 line would be `differs` (drawn second, 0.05 apart); the unit test pins both readings. Had the 29.90 row read a fee other than the booked fill's, its line would be `update` (the same order); with no common order it would be `differs` at "$0.00 apart".

**D12. The version of a group** is the first 16 hex characters of the SHA-256 (`sha256` of `apps/server/src/domain/hash.ts`) of the group's canonical JSON as the GET answers it: every line's kind, both sides' keys and figures, marks, `edited`, `handOnly`, `disabled`, IB labels and book kinds, and for an assumed day its flag, close and each order's outcome and fill price. Reason: it proves the whole group as shown, pairing included, so a stale page cannot book or delete on top of a change (the role `seen` plays today for VR and IB). The hash leaves out each side's `hasImage`, `imageKept` and `captureId` (call, from the C2 review). Reason: one screenshot can hold rows of two days, and keeping it on one day must not make the other day stale.

An MR group's version hashes the pairing and the figures only: kinds, keys, figures, marks, `edited`, `handOnly` and `disabled`. It leaves out the bucket choices, `needsBucket` and "matches the order"; the bucket picks are checked at the write by today's codes (`bucket-changed` with `bucketIntent`, `choose-bucket`) and named on their line. (call) Reason: bucket choices follow the run's state, which an earlier day of the same press changes, so hashing them would make later days stale for no change the owner can see.

### C. Ticks, buttons and the middle column

**D13. Categories and hand-only boxes.**
- "New": the left box of every `new` line; on an IB assumed day every order the close says filled, or "Nothing filled" on an unflagged day whose close says no order filled (decision 12).
- "Updates": both boxes of every `update` line. "Differs": both boxes of every `differs` line. A line belongs to either only when both its boxes could be ticked by a button; otherwise neither box is. (call, from the C3 review) Reason: ticking the right box alone would delete a booked fill with nothing booked in its place.
- "Booked only": the right box of every `booked only` line.
- A box that is greyed (D5) or hand only belongs to no category and is not counted. Hand only: a possible-duplicate mark the line does not explain (a VR or IB `dupPrice` on a `new` or `differs` line; an `update` line explains the mark it carries); no date read; an IB assumed order whose outcome is not `filled`, and every order and the "Nothing filled" box of a flagged day; `crossed` (D11).
Reason: decision 5.

**D14. Toggles and actions.**
- A toggle is on when every line of its category is ticked as it would tick it, off when none is, mixed otherwise (`aria-pressed="mixed"` and the word "mixed"). It is disabled with a count of 0.
- Pressing an off or mixed toggle ticks its category; pressing an on toggle unticks it.
- "Match screenshots" is an action: it turns all four toggles on. Hand-only boxes are left as they are.
- "Clear" is an action: it unticks every box, hand ticks included.
- The group links do the same within their group; the top buttons act on the whole view.
- The view opens with "New" and "Updates" on. A line under the toolbar says what the last button did (`aria-live="polite"`).
- After a re-read, a tick stays on a key that is still shown, in a group whose version is unchanged or whose day was refused; the other ticks are dropped and new groups open with New and Updates.
- An IB assumed day's "Nothing filled" box and its order boxes are exclusive: ticking an order unticks it, ticking it unticks the orders (decision 12).
- A right box with `notAlone` is unticked whenever the left box of its line is (D5).
Reason: decisions 5, 10 and 12.

**D15. MR lines with an in-place edit.**
- A correction line: its left side is the proposal (proposed shares, price and fee). The boxes are linked: ticking the left ticks the right; unticking the right unticks the left. Both ticked apply the correction ("apply the change"); the right alone deletes the fill and dismisses the correction in the same transaction; neither leaves it open. Reason: a correction has no row to book on its own, so "books it twice" cannot be meant.
- An `update` or `differs` line with both boxes ticked is a replace in place (D-MR2): the bucket picker shows "Bucket N, as booked" and cannot change. With the left alone ticked, the picker is live (a `differs` line books a new fill; an `update` line warns "books it twice"). Moving a fill to another bucket stays "Move fills" on the Fills tab. (call)
- A correction or replace whose fill is not the newest of its bucket is allowed: its right box has `notAlone` `not-last` (D5), so delete only is greyed with that reason, and ticking the left still ticks the right as part of "apply the change" or the replace. (call) Reason: an in-place edit is `rebookFillUnlocked`, which `not-last` does not refuse.

**D16. The middle column** shows the kind badge, a short note ("1 → 3 sh", "fill +$0.05", "$0.02 apart") and the outcome, by kind and ticks (L the left box, R the right box):

| Kind | L and R | L only | R only | neither |
| --- | --- | --- | --- | --- |
| `same` | | | | already booked |
| `new` | | book; IB assumed: book as filled; marked: may be a duplicate (amber) | | stays waiting; hand only: hand tick only; IB assumed: did not fill (or stays assumed, when the day has no tick) |
| `booked only` | | | delete | keep; greyed: stays booked |
| `update` | replace (MR: replace in place); MR correction: apply the change | books it twice (amber) | delete only | keep booked |
| `differs` | replace (MR: replace in place) | book, keep both | delete only | keep booked |

The "Nothing filled" box of an IB assumed day says "settles the day with nothing filled" when ticked, and "stays assumed" when neither it nor an order is ticked.

Reason: decision 2 and the owner's second drawing; the words are catalog keys (`pendingView.out.*`).

**D17. The footer** stays at the bottom: per group, what the ticks do ("+3 fills, −1 fill, bought +12 sh, +$365.40, 9 booked after", a sell group saying "sold", or "no change"; (call, from the C5 build) "net" would read a sell day as shares gained; on an IB day the shares bought and sold and "{n} assumed orders settled as not filled", "settled with nothing filled", or "stays assumed" for a day with no tick); the totals "Book {n} · delete {m}"; "Confirm checked ({n})", n the ticked boxes, disabled when nothing is ticked; and what else Confirm does: "{n} rows already booked are cleared from waiting", "{n} unticked rows stay waiting", "{n} lines would book the same order twice" (amber).

### D. Routes

**D18. New routes**, a view and a press per strategy, and an edit for MR's waiting rows:

| Route | Answer |
| --- | --- |
| `GET /api/vr/runs/:id/pending/view` | 200 `{ today, groups }` |
| `POST /api/vr/runs/:id/pending/confirm-checked` | 200, the press result (D21) |
| `GET /api/ib/runs/:id/pending/view` | 200 `{ today, groups }` |
| `POST /api/ib/runs/:id/pending/confirm-checked` | 200, the press result with `resent` and `delivered` |
| `GET /api/pending/view` (optional `?runId=`) | 200 `{ today, runs: [{ runId, name, ticker, status, groups }] }`: every MR run with a waiting row or an open correction |
| `POST /api/runs/:id/pending/confirm-checked` | 200, the press result (MR) |
| `PUT /api/pending/:id` | 204, an MR waiting row edited (D-MR4) |

Reason: VR's and IB's views are per run, as their lists are; MR's list is global today, so its view is too, with a run filter for the run page; the press is per run in all three, because a day is a run's day and the lock is the run's.

**D19. The press body:** `{ groups: [{ day, side, version, take, delete, settle, keep }], accept }`.
- `day`: an ISO date. `side`: `buy` or `sell` for MR and VR; absent or null for IB (its groups are days).
- `version`: 16 lowercase hex characters (D12).
- `take`: the left keys to book, each `{ key, bucketIdx?, bucketIntent? }`. The bucket fields are MR's picker, read as `confirmPendingFill` reads them; `C<id>` means apply that correction.
- `delete`: the right keys `R<fillId>` to delete. In MR, the two keys of one `update` or `differs` line, or of a correction line, given together are read as a replace in place or an apply (D-MR2), not as a delete and a booking; a bucket pick sent with such a left key is refused `invalid-body`.
- `settle` (IB assumed days only): `{ filled }`, the book indexes ticked; `{ filled: [] }` when "Nothing filled" is ticked (decision 12). A day with neither is not sent and stays assumed.
- `keep`: left keys whose screenshot to keep for review (D23).
- `accept` (IB only): `{ day, acceptCycleEnd?, acceptEarlyLoss?, rebookLater? }`, read as `readAccept` reads a body and valid on the named day only.
The web sends every group it shows that has a tick or a `same` line, so that the `same` rows are cleared (decision 10).

**D20. Refusals of the request as a whole**, before any day runs:
- 404 `{ error: 'not found' }`: an unknown run, a run of another strategy, a malformed id;
- 422 `invalid-body`: a body not of that shape, a key that is malformed or given twice, more than 200 groups or more than 1000 keys;
- 409 `run-closed`: a closed MR or VR run (read before the first day; a close that lands mid-press refuses the remaining days with `run-closed`). An IB closed run is judged per write, as today (`ib-run-closed-after`).
Reason: the codes of the routes the press replaces.

**D21. The press result** (200): `{ days, ask, resent?, delivered? }`.
- `days`: `[{ day, groups, status, booked, deleted, cleared, applied, settled, refused }]`.
  - `groups`: the group keys of the day (`<day>:<side>`, or `<day>` for IB).
  - `status`: `done`; `refused`; `stale` (a version differed, nothing of the day written: `pending-view-changed`); `not-run` (an IB day after a refused, stale or asking day).
  - `booked`, `deleted`, `cleared` (`same` rows flipped), `applied` (MR corrections and MR replaces in place), `settled` (IB: the day's settle record written).
  - `refused`: `[{ key, error, by? }]`: the line the day failed on with its code, and every other ticked key of the day as `{ key, error: 'pending-day-held', by }`, `by` the failing key.
- `ask` (IB only): null, or the question that stopped the press before a day:
  - `{ day, kind: 'cycle-end', endsOn, seq, book, token, leaves, later }`;
  - `{ day, kind: 'early-loss', dates }`;
  - `{ day, kind: 'rebook-later', endsOn, later }`.
- `resent`, `delivered` (IB): the orders sent again once after the press (D-IB7).
An error that is not a refusal ends the press with 500 after the days before it were written; the web says "Some of it may have been booked." (`pendingView.maybeBooked`), as IB's `IbConfirmAllAborted` does today. IB sends the changed orders of the days done before it raises.

### E. The press: shared rules

**D22. Day by day.** The press takes the body's groups by day, oldest first. Each day is one hold of the run lock in which:
1. the run is read again;
2. the day's groups are built again exactly as the GET builds them;
3. a version that differs from the body's makes the day `stale`, and nothing of it is written; so does a ticked key that is not in the rebuilt groups, is greyed, belongs to another group, or is a right key with `notAlone` whose left key is not ticked;
4. the day's write runs (sections F to H) and is stored in one transaction with every flip, decision, keep flag and, in IB, settle record and closing.
Reason: decision 10; a hold per day lets other writes in between, and the version makes that safe. The press code shared by the three is `apps/server/src/domain/pending-press.ts` (the body reader, the day loop, the naming of D25); the view types and the version are in `apps/server/src/domain/pending-view.ts`.

**D23. Decisions and kept screenshots.**
- A booked row writes its `confirmed` decision with the values as booked (`vision_reviews`, through the one writer of `docs/agentic_dev/shared/vision-records.md`) in the day's transaction.
- A cleared `same` row flips to `confirmed` with no new fill and writes a `confirmed` decision with its own values. (call) Reason: the read was right and the fill it equals stands for it; `rejected` would count as a misread in the accuracy summary.
- VR only: when the booked fill a cleared `same` row equals has no order identity (a typed fill with no order price), the row's order price, order type, ordered shares and order time are copied onto the fill (`vrFills` in `apps/server/src/db/schema-vr.ts`), as `rowPatch` copies them at a confirm, in the same transaction; the fill's shares, price and fee are unchanged. (call) Reason: VR's matcher never drops a fill showing an order price against a typed fill with none, so without the copy every later screenshot of that day brings the row back marked.
- MR and IB copy nothing onto the fill of a cleared row. (call) Reason: neither has VR's problem (MR's intake drops a re-read equal to a booked fill; IB's `matchIbFills` drops a fill whose order price is known against an entry whose is not, pass 2), and the copy has costs there: an MR order type can change which leg a later edit retires (`flippedOrderOf`), and an IB order price changes which order the fill answers (`answerOrders`).
- An applied MR correction writes `confirmed` for each read that cites it, as `applyCorrection` does; a correction dismissed by a right-only tick writes `rejected`, as `dismissCorrection` does.
- A delete writes no decision (a fill is not a read).
- The confirm step offers "Keep the screenshot for review" for each ticked left row that is `edited` and whose screenshot is stored and not kept; a ticked keep raises the keep flag in the day's transaction (`keepImage` semantics). Reason: the single confirm asks this for an edited row today, and the press replaces it on the web.

**D24. Images.** After each day's lock is released, the image of each capture whose rows the day decided is dropped when the one image rule allows it (`dropImageIfDone` for MR, `dropVrImageIfDone`, `dropIbImageIfDone`). Reason: as after every decision today.

**D25. Naming a refused line.**
- A refusal that belongs to one line names it: a row's own format check, an MR step (D-MR2).
- A set-level refusal (VR's share total, IB's `checkWrite`) is named as IB's `namedRefusals` does today: each line's own parse first; else the day's operations are checked as growing prefixes in the order the day writes them, and the last operation of the shortest refused prefix is named; with none, every ticked key carries the day's code.
Reason: decision 10; the rule exists and is tested in IB.

**D26. What a refused day leaves.** Nothing of it is written; its ticks stay (D14); its failing line shows the worded reason under it (`role="alert"`); its other ticked lines say "not written: {line} of the same day was refused (a day goes through whole)" (`pendingView.held`). MR and VR go on with the next day; IB marks every later day of the run `not-run`. Reason: decision 10; IB's days build on each other.

### F. VR in domain terms

**D-VR1. One day's write** (`confirmCheckedVr` in `apps/server/src/domain/vr/confirm-checked.ts`):
- the deletes are the ticked right fills;
- the bookings are the ticked left rows, each read by the format checks of a typed fill (`parseVrFillBody`), keeping the row's order price and identity (`rowPatch`, R16);
- a ticked update (both sides) is a delete and a booking.
The checks, in this order: `fill-date-in-future` per row; the split gate (`vrSplitGate`) for the rows' days (`split-held`, `split-answered`) and for the deleted fills' days (`split-answered` only, as `deleteVrFill`); the share and size checks once, on the run's fills less the deletes plus the bookings (`checkVrFillSet`: `vr-negative-shares`, `vr-too-large`). Reason: the checks of a typed fill and of a hand delete, applied to the day's final set, as Confirm all applied them.

**D-VR2. The store** is one transaction, `vrPendingRepo.writeDay(runId, { confirm, deleteFillIds, clear, stamp })` in `apps/server/src/db/repos-vr.ts`, grown from `confirmReplacing`: the ticked rows flip `confirmed` with their fills (buys first, so a same-day buy and sell both book) and decisions; the fills are deleted; the `same` rows flip `confirmed` with their decisions; `stamp` writes a cleared row's identity onto its fill (D23). A row no longer waiting or a fill gone rolls it back (`VrPendingChangedError`; the day is `stale`). Reason: Confirm all has this transaction today.

**D-VR3. No scope rule beyond the ticks.** Rows dated before the current cycle's start, marked rows and copies are shown like any row (hand only where D13 says); a fill dated before the cycle's start can be deleted, as by hand. The group head notes "before this cycle" for such a day. Reason: R1 and R2 guarded an automatic replace; with explicit ticks the owner decides, as with a single confirm.

**D-VR4. VR's marks stay right after a clear.** `vrShownMarks` lets each confirmed row of a capture leave out one booked fill (`withoutConfirmed`), so a cleared `same` row keeps its twins from marking each other, as a confirmed one does. No change is needed.

### G. IB in domain terms

**D-IB1. A day with screenshot rows** (`ibDayWrite` in `apps/server/src/domain/ib/confirm-checked.ts`), under one `beginWrite`:
- the day's rows are listed again with their labels, marks and judged places (`listIbPendingPlaced`);
- the bookings are the ticked rows, each read as `confirmBody` reads a single confirm (its `bookKind`, its fee, its judged place) and ranked by `rankOf`;
- the deletes are the ticked fills;
- `then` is the run's fills less the deletes plus the would-be fills (`wouldBeFills`).
The checks, in today's order: `parseIbFill` per row; `landing`; `checkWrite`, with the one-step end of `guardWrite` when it answers `ib-settle-first`; the cycle end (`guardWrite`: without an accepted token the press stops with `ask.kind` `cycle-end`; a blocked end is the day's refusal `ib-cycle-end-blocked`); the early-sale check (`checkEarlyLoss`: without `acceptEarlyLoss` the press stops with `ask.kind` `early-loss`).
The store is one transaction, `ibPendingRepo.writeDay` in `apps/server/src/db/repos-ib-pending.ts`, grown from `confirmMany`: delete the fills, insert the new ones in rank order, flip the ticked and the `same` rows with their decisions, write the closing of an accepted end. `endWrite` follows the commit. Reason: `bookIbFillsLocked` and `deleteIbFill` check exactly this one write at a time; the day joins them.

**D-IB2. The early-sale check applies to every day of the press.** Reason: decision 9 holds deletes to a hand delete's checks; today's "Confirm all" exception existed only because nothing could ask mid-press, and the press can ask now.

**D-IB3. `rebookLater`** is offered only for a day whose whole write is one delete: its `ib-fill-after-cycle-end` refusal with `movable` (`canRebook`) stops the press with `ask.kind` `rebook-later`, and the repeat with `accept.rebookLater` runs the existing `deleteIbFill` path (`rebookLaterFills`). Any other day refused `ib-fill-after-cycle-end` is a plain refusal named on its line. Reason: `rebookLaterFills` moves fills for one typed write; joining it with a day of bookings is a new write shape. (call)

**D-IB4. An assumed day with no screenshot rows** settles through "Edit and book"'s write, refactored out of `settleByHand` as `settleByHandLocked(read, day, fills, accept)` in `apps/server/src/domain/ib/settle.ts`, so that the press runs it under its own hold.
- `settle: { filled: [] }` ("Nothing filled", decision 12) settles the day with no fills, as "Edit and book" with no lines does.
- The server builds the fills from the ticked book indexes as the assumption stands under the lock: each order's side, shares and kind; the price is the order's assumed `fillPrice` when it is assumed filled, else the order's own price (a limit or LOC order); a ticked order with neither is refused `ib-no-fill-price` on its line.
- The fee is left out (the cycle's automatic fee); a take-profit of a `normal` run carries `afterClose` from its assumed place.
- The day is marked `manual` with a settle record, so "Undo" works as after "Edit and book"; the early-sale check leaves the settled day out.
- Ticked right fills of that day are deleted in the same transaction (`ibSettledDayRepo.settle` gains `deleteIds`).
Reason: decision 7 ("settles whole, like Edit and book"); building the fills on the server lets the version guard the prices the owner saw.

**D-IB5. Oldest first.** Before an assumed day D is settled by the press, every assumed day of the latest cycle dated before D (flagged ones and the day not counted yet included) must be settled already, or earlier in the same press (a day with neither an order nor "Nothing filled" ticked is not); else D is refused `ib-settle-oldest-first` with that day: "Settle {day} first: assumed days are settled oldest first." Days with screenshot rows are not held to it, as today's confirm is not. Reason: decision 7.

**D-IB6. The unit is the day.** Every group of an IB day (its rows on both sides, its deletes, or its assumed orders) is one write, and a refused, stale or asking day stops the run's later days. Reason: decision 10.

**D-IB7. Notices.** After the last day, when any day wrote anything (booked, deleted, settled), the orders of the order day are sent again if they changed (`sendChangedOrders`, once per press); the answer carries `resent` and `delivered`. Reason: as after a confirm, "Confirm all" and a settle today; once per press, so the owner gets one message.

**D-IB8. What stays above the view** on the IB Pending tab: the `assume_from` line; the "not counted yet" line with its "Edit and book"; the early take-profit line; the settle result and the Undo line (`IbSettleUndo`); "Filled as assumed ({n} days)" (call). Reason: these are settles, not "Confirm all"; "Filled as assumed" is a one-press settle through the newest unflagged day, and Telegram's button uses the same write.

### H. MR in domain terms

**D-MR1. A day is one database transaction.** The press runs the day on repositories bound to one transaction, through a new dep `inTransaction(fn)`:
- production: `db.transaction((tx) => fn(getRepos(tx)))` (`getRepos` in `apps/server/src/db/repos.ts`);
- the in-memory fakes: a snapshot of their tables, restored when `fn` throws.
Any refusal rolls the whole day back; the notices go out after the commit. Every write of D-MR2's four steps (state, fills, ledger rows, order flips and retired legs, pending flips with their decisions, correction flips) goes through those repositories, in-place edits included (`rebookFillUnlocked` writes through `repos`). The first task of the MR wave proves it with `apps/server/test/db-mr-confirm-checked.test.ts`: a refused third step leaves state, fills, ledger, orders and pending rows as they were. Reason: decision 10 needs all or nothing, and MR's booking writes several tables; it also closes the followup in `docs/superpowers/followups/2026-12-13-shared-vision-review-followups.md`.

**D-MR2. The order inside a day** (`confirmCheckedMr` in `apps/server/src/domain/mr-confirm-checked.ts`), under the run lock and `requireOpenRun`:
1. Deletes (right-only ticks), highest fill id first, through `deleteFillUnlocked` (exported): `no-fill`, `not-last`, `split-answered`, the replay's own codes. A correction dismissed by a right-only tick is dismissed with its fill's delete.
2. In-place edits, by fill id, all through `rebookFillUnlocked` (`not-last` does not apply to them):
   - a correction applied, through `applyCorrectionUnlocked` (split out of `applyCorrection`): `correction-not-open`, `correction-stale`;
   - a replace (both boxes of an `update` or `differs` line) (call): the fill is rebooked to the row's shares, price and fee (null: the automatic fee at the run's cost), keeping its id, bucket and date, and the row's order identity (order price, order type, ordered shares, order time) is written onto it as a booking of the row would store it (`RebookEdit` gains the identity fields); the row flips `confirmed` with its decision in the same transaction; the ledger's adjust row says `capture-replace`. Sides always match: pairing never crosses sides.
   - The price goes as `formatUsd` of `packages/core/src/money.ts` writes it, which keeps all four myriadth digits (it trims trailing zeros, never below two decimals) and which `parseUsd` reads back exactly; `applyCorrection` already passes it so. The fill edit route's whole-cent `priceCents` is not used.
   - Their codes: `no-fill`, `invalid-fill`, `fill-date-in-future`, `split-held`, `split-answered` and the replay's own.
3. Bookings (left-only ticks), buys before sells, then by row id, through the core of `confirmPendingFill` split out as `confirmPendingUnlocked`: `ticker-mismatch`, the split gate, and `bookUnlocked`'s codes (`choose-bucket`, `bucket-changed`, `bucket-not-held`, `no-empty-bucket`, `fill-date-in-future` and the rest), with the row's bucket pick.
4. Clears: the `same` rows flip `confirmed` with their decisions (`pendingRepo.decide`, no booking); their fills are left as they are (D23).
The step that throws names its own line (D25 needs no prefix probing here). Reason for the order: deletes run before any booking adds a newer fill to their bucket (which would make them `not-last`); in-place edits then fix the existing history, so each booking's bucket choice runs on the books as they will stand; a buy before a sell lets a same-day sell find its bucket, as VR books buys first. Reason for replacing in place (call): a delete and a booking would make the fill the newest of a bucket the booking may choose differently, and `not-last` would refuse the delete of any older fill.

**D-MR3. A ticked sell with no bucket that needs one** (`needsBucket`, or a `choose-bucket` answer) keeps "Confirm checked" disabled, and its picker says "Choose a bucket" (today's `pendingNeedsBucket`), until a bucket is picked or the row is unticked. The flag is a hint outside the version (D12); the write decides. Reason: the press would only refuse that day with `choose-bucket`.

**D-MR4. Editing an MR waiting row.** `PUT /api/pending/:id` (`editPendingFill` in `apps/server/src/domain/pending-edit.ts`) stores side, shares, price, fee and date on a waiting row, under the run lock:
- 404 `not-found`; 409 `not-pending`; 409 `run-closed`;
- 422 `invalid-side`, `invalid-shares`, `invalid-price`, `invalid-fee`, `invalid-date` (the format checks of a manual fill);
- a fee that is absent, null or empty is stored null (the automatic fee at booking).
What vision read stays in `capture_reads`, so `edited` and the decision's `fee_overridden` come from the row against its read (`isEditedRead`), as in VR and IB. The web's inline value fields and the "Use the auto fee?" prompt go; "Edit" opens a dialog with the screenshot beside the fields (`PendingReviewDialog`, with Save). After Save the view is read again and the line pairs again. `POST /api/pending/:id/confirm` with overrides stays, for Telegram's Yes and API callers. Reason: decision 13; the view pairs stored values, so an edit has to be stored to pair again.

**D-MR5. The Corrections list goes.** `CorrectionList` leaves the run page's Pending tab and the MR Pending page; every open correction is a line of the view (an `update` line, or a greyed stale one with "Dismiss"). The line's "Dismiss" link calls `POST /api/corrections/:id/dismiss`. `GET /api/corrections` and `POST /api/corrections/:id/apply` stay for API callers. Reason: decision 8; nothing else shows corrections.

**D-MR6. Notices** (`notifyBookingOutcome`: cancelled legs, attribution, orphaned legs) are collected per step and sent once the day's lock is released, as each single write sends them today. Reason: the owner must still learn which open legs to pull.

### I. What is removed and what stays

**D27. Removed with their web callers**, in the wave of their strategy:
- VR: `GET` and `POST /api/vr/runs/:id/pending/confirm-all`, `previewVrConfirmAll`, `confirmAllVrPending`, `loadPlan`, `shownFromOf`, `planVrConfirmAll`, `copiesAmong`, `withoutShownRows`, `leavesWaiting`, `ensureVrShownFrom` and its call in `apps/server/src/main.ts`. The `vrShownFrom` settings key stays in place, unread, listed under "Removed or legacy".
- IB: `POST /api/ib/runs/:id/pending/confirm-all`, `confirmAllIbPending`, `confirmDay`, `IbConfirmAllResult`, `IbConfirmAllAborted`; `namedRefusals` and `rankOf` move to `apps/server/src/domain/ib/confirm-checked-names.ts`.
Reason: no Telegram code calls them (`apps/server/src/wire/` and `packages/telegram/src/` have no confirm-all caller), and a replace-by-day press beside the view would bring the VR loss back.

**D28. Stays:**
- the single confirm, reject and edit routes of all three strategies; VR's restore and its Rejected and Set aside lists; IB's settles and Undo; MR's Telegram Yes and No;
- on the web, each left row keeps "Edit" and "Reject" as row links (Reject with the keep question, `useKeepAsk`); the per-row Confirm button goes: a tick and "Confirm checked" replace it.
Reason: Reject and Edit have no checkbox equivalent; Telegram uses MR's single confirm; VR's and IB's stay without a web caller (call), because tests and e2e use them and removing them is a later cleanup.

### J. The web

**D29. Shared components** in `apps/web/src/components/pending/`:
- `PendingReview.tsx`: the view for one or more runs (a run head each on the MR and VR Pending pages: "MR run #12 · SOXL", what is held and how many groups wait), its toolbar, groups and footer;
- `PendingReviewToolbar.tsx`: "Tick:", the four toggles, "Match screenshots", "Clear", and the line that says what the last one did;
- `PendingReviewGroup.tsx`: the head (side badge or "IB day", ticker, weekday and date, "{n} screenshot rows · shot 1: {a} rows · shot 2: {b} rows", the counts by kind, the sort note, the group links), the band "Screenshots (take) · {n} rows" | "Match" | "Booked (delete) · {m} fills", the column heads, the lines, the why notes (D11) and IB's replaced orders (D7);
- `PendingReviewLine.tsx`: the left, middle and right cells; the strategy columns come from the adapter;
- `PendingReviewFooter.tsx`: D17;
- `ConfirmCheckedDialog.tsx`: the confirm step, per group: what it books, deletes, replaces, applies, settles (filled and not filled), clears ("{n} already booked: they leave the list"), the "books it twice" warnings and the keep boxes (D23); "Confirm" and "Back" (Escape is Back); busy while the request runs;
- `ConfirmCheckedResult.tsx`: per day "done", "refused", "stale" or "not run", with its counts; it replaces `ConfirmAllSummary.tsx`;
- `pendingTicks.ts` (pure: categories, toggles, the mixed state, counts, the carry-over after a re-read; D13 to D15), `pendingOutcome.ts` (pure: D16 and D17), `usePendingView.ts` (the read, again on `refreshKey` and after every action, built from `usePendingList`), `useConfirmChecked.ts` (the press per run in run order, the IB asks), `pendingViewTypes.ts` (the wire types, re-exported by `apps/web/src/api.pendingview.types.ts`).

**D30. Adapters**, one per strategy, give the strategy columns, tags, row links and requests:
- `apps/web/src/components/vr/vrReviewAdapter.tsx`: Edit opens `VrPendingDialog`;
- `apps/web/src/components/ib/ibReviewAdapter.tsx`: Edit opens `IbPendingRowDialog`; the label and "books as" tags; the assumed-day head (close, high, flag text, "Edit and book"); the asks through `useCycleEndAccept`, `IbEarlyLossStep` and the rebook question of `useFillWrite`;
- `apps/web/src/components/forms/mrReviewAdapter.tsx`: the bucket picker (`BucketSelect`) in the left cell, live for a booking and fixed to "Bucket N, as booked" for a replace or a correction (D15); Edit opens the MR dialog of D-MR4 (`PendingReviewDialog` with Save); Dismiss on a correction line; the ticker on the MR Pending page.
Reason: one view, three sets of columns and requests; each strategy keeps its own test ids (`testIdPrefix`) and error words, as the shared pending pieces do today.

**D31. What it replaces:**
- VR: `VrPendingRowTable`, `VrConfirmAllDialog`, `VrConfirmAllSummary` (the Rejected and Set aside lists stay under the view in `VrPendingPanel`);
- IB: `IbPendingRows`, `IbPendingRowTable`, `IbConfirmAllSummary` and the assumed day tables of the tab (`IbAssumedDayTable` itself stays: `IbRunDayDetail` and the simulator's `IbSimDayDetail` use it);
- MR: `PendingTable`, `PendingRow`, `CorrectionList`, and `DefaultFeePrompt` when nothing else uses it;
- shared: `ConfirmAllSummary`; `PendingRowActions` loses Confirm and keeps Edit and Reject.
The IB Pending page (`#/ib/pending`, a list of runs with links) is unchanged.

**D32. Wide layout** (960 px and up; (call, from F3) 768 px left too little room for three columns):
- three columns per line: the left tinted (screenshot) with its box at the left edge; the right plain with its box at the right edge; the middle narrow (about 150 px);
- a ticked left side turns green with a bar on its left edge; a ticked right side turns red with its figures struck through;
- the figures that differ between the two sides of an `update` or `differs` line are highlighted;
- a `same` line is dimmed;
- the column heads: left "Shot, Order, Filled / ordered, Fill, Fee" (IB: "Source, Order, Shares, Fill, Fee"); right "Order, Shares, Fill, Fee, From" (MR: "Bucket");
- a click anywhere on a side toggles its box; a click on the bucket picker does not.

**D33. Narrow layout** (under 960 px), the same markup stacked:
- one card per line; the middle strip on top (kind, note and outcome);
- the left row above the right row, each with its box at the left edge and a small verb ("TAKE", "DELETE");
- one set of columns, so an update's difference reads straight down; a missing side takes no space;
- `same` lines fold to their strip and open on a tap;
- the toolbar scrolls sideways and keeps its counts and states; the footer stays at the bottom.
Reason: the owner books on a phone in the evening.

**D34. Accessibility.**
- Every box has its own label naming the action and the fill: "Take: Buy 3 @ $44.39 on 2026-12-08 (shot 2)" (`pendingView.aria.take`), "Delete booked fill: Buy 3 @ $44.39 on 2026-12-08 (typed)" (`pendingView.aria.delete`), "Book as filled: Buy 4 MOC on 2026-12-14" (`pendingView.aria.assumed`), "Nothing filled on 2026-12-14" (`pendingView.aria.nothingFilled`).
- Each box is described (`aria-describedby`) by its line's outcome and, when greyed or hand only, by the reason.
- The toggles carry `aria-pressed` (`true`, `false`, `mixed`); a group is a `section` labelled by its head; a line is a `role="group"` labelled by its kind.
- The box stays the focus target, so the keyboard reaches every box in column order; the footer's counts and the toolbar's line are `aria-live="polite"`.

**D35. Catalog keys** (en and ko), all under `pendingView.`:
- layout: `left`, `right`, `match`, `group.head`, `group.info`, `group.sortBuy`, `group.sortSell`, `group.why`, `run.head`;
- kinds: `kind.same`, `kind.update`, `kind.differs`, `kind.new`, `kind.bookedOnly`;
- outcomes: `out.book`, `out.bookAsFilled`, `out.maybeDuplicate`, `out.staysWaiting`, `out.handOnly`, `out.notFilled`, `out.staysAssumed`, `out.nothingFilled`, `out.delete`, `out.keep`, `out.staysBooked`, `out.replace`, `out.replaceInPlace`, `out.applyChange`, `out.twice`, `out.deleteOnly`, `out.keepBooked`, `out.bookKeepBoth`, `out.alreadyBooked`;
- buttons: `tick`, `btn.new`, `btn.updates`, `btn.differs`, `btn.bookedOnly`, `btn.mixed`, `btn.match`, `btn.clear`, `said.*` (one per button), `confirm`;
- reasons: `why.marked`, `why.undated`, `why.notJudged`, `why.crossed`, `off.same`, `off.afterToday`, `off.cycleClosed`, `off.missing`, `off.tickerMismatch`, `off.correctionStale`, `off.runClosed`, `off.notLast`, `off.notLastAlone`, `off.noFillPrice`;
- accessibility: `aria.take`, `aria.delete`, `aria.assumed`, `aria.nothingFilled`;
- footer, step and result: `foot.*`, `step.title`, `step.books`, `step.deletes`, `step.replaces`, `step.applies`, `step.settles`, `step.notFilled`, `step.clears`, `step.twice`, `step.keep`, `step.go`, `step.back`, `result.done`, `result.refused`, `result.stale`, `result.notRun`, `held`, `maybeBooked`, `empty`;
- IB: `ib.assumedBadge`, `ib.nothingFilled`, `ib.replaced`, `ib.assumedFilledReplaced`, `ib.assumedNotFilledReplaced`;
- errors: `pendingErr.pending-view-changed`, `pendingErr.pending-day-held`, `ibErr.ib-settle-oldest-first`, `ibErr.ib-no-fill-price`.
The strategies' own codes keep their keys (`fillErr.*`, `vrErr.*`, `ibErr.*`). The keys only the removed pieces used go (`vr.confirmAll*`, `ib.confirmAll.*`, `ib.pendingRows.oneByOne`, `ib.pendingRows.notInConfirmAll*`, `ib.pendingRows.settledByHand`). `apps/web/src/catalog.test.ts` keeps en and ko equal.

### K. The owner's test environment (before the PR)

**D36. A seed and a serve script**, outside the test suite:
- `bun scripts/demo-pending.ts [database] [--at <ISO instant>]` drops and builds a database (default `st_demo_pending`; a name that does not match `^st_demo_[a-z0-9_]+$` is refused) on the test MariaDB, as the IB demo seed does (`scripts/demo-seed.ts`): through the real routes and the capture pipeline, with an in-process fake vision endpoint. The stories are in `scripts/demo-pending-vr.ts`, `scripts/demo-pending-ib.ts` and `scripts/demo-pending-mr.ts`, the kit in `scripts/demo-pending-kit.ts`. It verifies each story through the view routes (the kinds and counts each group should show) and prints a check count.
- `bun scripts/demo-pending-serve.ts [database] [--port <n>]` starts the fake vision endpoint on 127.0.0.1 (`scripts/demo-pending-vision.ts`), stores its URL as the demo database's `visionBaseUrl` setting, and starts the server (`apps/server/src/main.ts`) on that database with a printed password. The fake endpoint answers by the image's hash: the seed's story images, and every sample of `resources/trade_images/expected.json` with its dates moved to the seed's days and its ticker set to a story's run. It prints which sample files to upload for each story. The web is built first (`bun run --cwd apps/web build`).
Reason: decision 11; the owner tries uploads too, so a fake vision server has to run beside the app, not only during the seed.

**D37. The stories:**
- VR (`DEMOV`):
  - a buy day of 30 rungs from three screenshots (rows 1 to 14, 10 to 24 and 20 to 30, so the overlaps are dropped at intake and shown);
  - rung 22 read later with more shares (`update`); a row whose read fee differs from its booked fill's (`update`);
  - three rows equal to typed fills that have no order price (`same`): after Confirm the fills carry the rows' identity, and the browser upload of that day's next screenshot comes in with no mark on them (D23);
  - a typed fill without an order price beside a rung (`differs`); a typed fill no screenshot shows (`booked only`);
  - a near-day marked row (hand only) and a row with no date read (D6);
  - a sell day of five rows, one at another fill price than its booked fill;
  - a second run (`DEMOW`) with one waiting row, so the VR Pending page shows two run heads.
- IB (`DEMOK`, `DEMOL`):
  - an assumed day of three orders: a MOC buy and a LOC buy the close says filled, a limit sell it says did not; an assumed day whose close says nothing filled ("Nothing filled" ticked by New);
  - an earlier flagged day, so oldest first refuses the later day until it is settled;
  - a day of rows from two screenshots against a typed fill (`differs`) and a partly booked order (`update`), with plan tags;
  - a day whose booking ends the cycle (the cycle-end ask), and one whose delete loses an early take-profit (the early-loss ask).
- MR (`DEMOM`, `DEMON`):
  - two runs; rows from two screenshots;
  - an open correction of a grown order (`update`), one on a fill that is not the newest of its bucket; a `booked only` older fill greyed `not-last`;
  - a `differs` line replaced in place (the fill keeps its id and bucket) and one booked as a new fill with the picker;
  - a typed fill equal to a waiting row (`same`); a sell that needs a bucket; a row with a field not read.
- Uploads: two more screenshots per strategy whose fake reads add rows to an existing day.

### L. Docs (`docs/agentic_dev`)

**D38. New topic files**, each with a row in its folder index:
- `docs/agentic_dev/shared/pending-review.md`: groups, lines, pairing, kinds, hand-only and greyed boxes, the version, the press's shared rules and answer (D1 to D26);
- `docs/agentic_dev/shared/pending-review-web.md`: components, ticks and buttons, outcomes, the footer, layouts, accessibility (D29 to D35);
- `docs/agentic_dev/strategies/vr/confirm-checked.md` (replaces `confirm-all.md`);
- `docs/agentic_dev/strategies/ib/confirm-checked.md` (replaces `pending-all.md`);
- `docs/agentic_dev/strategies/mr/confirm-checked.md`.

**D39. Changed topic files:**
- shared: `pending-web.md` (the summary frame and Confirm go), `vision-records.md` (the press's decisions, a cleared row), `README.md`;
- VR: `capture.md`, `capture-rows.md`, `capture-marks.md`, `books.md` (the replace paragraph of "Late and edited entries"), `web-pending.md`, `api.md`, `README.md`;
- IB: `pending.md` (the routes table), `web-pending.md`, `settles.md` (the press as a third way to settle; the places), `writes.md` (the early-sale list), `writes-ends.md` and `web-entries.md` (the callers), `capture.md`, `api.md`, `README.md`;
- MR: `capture-confirm.md` (the edit route, the cleared flip, the transaction), `web-pending.md` (the view replaces the table and the Corrections list), `edits.md` ("A bulk confirm all exists for VR and IB only" in "A closed run is a record"; the Unlocked functions), `api.md`, `README.md`;
- testing: `tools.md` (the pending demo; a new `docs/agentic_dev/testing/demo-pending.md` if `tools.md` would pass 25 KB), `e2e-mr-vr.md`, `e2e-ib.md` and the other e2e story files whose stories change;
- `AGENTS.md`: the two demo commands under "Commands".

**D40. Design record:** one line each for this spec, its plan and its followups in `docs/agentic_dev/shared/design-record.md`, `docs/agentic_dev/strategies/vr/design-record.md`, `docs/agentic_dev/strategies/mr/design-record.md` and `docs/agentic_dev/strategies/ib/history.md`. Removed routes and symbols go to the "Removed or legacy" sections of the topic files that named them.

### M. Tests

**D41. Unit, pairing** (`packages/core/test/pending-pairing.test.ts`):
- the owner's example exactly, with and without order prices;
- a crossing case: the nearest pair crosses and the row stays `new`, with its why note;
- a crossing same-order pair (`crossed`, hand only);
- identical before same order before nearest; a nearer price that loses to a same-order pair;
- the fee: a read fee that differs makes an `update` on the same order and `differs` at "$0.00 apart" otherwise; a row with no fee is identical whatever the fill's fee;
- sells sorted low to high; the stated tie-breaks; an empty left or right side; the merge order of free items between anchors;
- 30 rungs against 25 fills in under 50 ms.

**D42. Unit, ticks and outcomes** (`apps/web/src/components/pending/pendingTicks.test.ts`, `apps/web/src/components/pending/pendingOutcome.test.ts`): the opening state; each toggle on, off and mixed, with its count; "Match screenshots" and "Clear"; greyed and hand-only boxes never ticked by a button nor counted; MR correction boxes linked; a `notAlone` right box unticked with its left; "Nothing filled" exclusive with the order boxes, ticked by New only on an unflagged day whose close says nothing filled; every cell of the outcome table; the footer's figures; the carry-over after a re-read.

**D43. Server, per strategy** (fakes, no DB):
- VR: `apps/server/test/vr-pending-view.test.ts`, `apps/server/test/vr-confirm-checked.test.ts` (take, delete, update, same cleared and its identity copied onto a typed fill, the share check named by prefix, a stale version, a refused day then a later day done, two screenshots of one day both booked with no fill lost);
- IB: `apps/server/test/ib-pending-view.test.ts`, `apps/server/test/ib-confirm-checked.test.ts` (a day whole with deletes and books, the cycle-end ask and its token, the early-loss ask, `rebookLater` on a single delete, an assumed day settled with the ticked orders, one settled with "Nothing filled", `ib-no-fill-price`, oldest first, a cleared row leaving its fill unchanged, a refused day stopping the later days, one resend);
- MR: `apps/server/test/mr-pending-view.test.ts`, `apps/server/test/mr-confirm-checked.test.ts` (the step order; a correction applied, one on a fill that is not the newest of its bucket, and one dismissed by a right-only delete; a replace in place keeping the fill's id and bucket, with a four-decimal price kept exact; `not-last` on a delete only; `choose-bucket` and `bucket-changed` named on their line; `same` cleared with its fill unchanged; notices after the commit), `apps/server/test/mr-pending-edit.test.ts`;
- HTTP: `apps/server/test/http-vr-confirm-checked.test.ts`, `apps/server/test/http-ib-confirm-checked.test.ts`, `apps/server/test/http-mr-confirm-checked.test.ts` (404, 422 `invalid-body`, 409 `run-closed`, the answer shape, the 500 after days done).

**D44. DB** (with `TEST_DATABASE_URL`): `apps/server/test/db-vr-confirm-checked.test.ts` and `apps/server/test/db-ib-confirm-checked.test.ts` (`writeDay` rolls back on a row no longer waiting); `apps/server/test/db-mr-confirm-checked.test.ts` (D-MR1's rollback).

**D45. Web:** `PendingReview.test.tsx` (groups, lines, the footer, the confirm step's lists, a refused day keeping its ticks, a stale day read again), `PendingReviewNarrow.test.tsx` (the stacked order, the folded `same` line), `PendingReviewA11y.test.tsx` (every box labelled and described, `aria-pressed` mixed), `ConfirmCheckedDialog.test.tsx`, one adapter test per strategy (`VrReview.test.tsx`; `IbReview.test.tsx` with the asks; `MrReview.test.tsx` with the bucket picker and the edit dialog), and the api client tests (`apps/web/src/api.vr.test.ts`, `apps/web/src/api.ib.pending.test.ts`, `apps/web/src/api.pending.test.ts`).

**D46. The e2e smoke:**
- the scripts that call the removed routes move to the new ones: `scripts/e2e-vr-capture.ts`, `scripts/e2e-vr-closed.ts`, `scripts/e2e-ib-capture.ts`, `scripts/e2e-ib-capture-more.ts`, `scripts/e2e-ib-capture-keep.ts`, `scripts/e2e-ib-capture-total.ts`, `scripts/e2e-ib-fills-rows.ts`;
- a new story, `scripts/e2e-confirm-checked.ts`: the VR day of three screenshots end to end (view, press, every rung booked, no fill lost), an IB assumed day settled by ticks, and an MR correction applied with a delete in one day.

### N. Delivery

One branch, five waves, each with its own commits and review. The PR opens after the owner has tried wave 5's server.

1. **Shared core.** `pairGroup` and its tests; `apps/server/src/domain/pending-view.ts` and `apps/server/src/domain/pending-press.ts` (types, version, body reader, day loop, prefix naming); the web's `pendingTicks.ts`, `pendingOutcome.ts` and the shared components against fixtures (`apps/web/src/testing/`); the two shared topic files.
2. **VR.** The view and press routes, `writeDay`, the adapter, `VrPendingPanel` on the view, the removals of D27, the VR docs and e2e moves; the demo kit, the VR stories and the serve script, so the owner can look at VR first.
3. **IB.** The view (screenshot days and assumed days), `ibDayWrite`, `settleByHandLocked`, the asks, the resend, the adapter and the tab, the removals, the IB docs and e2e moves, the IB stories.
4. **MR.** `inTransaction` and its DB proof first; then the edit route, the Unlocked splits, the replace in place and the identity fields of `RebookEdit`, `confirmCheckedMr`, the global view, the adapter with the bucket picker, the Corrections list's removal, the MR docs and stories.
5. **Finish.** `scripts/e2e-confirm-checked.ts`, the demo uploads, a narrow-layout and accessibility pass over all three, the docs checker; the owner's try; then the followups file and the PR.

## Risks

- **MR transaction binding** (D-MR1). A repository that opens its own `db.transaction` becomes a savepoint inside the day's transaction, which MariaDB and Drizzle support; a repository built outside `getRepos` would escape it. Wave 4 starts with the DB proof. If the binding cannot be made to hold, the fallback is a dry replay of the day's patched history before the steps, with the remaining partial-write window kept as a known limit; the owner is asked first.
- **IB later days going stale.** An earlier day's write can change a later assumed day's judgement, so that day's version differs and it is `stale`, correctly. The owner presses again; the result says why.
- **Big VR days.** 30 rungs a side against as many fills is 900 candidate pairs per group; the nearest step sorts them once, and D41 pins a time.
- **The keep question moves** into the confirm step, offered for edited rows with a stored screenshot, as the single confirm offers it today.
- **The identity copy of a cleared VR row** (D23) changes a typed fill's stored order values. It is copied only onto a fill with no identity, and only from a row that equals it. An MR replace writes the row's order type onto the fill, as a delete-then-book would; a later edit of that fill then retires the leg of that type (`flippedOrderOf`).

## The owner's answers after the first try (2026-12-15)

The owner tried the demo and chose the controller's proposals for the two open questions (Q1, Q2 of the followups file). These decisions are final and amend D10, D11 and D13.

14. **Q1, a mark the view explains.** A possible-duplicate mark on a VR or IB row makes its `new` or `differs` line hand only (D13) only when the view does not explain it. The view explains a mark when the group's right side (same day and side) holds a typed fill (one with no order price) at the mark's price, with the row's own shares, that the mark cites (calls, from the Q reviews: the shares test keeps a partly booked order or a typed day total from being booked twice by "New"; the typed-fill test keeps a re-read of a booked fill whose order price was misread from being booked twice): for VR a mark that cites a booked entry of that day (not a near-day, impossible, twin or legacy mark, and not a waiting or rejected entry); for IB a mark whose price is the price of a right fill of the group. An explained mark stays a visible note; "New" ticks the row. A mark that cites another day's fill, another waiting row or a rejected row stays hand only. The view works VR marks out with each entry's full order identity, as intake does: two different known orders never drop against each other, a second market order at another time is unmarked, and a misread order price of a booked fill is still marked. After a VR day stamps typed fills, the waiting rows whose stored mark cites a stamped fill are marked again under the same lock hold, after the day's transaction (a failure is logged and leaves the old, safer mark; the written day stays done) (call, from the second try: a typed fill stamped by a cleared row kept marking the day's other rows). Reason: one typed fill without an order price marked every same-shares row of its day, so "New" ticked almost nothing on a ladder day.
15. **Q2a, two different known orders never pair.** D10 step 4 (nearest) draws a candidate only when at least one of its two order keys is null (a typed fill, or a row whose order was not read). Identical, same-order and link pairing are unchanged. Two rows of different known orders come out `new` and `booked only`. D11's table is the owner's example as he gave it, prices and shares only, so it reads unchanged when the booked fills carry no order price; with known, different order prices on both sides, the 31.32 row comes out `booked only` and the 31.30 row pairs `differs` with the typed 31.05 fill (its order key is null). Reason: a fill booked from an earlier screenshot paired `differs` with the nearest new row of a later screenshot.
16. **Q2b, buttons never delete a fill a screenshot booked.** On a `booked only` or `differs` line, a fill whose source is a screenshot (booked from a capture) is hand only with the reason `from-screenshot`: "Booked only", "Differs" and "Match screenshots" never tick it; a hand tick still deletes (or replaces) it. In VR a typed fill that carries an order identity (stamped by a cleared screenshot row, D23) counts as booked from a screenshot (call, from the second try: a screenshot showed it). Other typed fills are ticked as before; `update` and `same` lines are unchanged. (call, from the Q review: a screenshot fill whose order identity was not fully read pairs `differs`, and "Match screenshots" would have replaced it.) Reason: "Match screenshots" deleted the fills of an earlier screenshot that had already been booked, although that screenshot showed them.
17. **Typed prices take two decimals.** Every dollar input box of the web (prices, fees and cash amounts in the fill, edit and pending dialogs of all three strategies) accepts at most two decimals as the owner types: a keystroke that would add a third decimal digit is silently dropped, before anything is submitted. A value that already carries more decimals (a price read from a screenshot, shown in an Edit dialog) is shown as it is and may be shortened; it is never lengthened. Prices read from screenshots keep their four decimals in storage. Reason: the owner's prices are in cents.
18. **A press that did not write everything opens a popup first.** When a press answers any day `refused`, `stale` or `not-run`, a run's request is refused as a whole, or the request failed ("Some of it may have been booked."), a modal popup opens before anything else, listing per run and per day what was not written and why, in the words the result uses (the refused day's reason and the line it failed on; a stale day: the page was out of date and is read again; a day not run: an earlier day of the run stopped). It has one button, "OK" (Escape closes it), and focus starts on it. The inline result and the line alerts stay as they are behind it. A press where every day is done opens no popup. A question the owner cancels (an IB cycle end, early loss or rebook later) is his own choice: its day and the days not run behind it do not open the popup and are not listed in it; the popup still opens for any other part of the press that was not written (call, from building it: a popup after Cancel is noise). (owner, second try: "Hard to find the error/warning messages. Show error popup first.")

## Known limits

- An MR sell on a later day whose bucket only a buy earlier in the same press creates cannot be offered that bucket: the picker is built from the run's state at the read. It takes two presses (the buy's day first). (call 8)
- `rebookLater` is not offered on a day that also books or deletes other fills; the owner splits that day's work. (call 2)
- A replace in place keeps the fill's bucket; a row that belongs in another bucket is booked left-only and the old fill deleted in a second press, or the fill moved with "Move fills".

## Calls made in this document

1. Keep "Filled as assumed" above the IB view (D-IB8): a one-press settle that Telegram's button shares.
2. `rebookLater` only on a day whose whole write is one delete (D-IB3): `rebookLaterFills` moves fills for one typed write.
3. A cleared `same` row flips `confirmed` with a `confirmed` decision (D23): the read was right, and `rejected` would count as a misread.
4. Undated rows are put on their screenshot's day, hand only (D6): the approved drawing places them so.
5. The single-confirm routes of VR and IB stay (D28): tests and e2e use them; removing them is a later cleanup.
6. An MR correction on a fill that is not the newest of its bucket can be applied; delete only is greyed `not-last` (D5, D15, D-MR2): applying is an in-place edit that `not-last` does not refuse.
7. MR "replace" is an in-place edit keeping the fill's id and bucket, the price passed as `formatUsd` writes it (D15, D-MR2): a delete and a booking could change the bucket and is refused by `not-last`.
8. The MR group version hashes the pairing and the figures only; bucket picks are checked at the write (D12): bucket choices move with earlier days of the same press.
9. In VR, a cleared `same` row copies its order identity onto a booked fill that has none (D23), so later screenshots match it with no mark; MR and IB copy nothing, as their intake already drops such re-reads.
10. Identical needs the same fee when the row read one (D10): clearing a row whose read fee differs would lose the broker's fee.
