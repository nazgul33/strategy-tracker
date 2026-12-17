# IB: Splits and answers
Scope: how an IB run assumes a recorded split, the owner's answers and their take-back, "fix shares and price" ([its own topic](split-fix-shares.md)), ratio mismatches and a correction dated the end morning. The owner's split (entry, replace, ticker locks, other runs, removal) is in [split-owner.md](split-owner.md); pairs of an owner's and a provider's split and their merge are in [split-pairs.md](split-pairs.md).
Read with: [The owner's split](split-owner.md), [Split pairs](split-pairs.md), [Split holds](split-holds.md), [Expected splits](split-expected.md), [Writes](writes.md), [States](states-more.md#a-recorded-split-and-the-runs-answer).
Main code: `apps/server/src/domain/ib/splits.ts`, `apps/server/src/domain/ib/corrections.ts`, `apps/server/src/domain/ib/owner-split.ts`

Elsewhere: `price_splits`, the recorder and the split notice in [shared/splits.md](../../shared/splits.md); closes read through the splits (`ibCloseAt`) in [engine.md](engine.md#a-stored-close-is-read-through-the-recorded-splits); message words and callbacks in [telegram.md](telegram.md) and [telegram-buttons.md](telegram-buttons.md).

## A recorded split of the latest cycle is assumed until answered
A recorded split dated within a run's latest cycle with no `split`, `manual` or `none` correction dated that day is assumed: a split correction with the recorded ratio is computed for the replay, never stored. The computed corrections have negative ids, never a stored id. When a run has several answers on one day, the one with the highest id counts. `splitStates` lists the recorded splits of the ticker dated on or after the latest cycle's start, oldest first, each with the run's answer (except a closed run's later splits, [left out](closed-run.md#a-closed-run-as-a-record)); nothing is assumed in an earlier cycle. A `none` answer denies the split: the replay reads that split as `denied`. `assumedSplitViews` builds what the message, the run page and the log row show: the books of the split morning without and with each unanswered split. An unanswered split that takes the cycle's last shares (a reverse split rounding them down to none) counts as a sale in the replay ([the books walk](engine.md#the-books-walk-and-the-order-of-a-days-events)): the cycle reads as ended on the split's morning, but while the split is unanswered the end rests on an assumption, so the next cycle does not open (`endsOnAssumption`); the answer asks first (409 `ib-cycle-ends`) and, accepted, ends the cycle on that morning with the next pool the cycle's cash.

A split rounds a fraction of a share down. The owner sets the broker's result with "fix shares and price": a `manual` correction for that day, with the cash paid for the fraction, if any ([its rules](writes.md#fix-shares-and-price-only-answers-a-split)). An assumed split that would take the booked entries' books below zero blocks the plan ([the books block](split-holds.md#the-books-block-and-ib-split-answer-first)).
- Code: `apps/server/src/domain/ib/splits.ts` (`splitStates`, `splitAnswerOn`, `assumedCorrections`, `priceSplitsOf`), `apps/server/src/domain/ib/split-views.ts` (`assumedSplitViews`), `apps/server/src/domain/ib/cycles.ts` (`endsOnAssumption`)
- Tests: `apps/server/test/ib-splits.test.ts`, `apps/server/test/ib-cycles-end-morning.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 4, "An assumed split")

## Answering a split
A `split` correction is only ever the answer to a recorded split. `POST /api/ib/runs/:id/corrections` (`addIbCorrection`, under the run lock) books it with the recorded ratio: a ratio part the body gives must repeat the recorded one. It checks in this order:
1. The body: `invalid-kind`, `invalid-date` and `correction-date-in-future` (a `cash` correction and a dateless `none` read no date), then the fields of a `manual` or `cash` correction ([writes.md](writes.md)).
2. A dateless answer on a run that is not held: 422 `ib-no-split-hold`. A dateless "no split" on a held run is dated by `falseAlarmDate`; a `cash` correction is dated by the server here (`ib-cash-after-buy`, [writes.md](writes.md#cash-corrections)).
3. The lock (`landing`: `ib-before-start`, `ib-cycle-closed`), except for a `none` that names no recorded split of the latest cycle: that marker is no books event.
4. A `split` with no recorded split that day in the latest cycle: `ib-no-recorded-split`. A second answer for one day: `ib-split-answered`.
5. A "no split" on an older cycle's split day ([below](#a-no-split-on-an-older-cycles-split-day)).
6. A `none` that names no recorded split, on a run that is not held: `ib-no-split-hold`. Then the answer rules: `ib-manual-not-split` (a `manual` that answers neither a recorded split of its day nor an expected split, and covers no hold: [writes.md](writes.md#fix-shares-and-price-only-answers-a-split)) and `ib-none-not-hold` ([which answer covers a hold](split-holds.md#which-answer-covers-a-hold)).
7. Another ratio in the body: `ib-split-mismatch`.
8. The books check and the cycle-end check, except for a `none` marker that names no recorded split. A split answer, a correction or an owner's split that would end its cycle asks first ([409 `ib-cycle-ends`](writes-ends.md#a-write-that-ends-the-cycle), nothing stored: the owner's split checks before it records anything).
9. The insert, then `releaseSplitHold` for any answer that is not `cash`.

Every refusal is a 422 except the 409s the route lists (`ibFail`). The Telegram press "Split as assumed" books the same way and words its reply from the recorded split's ratio read before booking (`answerSplit`, 161.37).
- Code: `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`, `recordedRatio`, `falseAlarmDate`), `apps/server/src/http/routes/ib-entries.ts` (`ibEntriesRouter`, `ibFail`), `apps/server/src/wire/ib-actions.ts` (`answerSplit`)
- Tests: `apps/server/test/http-ib-split-answers.test.ts`, `apps/server/test/http-ib-corrections.test.ts`, `apps/server/test/wire-ib-actions-split-ratio.test.ts`

## Taking an answer back
`DELETE /api/ib/runs/:id/corrections/:id` takes the current answer back (`removeIbSplitAnswer`, under the run lock), after which the split is assumed again; it answers 204. In order: 404 `not found` for an unknown correction; 422 `ib-cycle-closed` for an answer dated before the latest cycle's start; 422 `ib-correction-not-removable` for a correction that is not the current answer to a recorded split of the latest cycle; 422 `ib-cycle-closed` for an answer an ended cycle stands on (it ended the cycle before the latest, `cycleEndedBySplit`, or it is dated inside an ended cycle); then the books check without it.
- Code: `apps/server/src/domain/ib/corrections.ts` (`removeIbSplitAnswer`), `apps/server/src/domain/ib/cycles.ts` (`cycleEndedBySplit`)
- Tests: `apps/server/test/http-ib-split-cycle-end.test.ts`

## A "no split" on an older cycle's split day
A "no split" on the day of a recorded split dated before the latest cycle's start (`splitStates` lists none for it) stores no row, so that it cannot become a marker that denies that old split for good. `addIbCorrection` then answers `null` (201 `{ id: null }`) and releases a hold the answer covers; it is refused with 422 `ib-none-not-hold` when the run is not held or the answer does not cover its hold. No lock applies, since nothing is written. A "no split" that falls on a split of the latest cycle stays an answer: a denial that can be taken back.
- Code: `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`, `releaseSplitHold`)
- Tests: `apps/server/test/http-ib-corrections-hold-cover.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 9)

## Ratio mismatch
A `split` answer whose ratio, in lowest terms, is not the recorded one (the owner's own entry after the provider's record replaced it) is flagged: `ratioMismatch` on the split state and on the correction row of `GET /corrections` (`IbSplitState.answerRatio` is the answer's own ratio). Every current answer to a recorded split, a mismatch or not, carries `recordedRatio` on `GET /corrections`. That route is read under the run lock (`readLocked`, the next cycle frozen as every read does) and reads `answersSplit: false` for an answer an ended cycle stands on (`cycleEndedBySplit`). The Corrections tab shows the line only with `ratioMismatch`.

A mismatch is also on the plan (`IbPlanView.splitMismatches`, `splitMismatchViews`: `{ effectiveOn, ratioNum, ratioDen, recordedNum, recordedDen }`, latest cycle only, kept on a blocked plan): the orders message adds `ib-split-ratio-mismatch` after the assumed-split lines and the run page shows `IbSplitMismatchLine` under the split banner.
- Code: `apps/server/src/domain/ib/splits.ts` (`differingRatio`, `splitStates`), `apps/server/src/domain/ib/split-views.ts` (`splitMismatchViews`), `apps/server/src/domain/ib/entry-views.ts` (`correctionDto`), `apps/web/src/components/ib/IbSplitMismatchLine.tsx`
- Tests: `apps/server/test/ib-splits.test.ts`, `apps/server/test/wire-ib-actions-split-ratio.test.ts`, `packages/telegram/test/ib-orders-mismatch.test.ts`, `apps/web/src/components/ib/IbSplitMismatchLine.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 11)

## A correction dated the end morning
A cycle that held shares before its end morning M ends on the `split` or `manual` correction dated M, and that correction belongs to it (`correctionCycleOf`; [the cash of a fraction](writes.md#the-cash-of-a-fraction)). So once the next cycle has opened on M, a new such correction would change a frozen end and the pool the next cycle was frozen from: it is refused, 422 `ib-end-morning-closed`, before anything is written, when all three hold:
1. the write would store a `split` or `manual` correction dated D (`refuseEndMorning`, run right after `landing`);
2. the latest cycle starts on D and is not the first;
3. the cycle before it held shares before D (`heldBefore`, the same test as `cycleEndedBySplit`).

The paths, each of which runs the guard before its other checks (so the refusal comes before `ib-split-answered`, `ib-split-recorded` or `ib-split-merge-conflict`): `addIbCorrection` with kind `split` (the web answer, and Telegram's "Split as assumed", whose `ib:s:` and `ib:sc:` reply `ib-split-already` there, since the answer is what ended the cycle) and with kind `manual` (every "fix shares and price"); `enterIbSplit`, including a replacing entry; `decideIbSplitMerge`, which refuses a merge that moves a split or manual answer onto the provider's day (`movesOntoEndMorning`), and `autoMergeSplit`, which counts such a run as not clean and asks the owner instead. A closed run counts for these as a live one does up to its close date.

Still allowed: a `cash` correction and a "no split" dated M (they belong to the next cycle), a correction dated M when the cycle before sold out the day before (it held nothing before M), and `removeIbSplitAnswer` and `removeIbOwnerSplit` (they write no correction; an answer the end rests on stays `ib-cycle-closed`). The fraction's cash goes into the answer itself when it is entered; later it can only be a `cash` correction, which lands in the next cycle. The web words the code as `ibErr.ib-end-morning-closed`.
- Code: `apps/server/src/domain/ib/cycles.ts` (`refuseEndMorning`, `heldBefore`, `cycleEndedBySplit`), `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`), `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`), `apps/server/src/domain/ib/split-merge-run.ts` (`decideIbSplitMerge`, `autoMergeSplit`, `movesOntoEndMorning`)
- Tests: `apps/server/test/http-ib-corrections-end-morning.test.ts`, `apps/server/test/ib-cycles-end-morning.test.ts`, `apps/web/src/i18n/ibEndMorningClosed.test.ts`
- Spec: `docs/superpowers/specs/2026-12-08-ib-cycle-bounds-design.md` (decision 7)

## Known limits
Rare split oddities are the owner's to answer (principle P4 of `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`): a split the provider reports late, oddly, twice or never, a pair only closed runs touch, or a board that lags a run's answer gets no more code. The run page, the Settings page's "Needs your decision" and the split messages show what the app sees, and the owner answers there: enter the split, fix shares and price, "no split", decide the pair, dismiss the calendar entry, or, by hand in SQL, delete a `price_split_pending` row.
- A split the recorder can never record keeps the ticker's closes missing and its IB runs skipped `split-pending` every morning, with no page for pending splits, until the pending row is deleted by hand; it is accepted until it happens once, then fixed with that case at hand (call C-e of the design): [the G3 followups](../../../superpowers/followups/2026-12-06-ib-split-recorder-followups.md#known-limits); a failed try waits about an hour, so a failure near 14:30 to 15:00 can leave the day unsent: [the pending rows' limits](../../shared/split-pending.md#known-limits).
- A ratio the provider flips back and forth is amended, announced and sent again each time, and one refresh that records several split groups sends one "older splits" summary per group: the same followups.
- A quiet or alone record can bring `ib-split-merged` or `ib-split-merge-ask` about a provider split the owner was never told of; the Settings list's `run` state counts a correction up to three trading days after the entry while the run's unblock counts any later one, so the board can ask again about an entry a run already answered: [the G4 followups](../../../superpowers/followups/2026-12-06-ib-split-mornings-followups.md#known-limits).
- A pair only closed runs touch cannot be decided when its automatic merge asks (the decision is refused from a closed run; no live run reads it): [the G10 followups](../../../superpowers/followups/2026-12-08-ib-closed-record-followups.md#known-limits).
- The shared split notices and the split board's run answers leave closed runs out, so a closed run's later split is not announced (`apps/server/src/wire/split-notice.ts`, `apps/server/src/wire/split-cycles.ts`, `apps/server/src/domain/split-decisions.ts`; issue #247).
- A run blocked `split-jump` but not held has no "no split" and no "fix shares and price" for that day ([split-holds.md](split-holds.md#known-limits)); an owner's split stored before the date bound, or dated before every run that could take it back, stays ([split-owner.md](split-owner.md#known-limits)); after a merge deletes the owner's row, an ended cycle's answer on that day may read `answersSplit: false` on `GET /corrections`, display only ([split-pairs.md](split-pairs.md#known-limits)).

## Removed or legacy
- Web `ib.split.answerManual` is gone; `splitAnswerText` reads `ib.corrManualCash*`.
- A dateless "no split" stored before decision 9 on an older cycle's split day keeps denying that split for its run; new ones store no row.
