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

After the first review the owner added **ruling A: every ended cycle is locked.** Whatever write ends a cycle warns first that it closes the
cycle, starts the next one and cannot be undone, and the owner accepts or cancels (on Telegram: a second press). Once a cycle has ended,
nothing of it changes: no fill, correction or split answer of it is added, edited, deleted or taken back, so no cycle is ever reopened,
and the reopen machinery (and the carry-over of reverse-threshold rows into a reopened cycle) goes. The settle Undo applies only to a settle
that did not end its cycle. Decisions 14 and 15 below.

Then **ruling B: a write that ends a cycle books the cycle's open assumed days at the same time, behind the one warning.** With the lock,
an assumed day left open before the end could never be settled; so the ending write books every such day as "Filled as assumed" would, in
the same transaction, and the warning lists them before anything is written. A day the app cannot judge (flagged, or its close not in yet)
refuses the end until the owner settles it. Decision 16 below.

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
11. Undo of the latest recorded settle of the latest cycle, when that settle did not end its cycle (#166.3).
12. "Confirm all" leaves the waiting fills of a day the owner settled with "Edit and book" (#174.6).
13. Every confirm of a waiting IB fill carries `seen` (#176.1).
14. Ruling A, the lock: nothing of an ended cycle can be added, edited, deleted or taken back; no cycle is reopened; the reopen and
    carry-over code goes.
15. Ruling A, the warning: every write that ends a cycle (typed fill, edit, delete, confirm, "Confirm all", "Filled as assumed", "Edit
    and book", a correction, a split answer, an owner's split) is refused with 409 `ib-cycle-ends` until the owner accepts; on Telegram the
    "Filled as assumed" and "Split as assumed" presses ask for a second press (Confirm or Cancel).
16. Ruling B: the write that ends a cycle books, in the same transaction, the assumed fills of every unsettled day of the cycle before the
    end morning, which the warning lists; a day that cannot be booked so (flagged, or its close not in) refuses the end until it is settled.

## Non-goals

- No change to how assumed fills are worked out, judged, flagged or numbered; no change to the early take-profit rule itself.
- No change to the labels and possible-duplicate marks of waiting rows (#174.1 to #174.5 stay in #174, group G12).
- No Undo of a settle made before this change (it has no record), of an older settle than the latest, of a settle that ended its cycle,
  or of a typed fill or a confirm.
- No Telegram change beyond the second press of ruling A: a settle made by the Telegram button is recorded like any other and is undone on
  the web; no Telegram text speaks of the Undo.
- No way to correct an ended cycle (ruling A): a fill the owner forgot to book before the cycle ended is not booked into it; the cycle
  stands as it ended.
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
- No write ever ends a cycle without the owner's acceptance in the same request (ruling A); no write ever changes an ended cycle.

## Constraints

- Files under about 300 lines; `packages/*` never import `apps/*`. Near the limit today, to split before adding:
  `apps/server/src/db/repos-ib.ts` (277: `ibSettledDayRepo` moves to a new `db/repos-ib-settle.ts` with the new `ibSettleRepo`),
  `apps/server/test/ib-fakes.ts` (284: the settle fakes move to a new `ib-fakes-settle.ts`), `apps/web/src/api.ib.types.ts` (276: the settle
  and undo wire types move to a new `api.ib.settle.types.ts`), `apps/web/src/components/ib/IbPendingRows.tsx` (275),
  `apps/server/src/domain/ib/repo-types.ts` (255), `apps/web/src/components/ib/IbFillDialog.tsx` (249) and
  `apps/web/src/components/ib/IbAssumedDialog.tsx` (249, untouched unless needed).
- Every user-facing string in English and Korean (`apps/web/src/i18n/en.json` / `ko.json`, and for ruling A's second press
  `packages/telegram/src/i18n-ib-assumed.ts` and `i18n-ib.ts`).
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

**How a write learns beforehand that it ends a cycle (ruling A)**

- 7A. A dry-run check route (`POST .../check` with the write's body) that answers whether it would end the cycle. Rejected: every write
  path (fills, corrections, owner splits, pending confirm, "Confirm all", both settles) would need a second route doing the same work, the
  answer is stale the moment the lock is released, and the real write would still have to check again to be safe.
- 7B. A flag on what the page already reads (`endsCycle` on each assumed day view and each pending row). Rejected as the authority: it can
  only cover the writes whose content the server knows in advance ("Filled as assumed", a confirm), not a typed fill, an edit, "Edit and
  book" lines or a correction, and it goes stale like 7A.
- **7C. The write itself refuses with 409 `ib-cycle-ends` unless its request carries `acceptCycleEnd: true` (chosen here).** The test runs
  inside the write, under the run lock, on exactly the state it would write (`then`), after every other check has passed, so it is never
  stale and there is one code path per write. The web answers the 409 with the warning and repeats the same request with the flag;
  Telegram answers it with the warning and a confirm button whose press carries the flag. The cost is one more round trip in the rare case;
  the pattern is the one of decision 8 (`acceptEarlyLoss`).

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
(call 3, decided by the controller: a price of 0 or an oversized figure is never a real fill in any of the three strategies, and dropping
it only removes a 500). Nothing counts the rows left out (as today; followups).

MR and VR tests it touches: none change. The only MR and VR tests with a price of `'0'` are edit or sell-leg validations that never pass
through `validateFill` (`vr-pending.test.ts:191` and `ib-pending.test.ts:175`, the PUT of a waiting row; `booking-sell-cancel.test.ts`,
`booking-sell-legs.test.ts` and `booking-sell-notify.test.ts`, a `market_sell` leg's order price); the extraction tests
(`packages/ingest/test/extract.test.ts`, shared by the three strategies) gain the new cases. The VR and MR capture tests feed valid prices.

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
- When a write both ends its cycle and loses an early sale, the cycle-end refusal (decision 15) comes first; the retry that accepts it may
  then answer `ib-early-sale-lost`, and the dialog's second retry carries both flags.

### 9. A "differs" fill on an order that was not placed (#175.2)

The confirm books the matched order's kind as today (the kind is right for the settled rule: a take-profit fill still stands in for the
take-profit order only). The table adds a warning badge when `order.outcome === 'not-placed'` (`ib.pendingRows.notPlaced`): "this order was
not placed (outside the acceptance range): check that the fill is for it" / "이 주문은 내지 않았습니다 (주문가 허용 범위 밖). 이 체결이 그 주문의 것인지 확인하세요".
With decision 1, the owner can set another kind before confirming.

### 10. The old mark values (#166.4)

`ib_settled_days.how` becomes `enum('assumed','manual')`. The migration's first statement, hand-prepended, maps the two values nothing
writes: `UPDATE ib_settled_days SET how = 'manual' WHERE how IN ('fill','capture');` (call 9, decided by the controller: the owner has
only test runs and nothing has written either value since #162; a deploy note in the followups file).
`IbSettledHow` becomes `'assumed' | 'manual'`. Tests that mark with `'fill'` to stand for "some mark" (`db-ib-settled.test.ts`,
`ib-fakes-settled.test.ts`, `ib-load.test.ts`) use `'manual'`, with their intent kept; the `'later' as 'fill'` cast of the unknown-value
test becomes `as 'manual'`.

### 11. Undo the last settle (#166.3)

**The record.** A new table `ib_settles`: `id`, `run_id`, `cycle_id`, `how` (`assumed` | `manual` | `close`: `close` is the record of a
write that is no settle and ended the cycle, ruling B, decision 16), `ended_cycle` (BOOLEAN NOT NULL: the write ended its cycle, the write
that decision 15 asked the owner to accept; a `close` record always has it), `fill_high_id` and `correction_high_id` (INT NOT NULL: the
greatest id of the run's `ib_fills` and of its `ib_corrections` right after the settle's own fills were written, 0 for none), `created_at`;
index on `run_id`. `ib_fills.settle_id` and `ib_settled_days.settle_id`, nullable INT. Every settle writes, in its one transaction
(`ibSettledDayRepo.settle`, moved to `db/repos-ib-settle.ts`, new signature
`settle(runId, { cycleId, how, endedCycle }, days, fills): Promise<{ settleId; fillIds }>`): the record, the fills and the marks with its
id, then the two high ids (read in the transaction, under the run lock every writer holds). A settle that books nothing and marks nothing
writes no record (today it writes nothing). Earlier settles have no record and cannot be undone.

**Only a settle that did not end its cycle can be undone** (ruling A). A settle that ended a cycle is never undoable: the warning before it
says so (`ib.cycleEnd.body`, decision 15), its record has `ended_cycle` true, and its cycle is locked anyway. This includes the days
ruling B booked at the end with it (decision 16): they carry the same record. So the Undo never removes a cycle row, never reopens a cycle,
and never meets orders already sent under a next cycle.

**What "depends on it" means** (decided here):

- A later settle: only the newest record of the latest cycle can be undone (`ib-settle-not-latest` otherwise; in practice a page read
  before a newer settle).
- A later fill or correction: any `ib_fills` id above `fill_high_id` or `ib_corrections` id above `correction_high_id` of the run
  (`ib-settle-has-later`). This covers a typed fill, a confirmed screenshot fill, "Confirm all", a split answer, an owner's split and a cash
  correction. A later write that was deleted again no longer blocks.
- An edit or delete of the settle's own fills does not block: the Undo removes the settle's fills as they stand (the dialog gives their
  count as it is now). An edit of an older fill is not detected; the books check below catches anything that no longer holds.
- The cycle: the record's cycle must be the latest cycle and must not have ended (`ib-cycle-closed` otherwise, the lock's code). A later
  write that ended the cycle wrote a `close` record of its own (decision 16), so the settle is no longer the newest; a settle that ended
  it has `ended_cycle`.
- A resend sent after it: not a dependency. The orders of the order day are sent again after the Undo as after any settle.
- The run's status: not read (as fills and corrections are not).

**The check.** Under the run lock (`withRunLock`), `beginWrite`, then in this order: the record (404 `not found` when it is not the run's),
`ended_cycle` or a cycle that is not the latest or has ended (`ib-cycle-closed`), the newest record of the cycle (`ib-settle-not-latest`),
the high ids (`ib-settle-has-later`), then `checkBooked` on the booked entries without the settle's fills and marks (its own codes, no
`ib-settle-first` remap: the days become assumed again on purpose), then the end check on the same entries (`endsCycleAfter`, at the
horizon a write uses: the later of the order day and the trading day after the newest booked fill of the cycle): when, without the record,
the cycle would end or look ended (an end, or a blocked end), the Undo is refused with 422 `ib-undo-ends-cycle` and nothing is written (an
older fill edited after the settle keeps its id, so it is no later entry, and can rest on the settle's fills; the days come back as assumed
days that hold nothing back, so the books check alone would not see the end). An Undo therefore never ends a cycle and needs no
acceptance. Then `ibSettleRepo.undo`, one transaction that deletes the record's fills (`settle_id`), its marks (`settle_id`) and the
record; then `endWrite` (logged on failure, as `openNextCycle` does). New file `domain/ib/settle-undo.ts`.

**The route.** `DELETE /api/ib/runs/:id/settles/:settleId` (`http/routes/ib-entries.ts`, beside the settle routes): 200
`{ days: ISODate[], fills: number, resent: boolean }` (`resent` from `resendAfter`, the full `sendChangedOrders`, as after a settle);
404 `not found` for an unknown run or settle; 409 `ib-settle-not-latest` and 409 `ib-settle-has-later` (added to `ibFail`'s 409 list: the
page is out of date or a later entry exists); 422 `ib-cycle-closed`, `ib-undo-ends-cycle` and the books check's codes (as every write's).

**What the run detail carries.** `lastSettle` (`IbRunDetail`, built in `settle-undo.ts` from `ibSettleRepo.latestForCycle(runId,
cycleId)` of the latest cycle, read by `loadIbDetail` only, not by `loadIbParts`): null when the latest cycle has no record; else
`{ id, how, days, fills, at, undoable, blockedBy }`, `fills` the number of its fills now, `at` an ISO instant, `blockedBy` one of:

- `'ended-cycle'`: the record ended the cycle (a settle, or a `close` record, decision 16). It can still be seen: the latest cycle stays the
  latest when it ended with no funds for the next, until the order day reaches the end morning of a sell-out typed during its own day, and
  for a moment when the next cycle could not be opened after the end (`openNextCycle` logged a failure; the next read opens it, and the
  record then belongs to an earlier cycle and is no longer shown).
- `'later-entry'`: a fill or correction was written after it (a later write that ended the cycle wrote its own `close` record, which is
  then the newest and shows `'ended-cycle'`).
- null: `undoable` is true.

A newer settle cannot be the reason: `lastSettle` is the newest record of the latest cycle by definition (a page read before a newer
settle gets `ib-settle-not-latest` from the route). The cross-cycle case and `blockedBy: 'cycle'` are gone with ruling A.

**The web.** On the Pending tab, above the days (new `components/ib/IbSettleUndo.tsx`, rendered by `IbPendingPanel`): whenever
`lastSettle` is set, one line `ib.undo.line` and either the button "Undo" (`undoable`) or the reason line (`ib.undo.blocked.ended` or
`ib.undo.blocked.later`). The button opens a dialog (`ib.undo.title`, `ib.undo.body`) with "Undo the settle" and Cancel; the answer shows
`ib.undo.done` and `ib.assumed.resultResent` when `resent`, and a 409 or 422 is worded by its `ibErr` key; the page reads the run again.
The Undo shares the panel's busy guard: no settle, row action or Confirm all starts while it runs, and it does not start while they run.

**Telegram.** No Undo there: the button's settle writes a record like the web's, and the owner undoes it on the web.

### 12. "Confirm all" and a day settled by hand (#174.6)

- `listIbPendingPlaced` reads the run's marks (`ibSettledDayRepo.listForRun`) and the view gains `settledByHand: boolean`: the row's day
  carries a `manual` mark.
- `confirmDay` counts every waiting row of such a day in a new `skippedSettledByHand` and books none of them; the classification order
  is: dated in an ended cycle (decision 14), then settled by hand, then marked as a possible duplicate, then undated, then not as expected (so a row is counted once, by the strongest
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
- #176.3 (a store that fails after a reopen) is moot: with ruling A no write reopens a cycle, so no cycle row is removed before a store
  (decision 14); #176.4 (one render with enabled buttons) is handled by the required `seen`, which refuses a press made from a stale render.
  Both close with #176.

### 14. Ruling A: an ended cycle is locked

**What "ended" is.** A cycle has ended when a later cycle exists (it is not `parts.cycles.at(-1)`), or when it is the latest and either the
replay finds it ended on booked entries with no funds for the next (`beginWrite`'s `morning.kind === 'cycle-ended'` with `waiting`
false), or it has an `ib_settles` record with `ended_cycle` true (an accepted end whose end morning the order day has not reached yet: a
sell-out typed during its own day, decision 15). A cycle whose end rests on an assumption (`waiting`, an end found by the replay that no
write caused and no one accepted) has not ended: it is still open to the writes that settle it.

**What is refused**, with the existing code `ib-cycle-closed` (422 through `ibFail`, as today for a write into a closed cycle; its text is
reworded to cover a fill or answer as well as a date, below):

- a new fill, a new correction (split, manual, a "no split" answer to a recorded split) or an owner's split dated inside an ended cycle;
- an edit or delete of a fill of an ended cycle (`cycleOfFill`), and an edit that moves a fill of the latest cycle into an ended one;
- taking back a split answer that an ended cycle stands on: the answer's split ended the cycle before the latest
  (`cycleEndedBySplit(parts, day)` not null: that function stays, as the lock's test for an answer) or the answer is dated inside an ended
  cycle;
- a confirm of a waiting screenshot row dated inside an ended cycle (the row can only be rejected or have its date edited);
- an Undo of a settle of an ended cycle (decision 11).

Not covered by the lock, as today: a "no split" marker that answers no recorded split (not a books event); a `cash` correction, whose own
rule answers first with `ib-cash-after-buy` (the T-rework design's tests keep that code for a `no-funds` run); a reverse-setting change
(already `ib-cycle-closed` on a latest cycle ended with no funds, `reverse-take-back.ts`); the run's settings, which the next cycle opens
with.

**The order of the checks** of every write: the run (404), the body and its date (`invalid-*`, `fill-date-in-future`), `ib-before-start`,
then the lock (`ib-cycle-closed`), then the write's own rules (the split-answer rules of a correction, `ib-manual-not-split`, ...), then the
books (`checkWrite`), then the cycle end (422 `ib-cycle-end-blocked` when a day before the end cannot be booked, decision 16; else 409
`ib-cycle-ends` unless accepted, decision 15), then the early sale (409 `ib-early-sale-lost`
unless accepted, decision 8), then the store. For a correction the lock moves from after the split rules (today's `landing` call) to before
them, so an answer dated in an ended cycle reads `ib-cycle-closed`, not a split code.

**Where it lives.** `landing` (`domain/ib/entry.ts`) becomes the lock: it takes `ended` (from `beginWrite`) and answers the cycle the write
lands in, which is always the latest, or throws `ib-cycle-closed`; it no longer answers `reopen` or `after`. `owner-split.ts` (its own date
check against the latest cycle's start) and `removeIbSplitAnswer` call the same test.

**A waiting row of an ended cycle.** `IbPendingView` gains `cycleClosed: boolean` (its date is before the latest cycle's start, or the
latest cycle has ended). The Pending tab shows no Confirm button for it, keeps Edit (a misread date can be put right) and Reject, and says
under it `ib.pendingRows.cycleClosed`. "Confirm all" leaves it, counted in a new `skippedClosedCycle` (first in the classification order of
call 11), with the line in `leftByConfirmAll` and `ib.confirmAll.leftClosedCycle` in the summary.

**No cycle is ever reopened.** Removed:

| Code | Where | What happens to it |
| --- | --- | --- |
| `canReopen` | `domain/ib/entry.ts` | deleted |
| `landing`'s reopen branch, `after`, the `carryReverseChanges` call and the "known and accepted" note on `after.sent` in `checkWrite`'s comment | `domain/ib/entry.ts` | deleted; `landing` is the lock |
| `reopenEarlier`, `removeLatest` and every `if (reopen) ...` | `domain/ib/booking.ts` (add, book many, edit, delete) | deleted |
| the two reopen branches of `addIbCorrection` and `removeIbSplitAnswer` | `domain/ib/corrections.ts` | deleted; the take-back of an answer an ended cycle stands on is refused |
| `carryReverseChanges` | `domain/ib/reverse-change.ts` | deleted |
| `moveReverseChangesOnDelete` | `db/repos-ib-reverse.ts` | deleted |
| `IbCycleRepo.deleteById` | `domain/ib/repo-types.ts`, `db/repos-ib.ts`, `test/ib-fakes.ts`, `test/ib-fakes-reverse-repo.ts` (its carry helper) | deleted: no caller is left |

What stays: `cycleEndedBySplit` (the lock's test for a split answer), `ensureCycle` and `nextCycleAt` (a cycle still opens on the read
after the write that ended the previous one), `endsOnAssumption` (an end that rests on an assumption only waits), the cycle-end check of
a write (`ib-fill-after-cycle-end`), `ib_reverse_changes` and every other reverse-setting rule (the take-back of a pending change in the
latest cycle is unchanged).

**Tests whose subject is removed**, each replaced by a test of the lock (new file `apps/server/test/ib-cycle-lock.test.ts` unless named):

| Removed test | Replaced by |
| --- | --- |
| `ib-reverse-carry.test.ts`, whole file: 5 `carryReverseChanges` cases and 3 "a reopened cycle" cases | deleting the sale that ended cycle 1 answers `ib-cycle-closed` and cycle 2's change rows and cycle 1's are as they were |
| `ib-reverse-repo-cases.ts`: "deleting the third cycle moves its rows to the second ...", "deleting the first cycle deletes its change rows", and the `deleteById` lines of the other-run case (it keeps its other assertions) | none needed beyond the lock (the repository method is gone); the shared cases keep every case of the change rows themselves |
| `ib-reverse-repo-cases-price.ts`: "deleting a cycle moves its rows with both values" | as above |
| `db-ib.test.ts`: the three `ibCycleRepo.deleteById` lines of the cycles case (the case keeps its other assertions) | as above |
| `ib-reverse-view.test.ts`: "after a reopen (the sell that ended cycle 1 deleted), the moved row is pending" | the lock test above (the view of cycle 2 is unchanged after the refused delete) |
| `ib-booking-cycles.test.ts`: "editing the sell to fewer shares while cycle 2 is empty removes cycle 2 ...", "deleting the sell while cycle 2 is empty removes cycle 2", "a fill dated inside cycle 1 while cycle 2 is empty goes into cycle 1 and removes cycle 2", "a fill of cycle 1 edited while cycle 2 is empty freezes cycle 2 again ...", "a \"no split\" answer dated inside cycle 2 is not content: a cycle-1 edit still reopens cycle 1", and the two split-reopen cases ("a fill that fits only with the split is taken, and the reopened cycle then waits ...", "a write the split would break is refused and cycle 2 stays") | in the same file: an edit, a delete and a fill dated inside cycle 1 while cycle 2 is empty each answer `ib-cycle-closed` and change nothing (cycle 2 stays, empty); "a refused write while cycle 2 is empty leaves cycle 2 in place" and "a cycle with only a correction cannot be removed, so a cycle-1 edit is closed" stay, the latter renamed to say any cycle-1 edit is closed |
| `ib-pending-confirm-refusals.test.ts`: "a row that was waiting books and reopens the previous cycle, as a typed fill does" (and its `reopenable` setup where no other case uses it) | "a row dated in cycle 1 while cycle 2 is empty is refused with `ib-cycle-closed`, stays waiting, and the list shows it `cycleClosed`" |
| `http-ib-split-cycle-end.test.ts`: "taking back the answer that ended a cycle reopens it ...", "after the reopen, no split leaves the old cycle running ...", "after the reopen, the same answer ends the cycle again" | "taking back the answer that ended a cycle answers `ib-cycle-closed`, with cycle 2 empty or not" (the file's "refuses the take-back once the new cycle has a fill" stays) |
| Smoke `e2e-ib-reverse-more.ts` `carryOver` (the sale ended cycle 1, the change of cycle 2, the delete that reopened cycle 1, the take-back there) | `lockedCycle` in the same file: the sale of every share dated day 3 answers 409 `ib-cycle-ends` and writes nothing, then with `acceptCycleEnd: true` 201 and cycle 2 opens; a save of 180 with `reverseFrom: 'next'` writes (cycle 2, day 5, 180); `DELETE` and `PUT` of the sale answer 422 `ib-cycle-closed`; the change is taken back in cycle 2 (204) |

### 15. Ruling A: the warning before a write ends a cycle

**When a write ends the cycle** (decided here, with ruling B). Let `then` be the run as the write would leave it (the write's own entries,
and nothing else yet), M the end morning, and the *horizon* the later of the order day (`target`) and the trading day after the newest
date the write writes (so that a sell-out typed during its own day, which counts from the next morning, is caught at the write and not
found later by a read). The write ends the cycle when all hold:

1. the replay of the latest cycle of `then` to the horizon with its booked entries alone (`bookedSliceOf`) finds it ended on morning M;
2. the replay with every assumed fill that counts (`sliceOf`, as `ensureCycle` replays) finds it ended on the same morning M (an assumed
   buy that keeps the cycle alive means it does not end, as today);
3. no recorded split of the cycle is unanswered and dated before M, or dated on M while shares were held before it (the split clause of
   `endsOnAssumption`). With such a split the write is no end: it is written as today and the cycle waits on the split, and the write that
   answers the split is the one that ends the cycle, with the warning.

Then the write also books the cycle's open days before M (ruling B, decision 16), or is refused when one of them cannot be booked. A write
whose `then` meets only condition 2 (an assumed sell-out the replay finds and no booked fill carries) is no end either: the cycle waits,
`unsettled`, as today, until a write ends it.

`endsCycleAfter(then, cycle, horizon)` (new, `domain/ib/cycles.ts`) answers `null`, `{ blocked: { endsOn, seq, days } }` (decision 16) or
`{ ends: { endsOn, seq, book } }`, `book` being the days and fills ruling B books. The cycle was not ended before the write (the lock would
have refused it), so `ends` means this write ends it.

**The refusal and the acceptance** (approach 7C). After `checkWrite` passes:

- `blocked`: the write throws `IbCycleEndBlockedError` (a `DomainError` of kind `ib-cycle-end-blocked`), with or without the flag, and
  writes nothing; `ibFail` answers 422 `{ error: 'ib-cycle-end-blocked', endsOn, seq, days: [{ date, why }] }`.
- `ends` and no `acceptCycleEnd: true` in the request: the write throws `IbCycleEndsError` (kind `ib-cycle-ends`) and writes nothing;
  `ibFail` answers 409 `{ error: 'ib-cycle-ends', endsOn, seq, book: [{ date, fills: [{ side, kind, shares, price }] }] }` (`price` a
  decimal string; a day with nothing assumed filled has `fills: []`). The payload is computed under the run lock on exactly what the
  accepted write would store.
- `ends` with the flag: the write, ruling B's fills and marks, and the record of the end (decision 16) are stored in one transaction; then
  `endWrite` opens the next cycle as soon as the order day reaches M (at once for an end found before the order day; on the next order day
  for a sell-out typed during its own day, the record's `ended_cycle` locking the cycle meanwhile, decision 14).

**Every path** (the flag is read from the body of each route; the domain functions take it as an option):

| Path | Route | With no flag |
| --- | --- | --- |
| typed fill, edit, delete | `POST`, `PUT`, `DELETE /api/ib/runs/:id/fills[/:fillId]` | 409 `ib-cycle-ends` |
| correction (split answer, manual, "no split" answering a split) | `POST /api/ib/runs/:id/corrections` | 409 |
| owner's split (the entering run's own answer) | `POST /api/ib/runs/:id/splits` | 409 (no split row is recorded either: the check runs before `recordOwner`) |
| removal of an owner's split (no run has answered it) | `DELETE /api/ib/runs/:id/splits/:date`, the flag read from the body | 409 when the books of the removing run find the cycle ended once the split is gone (the split was the only unanswered one it waited on); nothing is removed. With the flag the split's row and the closing (the open days' assumed fills, their marks and the `close` record) are stored in one transaction (`priceSplitRepo.removeOwner` takes the closing). A removal that would end the cycle of another active or paused run on the ticker is refused as `ib-split-in-use` in the `checkSplitChange` loop: the owner cannot accept for another run. A split dated before the run's first cycle answers `ib-before-start`, one in an ended cycle `ib-cycle-closed`, before the write's own rules |
| confirm of a waiting row | `POST .../pending/:pid/confirm` | 409; the row keeps waiting |
| "Confirm all" | `POST .../pending/confirm-all` | 200: the press stops before the first day that would end the cycle; that day's and later days' rows stay waiting and are not counted; the answer's new `cycleEnds: { date, endsOn, seq, book } \| null` names it. With `{ acceptCycleEnd: true }` that day is booked with ruling B's days and the press goes on; the flag accepts one end only (a later day that would end the new cycle stops the press again). A day whose end is `blocked` is refused like any refused day (its rows listed with `ib-cycle-end-blocked`, no `by`) and the press goes on; the answer's `cycleEndBlocked: { date, days } \| null` lists what to settle first |
| "Filled as assumed" | `POST /api/ib/runs/:id/assumed` `{ through, acceptCycleEnd }` | 409. With the flag it books up to the end (ruling B adds the days before M that are not up to `through`: none, since M follows the sell-out day) and leaves the days from M on as today (`left`, `old-cycle`) |
| "Edit and book" | `PUT /api/ib/runs/:id/assumed/:date` `{ fills, acceptCycleEnd }` | 409 |
| taking back a split answer, the settle Undo | `DELETE .../corrections/:id`, `DELETE .../settles/:id` | never end a cycle (a split taken back is assumed again, and an end on an unanswered split is no end; decision 11), so no flag |

The 04:30 job, the candle job's two IB steps and every read write no fills or corrections and never end a cycle; a read opens the next
cycle only after an accepted write ended the previous one (and, for data written before the deploy, as `ensureCycle` does today).

**The web.** One helper (e.g. `useCycleEndAccept` in `components/ib/`) wraps a call: on 409 `ib-cycle-ends` it opens `IbCycleEndDialog.tsx`
(new), which shows the warning and the days of `book`, and on Accept repeats the same call with `acceptCycleEnd: true`; Cancel writes
nothing. A 422 `ib-cycle-end-blocked` is shown in the caller's error place with its days (`ibErr.ib-cycle-end-blocked` and one line per
day). It is used by every web caller of the routes above: `IbFillDialog.tsx` (save and delete), `IbPendingRows.tsx` (confirm; Confirm all
reads `cycleEnds` from its 200 answer and offers the same dialog, then presses again with the flag), `IbPendingPanel.tsx` ("Filled as
assumed"), `IbAssumedDialog.tsx` ("Edit and book"), and the correction and split dialogs and banners (`IbSplitDialog.tsx`,
`IbManualDialog.tsx`, `IbSplitBanner.tsx`, `IbHoldBanner.tsx`, `IbExpectedSplitBanner.tsx`, `IbCorrectionsPanel.tsx`). The early-loss step
of decision 8 uses the same dialog shell with its own text.

**Telegram.** `wire/ib-actions.ts`: a "Filled as assumed" press (`ib:f:<runId>:<through>`) whose settle answers `ib-cycle-ends` books
nothing and answers with the warning (`ib-cycle-ends-head`, the days of `book` as `ib-cycle-ends-day` lines, `ib-cycle-ends-ask`) under two
buttons, Confirm (`ib:fc:<runId>:<through>`) and Cancel (`ib:x:<runId>`); Confirm settles with the flag, answers as a settle does and sends
the changed orders; Cancel answers `ib-cycle-end-cancelled` and writes nothing. "Split as assumed" (`ib:s:`) does the same with its own
confirm `ib:sc:<runId>:<date>` and the same Cancel. A press whose end is `blocked` books nothing and answers `ib-cycle-end-blocked` with one
line per day. The buttons stay under their message (only the strategy question's buttons are taken off); a Confirm pressed again after the
settle finds nothing left to settle and answers so (`ib-settled-nothing`), as a repeated press does today. `packages/telegram/src/bot.ts`
gains the two-button keyboard (beside `buildIbOrdersKeyboard`); `renderIbCycleEnds` (new, `packages/telegram/src/ib-assumed.ts` or a sibling)
words the warning and the blocked reply.

**The 07:00 path.** A cycle that the replay finds ended on an assumed sell-out with no write behind it still waits (`endsOnAssumption`
stays as the read side of the rule): the plan is `unsettled`, the 07:00 pass logs a skipped day and sends the "cycle looks finished"
message with its "Filled as assumed" button, and `ib-waiting-after-candles` is sent as today. What changes is the press: it leads to the
warning above and the Confirm, or to the blocked reply. The texts of those two messages do not change (they already say to settle the
assumed days to start the next cycle).

### 16. Ruling B: a cycle end books the open assumed days

**What is booked.** When a write ends the cycle on M (decision 15), the same write books every day of the cycle dated before M, on or after
the run's `assume_from`, with orders sent for the cycle and not settled (`isSettled` false in `then`), exactly as "Filled as assumed" books
a day (`assumedFillsOf`: source `assumed`, the order's kind, price and place, the assumed fee, in the order the assumption numbers them),
and marks each such day `assumed` (a day with nothing assumed filled gets its mark only, as a settle gives it). The write's own day, when the
write settles it, is not among them; when the write is a take-profit fill (which settles nothing), its day's other assumed fills are booked
with the rest. These are the days `assumption(then, cycle)` lists before M; ruling B books all of them or the write is refused.

**What cannot be booked so, and what happens** (decided here: refuse). A day before M that is not an unflagged assumed day with its close
stored blocks the end:

- a flagged day (`bad-log`, `old-cycle`, `no-close`, `misfit`): `why: 'flagged'` (with the flag);
- the day not counted yet (its close is not stored) and the order day itself when its orders are out and its close is not in:
  `why: 'wait-close'`;
- the write's own day, when the write is a take-profit sale that would end the cycle and that day's close is not stored (a take-profit
  sell-out typed, or confirmed from a screenshot, before its day's close): `why: 'sale-before-close'` (decision 17);
- an early take-profit before M: it is always on one of those days, so it is covered by `wait-close`.

The write is then refused with 422 `ib-cycle-end-blocked` listing those days, whatever the flag says, and writes nothing. The owner books a
flagged day by hand ("Edit and book"; that write may itself end the cycle, with the warning), and waits for the close of a `wait-close` day
(the evening job stores it from 17:00 New York). Why refuse and not book them as nothing filled: "nothing filled" is a claim about orders the
app could not judge (a flagged day's orders may have filled; a day without its close may still fill at the close), and the lock would make
that claim permanent; a refusal books no fill and asserts no non-fill the app could not judge, and the owner's own booking of the day is the
judgement. Nothing is left waiting in a locked cycle, because the cycle cannot end until every such day is settled.

**The record.** Every accepted end writes an `ib_settles` record with `ended_cycle` true in the same transaction, and the fills and marks
ruling B books carry its id. When the ending write is a settle, its own record is that record (`how` `assumed` or `manual`); for any other
write (a typed fill, an edit, a delete, a confirm, "Confirm all", a correction, an owner's split) it is a record of the new `how` value
`close`. The record is what locks a cycle whose end morning the order day has not reached yet (decision 14). No such record is ever
undoable (decision 11): a settle that ended its cycle, the days it booked at the close included, cannot be undone, and the warning says so.

**`settleAsAssumed` and its refusals.** "Filled as assumed" through a day before the sell-out books as today and ends nothing (booked
entries alone do not end the cycle). Through the sell-out day or later: decision 15's warning; with the flag it books the unflagged days up
to the end (all the open days before M are among them) and leaves the days from M on as today (`left`, `old-cycle`: they belong to the next
cycle by date). A flagged day before M now refuses the whole press with `ib-cycle-end-blocked`, where today the press booked the others and
left it (a change, call 20). `ib-settle-with-later` and `ib-settle-flagged-first` keep their meaning for a press that does not end the
cycle; for one that does, they cannot arise for the days before M (all of them are booked together, or the press is blocked) and are still
checked for the days the press leaves from M on.

**Texts (web, en / ko).**

- `ib.cycleEnd.title` "This ends cycle {seq}" / "{seq}번째 사이클이 끝납니다"
- `ib.cycleEnd.body` "This ends cycle {seq} and starts the next one on {date}. It cannot be undone, and nothing of cycle {seq} can be changed
  afterwards." / "이 기록으로 {seq}번째 사이클이 끝나고 {date}에 다음 사이클이 시작됩니다. 되돌릴 수 없으며, 이후에는 {seq}번째 사이클의 어떤 것도 바꿀 수 없습니다."
- `ib.cycleEnd.booksHead` "These days of cycle {seq} still run on assumed fills. Their assumed fills will be booked as filled:" /
  "{seq}번째 사이클의 다음 날들은 아직 체결을 가정하고 있습니다. 가정한 체결이 체결된 것으로 기록됩니다:"
- `ib.cycleEnd.bookDay` "{date}: {fills}" / "{date}: {fills}"; `ib.cycleEnd.bookDayNone` "{date}: nothing filled" / "{date}: 체결 없음"
- `ib.cycleEnd.fill` "{kind} {side} {shares} sh @ {price}" / "{kind} {side} {shares}주 @ {price}" (joined by ", ")
- `ib.cycleEnd.accept` "Accept" / "수락" (Cancel is the existing `cancel`)
- `ibErr.ib-cycle-end-blocked` "This would end the cycle, but some of its days cannot be booked as assumed yet. Settle them first:" /
  "이 기록으로 사이클이 끝나지만, 아직 가정대로 기록할 수 없는 날이 있습니다. 먼저 이 날들을 확정하세요:"
- `ib.cycleEnd.why.flagged` "{date}: could not be assumed; book it with \"Edit and book\" on the Pending tab" / "{date}: 체결 여부를 가정할 수 없었습니다. 확인 대기 탭에서 \"수정 후 기록\"으로 기록하세요"
- `ib.cycleEnd.why.waitClose` "{date}: its close is not counted yet; try again once it is (from 17:00 New York)" / "{date}: 종가가 아직 반영되지 않았습니다. 반영된 뒤(뉴욕 시간 17:00부터) 다시 시도하세요"
- `ib.confirmAll.cycleEnds` "Stopped at {date}: booking it ends cycle {seq}." / "{date}에서 멈췄습니다. 이 날을 기록하면 {seq}번째 사이클이 끝납니다."
- `ib.confirmAll.cycleEndBlocked` "{date} was not booked: it would end the cycle, but earlier days must be settled first." / "{date}은(는) 기록되지 않았습니다. 사이클이 끝나지만 그 전에 확정해야 할 날이 있습니다."
- `ib.confirmAll.leftClosedCycle` "Left because they are dated in a cycle that has ended: {n}." / "끝난 사이클의 날짜여서 남긴 체결: {n}건."
- `ib.pendingRows.cycleClosed` "Dated in a cycle that has ended: it can no longer be booked. Reject it, or edit its date if the screenshot
  was misread." / "끝난 사이클의 날짜입니다. 더 이상 기록할 수 없습니다. 반려하거나, 날짜를 잘못 읽었다면 날짜를 고치세요."
- `ibErr.ib-cycle-ends` "This ends the cycle. Accept it to go on." / "이 기록으로 사이클이 끝납니다. 계속하려면 수락하세요."
- `ibErr.ib-cycle-closed` (reworded) "This belongs to a cycle that has ended. An ended cycle cannot be changed." / "이미 끝난 사이클에
  속합니다. 끝난 사이클은 바꿀 수 없습니다."
- `ib.undo.howClose` "the cycle end" / "사이클 종료" (the `how` of a `close` record in `ib.undo.line`)

**Texts (Telegram, `packages/telegram/src/i18n-ib-assumed.ts`, en / ko).**

- `ib-cycle-ends-head` "{name} ({ticker}): this ends cycle {seq} and starts the next one on {date}. It cannot be undone, and nothing of
  cycle {seq} can be changed afterwards." / "{name} ({ticker}): 이 기록으로 {seq}번째 사이클이 끝나고 {date}에 다음 사이클이 시작됩니다. 되돌릴 수
  없으며, 이후에는 {seq}번째 사이클의 어떤 것도 바꿀 수 없습니다."
- `ib-cycle-ends-books` "These days still run on assumed fills. Their assumed fills will be booked as filled:" / "다음 날들은 아직 체결을
  가정하고 있습니다. 가정한 체결이 체결된 것으로 기록됩니다:"
- `ib-cycle-ends-day` "{date}: {fills}"; `ib-cycle-ends-day-none` "{date}: nothing filled" / "{date}: 체결 없음"; `ib-cycle-ends-fill`
  "{kind} {side} {shares} sh @ {price}" / "{kind} {side} {shares}주 @ {price}"
- `ib-cycle-ends-ask` "Confirm to book this and end the cycle." / "기록하고 사이클을 끝내려면 확인을 누르세요."
- `ib-cycle-end-confirm` "Confirm" / "확인"; `ib-cycle-end-cancel` "Cancel" / "취소"; `ib-cycle-end-cancelled` "Nothing was booked." /
  "아무것도 기록하지 않았습니다."
- `ib-cycle-end-blocked` "{name} ({ticker}): this would end cycle {seq}, but some of its days cannot be booked as assumed yet. Settle them
  on the run page first:" / "{name} ({ticker}): 이 기록으로 {seq}번째 사이클이 끝나지만, 아직 가정대로 기록할 수 없는 날이 있습니다. 먼저 런 페이지에서
  이 날들을 확정하세요:"; `ib-cycle-end-why-flagged` "{date}: could not be assumed; book it with \"Edit and book\"" / "{date}: 체결 여부를 가정할 수
  없었습니다. \"수정 후 기록\"으로 기록하세요"; `ib-cycle-end-why-wait-close` "{date}: its close is not counted yet" / "{date}: 종가가 아직 반영되지
  않았습니다"

The split press uses the same head, days and buttons (its own confirm data `ib:sc:`), so no split-specific key is needed; the earlier
`ib-settle-ends-cycle`, `ib-split-ends-cycle` and their `-button` keys of the previous revision are replaced by these.

### 17. A take-profit sell-out before its day's close (the owner's decision)

The owner's decision, 2026-12-04 (the question ruling B raised): a sale with the kind `take-profit` that would end the cycle, typed (`POST`
or `PUT /api/ib/runs/:id/fills`) or confirmed from a screenshot (a confirm or "Confirm all") before its day's close is stored, is refused
until the close is stored. A take-profit fill settles nothing, so the day's other orders still wait for the close, which ruling B cannot
book yet. The refusal is 422 `ib-cycle-end-blocked` (decision 16), whatever `acceptCycleEnd` says, with the write's own day listed as
`why: 'sale-before-close'`; nothing is written. Meanwhile the day's early take-profit already counts in the books when the price candles
show its price reached ("The day itself"), so the run's figures show the sale before it is booked. Once the close is stored (the evening job,
from about 17:00 New York) the same write gets the warning of decision 15 and, accepted, ends the cycle. A sale typed with another kind
settles its day and is not refused for this reason. On a "Confirm all" press the day is refused like any blocked day (its rows listed with
`ib-cycle-end-blocked`) and the press goes on.

Texts (the reason line of the refusal; on the web after `ibErr.ib-cycle-end-blocked`, on Telegram after `ib-cycle-end-blocked`, though no
Telegram press can type a fill):

- `ib.cycleEnd.why.saleBeforeClose` "{date}: this take-profit sale would sell the last shares and end the cycle. It can be booked once
  {date}'s close is stored (after about 17:00 New York). Until then the take-profit already counts as assumed filled, when the price
  candles show its price reached." / "{date}: 이 익절 매도는 남은 주식을 모두 팔아 사이클을 끝냅니다. {date}의 종가가 저장된 뒤(뉴욕 시간 약
  17:00 이후)에 기록할 수 있습니다. 그때까지는 가격 캔들이 익절가 도달을 보여 주면 익절이 이미 체결된 것으로 가정되어 반영됩니다."
- `ib-cycle-end-why-sale-before-close` (Telegram, same text) / (same Korean).

Tests: a typed take-profit sell-out at 11:00 on its day answers 422 with `why: 'sale-before-close'` with and without the flag, writes
nothing, and the books show the early take-profit; after the close is stored the same request answers 409 `ib-cycle-ends` and with the flag
ends the cycle; the same for a confirm of a screenshot row; a sell-out typed with the kind `quarter` the same morning gets the warning.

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
| `domain/ib/settle.ts` | marks and fills | also the record (`{ cycleId, how, endedCycle }`); `acceptCycleEnd` on both settles |
| `domain/ib/settle-undo.ts` (new) | — | `undoIbSettle`, `lastSettleView` |
| `domain/ib/assumed-views.ts` | `warnDays` | also `settledByFills` |
| `domain/ib/view.ts` `IbRunDetail` | — | `settledByFills`, `lastSettle` |
| `domain/ib/repo-types.ts` | `IbSettledHow` with four values; `IbPendingRow` without a kind; `IbCycleRepo.deleteById` | two values; `settleId` on `IbSettledDayRow`; `IbSettleRepo`; `orderKind` on `IbPendingRow` and its update patch; no `deleteById` on cycles |
| `domain/ib/entry.ts` `landing`, `canReopen` | reopens the cycle before the latest while the latest is empty; carries the change rows | `landing` is the lock (`ib-cycle-closed`), `canReopen` deleted (decision 14) |
| `domain/ib/booking.ts` | `reopenEarlier`, `removeLatest` | deleted; `acceptCycleEnd` on add, edit, delete and the confirm paths (decision 15) |
| `domain/ib/corrections.ts` | reopen on a correction and on a take-back | the lock before the split rules; `acceptCycleEnd` on add |
| `domain/ib/owner-split.ts` | date check against the latest start | the lock; `acceptCycleEnd` |
| `domain/ib/cycles.ts` | `cycleEndedBySplit` reopens; `endsOnAssumption` decides waiting | `cycleEndedBySplit` is the lock's test for an answer; `endsOnAssumption` stays for reads; new `endsCycleAfter` (ends, blocked, or no end, with the horizon); new `IbCycleEndsError` and `IbCycleEndBlockedError` (or in `entry.ts`) |
| `domain/ib/settle.ts`, `booking.ts`, `corrections.ts`, `owner-split.ts`, `pending.ts`, `pending-all.ts` | — | ruling B: an accepted end stores the write, `assumedFillsOf` of the days before M, their `assumed` marks and the end's record in one transaction (decision 16) |
| `domain/ib/reverse-change.ts` | `carryReverseChanges` | deleted |
| `domain/ib/pending-list.ts` | — | also `cycleClosed` per row |
| `domain/ib/pending-all.ts` | — | also `skippedClosedCycle`, `cycleEnds`, `acceptCycleEnd` |
| `wire/ib-actions.ts` | `ib:f:`, `ib:s:` | also `ib:fc:`, `ib:sc:`, `ib:x:`, the warning with its days and the blocked reply (decision 15) |

### DB and migration

`0038_ib_settles.sql`, `drizzle-kit generate --name ib_settles` (schema in `db/schema-ib.ts`), with the one hand-prepended `UPDATE` of
decision 10 as its first statement. It holds: `CREATE TABLE ib_settles` (with `ended_cycle` and `how` enum('assumed','manual','close')); rulings A and B need no other schema change; `ib_fills` ADD `settle_id` int; `ib_pending_fills` ADD
`order_kind` varchar(16); `ib_settled_days` ADD `settle_id` int and MODIFY `how` enum('assumed','manual') NOT NULL. The enum change and the
new columns and table fit one migration: MariaDB applies each statement alone, the `UPDATE` runs before the `MODIFY`, and nothing reads the
new columns before the code that writes them. Pinned whole in `migration-sql-ib-settles.test.ts`; regenerating drops the `UPDATE`, which
the pin catches (as for `0020` and `0023`).

| Place | Today | Becomes |
| --- | --- | --- |
| `db/repos-ib.ts` | `ibSettledDayRepo`; `ibCycleRepo.deleteById` | moved out (file under 300); `deleteById` of cycles deleted |
| `db/repos-ib-reverse.ts` | `moveReverseChangesOnDelete` | deleted |
| `db/repos-ib-settle.ts` (new) | — | `ibSettledDayRepo` (`settle` with the record), `ibSettleRepo` (`latestForCycle`, `get`, `undo`) |
| `db/repos-ib-pending.ts` | update of five fields | also `order_kind` |

### HTTP

| Route | Today | Becomes |
| --- | --- | --- |
| `PUT /api/ib/runs/:id/pending/:pid` | kind not read | `orderKind` (decision 1) |
| `POST /api/ib/runs/:id/pending/:pid/confirm` | `seen` optional | required (422 `invalid-body`) |
| `POST /api/ib/runs/:id/pending/confirm-all` | 500 sends nothing | sends for what was booked, then 500; `skippedSettledByHand`; `refused[].by` |
| `POST`, `PUT`, `DELETE /api/ib/runs/:id/fills[/:fillId]` | reopen a cycle | `acceptEarlyLoss`, `acceptCycleEnd`; 409 `ib-early-sale-lost` with `dates`, 409 `ib-cycle-ends`; 422 `ib-cycle-closed` for any write into an ended cycle |
| `POST /api/ib/runs/:id/corrections`, `POST .../splits` | reopen | `acceptCycleEnd`; the lock |
| `DELETE /api/ib/runs/:id/corrections/:id` | reopens the cycle ended on the answer | 422 `ib-cycle-closed` for an answer an ended cycle stands on |
| `POST /api/ib/runs/:id/assumed`, `PUT .../assumed/:date` | — | `acceptCycleEnd`; 409 `ib-cycle-ends` |
| `POST .../pending/:pid/confirm` | — | also `acceptCycleEnd`; 422 `ib-cycle-closed` for a row of an ended cycle |
| `POST .../pending/confirm-all` | — | also reads `{ acceptCycleEnd }`; `cycleEnds` (with `book`), `cycleEndBlocked`, `skippedClosedCycle` |
| `DELETE /api/ib/runs/:id/settles/:settleId` (new) | — | decision 11 |
| `GET /api/ib/runs/:id` | — | `settledByFills`, `lastSettle` |
| `GET /api/ib/runs/:id/pending` | — | `orderKind`, `bookKind`, `settledByHand`, `cycleClosed` per row |

`ibFail`'s 409 list gains `ib-settle-not-latest`, `ib-settle-has-later`, `ib-early-sale-lost` (with `dates` in the body) and
`ib-cycle-ends` (with `endsOn`, `seq` and `book`: the days and fills ruling B books). Every route that can end a cycle also answers 422
`ib-cycle-end-blocked` (with `endsOn`, `seq` and `days: [{ date, why, flag? }]`) for an end that a day it cannot book blocks.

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
| `IbCycleEndDialog.tsx`, `useCycleEndAccept` (new), and the callers listed in decision 15 | — | the warning and the retry with `acceptCycleEnd` |
| `IbPendingRowTable.tsx` | Confirm on every row | no Confirm on a `cycleClosed` row, its line |

### Telegram

| Place | Today | Becomes |
| --- | --- | --- |
| `wire/ib-actions.ts` | `ib:f:` settles, `ib:s:` answers | a press that would end the cycle answers the warning with its days and two buttons, Confirm (`ib:fc:` / `ib:sc:`, carrying the acceptance) and Cancel (`ib:x:`); a blocked end answers the days to settle first |
| `packages/telegram/src/bot.ts` | `buildIbOrdersKeyboard` | also the one-button keyboard of the confirm |
| `i18n-ib-assumed.ts`, `ib-assumed.ts` (or a sibling) | — | the keys of decision 16 and `renderIbCycleEnds` |

The settle record is written by the domain; the reply to a settle is as today.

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
- `ib.undo.confirm` "Undo the settle" / "확정 되돌리기"; `ib.undo.done` "The settle was undone." / "확정을 되돌렸습니다."
- `ib.undo.blocked.later` "It can no longer be undone: a fill or correction was entered after it." / "그 뒤에 체결이나 보정이 입력되어 더 이상 되돌릴 수 없습니다."
- `ib.undo.blocked.ended` "It cannot be undone: it ended the cycle." / "이 확정으로 사이클이 끝나 되돌릴 수 없습니다."
- Rulings A and B (texts in decision 16): web `ib.cycleEnd.title`, `ib.cycleEnd.body`, `ib.cycleEnd.booksHead`, `ib.cycleEnd.bookDay`,
  `ib.cycleEnd.bookDayNone`, `ib.cycleEnd.fill`, `ib.cycleEnd.accept`, `ib.cycleEnd.why.flagged`, `ib.cycleEnd.why.waitClose`, `ib.cycleEnd.why.saleBeforeClose`,
  `ib.confirmAll.cycleEnds`, `ib.confirmAll.cycleEndBlocked`, `ib.confirmAll.leftClosedCycle`, `ib.pendingRows.cycleClosed`,
  `ibErr.ib-cycle-ends`, `ibErr.ib-cycle-end-blocked`, `ibErr.ib-cycle-closed` (reworded), `ib.undo.howClose`; Telegram
  `ib-cycle-ends-head`, `ib-cycle-ends-books`, `ib-cycle-ends-day`, `ib-cycle-ends-day-none`, `ib-cycle-ends-fill`, `ib-cycle-ends-ask`,
  `ib-cycle-end-confirm`, `ib-cycle-end-cancel`, `ib-cycle-end-cancelled`, `ib-cycle-end-blocked`, `ib-cycle-end-why-flagged`,
  `ib-cycle-end-why-wait-close`, `ib-cycle-end-why-sale-before-close` (decision 17)
- `ibErr.ib-settle-not-latest` "A newer settle exists. Reload the page." / "더 최근의 확정이 있습니다. 페이지를 새로 고치세요."
- `ibErr.ib-settle-has-later` "A fill or correction entered after this settle depends on it. Delete it first." / "이 확정 뒤에 입력한 체결이나 보정이 있습니다. 먼저 그것을 삭제하세요."
- `ibErr.ib-undo-ends-cycle` "Undoing this settle would end the cycle: without its fills, the fills booked so far sell every share. Nothing was changed." / "이 확정을 되돌리면 사이클이 끝납니다. 이 확정의 체결이 없으면 지금까지 기록된 체결만으로 모든 주식이 팔립니다. 아무것도 바뀌지 않았습니다."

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
| Smoke | confirms without `seen` (5: `e2e-ib-capture.ts` 2, `e2e-ib-capture-more.ts` 2, `e2e-ib-candles-more.ts` 1; the repeat confirm of `e2e-ib-capture.ts` sends `seen` so that it still answers 409 `ib-not-pending`); exact "Confirm all" bodies (`e2e-ib-capture-more.ts` 2: the new counts `skippedSettledByHand` and `skippedClosedCycle` and `cycleEnds: null`, and the day-6 refusal: sell named `ib-settle-first`, main row `ib-confirm-day-held` by the sell) | 7 assertions in 3 files; the kit's direct `'manual'` marks stay |
| Ruling A, removed subjects (decision 14) | tests of the reopen and the carry-over deleted, each replaced by a lock test (the table in decision 14) | `ib-reverse-carry.test.ts` whole (8 tests); `ib-booking-cycles.test.ts` 7 tests; `ib-pending-confirm-refusals.test.ts` 1; `http-ib-split-cycle-end.test.ts` 3; `ib-reverse-view.test.ts` 1; `ib-reverse-repo-cases.ts` 2 and part of 1; `ib-reverse-repo-cases-price.ts` 1; `db-ib.test.ts` 3 lines; the fake's carry helper (`ib-fakes-reverse-repo.ts`); 22 tests in all, plus the smoke's `carryOver` (6 assertions) |
| Ruling A, writes that end a cycle (decision 15) | the write that ends a cycle gains `acceptCycleEnd: true` (its intent, the cycle end, kept); where the file has no 409 case yet, one assertion that the same write without the flag answers 409 and writes nothing | candidates by grep (files that write through a route or a domain function and reach a cycle 2 or a sell-out): `ib-booking-cycles` 18 write calls, `http-ib-settle-by-hand` 31, `http-ib-fills-assumed-code` 15, `wire-ib-actions-fills-orders` 11 (a sell-out press now answers the question; the test presses Confirm), `http-ib-corrections` 9, `ib-pending-confirm-refusals` 9, `http-ib-fills-assumed-cycle` 7, `http-ib-settle-resend` 6, `ib-booking-cycle-end` 5, `http-ib-split-cycle-end` 5, `http-ib-expected-split` 3, `http-ib-settle` 3, `ib-cycles` 3, `ib-cycles-assumed` 3, `ib-reverse-carry` 3 (deleted), `ib-day-assumed-split` 2, `ib-day-retry` 2, and 1 each in `ib-assumed`, `ib-assumed-early`, `ib-assumed-flags`, `ib-assumed-views`, `ib-cycle-day-detail` (22 files, 141 write calls, of which only the ones that end a cycle change; grep cannot tell them apart, so the exact count comes from the plan's first run); `ib-sim-real.ts` (the parity test's real run settles every evening with the flag, since the simulator ends cycles by itself) |
| Ruling A, smoke | `e2e-ib-end.ts` day 10: the typed sell-out answers 409 `ib-cycle-ends`, then 201 with the flag (`k.book` takes the flag); `e2e-ib-assumed-end.ts` step 9: the button press answers the warning (no fill booked, no cycle), Confirm books and opens cycle 2 (the step's message counts and `bot.sends` indices move by one); step 12: `POST /assumed` answers 409, then 200 with the flag; `e2e-ib-reverse-more.ts`: `carryOver` becomes `lockedCycle` | about 12 assertions in 3 files changed or added, the 6 of `carryOver` replaced; `demo-seed-runs.ts` run C's "look" text names the warning |
| Web, ruling A | the callers of the ending routes gain the dialog; the fixtures gain `cycleClosed: false` and the result fields | `testing/ibPending.ts`, `IbPendingConfirmAll.test.tsx`, and new tests; no existing web test ends a cycle through a mocked route that would now answer 409 (the mocks answer what the test sets) |
| Ruling B (decision 16), unit | an accepted end also books the open days before M, so a test whose ending write had such days (today it waited) now sees them booked, or a 422 `ib-cycle-end-blocked` for a flagged or not-counted day | by reading the decision-15 candidates: `http-ib-settle-cycle-end.test.ts` (5 tests: a press through the sell-out day already books the days before it, so the booked days are the same; the flag is added and the 409 payload asserted once); `wire-ib-actions-fills-orders.test.ts` (the sell-out press: the warning lists the days); the read-side waiting tests do not change (`ib-cycles-assumed` 8 mentions, `ib-cycles-early` 2, `ib-view` 5, `ib-cycles` 3 and the others of the grep of `'unsettled'` and `waiting: true`, 18 files and 37 mentions: they drive `ensureCycle` over direct repository writes or an assumed sell-out no write caused, which still waits); `ib-booking-cycle-end.test.ts`'s "a sell-out on an assumed split" stays (an unanswered split is no end, decision 15 condition 3) and its answer gains the flag; `ib-sim-real.ts` (parity): every earlier day is settled each evening, so the end books nothing more and the parity holds |
| Ruling B, smoke | `e2e-ib-assumed-end.ts` step 9: the Telegram warning lists days 8 and 9 with their assumed fills, Confirm books both (as the press does today) and Cancel is not pressed; step 12: the 409's `book` lists day 12; `e2e-ib-end.ts` day 10: the 409's `book` is empty (every earlier day is settled); the new step's ruling-B part | about 6 assertions added in 2 files, plus the new step's |

The radius is mechanical but no longer small: ruling A touches every write that ends a cycle. Staging for the plan: first the lock and the
removal of the reopen (decision 14, with its replacement tests), then the cycle-end refusal in the domain with the flag threaded through
the tests that end cycles (decision 15), then ruling B's booking of the open days and its blocked refusal (decision 16), then the web and
Telegram questions, then the rest of G5. Rule for the plan: every assertion a
decision changes is listed by the task that changes it, with the old and the new expected value and the intent it keeps; the only tests
deleted are those whose subject ruling A removes, each named with the test of the lock that replaces it (decision 14).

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
  latest, after a typed fill, after a correction, after a confirm; a settle that ended its cycle refused (`ib-cycle-closed`, with the next
  cycle opened and, for a `no-funds` end, with none) and shown with `blockedBy: 'ended-cycle'` while its cycle is the latest; the shared
  repo cases against the fake and MariaDB (`ended_cycle` written); the migration pin; `lastSettle` on the detail; `IbSettleUndo` and the
  busy guard.
- The lock (decision 14): for each path, a write into an ended cycle (a later cycle exists; and the latest ended with no funds) answers
  `ib-cycle-closed` and writes nothing: a typed fill, an edit, a delete, a move into it, a correction, an owner's split, a confirm, the
  take-back of the answer it stands on; a correction dated in it reads `ib-cycle-closed` before any split code; `cycleClosed` on a waiting
  row and "Confirm all" leaving it; a cash correction on a `no-funds` run still answers `ib-cash-after-buy`.
- The warning (decision 15): `endsCycleAfter` (ends; no end because an assumed buy keeps the cycle alive; no end on an unanswered split,
  which waits and is ended by the answer with the warning; no end on an assumed sell-out alone; the horizon: a sell-out typed during its own
  day is caught at the write, the cycle locked by the record until the next order day opens cycle 2); each route of the table answers 409
  with `endsOn`, `seq` and `book` and writes nothing, and with the flag ends the cycle; "Confirm all" stops before the day, names it with
  `book`, and with the flag books it and goes on, stopping again at a second end; the Telegram warning with its days, Confirm and Cancel for
  both presses (Cancel writes nothing); the web dialog listing the days and the retry for each caller.
- Ruling B (decision 16): an accepted typed sell-out with two open assumed days and one day with nothing assumed filled before M books the
  two days' assumed fills (source `assumed`, kind, price, place, fee) and marks all three `assumed`, in one transaction with the fill and a
  `close` record, and the 409 payload listed exactly those fills; the same through "Filled as assumed", "Edit and book", a confirm,
  "Confirm all", a correction and the Telegram Confirm; a flagged day before M answers 422 `ib-cycle-end-blocked` with `why: 'flagged'` and
  writes nothing, with or without the flag, and once it is booked by hand the end goes through; the day not counted yet and the order day
  with its orders out answer `wait-close` (a take-profit-kind sell-out typed during its day, `sale-before-close`: decision 17), and the end goes through once the close is
  stored; a store that fails in the transaction leaves nothing (fake and MariaDB); the next cycle's pool equals the books with the days
  booked; the 07:00 "cycle looks finished" message's button leads to the warning; a `close` record is never undoable.
- "Confirm all" and a manual day: rows left with the count and the line; an `assumed` day booked as today.
- Smoke: a new step `scripts/e2e-ib-fills.ts` (called last by `e2e-ib-stories.ts`, on a ticker of its own, e.g. IBFV, on the trading days
  after the price step's, on the IB kit) that undoes a "Filled as assumed" (fills and marks gone, `pendingCount` back, a second undo 404),
  is refused 409 `ib-settle-has-later` after a typed fill, settles a day with "Edit and book" and sees "Confirm all" leave its screenshot row
  (`skippedSettledByHand` 1) and a confirm by hand book it, saves an order kind on a "not expected" row and confirms it (the day's other
  assumed fills still counted), and sees a confirm without `seen` answer 422 `invalid-body`; then ruling B: a typed sell-out of every
  share dated after two open assumed days answers 409 with those days and their fills in `book`, the same request with `acceptCycleEnd`
  books the sell-out and both days (their fills `assumed`, the days marked) and the next order day's job opens cycle 2 on those books, and
  a sell-out with an earlier flagged day answers 422 `ib-cycle-end-blocked` until that day is booked with "Edit and book". The counts
  before and after go to the followups file.

## Calls made in this design (the owner checks these while reading)

1. **The saved kind wins** over the matched order's kind, may be set on any row, and labels and marks ignore it; "Confirm all" leaves a
   row whose saved kind differs from its matched order's.
2. **The #200.25 warning is web only**, from the plan's assumed days, and covers the assumed days only (not the order day).
3. **Bad vision figures are dropped in the shared `validateFill`**, so mean reversion and VR drop them too (decided by the controller: a
   price of 0 or an oversized figure is never a real fill in any of the three strategies, and dropping it only removes a 500; no MR or VR
   test changes, decision 4); nothing counts the dropped rows (as for any unreadable row today).
4. **Whole-or-nothing stays** for "Confirm all"; the failing fill is found by parse failures first, then the shortest refused prefix in
   storing order; the other rows carry `ib-confirm-day-held` and `by`.
5. **#200.9 is a refusal with an override** (`acceptEarlyLoss`), for the three typed-fill routes only; confirms, settles and corrections
   are left to the followups.
6. **The remap of #166.2** keeps the days the write un-settles settled when it judges the reader's slice; `checkSettleFirst` is unchanged.
7. **"Depends on" a settle** is: a newer settle record of the latest cycle, or a fill or correction with a higher id than the settle's
   high ids; edits and deletes of the settle's own fills do not block (the Undo removes them as they stand); a resend is no dependency. A
   settle that ended its cycle is never undoable (ruling A, `ended_cycle` on the record), so the Undo never removes or reopens a cycle and
   never meets orders sent under a next cycle; `lastSettle` reads the latest cycle's settles only, and its reasons are `ended-cycle` and
   `later-entry` (a newer settle cannot be the newest one's reason).
8. **The Undo sends changed orders** with the full `sendChangedOrders` (as after a settle).
9. **`capture` goes with `fill`** from `ib_settled_days.how` (decided by the controller: the owner has only test runs and nothing has
   written either since #162); both map to `manual`; a deploy note.
10. **A missing `seen` is 422 `invalid-body`**, and `seen` is required in the domain function's type too.
11. **"Confirm all" counts a row once, by the strongest reason**: dated in an ended cycle, then settled by hand, then possible duplicate, then undated, then the label.
12. **The Undo is on the Pending tab** only (not the Cycles tab), shown with its reason whenever the latest cycle has a settle record.
13. **A write learns that it ends a cycle by being refused** (409 `ib-cycle-ends`, approach 7C) and is repeated with `acceptCycleEnd:
    true`; no dry-run route and no flag on the read views.
14. **"Ended" includes a latest cycle that ended with no funds for the next**: it is locked like a cycle with a successor (the owner closes
    such a run, by the T-rework design).
15. **The lock's code is the existing `ib-cycle-closed`** (422), reworded; it is checked right after the body and its date, before a
    correction's split rules. A `cash` correction keeps its own `ib-cash-after-buy` first; a "no split" marker that answers no split is not
    locked (not a books event).
16. **Every write that can end a cycle asks**, corrections and owner splits included, beyond the five the owner named; on Telegram
    "Split as assumed" asks too, like "Filled as assumed".
17. **"Confirm all" stops before the day that would end the cycle** (not a refusal of its rows) and names it; the flag accepts one end.
18. **`cycleEndedBySplit` stays**, as the lock's test for a split answer; every other piece of the reopen goes (decision 14's table).
19. **A waiting row of an ended cycle keeps Edit** (to put a misread date right) besides Reject; only Confirm is gone.
20. **Ruling B refuses what it cannot book** (422 `ib-cycle-end-blocked`, whatever the flag): a flagged day, the day not counted yet and
    the order day with its orders out and its close not in (an early take-profit is always on one of those two). Booking them as nothing
    filled was rejected: it asserts a non-fill the app could not judge, and the lock would make it permanent. As a consequence a "Filled as
    assumed" press that would end the cycle books nothing while a flagged day before the end waits, where today it booked the others and
    left the flagged one; and a take-profit-kind sell-out typed during its own day is refused until the day's close is stored.
21. **When a write ends a cycle**: the booked-only replay and the replay with every counted assumed fill end on the same morning, and no
    unanswered split carries the end; the horizon reaches the trading day after the write's newest date, so a same-day sell-out is warned at
    the write and the cycle is locked by its record until the next order day. An end resting on an unanswered split is no end (the write is
    taken and the cycle waits, as today); the answer that ends it gets the warning.
22. **Every accepted end writes an `ib_settles` record** (`how` `close` for a write that is no settle), which carries ruling B's fills and
    marks and locks the cycle before its next cycle opens; none is undoable.
23. **The warning lists each day with its fills** (kind, side, shares, price; "nothing filled" for a day with none), on the web and on
    Telegram; the 409 carries them as `book`.
24. **Telegram Cancel is one button `ib:x:<runId>`** for both presses, answering "Nothing was booked."
25. **`endsOnAssumption` stays** as the read side: an assumed sell-out no write caused still waits (`unsettled`, the 07:00 message, the
    after-candles notice); only the press that settles it changes, leading to the warning.

26. **A take-profit sell-out before its day's close is refused** (decision 17, the owner's decision), with its own reason
    `sale-before-close` and text.

## Questions only the owner can answer

None left. The controller settled calls 3 and 9; ruling A raises none (its consequence, that a fill forgotten before a cycle ended can
never be booked into it, is what "nothing of it can change" says, and is a non-goal); the one question ruling B raised was answered by the
owner and is recorded as decision 17.

## Left to the builder

- Names marked as examples (`keepSettled`, `checkIbFillsLocked`, `seenOf`, the smoke ticker), within the meaning given.
- The layout of the "books as" line, the undo line and the early-loss step.
- How `IbFillDialog.tsx` and `IbPendingRows.tsx` are split to stay under 300 lines.
- Whether `IbEarlyLostError`, `IbCycleEndsError` and `IbCycleEndBlockedError` subclass `DomainError` or `ibFail` reads their fields from a
  plain `DomainError`.
- How the repositories write ruling B's set (the end's record, the assumed fills and the marks) in the transaction of each ending write:
  an optional closing argument on each store method (`ibFillRepo.insert`, `update`, `deleteById`, `ibCorrectionRepo.insert`,
  `ibPendingRepo.confirm`, `confirmMany`, the settle) or one helper that runs the write's own statements inside the closing transaction;
  the fakes do the same and a shared case runs against both.
- Names marked as examples in decisions 14 and 15 (`endsCycleAfter`, `useCycleEndAccept`, `IbCycleEndDialog`, `lockedCycle`,
  `ib-cycle-lock.test.ts`), within the meaning given; where `IbCycleEndsError` lives.

## Also part of the work

- AGENTS.md: the overview sentence on IB assumed fills (Undo of the last settle) and on screenshot intake (a waiting fill's order kind,
  `seen` required, "Confirm all" and days settled by hand); the Conventions bullets "Two ways settle an assumed day" (the record and the
  Undo), "The booked entries of an IB run always pass the books check" (the remap), "The routes under `/api/ib/runs/:id/pending`" (`seen`
  required, `orderKind`), "A confirm", "\"Confirm all\"" (the named failing row, `skippedSettledByHand`, the send after an error), "IB
  screenshot intake" (the vision bounds), the fill-dialog warnings in the web bullets; the migrations list (`0038`); the repo map (new files:
  `domain/ib/settle-undo.ts`, `db/repos-ib-settle.ts`, `components/ib/IbSettleUndo.tsx`, `api.ib.settle.types.ts`, `scripts/e2e-ib-fills.ts`,
  the new tests); the smoke line of the new step and the changed lines of `e2e-ib-capture*.ts`. For ruling A: the overview sentence
  (ended cycles are locked; every write that ends a cycle asks first, on Telegram by a second press); the Conventions bullets that state
  the reopen ("No IB cycle opens on an assumption ... Taking back the answer a cycle ended on reopens that cycle ...", the reverse-threshold
  bullet's "A reopened cycle keeps the threshold changes ..." and its known limit of a moved value, "The booked entries of an IB run" and
  `landing`), the Telegram buttons bullet (`ib:fc:`, `ib:sc:`), the smoke lines of `e2e-ib-end.ts`, `e2e-ib-assumed-end.ts` and
  `e2e-ib-reverse*.ts` (`carryOver` becomes `lockedCycle`), and the repo map (`ib-reverse-carry.test.ts` gone, `ib-cycle-lock.test.ts`,
  `IbCycleEndDialog.tsx` added). For ruling B: the bullets "No IB cycle opens on an assumption" (an accepted end books the open days before
  the end morning, or is refused while one cannot be booked; an assumed sell-out no write caused still waits) and "Two ways settle an
  assumed day" (a settle that ends the cycle books every open day before the end; the `close` record of any other ending write), the
  Telegram buttons bullet (`ib:x:`), and the smoke lines of the new step.
- A followups file `docs/superpowers/followups/2026-12-04-ib-fills-vs-assumed-followups.md`: deploy notes (migration `0038` and its
  `UPDATE`, which maps any `fill` or `capture` mark to `manual`, none expected: the owner has only test runs; earlier settles cannot be
  undone; an old browser tab confirms without `seen`, and ends a cycle without the warning only to get the 409, until reloaded; cycles that
  ended before the deploy are locked from the deploy on), where the build departs from this design, known limits (the #200.25 warning on
  assumed days only; the early-loss check on the fill routes only; dropped vision rows are not counted; a fill forgotten before a cycle
  ended cannot be booked into it; a cycle end is refused while a day before it is flagged or waits for its close, so a "Filled as assumed"
  press books nothing then; an end that rests on an unanswered split is no end until the split is answered), what is left open, and the
  smoke's counts.
- Closing: #175, #166, #176 and #163 close with the branch; #138 closes too (fixed by #151 and #193, the rest moved to #154). #174 stays
  open with 174.1 to 174.5 (G12); #200 stays open without items 9 and 25; #181 stays open with 181.2, 181.3 and 181.4.
