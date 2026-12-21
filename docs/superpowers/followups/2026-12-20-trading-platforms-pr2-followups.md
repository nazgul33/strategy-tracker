# Trading platforms, PR 2 the fills half: followups

Spec: `docs/superpowers/specs/2026-12-20-trading-platforms-design.md`. Plan: `docs/superpowers/plans/2026-12-20-trading-platforms-pr2-fills-half.md`. Branch `feat/platforms-pr2`.

## Known limits
- A broker row is never `edited`: it has no read to edit and its decision is null.
- After one broker row of an order clears `same` against a typed fill, a second row of that order may pair `differs` with the same typed fill.
- A broker row cleared `same` against a typed or assumed fill leaves that fill with no `broker_fill_id` and no order identity (a typed fill stays `manual`, an assumed fill stays `assumed`; the id stays on the confirmed pending row only). If the owner later undoes the settle of an assumed fill, `undoIbSettle` deletes the fill and the confirmed pending row never comes back.
- A booked broker fill can still mark a later IB screenshot row (`shownMarks` takes fills whose source is not `capture`).
- IB "Edit and book" rebooks a day's fills, a broker fill among them, as typed fills (the owner's own path).

## Deferred to PR 3
- The real lookup: production's `noBrokerEvidenceRepo` finds nothing until the broker repo exists.
- The foreign key on `broker_fill_id` (PR 2 gives the column none).
- The intake: nothing yet writes a broker row.
- The web Fills tabs' `broker` badge.
- Routing of broker fills to runs.
- Production's lookup returns a null price for a priced order type (`limit`, `loc`, `loo`): `brokerEvidenceOf` turns it into `0n` with `orderPriceRead: true`, so IB treats the row as a market order and MR stores order price 0. PR 3 caller rule: the intake never hands a null price for a priced type; alternatively, PR 3 makes `brokerEvidenceOf` throw on one (today it does not).
- A rejected broker row cannot come back: the unique key on `broker_fill_id` of the pending tables keeps its execution from being taken in again. VR has `restoreVrPending`; MR and IB have no restore of a rejected row, so a mistaken reject forces the owner to type the fill, which then has no broker identity. PR 3: an MR and IB restore, or let the intake re-link after a reject.
- On a partly filled IB order the second row is labelled `already-booked` (for example 5 of 12 shares booked, and a 7-share row still says `already-booked`); the press still books it. This predates PR 2: screenshot partials do the same (`apps/server/src/domain/ib/pending-labels.ts`).

## The intake contract for PR 3
What the review code assumes of a broker pending row the intake stores:
- `date_read = true`. The column is NOT NULL with no default, and a `false` makes every VR and IB broker row hand only `undated` with a shot ordinal of 0 (`apps/server/src/domain/vr/pending-view.ts`, `apps/server/src/domain/ib/pending-view.ts`); a hand-only row is never ticked by the auto-press. MR reads no `date_read` (a broker row is never undated there), so MR needs nothing.
- The mark columns (`dup_*`) left null: a broker row carries no mark.
- VR: `order_type` is `brokerOrderTypeText(side, type)` (`apps/server/src/domain/pending-evidence.ts`), and `ordered_shares`, `order_time` and `order_price` are filled.
- IB: `order_price` is null for `market`, `moc` and `moo`, so the evidence's `market` flag (an order price of 0) and the stored price agree.
- A non-null price for `limit`, `loc` and `loo`, as the caller rule above says.

## More notes for PR 3
- Make `brokerEvidenceRepo` required on `RepoSurface` (`apps/server/src/domain/repo-types.ts`) and on `HttpRepoSurface` (`apps/server/src/http/app.ts`): `getRepos` always provides it, and today it is optional, so a hand-narrowed `repos` would lose broker evidence silently.
- Widen MR's web wire `source` (`apps/web/src/api.run.types.ts`) to include `broker`, as VR's and IB's already are.
- A replace in place by a broker row writes the ledger reason `capture-replace` (`apps/server/src/domain/mr-replace.ts`): cosmetic and internal.
- Consider stamping the right fill of a broker row's `same` clear with source `broker` and its `broker_fill_id` (as VR stamps the screenshot identity): it would remove the typed or assumed identity-loss limit and keep the hold-apart for every broker-reported fill.
- Test the IB computed assumed-day path, where no stored fill is on the right, with broker rows.
- Pick one id scheme for broker ids in the DB tests.
