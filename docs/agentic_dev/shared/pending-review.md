# Shared: The pending review view and the press
Scope: the one view of waiting screenshot rows against booked fills that MR, VR and IB share (groups, lines, pairing, kinds, greyed and hand-only boxes, the version) and the press ("Confirm checked") that writes a body of ticks day by day: the body, the stale check, the answer and the naming of a refused line.
Read with: [pending-review-web.md](pending-review-web.md) (the web side), [pending-web.md](pending-web.md), [vision-review.md](vision-review.md), [runs-and-locks.md](runs-and-locks.md), [IB cycle-end accepts](../strategies/ib/writes-ends.md).
Main code: `packages/core/src/pending-pairing.ts`, `apps/server/src/domain/pending-view.ts`, `apps/server/src/domain/pending-press.ts`

The spec (D numbers below) is `docs/superpowers/specs/2026-12-14-confirm-checked-design.md`. The server builds each group, so the page never decides what pairs with what; a strategy's view builder feeds `linesOf` with its items and sets the rest of its fields itself.

## A group is one run, one trade day, one side
MR and VR: one (run, day, side) with at least one waiting screenshot row (an MR open correction counts as one on its fill's day and side). IB: one (run, day) with a waiting row or an assumed day of the latest cycle; its buy lines come first, then its sell lines, and `side` is null. Groups come by run id, then days oldest first, buys before sells (MR's answer groups by run first). The right side holds every booked fill of the run dated the group's day with the group's side (both sides for IB), whatever its source. `groupKey` is `<day>:<side>`, or `<day>` for IB.
- Code: `apps/server/src/domain/pending-view.ts` (`ViewGroup`, `ViewAnswer`, `MrViewAnswer`, `groupKey`)
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D1, D2, D3)

## A line pairs a left side with a right side
A `ViewLine` is `{ kind, left, right, note }`; `left` is null for `booked-only`, `right` null for `new`. A `ViewSide` carries its key (`L<rowId>` a waiting row, `C<correctionId>` an MR correction, `A<bookIndex>` an IB assumed order, `R<fillId>` a booked fill), its figures (order price and type, shares, ordered shares, fill price, fee in cents with null for "auto"), the screenshot ordinal or the "assumed" badge on the left, the source or the MR bucket on the right, the capture and image flags, `edited`, its `tags`, `handOnly`, `disabled` and, on the right only, `notAlone`. `ViewTag` is the small notes no button reads: IB's label and "books as", `grown`, MR's `matches-order`, `merge-hint` and `needs-bucket`, a possible-duplicate `mark`, `edited`, `undated` (`{ day, shot, placed }`: `placed` tells a row put on its screenshot's one dated day from one that stayed on its stored day) and IB's `assumed` outcome. `shotOrdinals` numbers a group's screenshots 1, 2, ... by capture id ascending. `ViewSide.price` is null for an assumed order nothing prices.
- Code: `apps/server/src/domain/pending-view.ts` (`ViewLine`, `ViewSide`, `ViewTag`, `ViewItem`, `shotOrdinals`)
- Tests: `apps/server/test/pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D4)

## Pairing is one pure function
`pairGroup(side, left, right)` pairs items `{ key, price, shares, fee, orderKey, link }` of one side with no I/O: both columns sorted (buys high to low, sells low to high); links first (a left item with a `link` pairs with that right item when it is free and the line crosses nothing: kind `same` when the two are identical by the next step's test, else `update`; a linked item never pairs with any other, so with its link taken, missing or crossing it stays `new`, and a crossing link makes it `crossed`); then identical rows (same shares, price and, when the row has a fee, the same fee; passes: equal order keys, both keys null, either key null; kind `same`); then the same order (equal non-null order keys; kind `update`); then the nearest fill price (kind `differs`); the rest `new` or `booked-only`. A pair that would cross a drawn pair is skipped (links are drawn first, so the crossings of every other row are judged against them); prices compare strictly, so equal prices never cross. A skipped nearest pair is a `why` note; a skipped same-order or linked pair makes its left key `crossed`. The strategies build the items: VR's order key is its order identity and its link the ruling-14 update link, MR's the pending and fill entry keys (a correction links its fill, so it pairs with that fill even when another fill equals its proposal), IB's the known order price above 0.
- Code: `packages/core/src/pending-pairing.ts` (`pairGroup`, `PairItem`, `PairNote`, `PairWhy`, `LineKind`)
- Tests: `packages/core/test/pending-pairing.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D9, D10, D11)

