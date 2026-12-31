# IB: Day cancel
Scope: the cancel of a day's sent orders: the split that voids them, the one write of the mark, the log row and the day hold (with the pause of a split hold), the cancel message, its repeat, what a hold message says of orders out, and the retry of a failed write.
Read with: [Day plan](day-plan.md) (the tables, the stored orders), [Split holds](split-holds.md), [After a split](split-after.md), [the message's text](telegram.md#the-cancel-message), [The 04:30 job](morning.md).
Main code: `apps/server/src/domain/ib/cancel-day.ts`, `apps/server/src/wire/ib-day-cancel.ts`, `apps/server/src/domain/ib/split-hold.ts`, `apps/server/src/db/repos-ib-plan.ts`

## A split cancels the day
A split that changes orders fixed for today voids them: the owner is told to cancel them at the broker, the day gets its cancel mark, and nothing more is fixed or sent for it. `cancelForSplit(deps, split, label)` is the path of the split events: a recorded split and an amended ratio ([after a split](split-after.md#after-a-split-is-recorded)), and a split the owner enters or removes (`POST /api/ib/runs/:id/splits`, `DELETE …/splits/:date`; after a removal the orders stand on a split that did not happen). The answer to an assumed split and a decided pair raise [the plain notice](day-plan.md#the-plain-notice) instead.

It cancels nothing unless the order day is today and the split's day is on or before it. It takes each active run on the ticker (`normTicker`) and, under the run's lock, marks one that has all of: a latest cycle that assumes a split of that day (`cycleAssumes`), a part of today, no mark, and a plan of today (`orderDayPlan`) that is blocked for any reason or differs from the parts (`differsFrom`). A run whose plan differed already (a late fill, a missing close) is cancelled too. A run whose orders the split leaves the same (nothing held, no figure moved) keeps its day. The message goes out after the lock; it never throws, one run that fails does not stop the next, and it answers the ids cancelled.

A [split hold](split-holds.md#a-split-hold-and-what-raised-it) cancels the day too: `pauseForSplit` calls `markCancelledLocked` (cause `split`, dated today) with the hold's evidence, so that the pause is part of the cancel's write and no run is paused with orders nobody is told to cancel.

A cancelled day has no orders: the plan is `blocked` `cancelled` ([plan blocked](states-plan.md#plan-blocked)), `fixDayLocked` answers `cancelled`, `logStoredDay` null ("Resend" 409), `dayDelivery` neither undelivered nor to retry (an orders message that reached no chat is not sent again), `skippedDay` `nothing` and `dayChange` null (no plain notice).
- Code: `apps/server/src/wire/ib-day-cancel.ts` (`cancelForSplit`), `apps/server/src/domain/ib/day-plan.ts` (`dayStateOf`, `IbDayState`), `apps/server/src/domain/ib/delivery.ts` (`dayDelivery`), `apps/server/src/domain/ib/split-hold.ts` (`pauseForSplit`), `apps/server/src/http/routes/ib-entries.ts` (`afterOwnerSplit`), `apps/server/src/wire/ib-after-split.ts` (`makeIbAfterSplit`)
- Tests: `apps/server/test/ib-split-cancel.test.ts`, `apps/server/test/ib-day-cancelled.test.ts`

## One write for mark, row and hold
`ibDayCancelRepo.cancel(write)` is one transaction, all or nothing, tried again after a deadlock: the pause when it is given (status `paused`, hold reason `split-suspected`, the open split hold from the day with its evidence), then the day's cancel mark, a `cancelled` log row and the day hold. A mark that is there is kept, so the first cause stands; the row is written only while the day has no `cancelled` row, and the day hold with it unless there is one. With no row given only the pause is written. It answers the row's id, or null when it wrote none. It is called on the top-level repositories only, never inside an open transaction. A server that stops after it leaves a `pending` row, which the start-up sweep turns to `none`.

`markCancelledLocked` builds that write, under the run lock (`markCancelled` takes it): the row has the state and engine version of the day's newest part, no orders, no `parts` and delivery `pending`. The parts are neither changed nor deleted, and nothing removes a mark. For a day with no part, or with its mark and row, it answers null, so a day is cancelled once. Else it answers the row's id, the day and the message's send turn. A day fixed with no orders has nothing to cancel at the broker: its mark, row and hold are written all the same, the row's delivery is null (no message, nothing to repeat) and there is no turn.
- Code: `apps/server/src/db/repos-ib-plan.ts` (`getIbPlanRepos`), `apps/server/src/domain/ib/repo-types-plan.ts` (`IbCancelWrite`, `IbDayCancelRepo`), `apps/server/src/domain/ib/cancel-day.ts` (`markCancelledLocked`, `markCancelled`, `IbCancelLogged`)
- Tests: `apps/server/test/ib-day-plan-repo-cases.ts`, `apps/server/test/ib-split-cancel.test.ts`

## The cancel message and its repeat
`sendDayCancelled` builds the message from the stored parts (`renderIbDayCancelled`, kind `ib-day-cancelled`, [its text](telegram.md#the-cancel-message)), waits for its send turn, sends it to every allowed chat, ends the turn in a `finally` and writes the row's delivery (`telegram`, `web` or `none`; `none` also when building or sending threw). It never throws. Parts that cannot be read give the message that says to cancel every open order of the run sent today.

The day is told while its newest `cancelled` row reads anything but `none` (`cancelToldOf`). Until then each pass sends the message (`cancelAgain`): on the same row when it reads `none`, claimed `pending` under the run lock, and for a mark with no `cancelled` row it writes the row then, logs one line and sends. The message to cancel is repeated, never the orders. A pass looks at the mark before anything else, of a paused run too, and `servedToday` counts a marked day served once it is told.
- Code: `apps/server/src/wire/ib-day-cancel.ts` (`sendDayCancelled`, `cancelAgain`), `apps/server/src/domain/ib/cancel-day.ts` (`cancelToldOf`), `apps/server/src/pipeline/ib-day-run.ts` (`planRun`), `apps/server/src/pipeline/ib-day-skip.ts` (`servedToday`)
- Tests: `apps/server/test/ib-split-cancel.test.ts`

## A hold message with orders out
A split hold message of a run with orders fixed for today lists them ([its lines](telegram.md#split-hold-fraction-and-merge-messages)): `sendHoldMessage` reads them from the stored parts, never from a plan, and words them as the cancel message does; parts that cannot be read give the line that says to cancel every open order. It then stands for the cancel message: it goes out in the row's turn and the row takes its delivery. A day fixed with no orders gets nothing about cancelling. Every sender of a hold message goes through it: `holdSplitJumps`, and the 04:30 job's `planRun` and `holdForJump`.
- Code: `apps/server/src/wire/ib-day-cancel.ts` (`sendHoldMessage`), `apps/server/src/wire/ib-split-jump.ts` (`holdSplitJumps`), `apps/server/src/pipeline/ib-day-run.ts` (`planRun`), `apps/server/src/pipeline/ib-day-paused.ts` (`holdForJump`)
- Tests: `apps/server/test/ib-split-cancel.test.ts`, `packages/telegram/test/ib-split-hold.test.ts`

## A failed cancel is done again
No later event repeats a split's cancel or a jump hold of a stored price, so a failed one is kept (`oweCancel`): `cancelForSplit` for its split when a run or the run list fails, `holdSplitJumps` for the run that fails. Every pass of the 04:30 job first does the day's kept steps again (`repeatOwedCancels`), before it lists the runs; a step that fails again is kept again, and one of an earlier day is dropped. Both steps do nothing for a run already cancelled or held.
- Code: `apps/server/src/wire/ib-day-cancel.ts` (`oweCancel`, `repeatOwedCancels`), `apps/server/src/wire/ib-split-jump.ts` (`holdSplitJumps`), `apps/server/src/pipeline/ib-day.ts` (`ibMorningPass`)
- Tests: `apps/server/test/ib-split-cancel.test.ts`

## Known limits
- After the day's last pass a cancel message that reached no chat is not repeated; the run page's plan says the orders are void.
- A calendar entry or a pending split that appears after the orders went out tells the owner nothing until the split is recorded, entered or removed.
- The kept steps of a failed cancel or jump hold are in memory: a restart, or a day with no pass left, forgets them. The owner then gets at most the plain notice (none for a plan that is blocked, so none for a jump).
- A repeated cancel message of a run held for a suspected split says that the price moved like a split, whatever raised the hold.
