# IB: Splits and answers
Scope: how an IB run assumes a recorded split, the owner's answers and their take-back, ratio mismatches, the owner's split (entry, replace, ticker locks, other runs, removal), and pairs of an owner's and a provider's split with their merge.
Read with: [Split holds](split-holds.md), [Expected splits](split-expected.md), [States](states-more.md#a-recorded-split-and-the-runs-answer).
Main code: `apps/server/src/domain/ib/splits.ts`, `apps/server/src/domain/ib/corrections.ts`, `apps/server/src/domain/ib/owner-split.ts`, `apps/server/src/domain/ib/owner-split-remove.ts`, `apps/server/src/domain/ib/split-merge.ts`, `apps/server/src/domain/ib/split-merge-run.ts`, `apps/server/src/wire/ib-split-merge.ts`

Elsewhere: `price_splits`, the recorder and the split notice in [shared/splits.md](../../shared/splits.md); closes read through the splits (`ibCloseAt`) in [engine.md](engine.md#a-stored-close-is-read-through-the-recorded-splits); message words and callbacks in [telegram.md](telegram.md) and [telegram-buttons.md](telegram-buttons.md).

## A recorded split of the latest cycle is assumed until answered
A recorded split dated within a run's latest cycle with no `split`, `manual` or `none` correction dated that day is assumed: a split correction with the recorded ratio is computed for the replay, never stored. The computed corrections have negative ids, so they never meet a stored id. When a run has several answers on one day, the one with the highest id counts. `splitStates` lists the recorded splits of the ticker dated on or after the latest cycle's start, oldest first, each with the run's answer; nothing is assumed in an earlier cycle. A `none` answer denies the split: the replay reads that split as `denied`. `assumedSplitViews` builds what the message, the run page and the log row show: the books of the split morning without and with each unanswered split.

A split rounds a fraction of a share down. The owner sets the broker's result with "fix shares and price": a `manual` correction for that day, with the cash the broker paid for the fraction when there was one (the rules of a `manual` correction are in [writes.md](writes.md#fix-shares-and-price-only-answers-a-split)). An assumed split that would take the booked entries' books below zero blocks the plan ([the books block](split-holds.md#the-books-block-and-ib-split-answer-first)).
- Code: `apps/server/src/domain/ib/splits.ts` (`splitStates`, `splitAnswerOn`, `assumedCorrections`, `priceSplitsOf`), `apps/server/src/domain/ib/split-views.ts` (`assumedSplitViews`)
- Tests: `apps/server/test/ib-splits.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 4, "An assumed split")

## Answering a split
A `split` correction is only ever the answer to a recorded split. `POST /api/ib/runs/:id/corrections` (`addIbCorrection`, under the run lock) books it with the recorded ratio: a ratio part the body gives must repeat the recorded one. It checks in this order:
1. The body: `invalid-kind`, `invalid-date` and `correction-date-in-future` (a `cash` correction and a dateless `none` read no date), then the fields of a `manual` or `cash` correction ([writes.md](writes.md)).
2. A dateless answer on a run that is not held: 422 `ib-no-split-hold`. A dateless "no split" on a held run is dated by `falseAlarmDate`; a `cash` correction is dated by the server here (`ib-cash-after-buy`, [writes.md](writes.md#cash-corrections)).
3. The lock (`landing`: `ib-before-start`, `ib-cycle-closed`), except for a `none` that names no recorded split of the latest cycle: that marker is no books event.
4. A `split` with no recorded split that day in the latest cycle: `ib-no-recorded-split`. A second answer for one day: `ib-split-answered`.
5. A "no split" on an older cycle's split day ([below](#a-no-split-on-an-older-cycles-split-day)).
6. A `none` that names no recorded split, on a run that is not held: `ib-no-split-hold`. Then the hold rules of a held run (`ib-manual-not-split`, `ib-none-not-hold`, see [which answer covers a hold](split-holds.md#which-answer-covers-a-hold)).
7. Another ratio in the body: `ib-split-mismatch`.
8. The books check and the cycle-end check, except for a `none` marker that names no recorded split. A split answer, a correction or an owner's split that would end its cycle asks first (409 `ib-cycle-ends`, nothing stored: the owner's split checks before it records anything), as every write that ends a cycle does ([writes.md](writes.md#a-write-that-ends-the-cycle)).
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

## The owner enters a split
The owner can enter a split by hand (`enterIbSplit`, `POST /api/ib/runs/:id/splits`): it is recorded with source `owner` and answered for that run with a split correction; no stored price changes, and the replay divides the closes before it for the mornings from it on. The route answers 201 `{ id, applied: true, replaced }` (`applied` is always true, kept for the web and the tests; `replaced` is the id of the answer it replaced, or null).

The checks run in decision 14's order:
1. The run (404).
2. The body, parsed before the split rules: its date (`invalid-date`, `correction-date-in-future`, `ib-split-not-trading-day` for a day the market is closed), then its ratio (`invalid-ratio`; each part 1 to `MAX_SPLIT_PART`, reduced to lowest terms).
3. The lock (`landing`: `ib-before-start`, `ib-cycle-closed`).
4. A day with a split row: `ib-split-recorded`. An entry of the same ratio in lowest terms within three trading days (`near`) of a recorded provider's split: 422 `ib-split-near-recorded` (it would only pair with it: the owner answers that split instead).
5. The run's earlier answer for that day ([replacing an answer](#replacing-an-earlier-answer)).
6. The books check (`checkWrite`) on the result with the old answer gone; two of its codes wait ([below](#other-runs-on-the-ticker)).
7. The other runs on the ticker ([below](#other-runs-on-the-ticker)): `ib-split-breaks-run`; then the held-back refusal of step 6.
8. The cycle-end check (409 `ib-cycle-ends`, `acceptCycleEnd`).

Then one transaction, `priceSplitRepo.recordOwner(split, { entry, replaceId, closing })`, writes the owner's row, deletes the replaced answer, inserts the new `split` correction (the note typed with the entry is stored on it in every case) and the closing, and answers `{ recorded, correctionId }`; `recorded` false (another writer recorded a split for that day after the parts were read) is `ib-split-recorded`. After it, a hold the answer covers is released (`releaseSplitHold`) and so are the siblings' holds the split explains (`releaseExplainedSiblings`, no orders are sent for them; see [split holds](split-holds.md#a-recorded-split-releases-the-holds-it-explains)). A provider's later report of the same day replaces the owner's row, with the usual refresh (`docs/agentic_dev/shared/splits.md`).
- Code: `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`, `parseOwnerSplit`), `apps/server/src/db/repos-bars.ts` (`recordOwner`), `apps/server/src/domain/split-calendar.ts` (`near`, `sameRatio`)
- Tests: `apps/server/test/http-ib-owner-split.test.ts`, `apps/server/test/http-ib-owner-split-guards.test.ts`, `apps/server/test/db-price-splits-owner.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 4, "A split entered by hand"), `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decisions 12 and 13)

## Replacing an earlier answer
A `split`, `manual` or `none` correction of the run dated the entered day is named in 409 `ib-split-answer-exists` (`{ answer: { id, kind, effectiveOn, ratioNum, ratioDen, shares, avgPrice, amountCents } }`, prices as decimal strings, `IbAnswerExistsError`) and nothing is written, unless the body repeats the entry with `replaceAnswer` set to that answer's id (any other value is the same 409). The answer may be replaced when `replaceableAnswer` says so: dated inside the latest cycle (not before its start, the cycle not ended) and not the answer an ended cycle stands on (`cycleEndedBySplit`). Markers and answers given to a hold or to an expected split are included (`removeIbSplitAnswer`'s rule would refuse them). Otherwise: 422 `ib-cycle-closed`. A confirm whose named answer was taken back between the 409 and the confirm records the split as a fresh entry and answers `replaced: null`.

On the web `IbSplitDialog` answers the 409 with a confirm step that names the answer (`ib.split.replaceText`, `ib.split.answerNone`, `answerManual`, `answerSplit`): "Replace" (the same post with `replaceAnswer`, through `useCycleEndAccept`) or Cancel.
- Code: `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`, `existingOf`), `apps/server/src/domain/ib/replaceable-answer.ts` (`replaceableAnswer`), `apps/server/src/domain/ib/write-errors.ts` (`IbAnswerExistsError`), `apps/web/src/components/ib/IbSplitDialog.tsx`
- Tests: `apps/server/test/http-ib-owner-split-replace.test.ts`, `apps/web/src/components/ib/IbSplitDialogReplace.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 2)

## Every run on the ticker is locked
The entry, the removal and the merge of an owner's split lock every IB run on the ticker. `withTickerLocks` lists the runs on the ticker (`normTicker`, every status) without a lock, takes `withRunLocks` (the unique ids sorted ascending and nested, so that no cycle of waits can form) over the entering run and all of them, and lists again inside. When a run on the ticker appeared that is not locked, it lets the locks go and starts again: three tries (`TICKER_LOCK_TRIES`), then 409 `ib-try-again`. Inside it nothing calls `withRunLock` for a run held (the lock is not reentrant; see `docs/agentic_dev/shared/runs-and-locks.md`), and a fill or an answer booked on another run waits for the check.
- Code: `apps/server/src/domain/ib/ticker-locks.ts` (`withTickerLocks`, `TICKER_LOCK_TRIES`), `apps/server/src/domain/run-lock.ts` (`withRunLocks`)
- Tests: `apps/server/test/ib-ticker-locks.test.ts`, `apps/server/test/run-lock.test.ts`, `apps/server/test/http-ib-owner-split-locks.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 13)

## Other runs on the ticker
The other live runs (active, paused) on the ticker assume the owner's split, or read it through the answer they already have for that day. Each is read under its lock (`liveParts`), and one that passes the books check and the cycle-end check on its booked entries before the split and fails with it refuses the entry: 422 `ib-split-breaks-run` with `{ runs }`, ascending ids (`IbSplitOthersError(code, runs)`, answered by `ibFail`; `brokenBy`: a run that failed before is not the change's fault, a closed run is not read, and only the latest cycle is read). The entering run keeps its own failures' codes (`ib-negative-shares`, `ib-fill-after-cycle-end` and the rest), which answer at once; the ones the owner clears on that run (`ib-settle-first`, `ib-split-answer-first`) wait until the other runs have been checked (`refusedUntilSettled`), so a sibling's refusal is the one that stays. An entry cannot end another run's cycle by itself: that run assumes the split, and an end that rests on an unanswered split is no end ([writes.md](writes.md)).

The web words the refusals that name runs with the run ids (`splitErrText`, `ibErr.*` with `{runs}`); one whose body names no runs words `{runs}` as a dash.
- Code: `apps/server/src/domain/ib/split-others.ts` (`liveParts`, `holds`, `brokenBy`, `refusedUntilSettled`), `apps/server/src/domain/ib/write-errors.ts` (`IbSplitOthersError`), `apps/web/src/components/ib/splitErrText.ts` (`splitErrText`, `splitRunsText`)
- Tests: `apps/server/test/ib-split-others.test.ts`, `apps/server/test/http-ib-owner-split-siblings.test.ts`, `apps/server/test/http-ib-owner-split-assumed.test.ts`, `apps/web/src/components/ib/splitErrText.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 12)

## Removing an owner's split
An owner's split no IB run has answered can be removed (`removeIbOwnerSplit`, `DELETE /api/ib/runs/:id/splits/:date`, 204). It is a write like the others and takes the same ticker locks. In order:
1. 404 `not found` for a day with no split row.
2. The lock (`landing`): `ib-before-start` for a split dated before the first cycle, `ib-cycle-closed` for one in an ended cycle or before the latest cycle's start.
3. A provider's row: `ib-split-not-removable`.
4. A split any IB run on the ticker has answered, whatever that run's status: `ib-split-answered`.
5. The removing run is checked as a write of the split's day and keeps its own codes; `ib-settle-first` and `ib-split-answer-first` wait (`refusedUntilSettled`).
6. Another live run that passes before and fails after: 422 `ib-split-in-use` with `{ runs }`. One whose cycle would end: 422 `ib-split-ends-other-run` with `{ runs }` (`endedBy`: the owner cannot accept for another run). Then the held-back refusal of step 5.
7. A removal that ends the removing run's cycle (with the split gone nothing is unanswered, so the books find the cycle ended) is refused with 409 `ib-cycle-ends` unless the DELETE's body carries `acceptCycleEnd: true` (422 `ib-cycle-end-blocked` for an end a day blocks).

An accepted end stores the split's removal and the closing (the open days' assumed fills, their `assumed` marks and a `close` record with `ended_cycle`) in one transaction (`priceSplitRepo.removeOwner` taking the closing: `removeOwner(ticker, effectiveOn, { runId, closing })`); a removal that ends nothing deletes the row alone.
- Code: `apps/server/src/domain/ib/owner-split-remove.ts` (`removeIbOwnerSplit`), `apps/server/src/domain/ib/split-others.ts` (`endedBy`), `apps/server/src/db/repos-bars.ts` (`removeOwner`)
- Tests: `apps/server/test/http-ib-owner-split-remove.test.ts`, `apps/server/test/http-ib-owner-split-ends.test.ts`, `apps/server/test/http-ib-owner-split-locks.test.ts`

