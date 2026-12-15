# Confirm checked: followups

Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md`. Plan: `docs/superpowers/plans/2026-12-14-confirm-checked.md`. Branch `feat/confirm-checked`.

## Known limits
- An MR sell on a later day whose bucket only a buy earlier in the same press creates cannot be offered that bucket: the picker is built from the run's state at the read, so it takes two presses (the buy's day first). (spec call 8)
- `rebookLater` is not offered on a day that also books or deletes other fills; the owner splits that day's work. (spec call 2)
- A replace in place keeps the fill's bucket; a row that belongs in another bucket is booked left-only and the old fill deleted in a second press, or the fill moved with "Move fills".
- Plan call P1: an MR waiting row stores no `date_read` (no schema change), so an MR row is undated when its read has no date (`capture_reads.filled_on` null) and its stored `filledOn` is still the New York date of its `createdAt`; an edit to another date makes it dated. MR's `missing` covers ticker, side, shares and price only.
