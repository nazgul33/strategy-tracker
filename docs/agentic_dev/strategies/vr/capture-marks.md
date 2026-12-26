# VR: What a mark cites, and what an intake names
Scope: the kinds of possible-duplicate mark and what each cites, where they are stored, how the list and an edit work them out, and how an intake names the fills it dropped (the outcome, the Telegram reply, the upload lines).
Read with: [capture.md](capture.md) (the matcher and the identity pass that choose each mark), [capture-rows.md](capture-rows.md) (the list and the edit), [web-pending.md](web-pending.md) (the badges), [telegram.md](telegram.md).
Main code: `apps/server/src/domain/vr/pending-rejected.ts`, `apps/server/src/domain/vr/capture-match.ts`, `apps/server/src/domain/vr/capture-identity.ts`, `apps/server/src/domain/vr/capture.ts`, `apps/server/src/domain/vr/pending-dups.ts`, `apps/server/src/domain/vr/pending-remark.ts`

## What a mark cites
A mark is a `VrMark`: its `price` (the `dup_price` of old), its `kind` and what it cites: the cited entry's day (`on`), shares and known order price (null when unknown). The matcher picks the kind where it picks the entry (`matchVrFillsUsing`; `markOf` turns an entry into a mark):
- `booked`, `waiting`, `rejected`: the kind of the entry a mark A, B, C, C-prime, D or E found ([the marks](capture.md#matching-against-what-the-run-already-has)); mark E cites a typed booked fill. A row that updates an entry ([identity at intake](capture.md#identity-at-intake)) and a kept row marked by the near identity (`nearEntry`) cite that entry's kind too.
- `near-day`: the near day mark; it cites the entry of the other day, so `on` is not the row's own day.
- `impossible`: a buy above its own order price or a sell below it; it cites the row itself (its price, day, shares and order price).
- `twin`: a fill of the same side, day and known order price as the leading fill of the screenshot; it cites the leader.
A row the matcher would drop, shown later by `vrShownMarks`, cites the booked fill it would be dropped against (kind `booked`, that fill's price). A copy dropped as a repeated row of its screenshot makes no mark.
- Code: `apps/server/src/domain/vr/capture-match.ts` (`VrMark`, `VrMarkKind`, `markOf`, `matchVrFillsUsing`), `apps/server/src/domain/vr/capture-identity.ts` (`matchVrCapture`, `nearEntry`)
- Tests: `apps/server/test/vr-mark-kinds.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-13-vr-leftovers.md` (ruling 9, R1)

## Where a mark is stored and listed
Migration 0051 adds `dup_kind`, `dup_on`, `dup_shares` and `dup_order_price` (all nullable) to `vr_pending_fills`, next to `dup_price`; `markColumns` writes the five, an intake row stores them and an update replaces all five or none. A row stored before has a `dup_price` and a null kind: it lists with a null kind, day, shares and order price, and the web shows the old text. A row's view carries `dupOf` (`price`, `kind`, `on`, `shares`, `orderPrice`, null for no mark): the stored mark, else the one `vrShownMarks` works out at the read ([the view](capture-rows.md#waiting-rows)), which has the same shape.
- Code: `apps/server/src/db/schema-vr.ts` (`vrPendingFills`), `apps/server/src/domain/vr/pending-dups.ts` (`vrShownMarks`, `storedMark`, `markColumns`, `VrShownMark`), `apps/server/src/domain/vr/pending-support.ts` (`pendingViews`, `VrPendingView`), `apps/server/src/domain/vr/repo-types.ts` (`VrPendingRow`, `VrPendingPatch`)
- Tests: `apps/server/test/vr-mark-kinds.test.ts`, `apps/server/test/vr-pending-dups.test.ts`, `apps/server/test/db-vr-pending.test.ts`, `apps/server/test/migration-sql-vr-mark-kinds.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-13-vr-leftovers.md` (ruling 9)

## An edit works the mark out again
`editVrPending` runs the intake matcher (`remarkVrRows`) for the capture's waiting rows, in id order, with the edited row at its new values, and stores the result under the run lock: first the edited row's five mark columns, then those of the capture's other waiting rows on the day and side the edited row has now or had, where they differ (a row of another screenshot, day or side is never rewritten). So an edit that fixes the misread clears the mark, and a twin pair is re-marked as at intake: the first row in canonical order leads and carries no twin mark, the others cite it, so editing the twin so that it sorts first moves the twin mark to the old leader. Rows that are exact copies (same identity, executed shares and price) keep the first (a fee read, then the lowest fee, then the lowest id) and mark the others `twin`, citing their own equal values. The entries are the booked fills its own capture's confirmed rows did not make and the waiting and rejected rows of other screenshots; a row the matcher would drop cites the entry it equals. The press books every row the owner ticks, a copy included; the owner ticks one and rejects the copy.
A waiting row with no screenshot (a broker row, `captureId` null) is in none of these rules: its remark holds only itself, with no mark, no other row is marked from it, and no screenshot row is matched against it; `remarkAfterStamp` skips such a row.
- Code: `apps/server/src/domain/vr/pending-remark.ts` (`remarkVrRows`, `storeSiblingMarks`), `apps/server/src/domain/vr/pending.ts` (`editVrPending`)
- Tests: `apps/server/test/vr-mark-kinds.test.ts`, `apps/server/test/vr-mark-edit-twins.test.ts`, `apps/server/test/vr-pending-edit.test.ts`, `apps/server/test/vr-remark-broker-rows.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-13-vr-leftovers.md` (ruling 9)

## One copy rule and one stored identity
A stored waiting or rejected row is turned back into a read fill in one place (`storedFill`), for the view's marks and for an edit's or a restore's: `fillIdentity(storedFill(r))` is `entryIdentity` of the row. A stored null (or 0) order price on a row with an order type, ordered shares and order time is a market order (`none`), so a second market order of another time is unmarked at intake, on an edit and in the view (`vrShownMarks` builds its booked entries with `vrEntryOf`, the full order identity, and runs `matchVrCapture`, as intake does); a row whose date was not read has no date, so no identity. The copy rule is one function (`copyIndexes`): of the rows of one screenshot with one identity, executed shares and price, one is kept (a fee read, then the lowest fee, then the first in id order) and the others are copies; a row with no full identity is never a copy. Intake (`copiesOf`) uses it: the copies are dropped and counted. The edit works the same copies out (`remarkVrRows`) and marks them `twin`. Once stored, a row with no order price reads as `none` (in the view, an edit, a restore and a later intake), even one whose order price its own intake did not read.
- Code: `apps/server/src/domain/vr/capture-identity.ts` (`storedFill`, `copyIndexes`, `copiesOf`), `apps/server/src/domain/vr/pending-remark.ts` (`remarkVrRows`), `apps/server/src/domain/vr/pending-dups.ts` (`vrShownMarks`)
- Tests: `apps/server/test/vr-stored-identity.test.ts`, `apps/server/test/vr-mark-edit-twins.test.ts`, `apps/server/test/vr-pending-dups.test.ts`, `apps/server/test/vr-partial-press.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-13-vr-leftovers.md` (rulings 2, 4 and 9)

## A restore works the marks out again
`restoreVrPending` runs the same re-derive as an edit (`remarkVrRows`, the row as waiting) inside the restore lock, before the guarded restore, and after it stores the row's five mark columns and those of its capture's waiting rows it pairs with (`storeSiblingMarks`). So a mark that cited an entry since deleted, booked or rejected is gone or updated. Rows of other screenshots whose stored mark cites the restored row keep their stored kind (`rejected`) until they are edited.
- Code: `apps/server/src/domain/vr/pending-rejected.ts` (`restoreVrPending`), `apps/server/src/domain/vr/pending-remark.ts` (`remarkVrRows`, `storeSiblingMarks`)
- Tests: `apps/server/test/vr-stored-identity.test.ts`, `apps/server/test/vr-pending.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-13-vr-leftovers.md` (ruling 9)

## What the intake names
Each drop is tagged `identity` (the exact identity pass) or `match` (the heuristic passes). The outcome of `ingestVrCapture` keeps its counts (`dropped` counts the identity drops, the heuristic drops and the copies) and gains `droppedFills` only when there are heuristic drops: each has `side`, `shares`, `price` and `orderPrice` (USD strings; null for no order price), `date` and `kind` (`booked`, `waiting` or `rejected`: the entry it matched). Identity drops and copies stay a count. The Telegram reply (`vr-capture-dropped-fill`) and the web upload lines (`upload.vrDroppedFill`) list up to 5 of them under the dropped line (`VR_DROPPED_LISTED`), then "and {n} more" (`vr-capture-dropped-more`, `upload.vrDroppedMore`); the dropped line itself says the fills were already booked, waiting or rejected, or repeated in the screenshot.
- Code: `apps/server/src/domain/vr/capture.ts` (`ingestVrCapture`, `VrCaptureOutcome`, `VrDroppedFill`), `apps/server/src/domain/vr/capture-identity.ts` (`matchVrCapture`), `apps/server/src/wire/vr-capture-message.ts` (`vrCaptureMessage`, `VR_DROPPED_LISTED`), `apps/web/src/uploadlines.ts` (`captureEventLines`), `apps/web/src/api.captures.types.ts` (`VrDroppedFillDto`)
- Tests: `apps/server/test/vr-mark-kinds.test.ts`, `apps/server/test/wire-vr-capture-message.test.ts`, `apps/web/src/uploadlines.vr.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-13-vr-leftovers.md` (ruling 8)

## Known limits
- A dropped fill is named only in the reply to its screenshot; storing dropped fills to bring one back waits for its own spec (#186).
- A row with several candidate entries cites the first the matcher finds, not the closest.
- A stored mark is a snapshot of intake or of the last edit: only an intake, an edit, a restore and a press refresh one, and the press only when it stamps the typed fill the mark cites ([the stamp](confirm-checked.md#a-same-line-is-cleared-and-its-typed-fill-takes-the-rows-order-identity)). A mark whose fill the owner edits or deletes by hand stays as stored until the row is edited.