## Pairs: the same split twice
An owner's row and a provider's row of `price_splits` of one ticker form a *pair* (`pairsOf`) when their ratios are equal in lowest terms (cross-multiplied in bigint), their days differ and lie within three trading days of each other (`near`) and the owner's row is not kept apart (`kept_apart`). An owner's row pairs with the nearest such provider's row (the earlier on a tie) and a provider's row with one owner's row only (the earlier owner's day first); the pairs come ascending by the owner's day. A run is *touched* by a pair when its latest cycle starts on or before the pair's later day (`touchedBy`; a run with no cycle is not touched), and *booked nothing between* (`bookedNothingBetween`) when no booked fill of its latest cycle (any source) is dated from the earlier day through the day before the later one and no correction other than its answer to the owner's day is dated from the earlier day through the later one (settle marks and assumed fills do not count). An owner's entry that would form a pair with a recorded provider's split is refused at entry (`ib-split-near-recorded`), so a pair only ever arises from a provider's record that comes after the owner's entry.
- Code: `apps/server/src/domain/ib/split-merge.ts` (`pairsOf`, `touchedBy`, `bookedNothingBetween`), `apps/server/src/domain/split-calendar.ts` (`near`)
- Tests: `apps/server/test/ib-split-merge-pairs.test.ts`, `apps/server/test/ib-split-merge.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 4)

## The automatic merge
`makeIbSplitMerge` is first in the `onRecorded` chain of `main.ts` (before the notice, so that the notice no longer points at an owner's row that was merged) and acts for a provider's record that did not replace an owner's split of the same day. It calls `autoMergeSplit` under every lock of the ticker (`withTickerLocks`; it is never called while a run lock is held, and no path that holds one records a provider's split). It merges, in one `priceSplitRepo.mergeOwner(ticker, ownerOn, providerOn, moves, close?)` transaction, when every touched run:
- booked nothing between;
- has no answer dated the provider's day in its latest cycle;
- has no move that would date an answer before its latest cycle (`strandsAnswers`);
- and, for a live run, has booked entries that pass the books check and the cycle-end check with the merge applied while its cycle does not end before or after it (`endsNow`; a live run whose latest cycle ended with no funds always asks). A closed run's answer moves unchecked.

The merge moves every live answer dated the owner's day (`mergeMoves`: the rule of `replaceableAnswer`) of every IB run on the ticker, whatever its status, to the provider's day, leaves an answer inside an ended cycle where it is (an ended cycle is locked, and nothing it shows reads the owner's row but the `laterSplits` remark, which then lists the provider's row) and deletes the owner's row. It moves no log row, so a row sent between the two days checks `same: false` afterwards. One message, `ib-split-merged` (kind `ib-split-merge` through `broadcastNotice`); a pair no run touches merges at once and is told. Otherwise nothing is moved or removed: the pair stands, both splits count, every touched run's plan is blocked `split-merge` (the 04:30 job treats it as it treats `split-expected`, see [waiting](split-expected.md#merge-and-books-blocks-wait-a-jump-holds)) and one message `ib-split-merge-ask` is sent. A provider's split recorded with no stored price before it is not announced, so `onRecorded` does not run for it and its pair blocks the touched runs until the owner decides.
- Code: `apps/server/src/wire/ib-split-merge.ts` (`makeIbSplitMerge`), `apps/server/src/domain/ib/split-merge-run.ts` (`autoMergeSplit`, `endsNow`, `answeredInLatest`), `apps/server/src/domain/ib/split-merge.ts` (`mergeMoves`, `mergedParts`, `strandsAnswers`), `apps/server/src/db/repos-bars.ts` (`mergeOwner`)
- Tests: `apps/server/test/ib-split-merge.test.ts`, `apps/server/test/ib-split-merge-ended.test.ts`, `apps/server/test/ib-split-merge-nofunds.test.ts`, `packages/telegram/test/splits-merge.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 4)

