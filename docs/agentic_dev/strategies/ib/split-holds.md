# IB: Split holds, the plan's split block and the pre-market jump
Scope: an IB run held for a suspected split (its three triggers, the answers that cover it, the splits that explain it, its view), the plan's split block (merge, books, jump), the pre-market jump hold and the fractional notice.
Read with: [Splits and answers](splits.md), [Runs blocked by an expected split](split-expected.md), [The 04:30 job](morning.md), [Reference price](reference.md), [Split pairs](split-pairs.md), [States](states-more.md#hold).
Main code: `apps/server/src/domain/ib/split-hold.ts`, `apps/server/src/domain/ib/split-hold-rule.ts`, `apps/server/src/domain/ib/split-check.ts`, `apps/server/src/domain/ib/split-block.ts`, `apps/server/src/domain/ib/corrections.ts`, `apps/server/src/wire/ib-after-split.ts`, `apps/server/src/wire/ib-split-jump.ts`, `apps/server/src/wire/ib-split-fraction.ts`, `packages/strategies/src/ib/math.ts`

The texts of the hold, jump and fraction messages are in [telegram.md](telegram.md#split-hold-fraction-and-merge-messages).

## A split hold and what raised it
A split hold is a run with `holdReason` `split-suspected` and an open `ib_holds` row with that reason. The row says what raised it: `split_trigger` (ENUM `closes`, `missing`, `premarket`) and `price_before` and `price_after` (the two prices compared, in myriadths, as compared; null for a close that is missing), from migration `0039`. `pauseForSplit(repos, id, today, evidence)` writes it (`IbHoldEvidence`): under the run lock, the run's status, the hold from today and a `paused` log row (`logPaused`: the plan of today read with no stored reference, so it holds no jump block); it does nothing for a run that is no longer active. With orders fixed for today the day is [cancelled](day-cancel.md#a-split-cancels-the-day) in [one write](day-cancel.md#one-write-for-mark-row-and-hold) with the status and the hold, and `pauseForSplit` answers the run and what the cancel logged, whose send turn the caller ends. Three triggers raise it:
- `closes`: the safety net of the 04:30 job ([below](#the-safety-net-of-the-0430-job)).
- `missing`: from the 07:00 pass (a `retry` or `final` pass), neither close is stored while an older one is.
- `premarket`: the pre-market jump ([below](#the-pre-market-jump)).

While a run is held, `PATCH /api/ib/runs/:id` to `active` is refused with 409 `ib-split-hold`: a split hold ends only by [an answer that covers it](#which-answer-covers-a-hold), by [a recorded split that explains it](#a-recorded-split-releases-the-holds-it-explains) or by closing the run.
- Code: `apps/server/src/domain/ib/split-hold.ts` (`pauseForSplit`, `logPaused`), `apps/server/src/domain/ib/repo-types-day.ts` (`IbHoldEvidence`), `apps/server/src/domain/ib/runs.ts` (`setIbStatus`)
- Tests: `apps/server/test/ib-split-hold-evidence.test.ts`, `apps/server/test/db-ib-holds-evidence.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 7)

## The safety net of the 04:30 job
On each pass, after the pending-split and expected-split checks and before the last-close check, the 04:30 job runs `splitSuspected` for an active run on the closes of the two trading days before today, `prev2` and `prev` (a missing close of `prev` is fetched once per ticker in the pass, [step 5 of the pass](morning.md#how-a-pass-serves-one-run), first). It suspects a split when the two closes fall in a split band (`splitBand`), or when neither is stored while an older close is (only on a `retry` or `final` pass). Two kinds of record suppress both triggers: a recorded split dated after the earlier of the two days and on or before the later (`prev2 < day ≤ prev`), and an answer (a split, manual or no-split correction) dated the later day or after. Two missing closes raise the hold only on a `retry` or `final` pass, from 07:00 (154.5, kept as decided: an `early` pass skips the day `no-data` instead, and a close that arrives at 05:00 or 06:00 should not have held the run; the skipped run is not served, so the 07:00 pass reaches the check). A suspected run is paused with the `closes` evidence (both closes) or the `missing` one (no prices), one message goes out (kind `ib-split`, `renderIbSplitHold`; with orders out it [lists them](day-cancel.md#a-hold-message-with-orders-out)) and the pass counts it `paused`.

The bands are whole-number ratios only (2-for-1 to 100-for-1 and the reverse): for k from 2 to 100, the first that fits wins; a later close within 85% to 115% of k times the earlier is a 1-for-k reverse split, and k times the later close within 85% to 115% of the earlier is a k-for-1 split; a price of 0 or below is no band.
- Code: `apps/server/src/domain/ib/split-check.ts` (`splitSuspected`, `closeOn`), `apps/server/src/pipeline/ib-day-run.ts` (`planRun`), `packages/strategies/src/split-prices.ts` (`splitBand`)
- Tests: `apps/server/test/ib-day-split.test.ts`, `apps/server/test/ib-split-hold-evidence.test.ts`, `packages/strategies/test/split-prices.test.ts` (`splitBand`), `packages/strategies/test/ib-math.test.ts` (`splitFraction`)
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 14)

## Which answer covers a hold
The hold is answered by entering the split by hand, by "fix shares and price" or by "no split" (an answer to a recorded split is one too), and only an answer that *covers* it releases it. `holdSplitOn` (in the leaf module `apps/server/src/domain/ib/split-hold-rule.ts`, which `apps/server/src/domain/ib/view.ts` and `apps/server/src/domain/ib/split-hold.ts` both import) is the day a split would take effect for the hold: its own day for `premarket`, else the previous trading day of its first day. `coversHold` is an answer dated that day or later. `releaseSplitHold(run, deps, effectiveOn)` closes the open hold on the order day and makes the run active only then, and answers whether it did. A cash correction never releases. A held run whose hold row cannot be found is released by any non-cash answer.

While a run is held, `addIbCorrection` refuses before anything is written:
- a `manual` that does not cover the hold and answers no split: 422 `ib-manual-not-split` (one that answers a recorded or an expected split stays allowed and does not release the hold; see [writes.md](writes.md#fix-shares-and-price-only-answers-a-split));
- a dated "no split" that does not cover it and answers no recorded split of the latest cycle: 422 `ib-none-not-hold` (the marker would release nothing).

A dateless "no split" is dated by `falseAlarmDate` (`holdSplitOn` of the hold; the previous trading day of today when no open hold row is found) and always covers. An owner's split entered on the held run releases the hold it covers too ([the owner enters a split](split-owner.md#the-owner-enters-a-split)).
- Code: `apps/server/src/domain/ib/split-hold-rule.ts` (`openSplitHold`, `holdSplitOn`, `coversHold`), `apps/server/src/domain/ib/corrections.ts` (`releaseSplitHold`, `falseAlarmDate`, `addIbCorrection`)
- Tests: `apps/server/test/http-ib-corrections-hold-cover.test.ts`, `apps/server/test/ib-day-split.test.ts`, `apps/server/test/http-ib-owner-split.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 8)

## A recorded split releases the holds it explains
A recorded split releases the holds it *explains* (`explainsHold`, narrower than `coversHold`): `prev2 < day ≤ lastDate` for `closes`, `missing` and a hold with no trigger (the window `splitSuspected` uses, `lastDate` being `holdSplitOn` and `prev2` the trading day before it), and `day` equal to the hold's day for `premarket`. A split dated long after the days that raised the hold explains nothing.

`releaseExplainedHolds` runs first in `makeIbAfterSplit`, which takes the split's day (a record with no day releases nothing). It ends, under each paused run's own lock (one after the other, never nested), the open hold of every IB run on the ticker held `split-suspected` that the split explains, on the order day (`releaseExplainedHold`, one log line says by what), and the run is active again. The split is then assumed as any recorded split. Which released runs are sent the day's orders: [after a split is recorded](split-after.md#after-a-split-is-recorded).

An owner's split entered on one run releases the other held runs on the ticker whose hold it explains (`releaseExplainedSiblings`, under the ticker's locks), which itself sends nothing: the route's [waiting send](split-after.md#the-waiting-orders-sender) then reaches a released run that a morning skipped today, and the run page's `sent` covers the rest; a sibling that cannot be released is logged and the entry stands. The release makes two writes (`closeOpen`, then `updateStatus`), not one transaction.
- Code: `apps/server/src/domain/ib/split-hold-rule.ts` (`explainsHold`), `apps/server/src/domain/ib/split-hold.ts` (`releaseExplainedHold`), `apps/server/src/wire/ib-after-split.ts` (`releaseExplainedHolds`, `makeIbAfterSplit`), `apps/server/src/domain/ib/split-others.ts` (`releaseExplainedSiblings`)
- Tests: `apps/server/test/ib-after-split-release.test.ts`, `apps/server/test/http-ib-owner-split-siblings.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 7)

## The hold's view
The run detail's hold view (`splitHoldView`, `IbSplitHoldView`) reads the hold row (`trigger`, `splitOn` and the two prices) instead of the closes stored now: `lastDate` is `splitOn`, `prevDate` the trading day before it, and `suggested` the band of the two prices (`splitBand`; null when one is missing). A run whose hold row cannot be found gets a view with every field null. The Telegram head (`renderIbSplitHold` with the trigger) and the web banner (`IbHoldBanner`, its words chosen by `trigger`: `ib.hold.text`, `ib.hold.textNoBars`, `ib.hold.textPremarket` with `ib.hold.premarket`) say what raised it, never which closes are stored now. The banner's dialogs (`IbSplitDialog`, `IbManualDialog`) default their date to `splitOn`, so that the default always covers.
- Code: `apps/server/src/domain/ib/view.ts` (`splitHoldView`), `packages/telegram/src/ib-skipped.ts` (`renderIbSplitHold`), `packages/telegram/src/ib-views.ts` (`IbSplitHoldView`), `apps/web/src/components/ib/IbHoldBanner.tsx`
- Tests: `apps/server/test/ib-split-hold-evidence.test.ts`, `packages/telegram/test/ib-split-hold.test.ts`, `apps/web/src/components/ib/IbHoldBannerTrigger.test.tsx`

## The plan's split block
`planView` takes `splitBlock: IbSplitBlock | null` as a required argument beside `expectedSplit`, and `splitMismatches` (both required; a caller that has none passes null on purpose). The simulator passes null and none. `checkLog` passes the block its logged row's state holds when the state's `blocked` is `split-merge`, `split-books` or `split-jump` (`loggedSplitBlock`, so that a row checks as it was). `logPaused` and `skippedDay` work the block out with `splitBlockFor(parts, null, ...)`, with no stored reference, so the merge and books blocks apply there and a jump block never arises.

`splitBlockFor(parts, storedRef, morning, date, today)` answers the first that holds:
1. `merge`: a pair that touches the run ([pairs](split-pairs.md#pairs-the-same-split-twice)).
2. `books`: `splitBooksFault` ([below](#the-books-block-and-ib-split-answer-first)).
3. `jump`: `splitJumpOf` ([the pre-market jump](#the-pre-market-jump)).

The plan is then `blocked` `split-merge`, `split-books` or `split-jump` with no orders; their place among the blocked values is in [the order `planView` checks them](states-plan.md#plan-blocked). `IbPlanView.splitBlock` keeps the block on a blocked plan and the logged state carries it (`IbSplitBlockDto`: a jump's two prices are decimal strings); the run detail has it, and `blockedNow` passes the computed block. `readForPlan` reads the day's stored reference and works the block out under the run lock, so `orderDayPlan` (the check after a write, a gained day or a split), `loadIbDetail` and the senders of a day's first orders read it, and a blocked plan sends nothing without a check of its own; the 04:30 loop works it out with the reference it read. How the 04:30 job treats each block: [waiting](split-expected.md#merge-and-books-blocks-wait-a-jump-holds). The run page words each blocked state (`ib.blocked.splitMerge`, `splitBooks`, `splitJump` in `apps/web/src/components/ib/ibText.ts`).
- Code: `apps/server/src/domain/ib/split-block.ts` (`splitBlockFor`, `IbSplitBlock`, `IbSplitBlockDto`), `apps/server/src/domain/ib/view-plan.ts` (`planView`), `apps/server/src/domain/ib/log-check.ts` (`loggedSplitBlock`), `apps/server/src/domain/ib/plan-blocked.ts` (`blockedNow`), `apps/server/src/domain/ib/runs.ts` (`readForPlan`)
- Tests: `apps/server/test/ib-split-block.test.ts`, `apps/server/test/ib-plan-split-block.test.ts`, `apps/server/test/ib-log-check-split.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 3)

## The books block and ib-split-answer-first
`splitBooksFault` holds when the latest cycle's booked entries fail the books check with the assumed split corrections counted while the same entries with only the stored corrections pass it; it names the oldest unanswered split and the fault. It is null for an earlier cycle (nothing is assumed there) and when the books fail without the assumed splits too (that failure is the entries' own).

When `checkWrite`'s books or cycle-end check refuses a write and the run as stored fails the books check only because of an assumed split (`splitBooksFault` of the run as stored), the refusal is 422 `ib-split-answer-first` instead of that check's code or `ib-settle-first`, so that every write but the ones that fix the books (an answer to the split, an edit or a delete of the fill that breaks them) says what to do.

On the web `IbSplitBanner` shows `ib.splitAssumed.breaks` above the split a `books` block names and hides its "Split as assumed" button (the answer would be refused `ib-split-answer-first`). Telegram never offers the button for a `books` split, since a blocked plan sends no orders message, and `ibOrderButtons` (which `ibOrdersNotice` calls) gives a button only to an assumed split dated on or before the plan's day (161.36). Each split's buttons in `IbSplitBanner` carry its date in their accessible name (`aria-label` from the template `ib.splitAssumed.named`, "Split as assumed 2026-12-03"), and the refusal of "Split as assumed" shows under its own split's block, not under the banner title (a question's refusal stays in its dialog).
- Code: `apps/server/src/domain/ib/split-block.ts` (`splitBooksFault`), `apps/server/src/domain/ib/entry.ts` (`checkWrite`), `apps/server/src/wire/ib-orders.ts` (`ibOrderButtons`, `ibOrdersNotice`), `apps/web/src/components/ib/IbSplitBanner.tsx`
- Tests: `apps/server/test/ib-split-books.test.ts`, `apps/server/test/ib-split-block.test.ts`, `apps/server/test/wire-ib-actions-split-ratio.test.ts`, `apps/web/src/components/ib/IbSplitBannerBreaks.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 10)

## The pre-market jump
`splitJumpOf` is a jump when all of these hold:
- the plan's day is New York's today and the order day;
- the day's stored reference exists, of either source (`premarket` or `regular`);
- the morning's `lastClose` (the replay's, read through the recorded splits and the run's answers, so a split recorded for today agrees with the price) is above 0;
- `splitBand(lastClose, price)` is not null;
- the run has no split, manual or no-split correction dated today (`isSplitAnswerOn`);
- the run holds shares on the morning (`morning.books.shares > 0`, assumed fills counted).

The test is per run, on the run's own share basis. A run with no shares gets no block, no hold and no message, and its orders go out on the pre-market price. A calendar entry that blocks the plan, a `merge` block and a `books` block come before it.

A pass, the waiting orders' sender and a resume raise the hold. `holdSplitJumps(env, ticker, runs)` (never throws) runs after a store whose own insert wrote the row (`storedNow`), in `serveStoredPrice`, at a resume, or in a pass's [owed cancels](day-cancel.md#a-pass-finds-the-cancels-still-owed). For each active run of `runs` on the ticker, under its lock, it reads the plan and the block (the calendar is read only for a jump, and a run an expected split blocks is not held), and for a `jump` calls `pauseForJump` (`pauseForSplit` with the trigger `premarket` and the last close and the price as evidence) outside the lock. It then sends one message (kind `ib-split`; [its lines](telegram.md#split-hold-fraction-and-merge-messages), [with the orders out](day-cancel.md#a-hold-message-with-orders-out) listed when some are fixed today). A run with a part for the order day is [judged again by every pass](day-cancel.md#a-pass-finds-the-cancels-still-owed), so a hold that failed to write there is done by the next. A price that arrives after orders went out that day holds the run, cancels the day and says to cancel them.

It runs from:
- `serveStoredPrice`, after the caller's own insert stored the row ([reference.md](reference.md#a-stored-price-hold-and-tell)): a pass of the 04:30 job, through its step before the loop (every run it listed, for the tickers of the runs still to serve with no pending split), and the waiting orders' sender, before the day's close;
- the resume route (`PATCH /api/ib/runs/:id` to `active` on the order day, for that run: a price stored while it was paused);
- the 04:30 loop (`planRun`: a run whose day has no close part and no cancel mark and whose plan is blocked `split-jump` on a reference already stored; `holdForJump`).

Settles, presses and gained days read the plan only. The answers are the hold's three; a dateless "no split" to a `premarket` hold is dated the hold's own day, so the plan is final at once on the stored price: with no orders sent today the next pass sends it; with orders out the day stays cancelled, whatever releases the hold.
- Code: `apps/server/src/domain/ib/split-check.ts` (`splitJumpOf`), `apps/server/src/wire/ib-split-jump.ts` (`holdSplitJumps`), `apps/server/src/domain/ib/split-hold.ts` (`pauseForJump`), `apps/server/src/wire/ib-price-today.ts` (`storePassPrices`, `serveStoredPrice`), `apps/server/src/http/routes/ib.ts` (`holdSplitJumps`), `apps/server/src/pipeline/ib-day-run.ts` (`planRun`), `apps/server/src/pipeline/ib-day-paused.ts` (`holdForJump`), `apps/server/src/wire/ib-waiting-send.ts` (`sendWaitingOrders`)
- Tests: `apps/server/test/ib-split-jump.test.ts`, `apps/server/test/ib-day-split-jump.test.ts`, `apps/server/test/ib-day-split-jump-flat.test.ts`, `apps/server/test/ib-day-split-blocks.test.ts`, `apps/server/test/ib-two-runs-pass.test.ts`, `apps/server/test/ib-two-runs-sender.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 5)

## The fractional notice
`splitFraction(prev, last)` (read only when `splitBand` finds nothing) tells 3-for-2, 2-for-3, 5-for-4, 4-for-5, 5-for-2 and 2-for-5, tried in that order (`last × n × 100` within `prev × d × [98, 102]`, bigint, a tolerance of 2%; null for a price of 0 or below). `tellSplitFraction` sends one notice for a ticker and split day to the runs it names, each run once, `ib-split-fraction` (kind `ib-split-fraction` through `broadcastNotice` with no run id), and holds nothing: the orders still go out. It is called from two comparisons:
- `noticeSplitFractions`: once per pass for each distinct ticker of the active and paused runs it lists, after `askForSplits` and before `storePassPrices`, on the stored closes of the two trading days before today, the later one being the split day. A ticker with a pending split or a missing close is left alone.
- `noticePremarketFraction`: the stored close of the previous trading day against the stored reference of either source, the split day being today, called right after `holdSplitJumps` in `serveStoredPrice`.

A recorded split of the ticker, of either source, dated after the earlier price's day up to the split day, and an open calendar entry `near` the split day suppress it. It names the active and paused runs on the ticker that have no non-cash correction dated on or after the split day, whose books (`sliceOf` of the latest cycle) hold shares on the morning of the split day and that have no `ib_day_notices` mark `split-fraction` for that day; each is judged under its own lock. With none to name nothing is sent. A mark per named run is written only when the broadcast recorded a copy, so that the next morning's comparison of the same split says nothing and a notice that recorded no copy is tried again.
- Code: `packages/strategies/src/ib/math.ts` (`splitFraction`), `apps/server/src/wire/ib-split-fraction.ts` (`tellSplitFraction`, `noticeSplitFractions`, `noticePremarketFraction`), `apps/server/src/pipeline/ib-day.ts` (`noticeSplitFractions`)
- Tests: `apps/server/test/ib-split-fraction.test.ts`, `packages/strategies/test/ib-math.test.ts`, `apps/server/test/db-ib-holds-evidence.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 6)

## Removed or legacy
- A hold stored before migration `0039` (`split_trigger` null) reads the closes stored now until it is answered; `explainsHold` and `coversHold` read it as a `closes` hold.
- A log row sent before migration `0039` holds no `splitBlock` and checks as unblocked.

## Known limits
See `docs/superpowers/followups/2026-12-05-ib-splits-followups.md` ("Known limits"):
- The jump test is per run, the fractional notice per ticker.
- `pauseForJump` does not re-check the jump block under the lock, so an answer or an owner's split that lands between the plan's read and the pause does not stop the pause (the closes hold has the same race).
- If the second of the release's two writes fails, the hold is closed while the run stays paused `split-suspected` with no hold row to answer; any non-cash answer then releases it (a resume is refused `ib-split-hold`).
- A run blocked `split-jump` but not held (no later pass holds it: the block appeared, or `holdSplitJumps` failed, after the day's last pass, or a split of the ticker is pending, or the run has a [suspect day](day-cancel.md#a-pass-finds-the-cancels-still-owed)) has no "no split" (422 `ib-no-split-hold`) and no "fix shares and price" (422 `ib-manual-not-split`): the owner enters the split by hand or waits for the next day; [the two-step day followups](../../../superpowers/followups/2026-12-31-ib-two-step-day-followups.md#known-limits).
