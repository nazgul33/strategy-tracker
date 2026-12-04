# IB fills against assumed fills: followups

Spec: `docs/superpowers/specs/2026-12-04-ib-fills-vs-assumed-design.md`.
Plan: `docs/superpowers/plans/2026-12-04-ib-fills-vs-assumed.md`.

Issues: closes #175, #166, #176, #163 and #138. #174 stays open with 174.1 to 174.5 (group G12; item 6 is built). #200 stays open without items 9 and 25 (both built). #181 stays open with 181.2, 181.3 and 181.4 (item 5 is built).

## Deploy notes

- One migration, `0038_ib_settles.sql`: the `ib_settles` table, `settle_id` on `ib_fills` and `ib_settled_days`, `order_kind` on `ib_pending_fills`, and `ib_settled_days.how` narrowed to `assumed` and `manual`. Its first statement, hand-prepended, is `UPDATE ib_settled_days SET how = 'manual' WHERE how IN ('fill','capture')`: no row is expected to match (the owner has only test runs, and nothing has written either value since #162), but a stray one reads `manual`, which keeps its day settled. Regenerating the migration drops the `UPDATE`; `migration-sql-ib-settles.test.ts` pins the file whole. It is applied at server start; `0037` and earlier are not edited.
- A settle made before the deploy has no record and cannot be undone. Only settles made from the deploy on get a record (`ib_settles`), and only one that did not end its cycle can be undone.
- A cycle that has a successor, or ended with no funds for the next, is locked from the deploy on: no fill, correction, split answer or confirm of it can be added, edited, deleted or taken back (422 `ib-cycle-closed`). A cycle that only looks ended on an assumption (it waits to be settled) is not ended and stays open to the writes that settle it. No cycle is reopened by any write any more, so a fill the owner forgot to book before a cycle ended cannot be booked into it.
- A browser tab opened before the deploy keeps the old page: its confirm sends no `seen` and is answered 422 `invalid-body`, and its write that ends a cycle sends no `acceptCycleEnd`, so it gets the 409 `ib-cycle-ends` (which the old page words as a plain error) until it is reloaded. Nothing is written by either.
- Telegram messages sent before the deploy keep working: their `ib:f:` and `ib:s:` buttons now answer the cycle-end warning when the press would end the cycle (with the new Confirm and Cancel buttons, `ib:fc:`, `ib:sc:` and `ib:x:`) and act as before otherwise.
- Behaviour the owner will see: every write that ends a cycle asks first (and books the cycle's open assumed days with it); a "Filled as assumed" press that would end the cycle books nothing while a day before the end is flagged or has no stored close; a take-profit sell-out typed or confirmed before its day's close is refused until the close is stored; a delete, a move or a kind change that puts a day back on assumed fills is warned of in the fill dialog; a typed fill, its edit or its delete that makes an early sale stop counting is refused until the owner accepts ("Save anyway"); "Confirm all" leaves the days settled with "Edit and book" and rows dated in an ended cycle.
- Three refusal codes changed with the new order of a write's checks (the lock before the write's own rules): a split answer dated before the run's first cycle is `ib-before-start` (it was `ib-no-recorded-split`), an owner's split dated before it is `ib-before-start` (it was `ib-cycle-closed`), and a manual correction dated before it is `ib-before-start` (it was `ib-manual-not-split`).
- New routes and fields: `DELETE /api/ib/runs/:id/settles/:settleId` (200 `{ days, fills, resent }`); `acceptCycleEnd` and `acceptEarlyLoss` in the bodies of the fill, correction, split, settle and confirm routes; `orderKind` in the body of `PUT /pending/:pid`; the run detail's `settledByFills` and `lastSettle`; the pending list's `orderKind`, `bookKind`, `settledByHand` and `cycleClosed`; the "Confirm all" answer's `skippedSettledByHand`, `skippedClosedCycle`, `cycleEnds` and `cycleEndBlocked` and a refused row's `by`; new codes 409 `ib-cycle-ends`, 409 `ib-early-sale-lost`, 409 `ib-settle-not-latest`, 409 `ib-settle-has-later`, 422 `ib-cycle-end-blocked`, 422 `ib-undo-ends-cycle`, and `ib-confirm-day-held` as the code of a held row in the "Confirm all" list; `ib-cycle-closed` is reworded.
- Removed: `canReopen`, `reopenEarlier`, `removeLatest`, `landing`'s reopen branch, `carryReverseChanges`, `moveReverseChangesOnDelete` and `IbCycleRepo.deleteById`; the carry-over of reverse-threshold change rows into a reopened cycle (a follow-up of the reverse-threshold work) goes with them.
- New strings, English and Korean, in the web catalog (`ib.cycleEnd.*`, `ib.undo.*`, `ib.fill.takeProfitOther`, `unsettles`, `earlyLost`, `saveAnyway`, `deleteAnyway`, `ib.pendingRows.booksAs`, `booksNoKind`, `booksNoKindSettles`, `kindFromOrder`, `notInConfirmAllKind`, `notPlaced`, `settledByHand`, `cycleClosed`, `ib.confirmAll.heldRow`, `leftSettledByHand`, `leftClosedCycle`, `cycleEnds`, `cycleEndBlocked`, and the `ibErr.*` keys of the new codes) and in `packages/telegram/src/i18n-ib-assumed.ts` (`ib-cycle-ends-*`, `ib-cycle-end-*`).
- Bad vision figures are dropped in the shared `validateFill`, so mean reversion and VR drop the same rows (a price of 0 or an oversized figure): it only removes a 500; no MR or VR test changed.

## Where the build departs from the design

The ten points the plan lists ("Where the spec cannot be built as written"):

1. `e2e-ib-assumed-days.ts` step 6 is a decision-17 case the spec's smoke list missed: the take-profit typed at 10:00 of day 4 that sells every share now answers 422 `ib-cycle-end-blocked` (`sale-before-close`), and the same fill typed after that day's close is booked.
2. `ib-booking-cycle-end.test.ts` "a same-day sell-out and buy still work": under ruling A the accepted same-day sell-out locks cycle 1 by its record, so the buy is typed first and then the sell; the reverse order is pinned as 422 `ib-cycle-closed`.
3. The check order of decision 14 changes three refusal codes the spec does not list (see the deploy notes), and `http-ib-corrections.test.ts` "ib-negative-shares: a manual correction below what a later sell needs" seeds a sell of 5 instead of all 10 shares, which would now end and lock cycle 1.
4. `http-ib-fills-assumed-code.test.ts` "a fill typed after a booked sell-out keeps its own code ...": the sell-out with the Friday flagged `no-close` is now 422 `ib-cycle-end-blocked`; the "own code" intent (`ib-fill-after-cycle-end`) is pinned by `ib-booking-cycle-end.test.ts` "a sell-out typed after a later buy is refused".
5. Tests of `IbCycleRepo.deleteById` the spec's table missed: two in `ib-fakes.test.ts`, rewritten.
6. The web could not read a 409's payload: `ApiError` gained `body` (the parsed JSON, `{}` by default), which `useCycleEndAccept`, the early-loss step and the blocked text read.
7. The Telegram keyboard of the cycle-end warning has two buttons in one row (`buildIbCycleEndKeyboard`: Confirm and Cancel), as decision 15 says, not the "one-button keyboard" of the spec's Telegram table.
8. `api.ib.settle.types.ts` holds only the new wire types (`IbLastSettleDto`, `IbCycleEndDto`, `IbCycleEndBlockedDto`, `IbAccept`, re-exported by `api.ib.types.ts`): the settle wire types already lived in `api.ib.assumed.types.ts` and stay there.
9. Counts the spec under-measured: `ZEROS` is in 6 server files (not 4) and the smoke has 5 exact "Confirm all" bodies (not 2).
10. `settle_id` on fills is not on `IbFillRow`: the real `ibFillRepo` selects every column but `settle_id`, the fake keeps it in a side map, so no fill-row expectation changed.

The rulings made during the build (the spec is already corrected where noted):

1. The cycle-end warning words a fill "{side} {shares} sh @ {price} ({kind})" (Telegram `ib-cycle-ends-fill`, web `ib.cycleEnd.fill`), not the spec's "{kind} {side} ..." which read "quarter sell Sell 10 sh"; the web shows the kind in the web catalog's title case.
2. Every settle takes the lock too: "Edit and book" (and "Filled as assumed") on a day of an ended cycle answers 422 `ib-cycle-closed`; "Edit and book" checks its fill bodies first, then the lock, then `ib-day-not-assumed` (decision 14's order: a day of an earlier cycle answers `ib-cycle-closed`; `http-ib-settle-by-hand.test.ts` "refuses the day that is not counted yet and a day of an earlier cycle" changed that day's code from `ib-day-not-assumed` to `ib-cycle-closed`).
3. The settle Undo is refused with 422 `ib-undo-ends-cycle` when, without the settle's fills and marks, the cycle would end or look ended (an older fill edited after the settle can rely on its fills, or the assumption changed since): an Undo never ends a cycle. The text: "Undoing this settle would end the cycle: without its fills, the fills booked so far sell every share. Nothing was changed." (spec decision 11 corrected).
4. An accepted "Confirm all" press that stops at a second cycle end shows the stop line; no new dialog opens by itself (the next press warns again).
5. A confirm with no `seen` answers 422 `invalid-body` before the row is read, so also for a decided or unknown row.
6. A waiting row's edit always sends `orderKind` from the web (null for none).
7. On the web, a refused Undo closes its dialog and the refusal is worded on the Pending tab; the dialog acts only on the settle it was opened for.

Smaller builder's calls the plan lists: `price` in the 409 `book` is the fill price in myriadths as a decimal string; a flag in a body counts only when it is exactly `true`; ruling B's fills get ids before the write's own (`settleByHand`); the `ib:sc:` Confirm answers `ib-split-confirmed` and sends nothing, as the split press does; `IbConfirmAllResult` gained all its new fields at once (key order `confirmed, refused, skippedDuplicates, skippedUndated, skippedLabel, skippedSettledByHand, skippedClosedCycle, cycleEnds, cycleEndBlocked`, the route appends `resent`); file splits `db/repos-ib-settle.ts`, `test/ib-fakes-settle.ts`, `useIbPendingActions.ts`, `IbEarlyLossStep.tsx`, `useFillWrite.tsx`.

## Known limits

- **The #200.25 warning covers assumed days only.** The fill dialog's "take-profit typed for another order" warning reads `plan.assumedDays`; the order day and the day not counted yet are not covered (nothing is assumed for them yet, so nothing is counted twice until the close, and the warning cannot see the future close). The warning is web only and never refuses (the owner may know better).
- **The early-loss check covers the three typed-fill routes only.** A confirm, a settle or a correction that makes an assumed early sale stop counting is accepted and the sale simply stops counting (`misfit`), as before.
- **Dropped vision rows are not counted.** A row the shared `validateFill` leaves out (a price of 0, an oversized figure) leaves no trace: a screenshot with no valid row is `empty`, as for any unreadable row.
- **A fill forgotten before a cycle ended cannot be booked into it** (ruling A: an ended cycle is locked and no cycle is reopened). The cycle stands as it ended.
- **A cycle end is refused while a day before it is flagged or waits for its close.** A "Filled as assumed" press that would end the cycle books nothing then (422 `ib-cycle-end-blocked`), where it used to book the others and leave the flagged one; the owner books the flagged day with "Edit and book" or waits for the close (from 17:00 New York).
- **An end that rests on an unanswered split is no end until the split is answered.** The write that causes it is taken and the cycle waits (`unsettled`); the write that answers the split gets the warning.
- **An `old-cycle` day inside a cycle blocks that cycle's end** until the owner books it by hand: it is a flagged day, and a flagged day before the end morning blocks the end.
- **A typed sell-out that needs the shares of still-assumed buys answers `ib-settle-first`** (the books check runs before the cycle-end check, decision 14's order). The owner settles those days with "Filled as assumed", then types the sell-out and accepts the warning: two steps, not one. The smoke's ruling-B case builds two open days whose assumed fills net to zero shares for that reason.
- **A Telegram `ib:fc:` or `ib:sc:` Confirm works the cycle end out again under the run lock and books what it finds then**, which may differ from the warning shown when the run changed between the two presses (spec-conforming: "Confirm settles with the flag").
- **An accepted "Confirm all" press accepts the first day that ends the cycle under the lock, which may differ from the day the dialog showed** when rows changed between the two presses (as the Telegram `ib:fc:` Confirm works the end out again).
- **An owner's split is recorded before the transaction that writes its answer** (and, for an accepted end, its closing): `enterIbSplit` calls `recordOwner` and then stores the answer with `ibCorrectionRepo.insert`. A failure of the second step is undone by `removeOwner` and logged when the undo fails too (`owner split not removed after its correction could not be stored`). The removal of a split is one transaction with its closing.
- **The Undo button does not predict `ib-undo-ends-cycle`.** `lastSettle.undoable` is true while the settle has no later entry and did not end its cycle; the refusal that the cycle would end without the settle's fills (an older fill edited after it) comes with the press.
- **A waiting row of a cycle that has not been opened yet reads `cycleClosed` while the next cycle is not frozen** (`inEndedCycleOf` loads the parts for the order day and reads the latest cycle then): in the window between a write that ended a cycle and the read that opens the next one, "Confirm all" leaves such a row and a single confirm still books it.
- **An owner's split dated before a run's first cycle cannot be removed through that run** (the removal takes the lock, which answers `ib-before-start` for it). The run page offers removal only for the splits of the latest cycle, so no screen leads there; such a split is removed through another run on the ticker, if one covers its day.
- **Removing an owner's split checks the active and paused runs on the ticker only.** A closed run that assumed the split and whose booked fills sell out without it would find its cycle ended on its next read, with no acceptance and no record (the closed-run exclusion of `checkSplitChange` predates this work; `checkSiblingsEnd` follows it).

## What is left open

- #174.1 to #174.5 (labels and possible-duplicate marks of waiting rows, group G12): the labels and marks do not read a saved order kind, by design (decision 1).
- #200 items other than 9 and 25 stay open.
- #181.2, #181.3 and #181.4 stay open.
- No Undo of: a settle made before this change, an older settle than the latest, a settle that ended its cycle, a typed fill or a confirm. No Telegram text speaks of the Undo: a settle made by the Telegram button is recorded and undone on the web.
- No way to correct an ended cycle (a non-goal).
- Early-loss warning for confirms, settles and corrections; the take-profit warning for the order day.

The minor findings of the reviews that were deferred, not fixed (the others were fixed in the final fix wave):

- Task 1: `ib-settle-repo-cases.ts` imports `newRun` and `newCycle` from the reverse cases.
- Task 2: `listIbPendingPlaced` loads the run's parts twice per confirm (cost only); the replacement test of `http-ib-split-cycle-end.test.ts` duplicates a kept one in its second half.
- Task 5: `useCycleEndAccept`'s promise never settles when the caller unmounts with the warning open.
- Task 6: a failed accepted "Confirm all" drops the first press's booked count (the generic text stays true); `IbPendingRowsKeepHeld.test.tsx` carries a literal that could use the shared constant.
- Task 9: `namedRefusals` calls `beginWrite` again (the same result under the lock, one extra read); the fallback of decision 7 (every row gets the day's code) cannot be reached while the two checks share code.
- Task 12: `booksNoKindSettles` is shown on a `cycleClosed` row (it has no Confirm button, so the line only informs).
- Final fix wave: the owner split removal's `ended` branch of the lock has no test (unreachable with an unanswered owner split); `makePriceSplitFake` (`apps/server/test/day-fakes.ts`) built without its `ibClosing` argument deletes the row and silently writes no closing when `removeOwner` is given one (no current test takes that path; it could throw instead).

## Measured

The blast radius the plan measured with a throw-away prototype on `ff5d663` (counts of failing tests under each stage; baseline `bun test` 7264 pass / 367 skip / 0 fail, DB 7587 pass, smoke 1346, demo seed 195 checks):

| Stage | Failing tests (server unit and DB) | Of them deleted (subject removed) |
| --- | --- | --- |
| A. The lock, no reopen | 21 tests in 9 files (+ 5 `carryReverseChanges` unit tests that stopped compiling) | 20, each replaced by a lock test |
| B. 409 `ib-cycle-ends` on every path | 47 more tests in 19 files (26 typed fills, corrections and owner splits; 20 the two settles, 4 of them the sim parity through `ib-sim-real.ts`; 1 a confirm) | 0 (each gained `acceptCycleEnd: true`) |
| C. Ruling B with every end accepted | 1 more (`http-ib-fills-assumed-code.test.ts`) | 0 |
| D. `seen` required | 58 tests in 12 files | 0 |
| Decision 6 (remap) | 0 | – |
| Decision 12 (days settled by hand) | 1 (`ib-pending-loose.test.ts`) | – |

The spec's "141 write calls" next to cycle ends resolved to 47 tests that end a cycle through a route or a domain function.

At the end of this branch (HEAD of Task 15, `8880d74`): `bun run typecheck` clean; `bun test` 7527 pass / 377 skip / 0 fail (the skips are the DB-gated files, which self-skip without `TEST_DATABASE_URL`); the DB suite (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`) 7859 pass / 0 fail; the demo seed 195 of 195 checks (a scratch `st_demo_ib_g5`, dropped afterwards). After the final fix wave (`930f7e7`): `bun test` 7545 pass / 380 skip / 0 fail; the DB suite 7880 pass / 0 fail; the smoke 1396.

## Smoke

`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` counts, by stage of this work:

- 1346 assertions at main, before this work.
- 1349 after the rewrites of the existing steps (`e2e-ib-end` +1, `e2e-ib-assumed-days` +1, `e2e-ib-assumed-end` +3, `lockedCycle` replacing the 7 assertions of `carryOver` by 5).
- 1388 with the new step `scripts/e2e-ib-fills.ts` (39 more).
- 1396 after the review's fix round (final): `e2e OK — 1396 assertions passed`.

The existing smoke assertions that changed: `e2e-ib-end.ts` day 10 (the typed sell-out answers 409 `ib-cycle-ends`, then 201 with the flag); `e2e-ib-assumed-days.ts` step 6 (422 `ib-cycle-end-blocked` before the close, 201 after it); `e2e-ib-assumed-end.ts` step 9 (the press answers the warning, Confirm books both days and opens cycle 2) and step 12 (409 `ib-cycle-ends`, then 200 with the flag); `e2e-ib-reverse-more.ts` `carryOver` became `lockedCycle`; the five confirms without `seen` of `e2e-ib-capture.ts`, `e2e-ib-capture-more.ts` and `e2e-ib-candles-more.ts` send `seen`; the five exact "Confirm all" bodies carry the new fields, and the day-6 refusal of `e2e-ib-capture-more.ts` names the sell with `ib-settle-first` and holds the main row with `ib-confirm-day-held` (`by` the sell).

## PR closing list

Closes #175, #166, #176, #163 and #138. #174 stays open with 174.1 to 174.5 (G12). #200 stays open without items 9 and 25. #181 stays open with 181.2, 181.3 and 181.4.
