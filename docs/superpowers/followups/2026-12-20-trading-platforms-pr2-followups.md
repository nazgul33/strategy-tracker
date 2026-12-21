# Trading platforms, PR 2 the fills half: followups

Spec: `docs/superpowers/specs/2026-12-20-trading-platforms-design.md`. Plan: `docs/superpowers/plans/2026-12-20-trading-platforms-pr2-fills-half.md`. Branch `feat/platforms-pr2`.

## Known limits
- A broker row is never `edited`: it has no read to edit and its decision is null.
- After one broker row of an order clears `same` against a typed fill, a second row of that order may pair `differs` with the same typed fill.
- A broker row cleared `same` against a typed fill leaves the typed fill with no `broker_fill_id` and no order identity (the id stays on the confirmed pending row only).
- A booked broker fill can still mark a later IB screenshot row (`shownMarks` takes fills whose source is not `capture`).
- IB "Edit and book" rebooks a day's fills, a broker fill among them, as typed fills (the owner's own path).

## Deferred to PR 3
- The real lookup: production's `noBrokerEvidenceRepo` finds nothing until the broker repo exists.
- The foreign key on `broker_fill_id` (PR 2 gives the column none).
- The intake: nothing yet writes a broker row.
- The web Fills tabs' `broker` badge.
- Routing of broker fills to runs.