## The owner decides a pair
The owner decides on the run page (`IbSplitMergeBanner`, from `plan.splitBlock`: `ib.splitMerge.text` with "Same split: use {providerOn}" and "Two different splits", each with a confirm) by `POST /api/ib/runs/:id/splits/:ownerOn/merge` (`decideIbSplitMerge`) with `{ action: 'merge' | 'apart', acceptCycleEnd? }`; both actions answer 204. In order:
1. 404 `not found` for an unknown run or an `ownerOn` that is not a real day.
2. 422 `invalid-body` for any other body.
3. 404 `not found` for a day with no split of the ticker (either source) within three trading days of it; this read is made before the locks.
4. Under every lock of the ticker: 409 `ib-split-no-pair` when no pair has that owner's day (merged, kept apart or removed).

`apart` is `priceSplitRepo.keepApart(ticker, ownerOn)`: the pair is gone, both splits count, and the owner can still remove his own row while no run answered it.

`merge` is the same merge with the checks of a removal, in this order:
1. A run with a movable answer on the owner's day and an answer on the provider's day in its latest cycle makes the merge 409 `ib-split-merge-conflict` with `{ runs }` (the owner takes one answer back first).
2. The pressing run keeps its own refusal codes: the lock on the dates its merge writes (`ib-cycle-closed` or `ib-before-start` for a move that would date its answer before its latest cycle; none for a run with nothing to move), then the books check (`ib-settle-first` and `ib-split-answer-first` wait for step 4).
3. Another live run that passes before and fails after is 422 `ib-split-in-use` with `{ runs }` (so is any other run, closed too, whose answer the merge would date before its latest cycle); one whose cycle would end is 422 `ib-split-ends-other-run`.
4. The pressing run's held-back refusal, then its cycle-end check: its cycle end asks with 409 `ib-cycle-ends`. A pressing run whose latest cycle is ended already has no move and gets no cycle-end guard and no closing.

