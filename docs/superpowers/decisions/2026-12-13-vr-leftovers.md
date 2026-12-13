# VR leftovers (#122, #123, #124, #280): findings and decisions

Started 2026-12-13 from `main` at `64e9b365`. Source: two read-only audits against current code. Plan: `docs/superpowers/plans/2026-12-13-vr-leftovers.md`. Builds on `docs/superpowers/decisions/2026-12-12-vr-fixes.md` (R11–R21, Addendum A) and ruling 14 of `docs/superpowers/decisions/2026-12-12-capture-bot-fixes.md`.

## Owner rulings (2026-12-13, all recommendations accepted)

1. **122.b** A booked typed fill (source not a capture) without an order price no longer drops a screenshot fill of another rung: the screenshot row is kept and marked (citing the typed fill); Confirm all then replaces the typed fill with it.
2. **122.c / #281 Q2** Market orders get an identity: (date, side, order type, ordered shares, order time, price-or-`none`), where `none` covers a read 0 and a stored null. Re-reading the same market order is recognised; another market order at the same price is not dropped.
3. **123.b** A near-identity mark: same date, side, order type, ordered shares and order time as an identified entry but another order price → marked (citing that entry), not plain.
4. **123.d1** R4 is narrowed: rows of one screenshot with the same full identity and the same executed shares and price are one fill read twice; one is kept, the copies are dropped (counted, not recorded as shown). Different executed shares keep the twin mark.
5. **123.d2** Mark C′: same side, day and price as a booked or waiting entry, other shares, either order price unknown → marked.
6. **123.h** Confirm all skips (leaves waiting, counted as `skippedMarked`) rows whose mark cites another day or an impossible price (the row's own order price).
7. **123.d3, 123.d4, 123.g** stay documented known limits (a repeated row in the multi-day view; a rejected row coming back with a misread price and no order price; a twin group with every row marked).
8. **122.d** The Telegram reply and the upload result name the fills dropped by the heuristic passes (up to 5 lines, then "and N more"); drops by exact identity stay a count.
9. **124.c, 124.e** The mark records what it cites: kind (`booked`, `waiting`, `rejected`, `twin`, `near-day`, `impossible`), its date, shares and order price (migration 0051 on `vr_pending_fills`); the badge and the Confirm all preview word each kind; rows stored before keep today's text. Editing a waiting row re-runs the matcher for that row and stores the new mark.
10. **124.a** Undo a reject: a "Rejected" list on the Pending tab (current cycle) with "Back to waiting" (`rejected → pending`; 409 `vr-not-rejected` otherwise; refused on a closed run).
11. **122.e** Storing dropped fills to bring one back waits for its own spec with #186.
12. **280.4** `POST` fill and `POST` cash check the body after the closed-run check, inside the lock (a closed run always answers 409), as `PUT` does.
13. **280.7** When Confirm all keeps one of two equal fills it may keep either: a documented known limit.
14. **#280** Every other still-valid item is done as the audit lists it; new Korean texts go to the owner for review.

## Controller rulings [REVIEW]

- **R1** The kinds of ruling 9 come from the matcher (one source); `vrShownMarks` returns the same shape for list-time marks.
- **R2** The `web.md` split (it is at its cap) is done first, by the Rejected-list task: the Pending tab's sections move to a new `docs/agentic_dev/strategies/vr/web-pending.md`.
- **R3** 280.10 (#281) and 280.23 are closed with pointers; 280.8, .12, .16c, .21, .22, .25 were fixed in `de5e2e11`.

## Amendments during review

- **P0** The trade date (매매일) is part of Confirm all's order identity (side, trade date, type, ordered shares, order price, order time); a row whose date was not read has no identity. The vision prompt names 매매일 over 결제일 and says never to output the settlement date. `scripts/check-vision-samples.ts` checks the sample screenshots against a live model.
- **R1** The Rejected list also shows rows taken in during the current cycle whatever their trade date (`filled_on >= cycle start OR created_at >= cycle start`).
- **M1** The side is part of the identity. Of exact copies the kept one is the row with a fee read, then the lowest fee, then the first by position.
- **N1** An edit re-derives and stores the marks of the edited row and of its same-capture day and side siblings, under the run lock, so a twin pair is not wiped. Confirm all books one of two exact copies and leaves the other waiting (`skippedMarked`). The preview says that a day's booked fills are replaced without the left-out rows, without calling them skipped.
