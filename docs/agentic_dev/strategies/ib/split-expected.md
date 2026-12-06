# IB: Runs blocked by an expected split
Scope: an IB run whose ticker has a split the split calendar lists and nothing has answered, how the 04:30 job waits on that and on the other split blocks, and what follows a recorded split (`makeIbAfterSplit`).
Read with: [Splits and answers](splits.md), [Split holds and the plan's split block](split-holds.md), [The 04:30 job](morning.md), [Split pairs](split-pairs.md), [States](states.md#plan-blocked).
Main code: `apps/server/src/domain/ib/expected-split.ts`, `apps/server/src/domain/ib/view.ts`, `apps/server/src/domain/ib/runs.ts`, `apps/server/src/pipeline/ib-day.ts`, `apps/server/src/wire/ib-after-split.ts`

The calendar's entries, `isOpen`, `answeredBy` and `near` are in [split-calendar.md](../../shared/split-calendar.md#recorded-answered-and-near); the 04:30 job's passes are in [morning.md](morning.md), the day's reference price and `replaceProvisional` in [reference.md](reference.md); the message words are in [telegram.md](telegram.md#skipped-day-messages).

## When a run is blocked by an expected split
An Infinite Buying run is *blocked by an expected split* when the split calendar lists a split of its ticker that nothing has answered (`expectedSplitOf`): the oldest entry of the ticker (by day, then id) that is open, dated on or before the plan's day and on or after the start date of the run's first cycle, not answered (`answeredBy`: no split row of either source within three trading days) and not covered by a `split` or `manual` correction of the run dated on or after the entry's day. An entry whose ratio could not be read counts too, and there is no time limit. `expectedSplitFor(parts, repos, day)` reads the ticker's entries afresh (`IbLoadRepos.splitCalendarRepo`, read for the plan only and never by `loadIbParts`; call it inside the run lock); `expectedSplitNow` loads the rest itself (the run's cycles and corrections and the ticker's splits).
- Code: `apps/server/src/domain/ib/expected-split.ts` (`expectedSplitOf`, `expectedSplitFor`, `expectedSplitNow`, `IbExpectedSplit`), `apps/server/src/domain/split-calendar.ts` (`answeredBy`, `isOpen`)
- Tests: `apps/server/test/ib-expected-split.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` ("The Infinite Buying morning")

## The plan while blocked
`planView` takes `expectedSplit` as a required argument (a caller that has none passes null on purpose). `checkLog` passes the `expectedSplit` that its logged row's state holds when that row's plan was `split-expected`, and null for any other row or a state that holds none, so that a row checks as it was whatever became of the entry since. With an entry the plan is `blocked: 'split-expected'` with no orders, whatever the closes and the cycle say. Its place among the blocked values is in [the order `planView` checks them](states.md#plan-blocked): a paused or closed run stays `paused`, with `plan.expectedSplit` still set, and the web banner shows only while `blocked` is `split-expected`. The run detail's `plan.expectedSplit` is `{ entryId, effectiveOn, numerator, denominator, ratioText }` (null parts for an unreadable ratio). A blocked plan keeps the assumed splits and days it was given.
- Code: `apps/server/src/domain/ib/view.ts` (`planView`), `apps/server/src/domain/ib/log-check.ts` (`loggedExpectedSplit`, `checkLog`)
- Tests: `apps/server/test/ib-plan-expected-split.test.ts`, `apps/server/test/http-ib-expected-split.test.ts`

## Nothing sends orders while blocked
Every path that sends orders reads the plan through `readForPlan` (`readLocked`, `expectedSplitFor`, the day's stored reference and the split block, see [the plan's split block](split-holds.md#the-plans-split-block)), so while the plan is blocked none sends:
- `POST /api/ib/runs/:id/resend` answers 409 `ib-nothing-to-send` (`logIbPlan`);
- `resendIfChanged` (after a settle or a confirm) answers null (`resent: false`);
- the 04:30 job plans nothing ([below](#the-0430-job-waits));
- the run page shows the orders as not sent.

The block ends when the provider's split is recorded, when the owner enters the split by hand, covers it with a correction ("fix shares and price") or dismisses the entry, or when the entry is gone. A split entered a day off the entry's day answers it all the same (within three trading days). What the page shows after a web answer: [the expected-split banner](web.md#the-expected-split-banner).
- Code: `apps/server/src/domain/ib/runs.ts` (`readForPlan`), `apps/server/src/domain/ib/resend.ts` (`logIbPlan`, `resendIfChanged`), `apps/server/src/http/routes/ib-log.ts` (`ibLogRouter`)
- Tests: `apps/server/test/http-ib-expected-split.test.ts`, `apps/server/test/ib-plan-expected-split.test.ts`

## The 04:30 job waits
Every pass first asks the provider (`askForSplits`), which records a split the provider reports that morning. Then, for each run, after the sent-row, paused and pending-split checks and before any close is read, a run for which `expectedSplitNow` is set goes to `waitingDay`. `waitingDay` stores nothing: the pass's step before the loop has already stored the day's reference price when a pre-market price was fetched or the day's 04:00 candle was stored, for this ticker too. It never stores the last close, which is on the old basis. The 04:33 collector run stores the candle, so the candle counts from the 05:00 pass on; with neither stored the plan stays provisional until the pass after the split.
- On a pass that is not the last (04:30, 05:00, 06:00) the run is `failed`: counted, retried, one log line, no row, no message.
- On the 07:00 pass `skippedDay(..., 'split-expected')` writes one skipped row (its logged plan says `split-expected`), no hold (only `no-data` and `split-pending` store one) and one message, [`ib-skipped-split-expected`](telegram.md#skipped-day-messages). A second 07:00 pass adds nothing, and every later morning that still blocks does the same.

A plan read in the normal path (under the run lock, after the closes) that is `split-expected` goes to `waitingDay` the same way.
- Code: `apps/server/src/pipeline/ib-day.ts` (`planRun`, `waitingDay`, `skippedDay`, `askForSplits`), `packages/telegram/src/ib.ts` (`renderIbSkipped`)
- Tests: `apps/server/test/ib-day-expected-split.test.ts`, `apps/server/test/ib-day-expected-split-gate.test.ts`

## The skipped day is read again under the lock
Inside `skippedDay`'s lock the plan is read again, with no stored reference. When it is still blocked for the same reason and nothing was sent today, the skipped row is written. When it is no longer blocked for that reason and no orders were sent today, the answer is `replan` and `afterWaiting` plans the run once more in the same pass (`Pass.retried`). It is never planned a third time: when the retry is blocked again the guard logs one line and leaves the run to the next morning, with no skipped row and no message that day (the guard can only fire on the 07:00 pass). So a split recorded during the 07:00 pass is not left to the next morning. When orders were sent today (by a press or a "Resend" in between) nothing is skipped.
- Code: `apps/server/src/pipeline/ib-day.ts` (`skippedDay`, `planRun`, `Pass.retried`)
- Tests: `apps/server/test/ib-day-expected-split-gate.test.ts`, `apps/server/test/ib-day-skip-race.test.ts`

## Merge and books blocks wait, a jump holds
A plan blocked `split-merge` or `split-books` goes to `waitingDay` with that reason: `failed` and retried on the passes that are not the last; on the 07:00 pass a skipped row whose logged plan carries the block, no hold, and one message, `ib-skipped-split-merge` or `ib-skipped-split-books`, worded from `splitBlockLine` of the plan's block. `skippedDay` reads the plan again inside its lock and replans a run answered in between, as for `split-expected`. A plan blocked `split-jump` pauses the run with a hold and the hold message instead (`holdForJump`, `pauseForJump`; see [the pre-market jump](split-holds.md#the-pre-market-jump)).
- Code: `apps/server/src/pipeline/ib-day.ts` (`planRun`, `waitingDay`, `holdForJump`), `apps/server/src/domain/ib/split-hold.ts` (`splitBlockLine`, `pauseForJump`)
- Tests: `apps/server/test/ib-day-split-blocks.test.ts`

## After a split is recorded
`makeIbAfterSplit` is the last step [after a record](../../shared/splits.md#what-follows-a-record), so it runs for every record the chain runs for, a quiet one too (`ctx.announce` false: only the notice is left out). It never rejects. In order:
1. It releases the holds the split explains (`releaseExplainedHolds`, see [split holds](split-holds.md#a-recorded-split-releases-the-holds-it-explains)). A released run whose hold was raised today and that has no sent row today, or whose hold was a `premarket` one raised today (its message told the owner to cancel the orders sent), joins the runs sent below, each once.
2. It finds the waiting runs: every active IB run on the ticker that has a skipped row dated today whose logged plan was `split-expected` (whatever rows came after it) and no `morning` or `resend` row today (`SENT_KINDS`). Both reads of the day's log are made under the run lock, released before the orders are sent, because the 07:00 pass reads its plan and writes the skipped row in one hold of it: a record that commits between the two is checked only once the row exists.
3. It keeps the runs the record leaves unblocked (`expectedSplitNow` is null: another entry may still wait).
4. When the order day is not today (`orderDay`: before 16:00 New York on a trading day it is today), one log line says the orders are left to the next morning's job and nothing is stored or sent. Otherwise the day's reference price is stored first when none is (`referencePrice`: the pre-market price, else the close of the day's stored 04:00 candle, never the last close; with neither one log line says so).
5. For each run, `sendChangedOrders(..., { sendProvisional: true })` logs a `resend` row (a provisional plan sent from 04:30 of its order day is one, and this step runs only after the 07:00 pass's skipped row) and sends the orders to every allowed chat. With no price they go out provisional on the last close, which the record has just refreshed to the new basis, with the provisional line; a real price stored later by a pass or the candle step replaces them before 09:30 (after 09:30 the page shows `differs` and the owner presses "Resend"). The recorded split is shown as assumed, as on any morning after a recorded split. For a `premarket` hold with sent orders they go out with the replace line when they differ from the last sent row.

A run sent since (this one or a resend) is left alone, so a second record sends nothing. After a record that [runs nothing after it](../../shared/splits.md#what-follows-a-record) (no stored daily price before it, no owner's row replaced and no ratio amended) nothing is sent: the next morning's 04:30 job plans the run. The step runs for a quiet record and for an amendment too; an amendment ends it with [the resend after a corrected ratio](#after-a-corrected-ratio).
- Code: `apps/server/src/wire/ib-after-split.ts` (`makeIbAfterSplit`, `releaseExplainedHolds`, `inOrder`), `apps/server/src/main.ts` (`makeIbAfterSplit`, `inOrder`), `apps/server/src/domain/ib/reference-price.ts` (`referencePrice`), `apps/server/src/wire/ib-orders.ts` (`sendChangedOrders`)
- Tests: `apps/server/test/ib-after-split.test.ts`, `apps/server/test/ib-after-split-reference.test.ts`, `apps/server/test/ib-after-split-release.test.ts`, `apps/server/test/ib-after-split-release-sent.test.ts`

## After a corrected ratio
When the provider's row of a split is amended (`ctx.amendedFrom` set), `makeIbAfterSplit` ends with `resendAfterAmendment`, after its own sends and whatever came of them (the notice has been sent before it, so the owner reads it first). It sends the changed orders again to each IB run on the ticker that is `active`, is not one the step just sent, has no answer on the split's day (`splitAnswerOn`: a `split`, `manual` or `none` correction dated that day, of any ratio, keeps the run out) and whose latest cycle began on or before that day (the runs the notice names with `split-amended-ib`). A paused run gets nothing. Each run goes through `sendChangedOrders(..., { onlyReplace: true })`, one after the other: the order day's plan is read on the new ratio and, when it is final and differs from the last sent row, logged as a `resend` row and sent to every allowed chat with the replace line; a plan that is blocked or provisional, equal to the last sent row, or against which nothing was sent for its day sends nothing. After 16:00 New York the order day is the next trading day, for which nothing was sent, so nothing goes out and the next 04:30 job plans it on the new ratio. With `amendedFrom` null the step sends nothing to a run that was not waiting.
It holds no run lock and makes no price request (no call into the recorder): `resendIfChanged` takes each run's own lock for its read and write, and the message is sent after it is released, within the 15-second send limit of every notice. A run that fails is logged (`ib orders after a corrected split failed:`) and the next one is tried; the function never rejects.
- Code: `apps/server/src/wire/ib-after-split-amend.ts` (`resendAfterAmendment`), `apps/server/src/wire/ib-after-split.ts` (`makeIbAfterSplit`), `apps/server/src/wire/ib-orders.ts` (`sendChangedOrders`), `apps/server/src/domain/ib/splits.ts` (`splitAnswerOn`)
- Tests: `apps/server/test/ib-after-split-amend.test.ts`
- Spec: `docs/superpowers/specs/2026-12-06-ib-split-recorder-design.md` ("Their changed orders are sent again")

## Orders after a web answer on a morning with no stored price
Orders sent after a web answer on a morning with no stored reference price are provisional on the last close until a pass, the candle step or the button stores the day's price. A reading stores nothing, and `resendIfChanged` refuses a provisional plan to every caller but "Resend" and the send after a recorded split. After "fix shares and price" with no split row, that last close is on the old basis for that day, which a `manual` correction does not convert; the run page marks the orders provisional (issues #141 and #195, left to the split-morning work).
- Code: `apps/server/src/domain/ib/resend.ts` (`resendIfChanged`)
- Tests: `apps/server/test/ib-resend-provisional.test.ts`

## Known limits
See `docs/superpowers/followups/2026-12-05-ib-splits-followups.md` ("Known limits"):
- A run that has a merge or books block and no last close at 07:00 reaches `skippedDay(..., 'no-data')` before its plan is read: its skipped row is logged blocked `split-merge` (or `split-books`) with a `no-data` hold and the plain `ib-skipped` message.
- The calendar's own limits (an ETF split missing from the list, a symbol spelled differently) are in `docs/superpowers/followups/2026-12-01-split-calendar-followups.md`.