After the merge a run the pair touches that is held for a split the provider's day explains is released (`releaseExplainedSiblings`).
- Code: `apps/server/src/domain/ib/split-merge-run.ts` (`decideIbSplitMerge`, `planAll`), `apps/server/src/db/repos-bars.ts` (`keepApart`, `mergeOwner`), `apps/server/src/http/routes/ib-entries.ts` (`ibEntriesRouter`), `apps/web/src/components/ib/IbSplitMergeBanner.tsx`
- Tests: `apps/server/test/http-ib-split-merge.test.ts`, `apps/server/test/ib-split-merge-nofunds.test.ts`, `apps/web/src/components/ib/IbSplitMergeBanner.test.tsx`, `apps/web/src/pages/IbRunSplitMerge.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 4)

## Removed or legacy
- A dateless "no split" stored before decision 9 on an older cycle's split day keeps denying that split for its run; new ones store no row.
- Every owner's row stored before migration `0039` reads `kept_apart` false, so a pair already stored blocks the runs it touches until the owner decides.

## Known limits
See `docs/superpowers/followups/2026-12-05-ib-splits-followups.md` ("Known limits"):
- The automatic merge counts booked fills only: an unsettled assumed day between the two days does not stop it, and that day's assumed fills can change without a question.
- After a merge deletes the owner's row, an answer of an ended cycle dated the owner's day may no longer read as answering a split on `GET /corrections` (display only; no cycle figure changes).
