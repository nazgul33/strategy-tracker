# IB: Split pairs and their merge
Scope: a pair of an owner's and a provider's split of one ratio (the same split twice), the runs it touches, the automatic merge after a provider's record, and the owner's decision on the run page (merge or keep apart).
Read with: [Splits and answers](splits.md), [Split holds](split-holds.md), [Expected splits](split-expected.md), [States](states-more.md#an-owners-split-and-its-pair).
Main code: `apps/server/src/domain/ib/split-merge.ts`, `apps/server/src/domain/ib/split-merge-run.ts`, `apps/server/src/wire/ib-split-merge.ts`, `apps/web/src/components/ib/IbSplitMergeBanner.tsx`

## Pairs: the same split twice
An owner's row and a provider's row of `price_splits` of one ticker form a *pair* (`pairsOf`) when their ratios are equal in lowest terms (cross-multiplied in bigint), their days differ and lie within three trading days of each other (`near`) and the owner's row is not kept apart (`kept_apart`). An owner's row pairs with the nearest such provider's row (the earlier on a tie) and a provider's row with one owner's row only (the earlier owner's day first); the pairs come ascending by the owner's day. A run is *touched* by a pair when its latest cycle starts on or before the pair's later day (`touchedBy`; a run with no cycle is not touched), and *booked nothing between* (`bookedNothingBetween`) when no booked fill of its latest cycle (any source) is dated from the earlier day through the day before the later one and no correction other than its answer to the owner's day is dated from the earlier day through the later one (settle marks and assumed fills do not count). An owner's entry that would form a pair with a recorded provider's split is [refused at entry](split-owner.md#the-owner-enters-a-split), so a pair only ever arises from a provider's record that comes after the owner's entry.
- Code: `apps/server/src/domain/ib/split-merge.ts` (`pairsOf`, `touchedBy`, `bookedNothingBetween`), `apps/server/src/domain/split-calendar.ts` (`near`)
- Tests: `apps/server/test/ib-split-merge-pairs.test.ts`, `apps/server/test/ib-split-merge.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 4)

## The automatic merge
`makeIbSplitMerge` is the first step [after a record](../../shared/splits.md#what-follows-a-record) and acts for a provider's record that did not replace an owner's split of the same day (it reads `ctx.replacedOwner` of the `RecordedContext` it is handed); it also runs for a quiet record and for an amendment (a provider's row that took another ratio: [the recorder](../../shared/splits.md#the-recorder)), whose new ratio may form a pair. It calls `autoMergeSplit` under every lock of the ticker (`withTickerLocks`; it is never called while a run lock is held, and no path that holds one records a provider's split). It merges, in one `priceSplitRepo.mergeOwner(ticker, ownerOn, providerOn, moves, close?)` transaction, when every touched run:
- booked nothing between;
- has no answer dated the provider's day in its latest cycle;
- has no move that would date an answer before its latest cycle (`strandsAnswers`);
- and, counting for the pair, has no move of a split or manual answer onto the provider's day when its latest cycle starts there and the cycle before held shares (`movesOntoEndMorning`: that answer would belong to the ended cycle);
- and, for a run that counts for the pair (`countsOn` the pair's earlier day: an active or paused run, and a closed run whose `closedOn` is on or after it), has booked entries that pass the books check and the cycle-end check with the merge applied while its cycle ends on the same morning with and without it (`endMorningOf`: no end either way, or the same morning, so a run whose latest cycle ended with no funds merges), each judged at the order day the run is read as of (`asOfDay`);
- and moves no answer of a closed run onto a day after its close date (`movesPastClose`); a closed run with no answer to move assumes the split and is checked like a live run: if its books pass, the merge goes through. A run closed before the pair's earlier day is not counted: it gets no books check, and only the first three conditions apply to it ([a closed run as a record](closed-run.md#a-closed-run-as-a-record)).

The merge moves every live answer dated the owner's day (`mergeMoves`: the rule of `replaceableAnswer`) of every IB run on the ticker, whatever its status, to the provider's day, leaves an answer inside an ended cycle where it is (an ended cycle is locked; what reads the owner's row for it is display only: the `laterSplits` remark, which then lists the provider's row, `answersSplit` on `GET /corrections` and a log row's check) and deletes the owner's row. It moves no log row, so a row sent between the two days can check `same: false` afterwards. One message, `ib-split-merged` (kind `ib-split-merge` through `broadcastNotice`); a pair no run touches merges at once and is told. Otherwise nothing is moved or removed: the pair stands, both splits count, every touched run's plan reads `split-merge` unless an [earlier blocked value](states-plan.md#plan-blocked) holds ([the 04:30 job waits](split-expected.md#merge-and-books-blocks-wait-a-jump-holds)) and one message `ib-split-merge-ask` is sent. The merge runs after every provider's record that did not replace an owner's row, one [recorded alone](../../shared/splits.md#what-follows-a-record) (no stored price before it) included, so a pair it forms is merged or asked about at once.
- Code: `apps/server/src/wire/ib-split-merge.ts` (`makeIbSplitMerge`), `apps/server/src/domain/ib/split-merge-run.ts` (`autoMergeSplit`, `endMorningOf`, `answeredInLatest`, `movesPastClose`, `movesOntoEndMorning`), `apps/server/src/domain/ib/split-merge.ts` (`mergeMoves`, `mergedParts`, `strandsAnswers`), `apps/server/src/db/repos-price-splits.ts` (`mergeOwner`)
- Tests: `apps/server/test/ib-split-merge.test.ts`, `apps/server/test/ib-split-merge-closed.test.ts`, `apps/server/test/ib-split-merge-ended.test.ts`, `apps/server/test/ib-split-merge-nofunds.test.ts`, `packages/telegram/test/splits-merge.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 4)

