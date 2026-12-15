# Confirm checked: followups

Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md`. Plan: `docs/superpowers/plans/2026-12-14-confirm-checked.md`. Branch `feat/confirm-checked`.

## Known limits
- An MR sell on a later day whose bucket only a buy earlier in the same press creates cannot be offered that bucket: the picker is built from the run's state at the read, so it takes two presses (the buy's day first). (spec call 8)
- `rebookLater` is not offered on a day that also books or deletes other fills; the owner splits that day's work. (spec call 2)
- A replace in place keeps the fill's bucket; a row that belongs in another bucket is booked left-only and the old fill deleted in a second press, or the fill moved with "Move fills".
- Plan call P1: an MR waiting row stores no `date_read` (no schema change), so an MR row is undated when its read has no date (`capture_reads.filled_on` null) and its stored `filledOn` is still the New York date of its `createdAt`; an edit to another date makes it dated. MR's `missing` covers ticker, side, shares and price only.
- Web: when the second press after an IB ask fails as a request (a 4xx or a failure in doubt), the result shows the failure's words in place of that run's days, so the days the first press wrote are no longer listed; the view itself is read again and is right. (task C5)
- Web: the result of a press stays above the toolbar until the next press; it has no dismiss. (task C5)
- Web: `PendingReview` takes the view's `today` but no shared rule reads it yet. (task C5)
- VR web (V3 review m3): a failed first read of the VR Pending tab's view hides the Rejected and Set aside lists. (task V4)
- VR web (V3 review m4): on the VR Pending page one run's failed view fails the whole page. (task V4)
- VR web (V3 review m5): the mark text in the view loses its "(order price ...)" part, because the view's `mark` tag carries no order price. (task V4)
- VR marks (task V4): `listVrPending` marks a second market order at another time `booked` (citing the typed or booked market fill of the same price), though intake and an edit leave it unmarked. In the view such a row is hand-only, so the owner has to tick it by hand.
- VR single confirm (wave 2 review m1): the kept route `confirmVrPending` (`apps/server/src/domain/vr/pending.ts`) still deletes the fill an updating row replaces (`confirmReplacing`) with no tick; the spec keeps it on purpose (D28, Call 5) and no web caller reaches it. The later cleanup that removes the route must not forget this: the press's tick-to-delete is the only rule left once it is gone.
- IB settle that deletes (task I2, pre-flight PF15): the press's "Edit and book" write for an assumed day deletes the day's ticked fills in the settle's transaction (`ibSettledDayRepo.settle` with `deleteIds`, `settleByHandLocked` in `apps/server/src/domain/ib/settle.ts`). The Undo of that settle record (`ibSettleRepo.undo`) removes the fills and marks that carry the record's id and cannot bring back the fills the settle deleted: the day is assumed again and the deleted fills stay deleted, so the owner books them again by hand. The spec keeps the write (D-IB4); `apps/server/test/ib-settle-locked.test.ts` pins it. Fixing it means storing the deleted rows with the record.