## linesOf pairs a view's items and sets the shared flags
`linesOf(side, left, right, finish)` copies the items' sides, runs `pairGroup` over those with a fill price and then, in this order: both sides of a `same` line get `disabled: 'same'` (unless they already have a reason); a left side with a `mark` tag on a `new` or `differs` line gets `handOnly: 'marked'` (unless it has one; an `update` line explains the mark it carries); a left key `pairGroup` named `crossed` gets `handOnly: 'crossed'`; then `finish(line)` runs for the strategy's own rules (MR's `not-last`). An item with no fill price is never paired: it is a `new` line (a `booked-only` line on the right) after the side's priced lines. `undatedDayOf` answers the one day the dated rows of a screenshot carry (null for two days or none): the group an undated row is shown in.
- Code: `apps/server/src/domain/pending-view.ts` (`linesOf`, `undatedDayOf`)
- Tests: `apps/server/test/pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D5, D6, D11, D13)

## Greyed and hand-only boxes
`disabled` (the box cannot be ticked, with its reason): `same` (already booked; Confirm clears the row), `after-today`, `cycle-closed` (an IB row or fill of an ended cycle), `missing` and `ticker-mismatch` (MR), `correction-stale`, `correction-unpaired` (an MR correction whose fill another correction took: dismiss it; not one whose link crossed another, which is hand only `crossed` with its fill free), `run-closed` (a closed MR or VR run), `not-last` (an MR fill that is not the newest of its bucket, on a `booked-only` line), `no-fill-price` (an IB assumed order nothing prices). On an MR `update`, `differs` or correction line the same fill gets `notAlone: 'not-last'` instead: its box ticks only together with the left box, because an in-place edit does not refuse `not-last`. `handOnly` (no button ticks the box): `marked`, `undated`, `not-judged` (an IB assumed order not judged filled, and every order of an assumed day the close does not judge whole), `crossed` and `assumed-day-fill` (a booked fill on an IB assumed day's group: no button deletes it). A greyed or hand-only box belongs to no button category and no count.
- Code: `apps/server/src/domain/pending-view.ts` (`Disabled`, `HandOnly`)
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D5, D13)

## The version proves the group as shown
`groupVersion(group, strategy)` is the first 16 hex characters of the SHA-256 of the group's `canonicalJson` (object keys sorted, bigints as decimal strings, undefined dropped), over everything but `version` and every side's `hasImage`, `imageKept` and `captureId` (keeping a screenshot on one day must not make another day, which the same screenshot also holds, stale): every line's kind, keys, figures, marks, `edited`, `handOnly`, `disabled`, IB labels and an assumed day's flag, close and outcomes. An MR group leaves out every side's `pick` and the tags `needs-bucket`, `matches-order` and `merge-hint`: bucket choices follow the run's state, which an earlier day of the same press changes, and the write checks them by `bucket-changed` and `choose-bucket`.
- Code: `apps/server/src/domain/pending-view.ts` (`groupVersion`, `canonicalJson`)
- Tests: `apps/server/test/pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D12)

