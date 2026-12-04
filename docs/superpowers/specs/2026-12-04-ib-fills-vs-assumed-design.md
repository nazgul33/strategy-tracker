# Typed and confirmed IB fills against assumed days (G5) — Design

Owner's decisions, 2026-12-04; fix group G5 of the IB issue triage. Issues: #175 (all), #166 (all), #176 (all), #163 (its last item, 163.4,
tracked as #200.25), #174 (item 6 only), #200 (items 9 and 25), #181 (item 5). Earlier designs this one builds on:
`docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Parts 1 to 3), `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md`
(the early take-profit, the place of a fill) and their followups files
(`docs/superpowers/followups/2026-11-30-ib-assumed-fills-followups.md`, `2026-11-30-ib-screenshot-intake-followups.md`).

## Intent and why

A day of an IB run runs on assumed fills until the owner settles it. Four ways write fills for such a day: a typed fill, a confirm of a waiting
screenshot fill, "Confirm all as expected", and the two settles ("Filled as assumed", "Edit and book"). The rule that holds them together:
a fill that is not a take-profit fill settles its day (the day's assumed fills stop counting), a take-profit fill stands in for the day's
take-profit order only, and the booked entries always pass the books check on their own (`checkWrite` in `domain/ib/entry.ts`).

The owner found places where that rule lets the books go wrong without a word, or says the wrong thing:

- A waiting screenshot fill the labels cannot tie to an order is confirmed with no order kind, and so settles its whole day: the day's
  other assumed fills silently stop counting (#175.1).
- A sell typed with the kind `take-profit` on a day whose take-profit order did not fill, while it really answers that day's quarter sell,
  is counted next to the quarter sell's assumed fill: the books lose shares and nothing flags it (#200.25 = #163.4).
- A "Confirm all" that fails on a database error after some days were booked answers 500 and sends no changed orders (#176.2).
- A price of 0 or an oversized figure read by vision is stored (refused only at confirm) or throws inside the intake (#175.4, #181.5).
- Deleting, moving or re-kinding the typed fill that settles a day puts the day back on assumed fills with no warning, and a refusal of such
  a write says "settle the earlier days first" when nothing waits to be settled (#166.1, #166.2).
- A whole-day refusal of "Confirm all" names every fill of the day with one fill's code (#175.3).
- A write dated before an early take-profit day that makes the early sale no longer fit is accepted with no word (#200.9).
- A "differs" fill matched to an order that was never placed is not clearly shown as such (#175.2).
- An old enum value (`fill`) of the settle marks is still accepted (#166.4).

And three decisions of the owner add behaviour: an Undo for the last settle (#166.3), "Confirm all" leaves the days the owner settled by
hand (#174.6), and every confirm must say what the page showed (`seen`, #176.1).

## Goals

1. A waiting screenshot fill has an order kind the owner can set; the table shows the kind a confirm would book before the press (#175.1).
2. The fill dialog warns, naming the order, when a sell typed as a take-profit is counted next to the assumed fill of the order it matches
   (#200.25 / #163.4).
3. "Confirm all" sends the changed orders for what it booked before an error that is not a refusal, then answers the error (#176.2).
4. A vision row with a price of 0 or an oversized figure is left out at extraction, as an unreadable row is (#175.4, #181.5).
5. The fill dialog warns before a delete, a move or a kind change puts a day back on assumed fills (#166.1).
6. Such a write that the books refuse answers the books check's own code unless a day assumed now carries the write (#166.2).
7. A whole-day refusal of "Confirm all" names the fill the check failed on; the day stays whole or nothing (#175.3).
8. The fill dialog says before the write that it makes an early sale stop counting (#200.9).
9. A "differs" fill matched to an order that was not placed says so with a warning badge (#175.2).
10. The `ib_settled_days.how` enum loses `fill` (and `capture`, call 9) (#166.4).
11. Undo of the latest recorded settle (#166.3).
12. "Confirm all" leaves the waiting fills of a day the owner settled with "Edit and book" (#174.6).
13. Every confirm of a waiting IB fill carries `seen` (#176.1).

## Non-goals

- No change to how assumed fills are worked out, judged, flagged or numbered; no change to the early take-profit rule itself.
- No change to the labels and possible-duplicate marks of waiting rows (#174.1 to #174.5 stay in #174, group G12).
- No Undo of a settle made before this change (it has no record), of an older settle than the latest, or of a typed fill or a confirm.
- No Telegram change: a settle made by the Telegram button is recorded like any other and is undone on the web.
- No change to VR's or mean reversion's pending fills, except that the shared vision validation drops the same bad rows for them too
  (call 3).
- No new refusal of a typed take-profit fill (#200.25 is a warning only, by the owner's approval).

## Anti-goals

- No float anywhere: money stays bigint myriadths and cents; the vision bounds are checked on the strings and the bigints.
- No test is skipped, loosened or weakened. A test whose expected value a decision changes is rewritten to the new rule with its intent
  kept, and the plan lists every changed assertion under the task that changes it.
- The invariant stays: the booked entries pass the books check and the cycle-end check on their own after every write, the Undo included.
- "Confirm all" books a day whole or not at all (the owner's earlier rule).
- Orders are never sent by themselves except by the paths that send them today (a settle, a confirm, "Confirm all", a resend); the Undo
  sends as a settle does.

## Constraints

- Files under about 300 lines; `packages/*` never import `apps/*`. Near the limit today, to split before adding:
  `apps/server/src/db/repos-ib.ts` (277: `ibSettledDayRepo` moves to a new `db/repos-ib-settle.ts` with the new `ibSettleRepo`),
  `apps/server/test/ib-fakes.ts` (284: the settle fakes move to a new `ib-fakes-settle.ts`), `apps/web/src/api.ib.types.ts` (276: the settle
  and undo wire types move to a new `api.ib.settle.types.ts`), `apps/web/src/components/ib/IbPendingRows.tsx` (275),
  `apps/server/src/domain/ib/repo-types.ts` (255), `apps/web/src/components/ib/IbFillDialog.tsx` (249) and
  `apps/web/src/components/ib/IbAssumedDialog.tsx` (249, untouched unless needed).
- Every user-facing string in English and Korean (`apps/web/src/i18n/en.json` / `ko.json`); no Telegram text changes.
- One migration, `drizzle-kit generate --name ib_settles` output (`0038_ib_settles.sql`) with one hand-prepended `UPDATE` (as `0020` and
  `0023` have hand-added statements), pinned whole in a new `apps/server/test/migration-sql-ib-settles.test.ts`; `0037` and earlier are
  not edited.
- The fakes (`ib-fakes.ts` and the new `ib-fakes-settle.ts`) do what the repositories do; a shared case file runs the settle record and the
  undo against both (as `ib-reverse-repo-cases.ts` does).

## Approaches considered (the owner's picks)

**The order kind of a waiting fill (#175.1)**

- **1A. A saved kind on the row (chosen by the owner).** `ib_pending_fills.order_kind`, set in the edit dialog; a confirm books the saved
  kind when there is one, else the kind of the matched order as today.
- 1B. No kind on the row; the confirm dialog asks for one. Rejected: the table could not show the kind before the press.
- 1C. Refuse a confirm with no kind on an assumed day. Rejected: a fill with no order is sometimes right (an order placed by hand).

**A take-profit typed for another order (#200.25)**

- **2A. A warning in the fill dialog that names the matching order (proposed, approved).** Web only, from the plan's assumed days.
- 2B. A refusal. Rejected by the owner: the owner may know better (a partial take-profit).

**Undo (#166.3)**

- **3A. A settle record (chosen by the owner).** A new table `ib_settles`; the fills and marks a settle writes point to it.
- 3B. Remove a day's mark only. Rejected: the settle's fills would stay and the day would not be assumed again.
- 3C. Infer the settle from the marks' `created_at`. Rejected: second resolution, and fills carry no link to a mark.

**The failing fill of a whole-day refusal (#175.3)**

- **4A. Name it, keep the day whole (chosen here, the owner's stated preference).** See decision 7.
- 4B. Book the rest without it. Rejected: a day booked in part changes what is assumed for the rest of the day, which is what the
  whole-or-nothing rule prevents.

**Bad vision figures (#175.4, #181.5)**

- **5A. Tighten the shared validation (`validateFill` in `packages/ingest/src/extract.ts`) (chosen here).** It is where unreadable rows
  are refused today, for every strategy: the row is left out of the extraction, and a screenshot with no valid row is `empty`.
- 5B. A check in `ingestIbCapture` with a count in the outcome. Rejected: IB only, a new count and new texts, and VR and mean reversion
  would keep the same 500.

**The early sale that stops counting (#200.9)**

- **6A. Refuse with 409 and the dates unless the body says `acceptEarlyLoss: true`; the dialog shows the warning and "Save anyway"
  (chosen here).** The owner reads it before anything is written.
- 6B. Write, and answer the dates for a note after. Rejected: "the dialog should say so" reads as before the write, and the PUT and
  DELETE routes answer 204 with no body today.

## The owner's decisions (as decided)

### 1. The order kind of a waiting fill (#175.1)

- `ib_pending_fills.order_kind` VARCHAR(16), nullable (migration `0038`); existing rows read null. The intake writes null.
- Values: the kinds a typed fill can have, `ORDER_KINDS` in `domain/ib/booking.ts` (`main`, `average`, `ladder`, `quarter`, `take-profit`,
  `reverse-sell`, `reverse-buy`), or null. `PUT /api/ib/runs/:id/pending/:pid` reads `orderKind`: absent or null stores null (the dialog
  always sends the field), a kind stores it, anything else is 422 `invalid-order-kind` (the typed fill's code). `editIbPending` stops
  forcing `orderKind: undefined`.
- A kind may be set on any row, with or without a matched order. **The saved kind wins**: `bookKind = row.orderKind ?? view.order?.kind ?? null`.
- The confirm (`confirmIbPending`) and "Confirm all" book `bookKind`. The place: the judged place of the matched order (`judged` of
  `listIbPendingPlaced`) only when `bookKind` equals the matched order's kind; otherwise the typed rule (`placeOfFill` without `judged`,
  never the box). The order price stays the row's.
- Labels and marks do not read the saved kind (`labelRows`, `answerOrders`, `looseMarks`, `currentMarks` are unchanged): a label says how
  the screenshot stands against the orders sent, the kind is the owner's statement of what the fill is.
- "Confirm all" leaves a row whose saved kind is not its matched order's kind (counted in `skippedLabel`; the row's line
  `ib.pendingRows.notInConfirmAllKind`): the owner changed what the fill answers, so it wants a second look. A saved kind equal to the
  matched order's kind changes nothing.
- `seen.kind` is compared with `bookKind` (today: the matched order's kind; equal whenever no kind is saved).
- The view (`IbPendingView`) gains `orderKind` (the saved one) and `bookKind`. The table shows, in the label cell, "books as: {kind}" when
  `bookKind` is set, and "books with no order kind" when it is not; when it is not and the row's day is a day a typed fill would settle
  (`warnDayOf(detail.warnDays, date)` non-null) the line is in the warning tone and says it settles that day
  (`ib.pendingRows.booksNoKindSettles`). The edit dialog has the field "Which order" (`ib.fill.kind`) with a first option "From the matched
  order ({kind})" (`ib.pendingRows.kindFromOrder`) when the row has an order, else "Not set" (`ib.fill.kindNone`).
- Editing the kind does not make the row `edited` (`isIbEdited` compares what was read; the kind was not read) and is not in the vision
  review record.

### 2. A take-profit typed for another order (#200.25 = #163.4)

A warning in the fill dialog, no refusal, worked out on the web from `detail.plan.assumedDays` (the open assumed days, each with its rows
as judged; `IbFillsPanel` passes them to `IbFillDialog`). It shows when all hold:

- the chosen kind is `take-profit` and the side `sell`;
- the chosen date is an unflagged day of `plan.assumedDays`;
- no `take-profit` row of that day has the outcome `filled` with the fill's shares (the take-profit order did not fill, or for other
  shares, or a booked take-profit fill stands in for it already);
- a sell row of that day whose kind is not `take-profit` has the outcome `filled` with the fill's shares: that is the order named. Among
  several, the one whose `fillPrice` or `price` equals the typed price, else the first in the order sent.

Text (`ib.fill.takeProfitOther`, beside the settle warning, in the same warning box):
"On {date} the take-profit order is not assumed filled, but the {order} is, for the same {shares} shares. If this fill answers that order,
choose its kind instead: as a take-profit it is counted next to that assumed sell, and the shares are counted twice." /
"{date}에는 익절 주문이 체결로 가정되지 않았지만 같은 {shares}주의 {order}은(는) 체결로 가정되어 있습니다. 이 체결이 그 주문의 것이라면 그 종류를 고르세요. 익절로 기록하면 그 가정된 매도와 함께 계산되어 주식이 두 번 빠집니다."
`{order}` is the row as `orderLineText` words an order (kind, side, shares, price or "market on close").

Not covered (followups): the order day and the day not counted yet (nothing of them is assumed yet, so nothing is counted twice until the
close; the warning cannot see the future close).

### 3. "Confirm all" after an error that is not a refusal (#176.2)

`confirmAllIbPending` catches an error that is not a `DomainError` and throws `IbConfirmAllAborted` (new, `domain/ib/pending-all.ts`) that
carries the result so far and the cause. The route (`http/routes/ib-pending.ts`) catches it, calls `resendAfter` when `confirmed > 0`
(it never rejects), then throws the cause, which answers 500 as today. The web keeps its "Some of them may have been booked." line
(`ib.confirmAll.maybeBooked`). The route's comment that says nothing is sent changes.

### 4. Bad vision figures (#175.4, #181.5)

`validateFill` (`packages/ingest/src/extract.ts`) refuses, in addition to what it refuses today:

- a price whose value is 0 (`0`, `0.00`): the row is left out;
- a price with more than 9 digits before the point (`PRICE_RE` becomes `^\d{1,9}(\.\d{1,4})?$`, as `ORDER_PRICE_RE` is);
- shares above 1,000,000,000 (`MAX_ORDERED_SHARES`, the bound order shares already have; within INT);
- a fee with more than 7 digits before the point (`^\d{1,7}(\.\d{1,4})?$`: its cents then fit INT; a fee of 0 stays allowed).

A refused row is left out of the extraction as every unreadable row is; a screenshot with no valid row answers `empty` ("no valid fills"),
whose texts exist on Telegram and on the web. The IB intake then never throws on these figures, and neither do VR's and mean reversion's
(call 3). Nothing counts the rows left out (as today; followups).

### 5. The warning before a fill leaves its day (#166.1)

- The run detail gains `settledByFills: { date: ISODate; fillIds: number[] }[]` (`settledByFills` in `domain/ib/assumed-views.ts`, beside
  `warnDays`): the days of the latest cycle that would be assumed days but for their booked fills: trading days with sent orders
  (`parts.sent`), on or after the cycle's start and the run's `assume_from`, on or before today, with no mark in `ib_settled_days`, that
  have at least one booked fill that is not a take-profit fill; `fillIds` are those fills' ids. An empty list for a cycle that is not the
  latest.
- The fill dialog (`ibFillWarning.ts`, new `fillUnsettleWarning`) warns when the stored fill's day is in that list with `fillIds` equal to
  `[fill.id]` and the edit removes it from the day: a delete, a new date, or the kind changed to `take-profit`. Text `ib.fill.unsettles`:
  "{date} is settled only by this fill. Without it the day goes back on assumed fills: its orders are assumed from its close." /
  "{date}은(는) 이 체결로만 확정되어 있습니다. 이 체결이 빠지면 그날은 다시 체결 여부를 가정하게 되며, 그날의 주문은 종가를 기준으로 가정됩니다."
  The delete step shows it under `ib.fill.deleteWarning`; the form shows it in the warning box beside the settle warning of the new date.

### 6. The code of a refused delete or move (#166.2)

`checkWrite` remaps a refusal of the booked entries to `ib-settle-first` only when the reader's would-be slice passes. It now judges that
slice with the days the write would put back on assumed fills kept settled: `shownPasses` is called on `then` with a mark added for every
day that is settled in `now` (`isSettled(now, d)`) and not in `then` (a helper in `entry.ts`, e.g. `keepSettled(now, then)`). So a day that
is assumed now still carries the write (the refusal stays `ib-settle-first`), and a day the write itself un-settles does not (the refusal is
the books check's own code: `ib-negative-shares`, `ib-negative-cash`, `ib-fill-after-cycle-end` and so on). `checkSettleFirst` is not
changed. The existing `ib-settle-first` tests of edits and deletes (`http-ib-fills-assumed-edit.test.ts`, `http-ib-fills-assumed-code.test.ts`)
are all of a day assumed now and keep their codes (checked by reading them; the builder confirms by running them).

### 7. The failing fill of a whole-day refusal (#175.3)

- The day stays whole or nothing. When `bookIbFillsLocked` refuses a day with a `DomainError`, `confirmDay` finds the fill the check
  failed on, under the same lock hold, before it lists the refusal:
  1. A row that fails on its own when read as a typed fill (`parseIbFill` of its `confirmBody`: `invalid-price`, `fill-date-in-future`,
     `invalid-fee`, ...) is named with its own code; every such row is named.
  2. Otherwise, the rows in the order they would be stored (`rankOf`, then id) are checked as growing prefixes with the check alone (a new
     `checkIbFillsLocked` in `booking.ts`: `bookIbFillsLocked` without the store, `beginWrite` already done by the first attempt); the last
     row of the shortest prefix that is refused is named, with that prefix's code.
  3. If no prefix is refused (it cannot happen while the check is the same; kept as a fallback), every row gets the day's code as today.
- The named rows are listed `{ id, error }`; every other row of the day is listed `{ id, error: 'ib-confirm-day-held', by }`, `by` the id
  of the first named row. `IbConfirmAllResult.refused` becomes `{ id: number; error: string; by?: number }[]`.
- The summary (`IbConfirmAllSummary.tsx`) words a row with `by` as `ib.confirmAll.heldRow`: "{fill}: not booked, because {other} of the
  same day was refused (a day is booked whole)." / "{fill}: 같은 날의 {other}이(가) 거부되어 기록되지 않았습니다 (하루의 체결은 한꺼번에 기록됩니다)."
  `ibErr.ib-confirm-day-held` "Not booked: another fill of the same day was refused." / "기록되지 않음: 같은 날의 다른 체결이 거부되었습니다." for
  any other place that words the code.
- A refused `confirmMany` (null, `ib-not-pending`) stays as today: every row with that code, no `by`.

### 8. The early sale that stops counting (#200.9)

- `addIbFill`, `editIbFill` and `deleteIbFill` (`domain/ib/booking.ts`), after `checkWrite` passes, compare the early days before and after
  the write: the dates whose early entry is `why: 'assumed'` in `assumption(after, cycle).early` and `why: 'misfit'` in
  `assumption(then, cycle).early` (computed only when the first list has an assumed entry). When there is such a date and the body does not
  carry `acceptEarlyLoss: true`, the write throws `IbEarlyLostError` (a `DomainError` of kind `ib-early-sale-lost` with `dates`), and
  nothing is written. `ibFail` answers it 409 `{ error: 'ib-early-sale-lost', dates }`. The DELETE route reads the same flag from its
  body (`readBody`; a DELETE with no body reads `{}`).
- A write dated the early day itself settles it and keeps today's warning (`ib.fill.settlesEarly`); it is not this case (its early entry
  is gone, not `misfit`).
- The dialog: on that 409 it shows `ib.fill.earlyLost` in the warning box with a button "Save anyway" (`ib.fill.saveAnyway`; the delete
  step "Delete anyway", `ib.fill.deleteAnyway`) that sends the same request with `acceptEarlyLoss: true`; Cancel leaves it unsaved.
  "This change makes the take-profit assumed for {dates} no longer fit the run's fills: it would stop counting." /
  "이 변경으로 {dates}에 체결로 가정한 익절이 이 런의 체결과 맞지 않게 되어 더 이상 반영되지 않습니다."
  `ibErr.ib-early-sale-lost` (same text) for a caller that does not handle it.
- Other writes (a confirm, a settle, a correction) are not covered: followups.

### 9. A "differs" fill on an order that was not placed (#175.2)

The confirm books the matched order's kind as today (the kind is right for the settled rule: a take-profit fill still stands in for the
take-profit order only). The table adds a warning badge when `order.outcome === 'not-placed'` (`ib.pendingRows.notPlaced`): "this order was
not placed (outside the acceptance range): check that the fill is for it" / "이 주문은 내지 않았습니다 (주문가 허용 범위 밖). 이 체결이 그 주문의 것인지 확인하세요".
With decision 1, the owner can set another kind before confirming.

### 10. The old mark values (#166.4)

`ib_settled_days.how` becomes `enum('assumed','manual')`. The migration's first statement, hand-prepended, maps the two values nothing
writes: `UPDATE ib_settled_days SET how = 'manual' WHERE how IN ('fill','capture');` (the owner says no such row exists in production).
`IbSettledHow` becomes `'assumed' | 'manual'`. Tests that mark with `'fill'` to stand for "some mark" (`db-ib-settled.test.ts`,
`ib-fakes-settled.test.ts`, `ib-load.test.ts`) use `'manual'`, with their intent kept; the `'later' as 'fill'` cast of the unknown-value
test becomes `as 'manual'`.

### 11. Undo the last settle (#166.3)

**The record.** A new table `ib_settles`: `id`, `run_id`, `cycle_id`, `how` (`assumed` | `manual`), `fill_high_id` and `correction_high_id`
(INT NOT NULL: the greatest id of the run's `ib_fills` and of its `ib_corrections` right after the settle's own fills were written, 0 for
none), `created_at`; index on `run_id`. `ib_fills.settle_id` and `ib_settled_days.settle_id`, nullable INT. Every settle writes, in its one
transaction (`ibSettledDayRepo.settle`, moved to `db/repos-ib-settle.ts`, new signature
`settle(runId, { cycleId, how }, days, fills): Promise<{ settleId; fillIds }>`): the record, the fills and the marks with its id, then the
two high ids (read in the transaction, under the run lock every writer holds). A settle that books nothing and marks nothing writes no
record (today it writes nothing). Earlier settles have no record and cannot be undone.

**What "depends on it" means** (decided here):

- A later settle: only the run's newest record can be undone (`ib-settle-not-latest` otherwise).
- A later fill or correction: any `ib_fills` id above `fill_high_id` or `ib_corrections` id above `correction_high_id` of the run
  (`ib-settle-has-later`). This covers a typed fill, a confirmed screenshot fill, "Confirm all", a split answer, an owner's split, a cash
  correction and the opening of nothing else. A later write that was deleted again no longer blocks.
- An edit or delete of the settle's own fills does not block: the Undo removes the settle's fills as they stand (the dialog lists their
  count as it is now). An edit of an older fill is not detected; the books check below catches anything that no longer holds.
- A next cycle opened on it: allowed while that cycle is empty (`canReopen`, the rule a deleted fill reopens a cycle by): the empty latest
  cycle row is removed first (`reopenEarlier`), as for a typed fill. A next cycle with a fill or correction is a later fill or correction
  anyway; a record whose cycle is neither the latest nor the one before an empty latest answers `ib-cycle-closed`.
- A resend sent after it: not a dependency. The orders of the order day are sent again after the Undo as after any settle.
- The run's status: not read (as fills and corrections are not).

**The check.** Under the run lock (`withRunLock`), `beginWrite`, then: the record (404 `not found` when it is not the run's), the newest
record, the high ids, the cycle as above, then `checkBooked` on the booked entries without the settle's fills and marks (its own codes, no
`ib-settle-first` remap: the days become assumed again on purpose). Then, when reopening, `reopenEarlier`; then `ibSettleRepo.undo`, one
transaction that deletes the record's fills (`settle_id`), its marks (`settle_id`) and the record; then `endWrite` (logged on failure, as
`openNextCycle` does). New file `domain/ib/settle-undo.ts`.

**The route.** `DELETE /api/ib/runs/:id/settles/:settleId` (`http/routes/ib-entries.ts`, beside the settle routes): 200
`{ days: ISODate[], fills: number, resent: boolean }` (`resent` from `resendAfter`, the full `sendChangedOrders`, as after a settle);
404 `not found` for an unknown run or settle; 409 `ib-settle-not-latest` and 409 `ib-settle-has-later` (added to `ibFail`'s 409 list: the
page is out of date or a later entry exists); 422 `ib-cycle-closed` and the books check's codes (as every write's).

**What the run detail carries.** `lastSettle` (`IbRunDetail`, built in `settle-undo.ts` from `ibSettleRepo.latest(runId)`, read by
`loadIbDetail` only, not by `loadIbParts`): null when the run has no record, or its newest record's cycle is neither the latest nor the one
before an empty latest; else `{ id, how, days, fills, at, cycleSeq, opensCycle, undoable, blockedBy }`, `fills` the number of its fills now,
`at` an ISO instant, `opensCycle` true when its cycle is not the latest, `blockedBy` `'later-entry'` or `'cycle'` or null, `undoable` when
`blockedBy` is null.

**The web.** On the Pending tab, above the days (new `components/ib/IbSettleUndo.tsx`, rendered by `IbPendingPanel`): when `lastSettle` is
set, one line `ib.undo.line` and, when `undoable`, the button "Undo"; otherwise the reason line. The button opens a dialog
(`ib.undo.title`, `ib.undo.body`, plus `ib.undo.bodyCycle` when `opensCycle`) with "Undo the settle" and Cancel; the answer shows
`ib.undo.done` and `ib.assumed.resultResent` when `resent`, and a 409 is worded by its `ibErr` key; the page reads the run again.
The Undo shares the panel's busy guard: no settle, row action or Confirm all starts while it runs, and it does not start while they run.

**Telegram.** Unchanged: the button's settle writes a record, and its reply is as today. The owner undoes it on the web.

### 12. "Confirm all" and a day settled by hand (#174.6)

- `listIbPendingPlaced` reads the run's marks (`ibSettledDayRepo.listForRun`) and the view gains `settledByHand: boolean`: the row's day
  carries a `manual` mark.
- `confirmDay` counts every waiting row of such a day in a new `skippedSettledByHand` and books none of them; the classification order
  is: settled by hand, then marked as a possible duplicate, then undated, then not as expected (so a row is counted once, by the strongest
  reason). A day with an `assumed` mark is as today.
- The answer (`IbConfirmAllResult`, the route, the web type) gains `skippedSettledByHand`. The summary adds
  `ib.confirmAll.leftSettledByHand` "Left because their day was settled with \"Edit and book\": {n}." /
  "\"수정 후 기록\"으로 확정한 날이어서 남긴 체결: {n}건." The row says why under it (`leftByConfirmAll` in `ibPendingRowText.ts`):
  `ib.pendingRows.settledByHand` "Not booked by \"Confirm all as expected\": you settled this day with \"Edit and book\". Confirm it
  yourself if it is a fill you left out." / "\"예상대로인 체결 모두 확정\"으로는 기록되지 않습니다. 이 날은 \"수정 후 기록\"으로 확정했습니다. 빠뜨린 체결이라면 직접 확정하세요."
- A confirm by hand of such a row is as today.

### 13. `seen` on every confirm (#176.1)

- `POST /api/ib/runs/:id/pending/:pid/confirm` without `seen` is refused 422 `invalid-body`, the code a malformed `seen` has today (a body
  the web never sends; no new code, no new text). `parseSeen` answers `invalid-body` for an absent `seen`.
- `confirmIbPending(run, id, deps, seen, keepImage?)`: `seen` is required in the type too, so that no path books without it.
- Tests: a helper in the pending fixtures (e.g. `seenOf(run, id, deps)` in `ib-pending-confirm-fixture.ts`) reads the list and builds the
  `seen` of the row as listed; the calls that confirmed without it pass it (their intent is "confirm what the list shows").
- #176.3 (a store that fails after a reopen) stays a known limit, unreachable today (every writer of a row's status holds the run lock),
  written in the followups file; #176.4 (one render with enabled buttons) is handled by the required `seen`, which refuses a press made from
  a stale render. Both close with #176.

## How it works per layer

### Engine (`packages/strategies`)

Nothing changes.

### Ingest (`packages/ingest`)

| Place | Today | Becomes |
| --- | --- | --- |
| `extract.ts` `PRICE_RE` | `^\d+(\.\d{1,4})?$` for price and fee | price `^\d{1,9}(\.\d{1,4})?$`, fee `^\d{1,7}(\.\d{1,4})?$` |
| `extract.ts` `validateFill` | shares > 0, price by regex | also price above 0 (a value of all zeros refused), shares at most `MAX_ORDERED_SHARES` |

### Server domain

| Place | Today | Becomes |
| --- | --- | --- |
| `domain/ib/pending.ts` `editIbPending` | kind ignored | reads and stores `orderKind` (decision 1) |
| `domain/ib/pending.ts` `confirmIbPending` | `seen` optional; books the matched kind | `seen` required, compared with `bookKind`; books `bookKind`; `judged` only when it is the matched kind |
| `domain/ib/pending.ts` `parseSeen` | absent is undefined | absent is `invalid-body` |
| `domain/ib/pending-list.ts` `IbPendingView` | — | `orderKind`, `bookKind`, `settledByHand` |
| `domain/ib/pending-all.ts` `confirmDay` | refuses every row with one code; leaves marked, undated, not as expected | names the failing row (decision 7); leaves days settled by hand and rows whose saved kind is not the matched one; `skippedSettledByHand` |
| `domain/ib/pending-all.ts` `confirmAllIbPending` | a non-refusal error propagates | `IbConfirmAllAborted` with the result so far |
| `domain/ib/booking.ts` | — | `checkIbFillsLocked` (check only); `acceptEarlyLoss` and `IbEarlyLostError` in add, edit, delete |
| `domain/ib/entry.ts` `checkWrite` | remap when `sliceOf(then)` passes | remap when the slice with the un-settled days kept settled passes |
| `domain/ib/settle.ts` | marks and fills | also the record (`{ cycleId, how }`) |
| `domain/ib/settle-undo.ts` (new) | — | `undoIbSettle`, `lastSettleView` |
| `domain/ib/assumed-views.ts` | `warnDays` | also `settledByFills` |
| `domain/ib/view.ts` `IbRunDetail` | — | `settledByFills`, `lastSettle` |
| `domain/ib/repo-types.ts` | `IbSettledHow` with four values; `IbPendingRow` without a kind | two values; `settleId` on `IbSettledDayRow`; `IbSettleRepo`; `orderKind` on `IbPendingRow` and its update patch |

### DB and migration

`0038_ib_settles.sql`, `drizzle-kit generate --name ib_settles` (schema in `db/schema-ib.ts`), with the one hand-prepended `UPDATE` of
decision 10 as its first statement. It holds: `CREATE TABLE ib_settles`; `ib_fills` ADD `settle_id` int; `ib_pending_fills` ADD
`order_kind` varchar(16); `ib_settled_days` ADD `settle_id` int and MODIFY `how` enum('assumed','manual') NOT NULL. The enum change and the
new columns and table fit one migration: MariaDB applies each statement alone, the `UPDATE` runs before the `MODIFY`, and nothing reads the
new columns before the code that writes them. Pinned whole in `migration-sql-ib-settles.test.ts`; regenerating drops the `UPDATE`, which
the pin catches (as for `0020` and `0023`).

| Place | Today | Becomes |
| --- | --- | --- |
| `db/repos-ib.ts` | `ibSettledDayRepo` | moved out (file under 300) |
| `db/repos-ib-settle.ts` (new) | — | `ibSettledDayRepo` (`settle` with the record), `ibSettleRepo` (`latest`, `get`, `undo`) |
| `db/repos-ib-pending.ts` | update of five fields | also `order_kind` |

### HTTP

| Route | Today | Becomes |
| --- | --- | --- |
| `PUT /api/ib/runs/:id/pending/:pid` | kind not read | `orderKind` (decision 1) |
| `POST /api/ib/runs/:id/pending/:pid/confirm` | `seen` optional | required (422 `invalid-body`) |
| `POST /api/ib/runs/:id/pending/confirm-all` | 500 sends nothing | sends for what was booked, then 500; `skippedSettledByHand`; `refused[].by` |
| `POST`, `PUT`, `DELETE /api/ib/runs/:id/fills[/:fillId]` | — | `acceptEarlyLoss`; 409 `ib-early-sale-lost` with `dates` |
| `DELETE /api/ib/runs/:id/settles/:settleId` (new) | — | decision 11 |
| `GET /api/ib/runs/:id` | — | `settledByFills`, `lastSettle` |
| `GET /api/ib/runs/:id/pending` | — | `orderKind`, `bookKind`, `settledByHand` per row |

`ibFail`'s 409 list gains `ib-settle-not-latest`, `ib-settle-has-later` and `ib-early-sale-lost` (with `dates` in the body).

### Web

| Place | Today | Becomes |
| --- | --- | --- |
| `api.ib.ts` `confirmPending` | `seen.kind` from `row.order?.kind` | from `row.bookKind` |
| `api.ib.ts` | — | `undoSettle(id, settleId)`; `updatePending` sends `orderKind`; the fill calls take `acceptEarlyLoss` |
| `api.ib.pending.types.ts` | — | `orderKind`, `bookKind`, `settledByHand`; `IbPendingInput.orderKind`; `skippedSettledByHand`; `refused[].by` |
| `api.ib.settle.types.ts` (new) | — | the settle and undo wire types moved out of `api.ib.types.ts`, `IbLastSettleDto` |
| `IbPendingRowDialog.tsx` | five fields | the kind field |
| `IbPendingRowTable.tsx` | label, order, notes | "books as" line, the not-placed badge |
| `ibPendingRowText.ts` `leftByConfirmAll` | three reasons | also settled by hand and a changed kind |
| `IbConfirmAllSummary.tsx` | one code per row | `heldRow` for `by`; `leftSettledByHand` |
| `ibFillWarning.ts` | settle warning | also `fillUnsettleWarning` and `takeProfitOtherWarning` |
| `IbFillDialog.tsx`, `IbFillsPanel.tsx` | — | the two warnings, the early-loss step ("Save anyway"); the panel passes `assumedDays` and `settledByFills` (the dialog's early-loss step goes into a small component of its own to keep the file under 300) |
| `IbSettleUndo.tsx` (new), `IbPendingPanel.tsx` | — | decision 11 |

### Telegram

Nothing changes (the settle record is written by the domain; the reply is the same).

### New catalog keys (English / Korean)

- `ib.pendingRows.booksAs` "books as: {kind}" / "기록할 종류: {kind}"
- `ib.pendingRows.booksNoKind` "books with no order kind" / "주문 종류 없이 기록"
- `ib.pendingRows.booksNoKindSettles` "books with no order kind, which settles {date}: its other assumed fills stop counting. Set the order with Edit to keep them." / "주문 종류 없이 기록되어 {date} 날짜가 확정되고, 그날 가정한 다른 체결은 더 이상 반영되지 않습니다. 유지하려면 수정에서 해당 주문을 고르세요."
- `ib.pendingRows.kindFromOrder` "From the matched order ({kind})" / "맞춰진 주문에서 ({kind})"
- `ib.pendingRows.notInConfirmAllKind` "Not booked by \"Confirm all as expected\": its order was changed from the matched one." / "\"예상대로인 체결 모두 확정\"으로는 기록되지 않습니다. 해당 주문을 맞춰진 주문과 다르게 바꾸었습니다."
- `ib.pendingRows.notPlaced`, `ib.pendingRows.settledByHand` (decisions 9 and 12)
- `ib.confirmAll.heldRow`, `ib.confirmAll.leftSettledByHand`, `ibErr.ib-confirm-day-held` (decisions 7 and 12)
- `ib.fill.takeProfitOther`, `ib.fill.unsettles`, `ib.fill.earlyLost`, `ibErr.ib-early-sale-lost` (decisions 2, 5, 8)
- `ib.fill.saveAnyway` "Save anyway" / "그래도 저장"; `ib.fill.deleteAnyway` "Delete anyway" / "그래도 삭제"
- `ib.undo.line` "Last settle: {how} for {days} ({n} fills), {time} New York." / "마지막 확정: {days}, {how} (체결 {n}건), 뉴욕 시간 {time}."
- `ib.undo.howAssumed` "Filled as assumed" / "가정대로 체결"; `ib.undo.howManual` "Edit and book" / "수정 후 기록"
- `ib.undo.button` "Undo" / "되돌리기"; `ib.undo.title` "Undo this settle?" / "이 확정을 되돌릴까요?"
- `ib.undo.body` "The {n} fills it booked are deleted and {days} run on assumed fills again. If the orders of the order day change, they are sent again." / "이 확정으로 기록된 체결 {n}건이 삭제되고 {days}은(는) 다시 체결 여부를 가정합니다. 주문일의 주문이 바뀌면 다시 보냅니다."
- `ib.undo.bodyCycle` "This settle started cycle {seq}. Undoing it ends that cycle again; orders already sent for it stay at your broker until you cancel them." / "이 확정으로 {seq}번째 사이클이 시작되었습니다. 되돌리면 그 사이클은 다시 끝나며, 이미 보낸 그 사이클의 주문은 직접 취소할 때까지 증권사에 남습니다."
- `ib.undo.confirm` "Undo the settle" / "확정 되돌리기"; `ib.undo.done` "The settle was undone." / "확정을 되돌렸습니다."
- `ib.undo.blocked.later` "It can no longer be undone: a fill or correction was entered after it." / "그 뒤에 체결이나 보정이 입력되어 더 이상 되돌릴 수 없습니다."
- `ib.undo.blocked.cycle` "It can no longer be undone: the next cycle already has entries." / "다음 사이클에 이미 기록이 있어 더 이상 되돌릴 수 없습니다."
- `ibErr.ib-settle-not-latest` "A newer settle exists. Reload the page." / "더 최근의 확정이 있습니다. 페이지를 새로 고치세요."
- `ibErr.ib-settle-has-later` "A fill or correction entered after this settle depends on it. Delete it first." / "이 확정 뒤에 입력한 체결이나 보정이 있습니다. 먼저 그것을 삭제하세요."

## Tests and the smoke: the measured blast radius

Measured by grep on `763fff5` (counts of call sites and assertions, not run):

| Area | What changes | Measured |
| --- | --- | --- |
| Server unit, `seen` required (decision 13) | domain confirms without `seen` get it from the list helper | 48 calls in 8 files (`ib-pending-confirm*.test.ts` 5 files, `ib-pending-keep.test.ts` 16, `ib-pending.test.ts` 1, `ib-pending-unchecked.test.ts` 5; 9 calls already pass it); HTTP confirms without `seen`: 11 in `http-ib-pending-confirm`, `-keep`, `-place`, `http-ib-settle-place` |
| Server unit, "Confirm all" shape (7, 12) | `ZEROS` constants gain `skippedSettledByHand: 0`; the keys list; the two-row refusal names the sell and holds the buy | `ZEROS` in 4 files and `http-ib-pending-confirm-all.test.ts` (its keys list, 1); `ib-pending-confirm-day.test.ts` 2 assertions; `ib-pending-loose.test.ts` 1 (after "Edit and book" its two rows move from `skippedDuplicates` to `skippedSettledByHand`) |
| Server unit, settle repo signature (11) | `settle(runId, { cycleId, how }, days, fills)` | 15 calls in 5 files (`db-ib-settled` 6, `ib-fakes-settled` 4, `repo-surface-types` 2, `wire-ib-actions-fills` 2, `db-ib-fill-place` 1) and `scripts/measure-ib-routes-seed.ts` 1 |
| Server unit, mark values (10) | `'fill'` marks become `'manual'` | `db-ib-settled.test.ts` 4 lines, `ib-fakes-settled.test.ts` 3, `ib-load.test.ts` 1; `migration-sql.test.ts`'s pin of `0023` stays |
| Server unit, pending view (1, 12) | whole-row expectations gain three fields | `http-ib-pending.test.ts` 2, `ib-pending.test.ts` 1 |
| Server unit, remap (6) | none expected (every existing `ib-settle-first` case is of a day assumed now) | 0 of 21 assertions in 14 files; confirmed by running |
| Ingest (4) | none of the existing cases | `extract.test.ts` gains cases; MR and VR intake tests use valid prices |
| Web | `seen.kind` from `bookKind` (values unchanged); fixtures gain fields; summary rows | `api.ib.pending.test.ts` 4 cases (fixture change only), `testing/ibPending.ts`, `IbPendingRowsKeepKept.test.tsx` 1 literal, `IbPendingConfirmAll.test.tsx` (refused rows), `testing/ib.ts` (`IB_DETAIL` gains `settledByFills: []`, `lastSettle: null`) |
| DB suites | `db-ib-settled.test.ts` (signature, values), new record and undo cases | as above |
| Smoke | confirms without `seen` (5: `e2e-ib-capture.ts` 2, `e2e-ib-capture-more.ts` 2, `e2e-ib-candles-more.ts` 1; the repeat confirm of `e2e-ib-capture.ts` sends `seen` so that it still answers 409 `ib-not-pending`); exact "Confirm all" bodies (`e2e-ib-capture-more.ts` 2: the new count, and the day-6 refusal: sell named `ib-settle-first`, main row `ib-confirm-day-held` by the sell) | 7 assertions in 3 files; the kit's direct `'manual'` marks stay |

The radius is small and mechanical; no special staging. Rule for the plan: every assertion a decision changes is listed by the task that
changes it, with the old and the new expected value and the intent it keeps; no test is deleted.

## New tests (minimum)

- Pending kind: edit stores and clears a kind, refuses an unknown one; a "not expected" row with a saved kind is booked with it and its
  day's other assumed fills still count (the bug of #175.1); a saved kind beats the matched one, and the place is then the typed rule's;
  `seen.kind` is `bookKind`; "Confirm all" leaves a row whose saved kind differs.
- The take-profit warning: shown for a quarter-matching typed take-profit, not when the take-profit row filled for those shares, not on a
  flagged day, the order named by price among two.
- `IbConfirmAllAborted`: a repository that throws on the second day; the first day stays booked, the orders are sent once, the answer is 500.
- `validateFill`: `0`, `0.0000`, a 10-digit price, shares above the bound, an 8-digit fee are refused; `0` fee and the bounds themselves pass.
- Unsettle warning and `settledByFills` (one fill, two fills, a take-profit fill, a marked day); the remap: a delete of the only typed fill
  of a day that a later booked sell needs answers `ib-negative-shares`, not `ib-settle-first`.
- Whole-day refusal: a parse failure named, a books failure named by the prefix rule, the others `ib-confirm-day-held` with `by`.
- Early loss: a typed sell before the early day refused 409 with the date, accepted with the flag; the web step.
- Undo: assumed and manual settles undone (fills and marks gone, days assumed again, record gone, orders resent); refused when not the
  latest, after a typed fill, after a correction, after a confirm; a sell-out settle that opened an empty cycle undone (the cycle reopens),
  refused once that cycle holds a fill; the shared repo cases against the fake and MariaDB; the migration pin; `lastSettle` on the detail;
  `IbSettleUndo` and the busy guard.
- "Confirm all" and a manual day: rows left with the count and the line; an `assumed` day booked as today.
- Smoke: a new step `scripts/e2e-ib-fills.ts` (called last by `e2e-ib-stories.ts`, on a ticker of its own, e.g. IBFV, on the trading days
  after the price step's, on the IB kit) that undoes a "Filled as assumed" (fills and marks gone, `pendingCount` back, a second undo 404),
  is refused 409 `ib-settle-has-later` after a typed fill, settles a day with "Edit and book" and sees "Confirm all" leave its screenshot row
  (`skippedSettledByHand` 1) and a confirm by hand book it, saves an order kind on a "not expected" row and confirms it (the day's other
  assumed fills still counted), and sees a confirm without `seen` answer 422 `invalid-body`. The counts before and after go to the
  followups file.

## Calls made in this design (the owner checks these while reading)

1. **The saved kind wins** over the matched order's kind, may be set on any row, and labels and marks ignore it; "Confirm all" leaves a
   row whose saved kind differs from its matched order's.
2. **The #200.25 warning is web only**, from the plan's assumed days, and covers the assumed days only (not the order day).
3. **Bad vision figures are dropped in the shared `validateFill`**, so mean reversion and VR drop them too; nothing counts the dropped
   rows (as for any unreadable row today).
4. **Whole-or-nothing stays** for "Confirm all"; the failing fill is found by parse failures first, then the shortest refused prefix in
   storing order; the other rows carry `ib-confirm-day-held` and `by`.
5. **#200.9 is a refusal with an override** (`acceptEarlyLoss`), for the three typed-fill routes only; confirms, settles and corrections
   are left to the followups.
6. **The remap of #166.2** keeps the days the write un-settles settled when it judges the reader's slice; `checkSettleFirst` is unchanged.
7. **"Depends on" a settle** is: a newer settle record, or a fill or correction with a higher id than the settle's high ids; edits and
   deletes of the settle's own fills do not block (the Undo removes them as they stand); an empty next cycle is reopened; a resend is no
   dependency.
8. **The Undo sends changed orders** with the full `sendChangedOrders` (as after a settle), and says before the press that orders sent for
   a cycle the Undo ends stay at the broker.
9. **`capture` goes with `fill`** from `ib_settled_days.how`: nothing writes either; both map to `manual`.
10. **A missing `seen` is 422 `invalid-body`**, and `seen` is required in the domain function's type too.
11. **"Confirm all" counts a row once, by the strongest reason**: settled by hand, then possible duplicate, then undated, then the label.
12. **The Undo is on the Pending tab** only (not the Cycles tab), shown with its reason when it cannot be undone.

## Questions only the owner can answer

1. Call 3: should mean reversion and VR drop a price-0 or oversized vision row too (one shared rule, chosen), or should the change be IB
   only?
2. Call 9: may `capture` leave the enum with `fill`? (`SELECT how, COUNT(*) FROM ib_settled_days GROUP BY how` on production says whether
   any row holds either; the migration maps both to `manual` either way.)

## Left to the builder

- Names marked as examples (`keepSettled`, `checkIbFillsLocked`, `seenOf`, the smoke ticker), within the meaning given.
- The layout of the "books as" line, the undo line and the early-loss step.
- How `IbFillDialog.tsx` and `IbPendingRows.tsx` are split to stay under 300 lines.
- Whether `IbEarlyLostError` subclasses `DomainError` or `ibFail` reads `dates` from a field of a plain `DomainError`.

## Also part of the work

- AGENTS.md: the overview sentence on IB assumed fills (Undo of the last settle) and on screenshot intake (a waiting fill's order kind,
  `seen` required, "Confirm all" and days settled by hand); the Conventions bullets "Two ways settle an assumed day" (the record and the
  Undo), "The booked entries of an IB run always pass the books check" (the remap), "The routes under `/api/ib/runs/:id/pending`" (`seen`
  required, `orderKind`), "A confirm", "\"Confirm all\"" (the named failing row, `skippedSettledByHand`, the send after an error), "IB
  screenshot intake" (the vision bounds), the fill-dialog warnings in the web bullets; the migrations list (`0038`); the repo map (new files:
  `domain/ib/settle-undo.ts`, `db/repos-ib-settle.ts`, `components/ib/IbSettleUndo.tsx`, `api.ib.settle.types.ts`, `scripts/e2e-ib-fills.ts`,
  the new tests); the smoke line of the new step and the changed lines of `e2e-ib-capture*.ts`.
- A followups file `docs/superpowers/followups/2026-12-04-ib-fills-vs-assumed-followups.md`: deploy notes (migration `0038` and its
  `UPDATE`; earlier settles cannot be undone; an old browser tab confirms without `seen` until reloaded), where the build departs from this
  design, known limits (#176.3 unreachable; the #200.25 warning on assumed days only; the early-loss check on the fill routes only;
  dropped vision rows are not counted), what is left open, and the smoke's counts.
- Closing: #175, #166, #176 and #163 close with the branch; #138 closes too (fixed by #151 and #193, the rest moved to #154). #174 stays
  open with 174.1 to 174.5 (G12); #200 stays open without items 9 and 25; #181 stays open with 181.2, 181.3 and 181.4.
