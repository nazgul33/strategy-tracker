# IB: Splits and answers
Scope: how an IB run assumes a recorded split, the owner's answers and their take-back, "fix shares and price" on the web and in Telegram, ratio mismatches, and the owner's split (entry, replace, ticker locks, other runs, removal). Pairs of an owner's and a provider's split and their merge are in [split-pairs.md](split-pairs.md).
Read with: [Split pairs](split-pairs.md), [Split holds](split-holds.md), [Expected splits](split-expected.md), [Writes](writes.md), [States](states-more.md#a-recorded-split-and-the-runs-answer).
Main code: `apps/server/src/domain/ib/splits.ts`, `apps/server/src/domain/ib/corrections.ts`, `apps/server/src/domain/ib/owner-split.ts`, `apps/server/src/domain/ib/owner-split-remove.ts`, `apps/server/src/domain/ib/ticker-locks.ts`, `apps/server/src/domain/ib/split-others.ts`

Elsewhere: `price_splits`, the recorder and the split notice in [shared/splits.md](../../shared/splits.md); closes read through the splits (`ibCloseAt`) in [engine.md](engine.md#a-stored-close-is-read-through-the-recorded-splits); message words and callbacks in [telegram.md](telegram.md) and [telegram-buttons.md](telegram-buttons.md).

## A recorded split of the latest cycle is assumed until answered
A recorded split dated within a run's latest cycle with no `split`, `manual` or `none` correction dated that day is assumed: a split correction with the recorded ratio is computed for the replay, never stored. The computed corrections have negative ids, never a stored id. When a run has several answers on one day, the one with the highest id counts. `splitStates` lists the recorded splits of the ticker dated on or after the latest cycle's start, oldest first, each with the run's answer (except a closed run's later splits, [left out](states-more.md#a-closed-run-as-a-record)); nothing is assumed in an earlier cycle. A `none` answer denies the split: the replay reads that split as `denied`. `assumedSplitViews` builds what the message, the run page and the log row show: the books of the split morning without and with each unanswered split.

A split rounds a fraction of a share down. The owner sets the broker's result with "fix shares and price": a `manual` correction for that day, with the cash paid for the fraction, if any ([its rules](writes.md#fix-shares-and-price-only-answers-a-split)). An assumed split that would take the booked entries' books below zero blocks the plan ([the books block](split-holds.md#the-books-block-and-ib-split-answer-first)).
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
6. A `none` that names no recorded split, on a run that is not held: `ib-no-split-hold`. Then the answer rules: `ib-manual-not-split` (a `manual` that answers neither a recorded split of its day nor an expected split, and covers no hold: [writes.md](writes.md#fix-shares-and-price-only-answers-a-split)) and `ib-none-not-hold` ([which answer covers a hold](split-holds.md#which-answer-covers-a-hold)).
7. Another ratio in the body: `ib-split-mismatch`.
8. The books check and the cycle-end check, except for a `none` marker that names no recorded split. A split answer, a correction or an owner's split that would end its cycle asks first ([409 `ib-cycle-ends`](writes.md#a-write-that-ends-the-cycle), nothing stored: the owner's split checks before it records anything).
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

The checks run in the order of decision 14 of `docs/superpowers/specs/2026-12-04-ib-fills-vs-assumed-design.md`:
1. The run (404).
2. The body, parsed before the split rules: its date (`invalid-date`, `correction-date-in-future`, `ib-split-not-trading-day` for a day the market is closed), then its ratio (`invalid-ratio`; each part 1 to `MAX_SPLIT_PART`, reduced to lowest terms).
3. The lock (`landing`: `ib-before-start`, `ib-cycle-closed`), `ib-end-morning-closed` ([the end morning](#a-correction-dated-the-end-morning)), then [the bound](#a-split-is-dated-no-earlier-than-the-first-fill): 422 `ib-split-before-fills`.
4. A day with a split row: `ib-split-recorded`. An entry of the same ratio in lowest terms within three trading days (`near`) of a recorded provider's split: 422 `ib-split-near-recorded` (it would only pair with it: the owner answers that split instead).
5. The run's earlier answer for that day ([replacing an answer](#replacing-an-earlier-answer)).
6. The books check (`checkWrite`) on the result with the old answer gone; two of its codes wait ([below](#other-runs-on-the-ticker)).
7. The other runs on the ticker ([below](#other-runs-on-the-ticker)): `ib-split-breaks-run`; then the held-back refusal of step 6.
8. The cycle-end check (409 `ib-cycle-ends`, `acceptCycleEnd`).

Then one transaction, `priceSplitRepo.recordOwner(split, { entry, replaceId, closing })`, writes the owner's row, deletes the replaced answer, inserts the new `split` correction (the note typed with the entry is stored on it in every case) and the closing, and answers `{ recorded, correctionId }`; `recorded` false (another writer recorded a split for that day after the parts were read) is `ib-split-recorded`. After it, a hold the answer covers is released (`releaseSplitHold`) and so are [the siblings' holds the split explains](split-holds.md#a-recorded-split-releases-the-holds-it-explains). A provider's later report of the same day replaces the owner's row, with the usual refresh (`docs/agentic_dev/shared/splits.md`).
- Code: `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`, `parseOwnerSplit`), `apps/server/src/db/repos-price-splits.ts` (`recordOwner`), `apps/server/src/domain/split-calendar.ts` (`near`, `sameRatio`)
- Tests: `apps/server/test/http-ib-owner-split.test.ts`, `apps/server/test/http-ib-owner-split-guards.test.ts`, `apps/server/test/db-price-splits-owner.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 4, "A split entered by hand"), `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decisions 12 and 13)

## Replacing an earlier answer
A `split`, `manual` or `none` correction of the run dated the entered day is named in 409 `ib-split-answer-exists` (`{ answer: { id, kind, effectiveOn, ratioNum, ratioDen, shares, avgPrice, amountCents } }`, prices as decimal strings, `IbAnswerExistsError`) and nothing is written, unless the body repeats the entry with `replaceAnswer` set to that answer's id (any other value is the same 409). The answer may be replaced when `replaceableAnswer` says so: dated inside the latest cycle (not before its start, the cycle not ended) and not the answer an ended cycle stands on (`cycleEndedBySplit`). Markers and answers given to a hold or to an expected split are included (`removeIbSplitAnswer`'s rule would refuse them). Otherwise: 422 `ib-cycle-closed`. A confirm whose named answer was taken back between the 409 and the confirm records the split as a fresh entry and answers `replaced: null`.

On the web `IbSplitDialog` answers the 409 with a confirm step that names the answer (`ib.split.replaceText`, `ib.split.answerNone`, `ib.split.answerSplit`; a manual answer is worded by `manualText` with its cash and for 0 shares, as the Corrections tab does): "Replace" (the same post with `replaceAnswer`, through `useCycleEndAccept`) or Cancel.
- Code: `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`, `existingOf`), `apps/server/src/domain/ib/replaceable-answer.ts` (`replaceableAnswer`), `apps/server/src/domain/ib/write-errors.ts` (`IbAnswerExistsError`), `apps/web/src/components/ib/IbSplitDialog.tsx`
- Tests: `apps/server/test/http-ib-owner-split-replace.test.ts`, `apps/web/src/components/ib/IbSplitDialogReplace.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 2)

## Every run on the ticker is locked
The entry, the removal and the merge of an owner's split lock every IB run on the ticker. `withTickerLocks` lists the runs on the ticker (`normTicker`, every status) without a lock, takes [`withRunLocks`](../../shared/runs-and-locks.md#withrunlocks-several-runs-ids-ascending) over the entering run and all of them, and lists again inside. When a run on the ticker appeared that is not locked, it lets the locks go and starts again: three tries (`TICKER_LOCK_TRIES`), then 409 `ib-try-again`. Inside it nothing calls `withRunLock` for a run held (the lock is not reentrant), and a fill or an answer booked on another run waits for the check.
- Code: `apps/server/src/domain/ib/ticker-locks.ts` (`withTickerLocks`, `TICKER_LOCK_TRIES`), `apps/server/src/domain/run-lock.ts` (`withRunLocks`)
- Tests: `apps/server/test/ib-ticker-locks.test.ts`, `apps/server/test/run-lock.test.ts`, `apps/server/test/http-ib-owner-split-locks.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 13)

## Other runs on the ticker
The other runs on the ticker that count on the split's date (`countsOn`: active and paused ones, and a closed run whose `closedOn` is on or after it, read as of its close date: [a closed run as a record](states-more.md#a-closed-run-as-a-record)) assume the owner's split, or read it through the answer they already have for that day. Each is read under its lock (`partsOn`), and one that passes the books check and the cycle-end check on its booked entries before the split and fails with it refuses the entry: 422 `ib-split-breaks-run` with `{ runs }`, ascending ids (`IbSplitOthersError(code, runs)`, answered by `ibFail`; `brokenBy`: a run that failed before is not the change's fault, and only the latest cycle is read). The entering run keeps its own failures' codes (`ib-negative-shares`, `ib-fill-after-cycle-end` and the rest), which answer at once; the ones the owner clears on that run (`ib-settle-first`, `ib-split-answer-first`) wait until the other runs have been checked (`refusedUntilSettled`), so a sibling's refusal is the one that stays. An entry cannot end another run's cycle by itself: that run assumes the split, and an end that rests on an unanswered split is no end ([writes.md](writes.md)).

The web words the refusals that name runs with the run ids (`splitErrText`, `ibErr.*` with `{runs}`); one whose body names no runs words `{runs}` as a dash.
- Code: `apps/server/src/domain/ib/split-others.ts` (`partsOn`, `holds`, `brokenBy`, `refusedUntilSettled`), `apps/server/src/domain/ib/write-errors.ts` (`IbSplitOthersError`), `apps/web/src/components/ib/splitErrText.ts` (`splitErrText`, `splitRunsText`)
- Tests: `apps/server/test/ib-split-others.test.ts`, `apps/server/test/http-ib-owner-split-closed.test.ts`, `apps/server/test/http-ib-owner-split-siblings.test.ts`, `apps/server/test/http-ib-owner-split-assumed.test.ts`, `apps/web/src/components/ib/splitErrText.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 12)

## A split is dated no earlier than the first fill
An owner's split (`enterIbSplit`, the only path that writes an owner's row: the web and its replace step; Telegram has no entry) is dated no earlier than `earliestSplitDay` of the entering run and the other live runs on the ticker, else 422 `ib-split-before-fills` with `{ error, earliest }` (`IbSplitTooEarlyError`, answered by `ibFail`) before anything is written. A run's bound:
- the first date of a fill in its latest cycle's shown books (`sliceOf`: booked fills and the assumed fills that count), else that cycle's start date (a run with no fill yet still bounds, so a split can be entered on a run with no shares, as a hold asks);
- a run whose latest cycle the replay to the order day finds ended on M (`endMorningOfSlice`, the one reader the pending list and the settle share: a replay that throws a `RangeError`, such as a cycle that starts after the order day, finds no end, so the run bounds by its first fill or start and the entry is no 500) counts from M when `nextCycleAt` answers a next cycle (the one a read would open, so no cycle row is written for another run), as it is while the end waits on an assumption (its first fill), and not at all when it ended with no funds for a next cycle;
- a closed run does not count; the entering run's own parts are already opened by `beginWrite`.

A date on the first fill day itself is allowed (the split counts before that day's fills). "Split as assumed", "fix shares and price" and "no split" are answers, not owner's splits, and are not bounded. The web words it with the date (`IbSplitDialog`, `ibErr.ib-split-before-fills`, `{date}` from the body's `earliest`).
- Code: `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`, `earliestSplitDay`), `apps/server/src/domain/ib/entry.ts` (`endMorningOfSlice`), `apps/server/src/domain/ib/write-errors.ts` (`IbSplitTooEarlyError`), `apps/server/src/http/routes/ib-entries.ts` (`ibFail`), `apps/server/src/domain/ib/cycles.ts` (`nextCycleAt`), `apps/web/src/components/ib/IbSplitDialog.tsx`
- Tests: `apps/server/test/http-ib-owner-split-bound.test.ts`, `apps/server/test/http-ib-owner-split-bound-replay.test.ts`, `apps/server/test/http-ib-owner-split.test.ts`, `apps/web/src/components/ib/IbSplitDialogBound.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-08-ib-cycle-bounds-design.md` (decision 11)

## Removing an owner's split
An owner's split no IB run has answered can be removed (`removeIbOwnerSplit`, `DELETE /api/ib/runs/:id/splits/:date`, 204). It is a write like the others and takes the same ticker locks. In order:
1. 404 `not found` for a day with no split row.
2. The lock (`landing`): `ib-before-start` for a split dated before the first cycle, `ib-cycle-closed` for one in an ended cycle or before the latest cycle's start.
3. A provider's row: `ib-split-not-removable`.
4. A split any IB run on the ticker has answered, whatever that run's status: `ib-split-answered`.
5. The removing run is checked as a write of the split's day and keeps its own codes; `ib-settle-first` and `ib-split-answer-first` wait (`refusedUntilSettled`).
6. Another run that counts on the split's date and passes before and fails after: 422 `ib-split-in-use` with `{ runs }`. One whose cycle would end: 422 `ib-split-ends-other-run` with `{ runs }` (`endedBy`: the owner cannot accept for another run). Then the held-back refusal of step 5.
7. A removal that ends the removing run's cycle (with the split gone nothing is unanswered, so the books find the cycle ended) is refused with 409 `ib-cycle-ends` unless the DELETE's body carries the 409's token as `acceptCycleEnd` (422 `ib-cycle-end-blocked` for an end a day blocks).
8. The delete: `priceSplitRepo.removeOwner` deletes the owner's row of that day. An accepted end stores the split's removal and the closing (the open days' assumed fills, their `assumed` marks and a `close` record with `ended_cycle`) in one transaction (`removeOwner(ticker, effectiveOn, { runId, closing })`); a removal that ends nothing deletes the row alone. When `removeOwner` answers false (no owner's row of that day was left to delete, as after a provider's record replaced it meanwhile), the removal is 422 `ib-split-not-removable` and nothing is stored.
- Code: `apps/server/src/domain/ib/owner-split-remove.ts` (`removeIbOwnerSplit`), `apps/server/src/domain/ib/split-others.ts` (`endedBy`), `apps/server/src/db/repos-price-splits.ts` (`removeOwner`)
- Tests: `apps/server/test/http-ib-owner-split-remove.test.ts`, `apps/server/test/http-ib-owner-split-ends.test.ts`, `apps/server/test/http-ib-owner-split-locks.test.ts`

## Fix shares and price on the web and in Telegram
The Corrections tab's "set to" cell reads `ib.corrManualCash` when `amountCents` is set (`manualText`; a 0-share answer has no price and reads `ib.corrManualCashOnly`, "0 shares, cash $12.34", or `ib.corrManualNoShares`, "no shares", without cash), and `IbManualDialog` has the optional field "Cash received for the fraction" (`ib.manual.cash`) and allows 0 shares when it is filled. The one-press "Split as assumed" offers no cash. An assumed split that takes the last share is worded with its own line that points at "fix shares and price" with the cash: in Telegram [the emptied forms](telegram-buttons.md#assumed-splits-and-ratio-mismatches), on the web `ib.splitAssumed.textEmptied` and `textOwnerEmptied` (`IbSplitBanner`). The Corrections tab has no "Fix shares and price" button: the three places that answer a split have it (`IbHoldBanner`, `IbSplitBanner`, `IbExpectedSplitBanner`).
- Code: `apps/web/src/components/ib/ibEntryText.ts` (`correctionSetText`, `manualText`, `splitAnswerText`, `assumedSplitKey`), `apps/web/src/components/ib/IbManualDialog.tsx` (`IbManualDialog`), `packages/telegram/src/ib-assumed.ts`
- Tests: `apps/web/src/components/ib/IbManualDialogCash.test.tsx`, `apps/web/src/components/ib/ibEntryTextManual.test.ts`, `packages/telegram/test/ib-assumed-emptied.test.ts`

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
- Owner's splits stored before the bound stay as they are, and a split dated before every run that could take it back stays for good: `docs/superpowers/followups/2026-12-08-ib-cycle-bounds-followups.md`.

## Removed or legacy
- Web `ib.split.answerManual` is gone; `splitAnswerText` reads `ib.corrManualCash*`.
- A dateless "no split" stored before decision 9 on an older cycle's split day keeps denying that split for its run; new ones store no row.