## The press body is read before any day runs
The body is `{ groups: [{ day, side, version, take, delete, settle, keep }], accept }`. `readPressBody(raw, strategy)` refuses with `invalid-body` a body that is not an object or whose `groups` is not an array, more than 200 groups (`PRESS_MAX_GROUPS`) or more than 1000 keys (`PRESS_MAX_KEYS`, counted over `take`, `delete`, `keep` and `settle.filled`), a group twice, a day that is not an ISO date, a version that is not 16 lowercase hex characters, a `side` other than `buy` or `sell` (MR, VR) or present and not null (IB), a `take` key not `L<id>` (or `C<id>`, MR only), a `delete` key not `R<id>`, a `keep` key not `L<id>`, a key given twice anywhere in the body (over all groups, within each of `take`, `delete` and `keep`; a row may be taken and kept), `bucketIdx` or `bucketIntent` outside MR, `settle` outside IB or with `filled` not distinct whole numbers of 0 or more, and `accept` outside IB or with a day that is not an ISO date; the rest of `accept` reads as `readAccept` reads a body (a token is 12 lowercase hex characters, a bare `true` accepts nothing). A list that is absent reads as empty.
- Code: `apps/server/src/domain/pending-press.ts` (`readPressBody`, `PressBody`, `PressGroup`, `PressAccept`, `TakeTick`, `PRESS_MAX_GROUPS`, `PRESS_MAX_KEYS`), `apps/server/src/domain/ib/write-errors.ts` (`readAccept`)
- Tests: `apps/server/test/pending-press.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D19, D20)

## A day is stale when the page is not what the server rebuilds
Each day is one hold of the run lock: the run and the day's groups are read again exactly as the view builds them, and `checkTicks(rebuilt, sent)` throws `DayStale` when a sent group is not among the rebuilt ones, its version differs, a ticked key (`take`, `delete`, `keep`, or an assumed order of `settle.filled` as `A<i>`) is not shown in that group, is greyed (`disabled`) or belongs to another group, a `keep` key is not also in `take` (a screenshot is kept only for a taken row), a `settle` is sent for a group with no assumed head (`assumed` null; `filled: []`, "Nothing filled", included), or a right key with `notAlone` has its line's left key not in `take`. A stale day writes nothing.
- Code: `apps/server/src/domain/pending-press.ts` (`checkTicks`, `DayStale`)
- Tests: `apps/server/test/pending-press.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D22)

## pressDays runs the days oldest first
`pressDays(body, runDay, { stopAfterFailure })` groups the body by day, runs days ascending with one `runDay` call per day and that day's groups (buys before sells), and answers `{ days, ask }`. A day is `done` with the counts `runDay` returns (`booked`, `deleted`, `cleared`, `applied`, `settled`), `stale` (`DayStale`: every ticked key carries `pending-view-changed`), `refused` (`DayRefused`: its named keys) or `not-run`. `DayAsks` sets `result.ask`, makes the asking day `not-run` and ends the press (the later days are listed `not-run`). A refused day also carries `error`, the day's own code (a `DayRefused` names it, or the first named key's code stands for it), which survives a day with no ticked key. A `DomainError` that is none of these refuses the day: the first ticked key carries its code and the others `pending-day-held` with `by` set to it. An error that is not a `DomainError` raises `PressAborted` with the days written before it. With `stopAfterFailure` (IB) every day after a stale, refused or asking day is `not-run` with zero counts; MR and VR go on.
- Code: `apps/server/src/domain/pending-press.ts` (`pressDays`, `DayRefused`, `DayAsks`, `PressAborted`, `PressResult`, `DayResult`, `DayCounts`, `RefusedKey`, `IbAsk`)
- Tests: `apps/server/test/pending-press.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D21, D22, D26)

## A refused line is named by its own parse, then by prefix
`namedByPrefix(ops, keyOf, parse, check, dayCode)` names the line a refused day failed on: each op's own `parse` first (a `DomainError` names its op with its kind); else the ops are checked as growing prefixes in the order the day writes them and the last op of the shortest refused prefix is named; with none, every op's key carries `dayCode`. `heldBy(named, ticked)` then gives every other ticked key `pending-day-held` with `by` the first named key in `ticked` order. A non-`DomainError` is not swallowed.
- Code: `apps/server/src/domain/pending-press.ts` (`namedByPrefix`, `heldBy`)
- Tests: `apps/server/test/pending-press.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D25)

## Known limits
- Three limits of the first version (a later-day MR bucket made by an earlier buy of the same press, `rebookLater` on a day that also books or deletes, a replace in place keeping the fill's bucket) and the plan's undated-MR-row rule: [the followups file](../../superpowers/followups/2026-12-14-confirm-checked-followups.md).