## The owner decides a pair
The owner decides on the run page (`IbSplitMergeBanner`, from `plan.splitBlock`: `ib.splitMerge.text` with "Same split: use {providerOn}" and "Two different splits", each with a confirm) by `POST /api/ib/runs/:id/splits/:ownerOn/merge` (`decideIbSplitMerge`) with `{ action: 'merge' | 'apart', acceptCycleEnd? }`; both actions answer 204. In order:
1. 404 `not found` for an unknown run or an `ownerOn` that is not a real day.
2. 422 `invalid-body` for any other body.
3. 404 `not found` for a day with no split of the ticker (either source) within three trading days of it; this read is made before the locks.
4. Under every lock of the ticker: 409 `ib-run-closed` for a closed run, then 409 `ib-split-no-pair` when no pair has that owner's day (merged, kept apart or removed).

`apart` is `priceSplitRepo.keepApart(ticker, ownerOn)`: the pair is gone, both splits count, and the owner can still remove his own row while no run answered it. Removing it (`DELETE /api/ib/runs/:id/splits/:date`) dissolves a pair too, and a run that was skipped `split-merge` on it gets its orders at once ([the sender's callers](split-after.md#the-waiting-orders-sender)).

`merge` is the same merge with the checks of a removal, in this order:
First, a counted run whose answer would move onto the morning the cycle before ended on makes it 422 `ib-end-morning-closed` (`movesOntoEndMorning`, as in the automatic merge). Then:

1. A run with a movable answer on the owner's day and an answer on the provider's day in its latest cycle makes the merge 409 `ib-split-merge-conflict` with `{ runs }` (the owner takes one answer back first).
2. The pressing run keeps its own refusal codes: the lock on the dates its merge writes (`ib-cycle-closed` or `ib-before-start` for a move that would date its answer before its latest cycle; none for a run with nothing to move), then its write checks (`checkWrite`: books, cycle end, settle-first; `ib-settle-first` and `ib-split-answer-first` wait for step 4).
3. Another run that counts for the pair (a closed one up to its close date) and passes before and fails after is 422 `ib-split-in-use` with `{ runs }` (so is any other run, closed too, whose answer the merge would date before its latest cycle, and a counted closed run whose answer the merge would move onto a day after its close date); one whose cycle would end is 422 `ib-split-ends-other-run`.
4. The pressing run's held-back refusal, then its cycle-end check: its cycle end asks with 409 `ib-cycle-ends`, or is 422 `ib-cycle-end-blocked` when a day before the end cannot be booked. A pressing run whose latest cycle is ended already has no move and gets no cycle-end guard and no closing.

After the merge a run the pair touches that is held for a split the provider's day explains is released (`releaseExplainedSiblings`). After either action, once the decision is stored and under no lock, the route sends the orders of the runs a morning skipped today, whatever the reason ([the waiting orders' sender](split-after.md#the-waiting-orders-sender), label `a pair decided`); the answer stays 204.
A 409 `ib-split-no-pair` closes the question and reads the page again; its words ("This was decided already.") stay in the banner's place until the owner sends again or a merge question comes back.
- Code: `apps/server/src/domain/ib/split-merge-run.ts` (`decideIbSplitMerge`, `planAll`), `apps/server/src/db/repos-price-splits.ts` (`keepApart`, `mergeOwner`), `apps/server/src/http/routes/ib-entries.ts` (`ibEntriesRouter`), `apps/web/src/components/ib/IbSplitMergeBanner.tsx`
- Tests: `apps/server/test/http-ib-split-merge.test.ts`, `apps/server/test/ib-split-merge-closed.test.ts`, `apps/server/test/http-ib-owner-answers-send.test.ts`, `apps/server/test/ib-split-merge-nofunds.test.ts`, `apps/web/src/components/ib/IbSplitMergeBanner.test.tsx`, `apps/web/src/pages/IbRunSplitMerge.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 4)

## Removed or legacy
- Every owner's row stored before migration `0039` reads `kept_apart` false, so a pair already stored blocks the runs it touches until the owner decides.

## Known limits
See `docs/superpowers/followups/2026-12-05-ib-splits-followups.md` ("Known limits"):
- The automatic merge counts booked fills only: an unsettled assumed day between the two days does not stop it, and that day's assumed fills can change without a question.
- After a merge deletes the owner's row, an answer of an ended cycle dated the owner's day may no longer read as answering a split on `GET /corrections` (display only; no cycle figure changes).
