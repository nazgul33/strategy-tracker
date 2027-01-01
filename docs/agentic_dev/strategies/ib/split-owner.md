# IB: The owner's split
Scope: the split the owner enters by hand: its entry, the replace step, the lock on every run of the ticker, the other runs it names, the date floor of the first fill, and its removal. The assumed split, the answers, their take-back and the correction dated the end morning are in [splits.md](splits.md).
Read with: [Splits and answers](splits.md), [Split pairs](split-pairs.md), [Split holds](split-holds.md), [Writes](writes.md).
Main code: `apps/server/src/domain/ib/owner-split.ts`, `apps/server/src/domain/ib/owner-split-remove.ts`, `apps/server/src/domain/ib/ticker-locks.ts`, `apps/server/src/domain/ib/split-others.ts`, `apps/server/src/domain/ib/replaceable-answer.ts`

## The owner enters a split
The owner can enter a split by hand (`enterIbSplit`, `POST /api/ib/runs/:id/splits`): it is recorded with source `owner` and answered for that run with a split correction; no stored price changes, and the replay divides the closes before it for the mornings from it on. The route answers 201 `{ id, applied: true, replaced }` (`applied` is always true, kept for the web and the tests; `replaced` is the id of the answer it replaced, or null).

The checks run in the order of decision 14 of `docs/superpowers/specs/2026-12-04-ib-fills-vs-assumed-design.md`:
1. The run (404), then a closed run: 409 `ib-run-closed`.
2. The body, parsed before the split rules: its date (`invalid-date`, `correction-date-in-future`, `ib-split-not-trading-day` for a day the market is closed), then its ratio (`invalid-ratio`; each part 1 to `MAX_SPLIT_PART`, reduced to lowest terms), then the note (`invalid-note`).
3. The lock (`landing`: `ib-before-start`, `ib-cycle-closed`), `ib-end-morning-closed` ([the end morning](splits.md#a-correction-dated-the-end-morning)), then [the bound](#a-split-is-dated-no-earlier-than-the-first-fill): 422 `ib-split-before-fills`.
4. A day with a split row: `ib-split-recorded`. An entry of the same ratio in lowest terms within three trading days (`near`) of a recorded provider's split: 422 `ib-split-near-recorded` (it would only pair with it: the owner answers that split instead).
5. The run's earlier answer for that day ([replacing an answer](#replacing-an-earlier-answer)).
6. The books check (`checkWrite`) on the result with the old answer gone; two of its codes wait ([below](#other-runs-on-the-ticker)).
7. The other runs on the ticker ([below](#other-runs-on-the-ticker)): `ib-split-breaks-run`; then the held-back refusal of step 6.
8. The cycle-end check (409 `ib-cycle-ends`, `acceptCycleEnd`; 422 `ib-cycle-end-blocked` for an end a day blocks).

Then one transaction, `priceSplitRepo.recordOwner(split, { entry, replaceId, closing })`, writes the owner's row, deletes the replaced answer, inserts the new `split` correction (the note typed with the entry is stored on it in every case) and the closing, and answers `{ recorded, correctionId }`; `recorded` false (another writer recorded a split for that day after the parts were read) is `ib-split-recorded`. After it, a hold the answer covers is released (`releaseSplitHold`) and so are [the siblings' holds the split explains](split-holds.md#a-recorded-split-releases-the-holds-it-explains). The route then [cancels the day](day-cancel.md#a-split-cancels-the-day) of each run on the ticker whose sent orders the books no longer give, and sends [the waiting orders](split-after.md#the-waiting-orders-sender). A provider's later report of the same day replaces the owner's row, with the usual refresh (`docs/agentic_dev/shared/splits.md`).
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
The other runs on the ticker that count on the split's date (`countsOn`: active and paused ones, and a closed run whose `closedOn` is on or after it, read as of its close date: [a closed run as a record](closed-run.md#a-closed-run-as-a-record)) assume the owner's split, or read it through the answer they already have for that day. Each is read under its lock (`partsOn`), and one that passes the books check and the cycle-end check on its booked entries before the split and fails with it refuses the entry: 422 `ib-split-breaks-run` with `{ runs }`, ascending ids (`IbSplitOthersError(code, runs)`, answered by `ibFail`; `brokenBy`: a run that failed before is not the change's fault, and only the latest cycle is read). The entering run keeps its own failures' codes (`ib-negative-shares`, `ib-fill-after-cycle-end` and the rest), which answer at once; the ones the owner clears on that run (`ib-settle-first`, `ib-split-answer-first`) wait until the other runs have been checked (`refusedUntilSettled`), so a sibling's refusal is the one that stays. An entry cannot end another run's cycle by itself: that run assumes the split, and an end that rests on an unanswered split is no end ([writes.md](writes.md)).

The web words the refusals that name runs with the run ids (`splitErrText`, `ibErr.*` with `{runs}`); one whose body names no runs words `{runs}` as a dash.
- Code: `apps/server/src/domain/ib/split-others.ts` (`partsOn`, `holds`, `brokenBy`, `refusedUntilSettled`), `apps/server/src/domain/ib/write-errors.ts` (`IbSplitOthersError`), `apps/web/src/components/ib/splitErrText.ts` (`splitErrText`, `splitRunsText`)
- Tests: `apps/server/test/ib-split-others.test.ts`, `apps/server/test/http-ib-owner-split-closed.test.ts`, `apps/server/test/http-ib-owner-split-siblings.test.ts`, `apps/server/test/http-ib-owner-split-assumed.test.ts`, `apps/web/src/components/ib/splitErrText.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 12)

## A split is dated no earlier than the first fill
An owner's split (`enterIbSplit`, the only path that writes an owner's row: the web and its replace step; Telegram has no entry) is dated no earlier than `earliestSplitDay` of the entering run and the other live runs on the ticker, else 422 `ib-split-before-fills` with `{ error, earliest }` (`IbSplitTooEarlyError`, answered by `ibFail`) before anything is written. A run's bound:
- the first date of a fill in its latest cycle's shown books (`sliceOf`: booked fills and the assumed fills that count), else that cycle's start date (a run with no fill yet still bounds, so a split can be entered on a run with no shares, as a hold asks);
- a run whose latest cycle the replay to the order day finds ended on M (`endMorningOfSlice`, the one reader the waiting rows' closed-cycle check and the settle share: a replay that throws a `RangeError`, such as a cycle that starts after the order day, finds no end, so the run bounds by its first fill or start and the entry is no 500) counts from M when `nextCycleAt` answers a next cycle (the one a read would open, so no cycle row is written for another run), as it is while the end waits on an assumption (its first fill), and not at all when it ended with no funds for a next cycle;
- a closed run does not count; the entering run's own parts are already opened by `beginWrite`.

A date on the first fill day itself is allowed (the split counts before that day's fills). "Split as assumed", "fix shares and price" and "no split" are answers, not owner's splits, and are not bounded. The web words it with the date (`IbSplitDialog`, `ibErr.ib-split-before-fills`, `{date}` from the body's `earliest`).
- Code: `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`, `earliestSplitDay`), `apps/server/src/domain/ib/entry.ts` (`endMorningOfSlice`), `apps/server/src/domain/ib/write-errors.ts` (`IbSplitTooEarlyError`), `apps/server/src/http/routes/ib-entries.ts` (`ibFail`), `apps/server/src/domain/ib/cycles.ts` (`nextCycleAt`), `apps/web/src/components/ib/IbSplitDialog.tsx`
- Tests: `apps/server/test/http-ib-owner-split-bound.test.ts`, `apps/server/test/http-ib-owner-split.test.ts`, `apps/web/src/components/ib/IbSplitDialogBound.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-08-ib-cycle-bounds-design.md` (decision 11)

## Removing an owner's split
An owner's split no IB run has answered can be removed (`removeIbOwnerSplit`, `DELETE /api/ib/runs/:id/splits/:date`, 204). It is a write like the others and takes the same ticker locks. In order:
1. A closed run: 409 `ib-run-closed`; then 404 `not found` for a day with no split row.
2. The lock (`landing`): `ib-before-start` for a split dated before the first cycle, `ib-cycle-closed` for one in an ended cycle or before the latest cycle's start.
3. A provider's row: `ib-split-not-removable`.
4. A split any IB run on the ticker has answered, whatever that run's status: `ib-split-answered`.
5. The removing run is checked as a write of the split's day and keeps its own codes; `ib-settle-first` and `ib-split-answer-first` wait (`refusedUntilSettled`).
6. Another run that counts on the split's date and passes before and fails after: 422 `ib-split-in-use` with `{ runs }`. One whose cycle would end: 422 `ib-split-ends-other-run` with `{ runs }` (`endedBy`: the owner cannot accept for another run). Then the held-back refusal of step 5.
7. A removal that ends the removing run's cycle (with the split gone nothing is unanswered, so the books find the cycle ended) is refused with 409 `ib-cycle-ends` unless the DELETE's body carries the 409's token as `acceptCycleEnd` (422 `ib-cycle-end-blocked` for an end a day blocks).
8. The delete: `priceSplitRepo.removeOwner` deletes the owner's row of that day. An accepted end stores the split's removal and the closing (the assumed fills of the days before the end morning, an `assumed` mark for each of those days and a `close` record with `ended_cycle`) in one transaction (`removeOwner(ticker, effectiveOn, { runId, closing })`); a removal that ends nothing deletes the row alone. When `removeOwner` answers false (no owner's row of that day was left to delete, as after a provider's record replaced it meanwhile), the removal is 422 `ib-split-not-removable` and nothing is stored.

After the delete the route [cancels the day](day-cancel.md#a-split-cancels-the-day) of each run on the ticker whose orders fixed for today stand on the removed split, then sends the waiting orders.
- Code: `apps/server/src/domain/ib/owner-split-remove.ts` (`removeIbOwnerSplit`), `apps/server/src/domain/ib/split-others.ts` (`endedBy`), `apps/server/src/db/repos-price-splits.ts` (`removeOwner`)
- Tests: `apps/server/test/http-ib-owner-split-remove.test.ts`, `apps/server/test/http-ib-owner-split-ends.test.ts`, `apps/server/test/http-ib-owner-split-locks.test.ts`

## Known limits
- Owner's splits stored before the bound stay as they are, and a split dated before every run that could take it back stays for good: `docs/superpowers/followups/2026-12-08-ib-cycle-bounds-followups.md`.
