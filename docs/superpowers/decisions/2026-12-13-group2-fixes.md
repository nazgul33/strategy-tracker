# Stale tabs, stored closes and IB cycle ends (issue group 2): findings and decisions

Started 2026-12-13 from `main` at `aa926dd3`. Issues: #134, #140, #139. Source: a read-only audit by three parallel agents against current code. Plan: `docs/superpowers/plans/2026-12-13-group2-fixes.md`.

## Owner rulings (2026-12-13, all recommendations accepted)

1. **Add funds is a compare-and-set.** `POST /runs/:id/pool` takes `{ amountCents, fromPoolCents }` (both integers, `fromPoolCents` required: the pool the dialog started from). Under the run lock, a pool that differs from `fromPoolCents` is refused with 409 `{ error: 'pool-changed', poolCents }` and nothing is written. The web words the refusal, re-reads the run and keeps the typed amount. A save whose pool step succeeded and whose gaps step failed sends only the gaps on retry.
2. **Edit run sends the gaps only when changed.** The `/gaps` post is skipped when buy gap, sell gap and cut-loss equal what the dialog loaded.
3. **Pool edit in one transaction; the morning re-reads the run.** The `mr_pool_edits` row and the ledger `adjust` row are written in the pool update's transaction. The morning plan re-reads the run inside its run lock before sizing.
4. **The Run page re-reads the run when the tab regains focus** (the existing focus-refresh hook).
5. **The IB and VR settings forms send only the fields the owner changed**; the server keeps the stored value of every field a body leaves out.
6. **IB reverse mode warns on a gap in its five closes.** When any of the five previous trading days (the NYSE calendar) has no stored close while an older close is used, the day carries the warning `gap-closes` (Telegram and web, en/ko); orders are unchanged, the warning names no date, rows dated on non-trading days are left out of the gap check only (`prevCloses` unchanged), the simulator shows it, no `IB_ENGINE_VERSION` bump for this. #140 is closed with it.
7. **Dashboard: a MR or VR run on a split hold** shows its stock value as null with the line "split hold, answer first" and marks its strategy group's total incomplete.
8. **IB: a split that leaves no shares ends the cycle.** A `split` answer that takes a position with shares to 0 counts as a sale for the cycle end (as a zeroing `manual` correction does), and the cycle's realized result writes off the cost of the shares removed (only in the zero case). `IB_ENGINE_VERSION` is bumped.
9. **IB Cycles tab and settings:** `ended` comes from the replay (the cycle ended, by a sale, a correction or a split, or the run closed), not from "not the latest cycle"; the end date is the end morning; a settings save never writes onto an ended cycle.
10. **IB `no-funds` is sent once** per cycle end, not every trading day; the run page banner stays.
11. **IB: correcting an earlier fill across a sell-out** offers `rebookLater`: in one transaction under the run lock, the fills dated on or after the new end morning are deleted, the change is applied with the cycle-end acceptance, the next cycle is opened and those fills are inserted again into it. The web offers it as one confirm step.
12. **IB: the cycle-end dialog can add the day's other fills** in the same request as the sale (`bookIbFillsLocked`), so a same-day buy is never locked out by an accepted end.
13. **An accepted IB cycle end stays uncorrectable**; the docs describe the workaround (a cash correction on the next cycle before its first buy). The two "not enough cash" thresholds (`no-funds` below N cents, `no-cash` below one share) are documented, not changed.

## Controller rulings [REVIEW]

- **R1** `fromPoolCents` missing or not an integer is 400 `invalid fromPoolCents` (an old cached web bundle cannot silently reverse a top-up).
- **R2** Ruling 8 changes stored IB books' replay for runs that hold such an answer; before deploy, check the production database for a `split` answer that zeroes a position with no sale and has later fills (deploy note in the followups).
- **R3** Ruling 11 moves only fills dated on or after the new end morning; corrections and cash rows are never moved.
- **R4** (from the E2 review) While the latest IB cycle has ended with no funds, a settings save that changes `splits` is refused with 409 `ib-run-no-funds`: lowering N would open a cycle with a pool under N cents that can never buy. Closing the run stays the way out. Cost: the owner cannot revive a no-funds run by lowering N.

## Register

| ID | Finding | Task |
| --- | --- | --- |
| 134.a | Stale Add funds reverses a top-up | A1 |
| 134.b | Stale Edit run reverts gaps and cut-loss | A1 |
| 134.c | Pool audit rows outside the transaction | A1 |
| 134.d | Morning plan sizes from the pool read before the lock | A1 |
| 134 focus | Run page never re-reads on focus | A1 |
| 134 N1, N2 | IB and VR settings forms overwrite every field | A2 |
| 140.7, N2 | Gap in the five reverse-mode closes is silent | C1 |
| 140 N1 | Dashboard values a split-held MR/VR run wrongly | D1 |
| 139 N1, N2, 139.c | Split to 0 does not end the cycle; realized ignores the write-off | E1 |
| 139 N3, N4, 139.a | Cycles tab state, settings write onto an ended cycle, daily no-funds | E2 |
| 139.d | Out-of-order typing across a sell-out is refused | E3 |
| 139.g | Same-day buy locked out by an accepted end | E4 |
| 139 N5, N6 | Accepted end uncorrectable; two cash thresholds | E2 (docs) |
| 134 N3 | Row edits overwrite the whole row | deferred |
| 140.1–140.6, 139.b, 139.e, 139.f, 139.h–k | Already fixed or decided | X |

## Amendments during review

- **A1**: the morning skips a run that was paused or closed while it waited for the lock; a save with nothing to send shows a nothing-changed note.
- **A2**: validation runs on the merged settings under the lock (the error order is documented in the API topics); the preview keeps the cycle's rate when the body has no `costPpm`.
- **E1**: the `IB_ENGINE_VERSION` bump is kept (it matches how earlier bumps were decided); pre-deploy log rows lose their check.
- **E2**: R4 (see Controller rulings); an accepted end before its end morning shows ended.
- **E3**: a rebook whose moved fills would end the next cycle is refused (422 `ib-rebook-ends-next-cycle`); one confirm step through the 409's `later`; the 409 carries a `movable` flag.
- **E4**: `alsoFills` only for an end on the morning after the fill's day (`ib-also-end-elsewhere`); the 201 carries `endedCycle`; `alsoFills` with `rebookLater` is refused with `ib-also-with-rebook`.
