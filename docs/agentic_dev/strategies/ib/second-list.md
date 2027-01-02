# IB: The second list of a day
Scope: the one new orders list a day gets after a split voided it and the owner has answered: when it may be fixed again, who reads that answer, what the write changes, the message's head, what a Resume answers, and how the voided list reads afterwards.
Read with: [Day cancel](day-cancel.md) (the mark), [Day plan](day-plan.md) (`fixDayLocked`), [The 04:30 job](morning.md), [a resume](../../shared/split-resume.md#todays-orders-again).
Main code: `apps/server/src/domain/ib/day-plan.ts`, `apps/server/src/domain/ib/fix-day.ts`, `apps/server/src/wire/ib-send-today.ts`, `packages/telegram/src/ib-day.ts`

## May the day be fixed again
`mayFixAgain(repos, runId, day, time)` only reads and answers `yes`, `fill` or `no`. It is `no` unless the day's cancel mark has the cause `split`, `time` (New York) is before the day's close (`sessionCloseOf`: 13:00 on an early close), the run has a split event `near` the mark's `splitOn`, every such event is closed, and the run is active. Then `fill` while a fill of the run dated that day is booked or waits in Pending, else `yes`. Only his answer or Resume closes an event and makes the run active, so nothing resumes by itself. A day with no such event (voided before events were stored, or with the split pause not started) stays void. `dayStateOf` carries the answer as `IbDayState.again` (`no` without a mark), and nobody works the rule out a second time.
- Code: `apps/server/src/domain/ib/day-plan.ts` (`mayFixAgain`, `dayStateOf`, `IbDayState`, `IbFixAgain`, `IbAgainRepos`)
- Tests: `apps/server/test/ib-may-fix-again.test.ts`
- Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (section 5)

## Who reads the answer
With `yes` the day counts as not fixed: `closeFixedOf` is false, so the waiting orders' sender takes the run (with no `skipped` or `paused` row needed), `skippedDay` and the settings save treat the day as open, and "The market is open" runs it; `servedToday` counts it not served, so the next pass takes it; `planRun` plans it; `fixDayLocked` fixes it; and the plan is not blocked `cancelled`. With `fill` or `no` each reads it as [a cancelled day](day-cancel.md#a-cancelled-day-has-no-orders-for-any-reader). Every reader of what was sent keeps reading the plain mark until the new list is stored: `loadIbParts`, `dayDelivery`, "Resend", the split cancels, the repeat of the cancel message, `/orders` and the run page's `fixed`.

With no price at his Resume the next pass sends the list. A day still without one at the last pass gets `ib-again-unsent` ("{name}  {ticker} — The new list for today was not sent.") in place of [the final message](telegram-days.md#the-final-message). A `fill` day is sent nothing.
- Code: `apps/server/src/domain/ib/day-plan.ts` (`closeFixedOf`), `apps/server/src/pipeline/ib-day-skip.ts` (`servedToday`, `skippedDay`, `unsentAtFinal`), `apps/server/src/pipeline/ib-day-run.ts` (`planRun`), `apps/server/src/domain/ib/runs.ts` (`readForPlan`), `apps/server/src/wire/ib-waiting-send.ts` (`waitingRuns`), `apps/server/src/wire/ib-market-open.ts` (`openMarket`), `packages/telegram/src/i18n-ib-day.ts` (`IB_DAY_CATALOG`)
- Tests: `apps/server/test/ib-second-list.test.ts`

## What the write changes
`fixDayLocked` plans as on any day, from the day's stored price, and asks `mayFixAgain` and the open split under the run lock. `ibDayPlanRepo.fix` with `again` does one transaction: the old parts get the day's next `voided` number, the cancel mark and the day's notices `books-changed` and `take-profit` are deleted, and the new parts and a second `morning` row are written. The day hold is lifted as after any fix. So the day is an ordinary day again: the evening, the settle and the assumptions read the new list only and a voided list is never assumed; a change of the books is told again; no take-profit line of the old list is taken back; and only candles from the new `fixed_at` on count for the new take-profit. Another split, or his own pause, can void it again. A second list takes a mark and the mark goes with the list, so there is no third one without another voiding.
- Code: `apps/server/src/domain/ib/fix-day.ts` (`fixDayLocked`), `apps/server/src/db/repos-ib-plan.ts` (`getIbPlanRepos`)
- Tests: `apps/server/test/ib-second-list-more.test.ts`, `apps/server/test/db-ib-second-list.test.ts`

## The message starts with what it replaces
The orders message of a second list starts with `renderIbAgainHead`: `today-same` first when the orders are the voided ones (`sameAsDay`); "New orders for today, {ticker}, run {id}. They replace the list of {time}." (`ib-again-head`, the New York time the voided list was fixed); "Cancel first, if they are still at the broker: {orders}." (`ib-again-cancel`, the voided orders as a pause message writes them; `ib-day-cancelled-unreadable` when they cannot be read); and "If one of those has filled, do not place the new list. Book the fill, and place by hand what you still want today." (`ib-again-filled`). Voided parts with no order give neither of the last two. The usual [orders message](telegram.md#the-orders-message) follows.
- Code: `packages/telegram/src/ib-day.ts` (`renderIbAgainHead`, `IbAgainHead`), `apps/server/src/domain/ib/fix-day.ts` (`againHead`)
- Tests: `packages/telegram/test/ib-day.test.ts`, `apps/server/test/ib-second-list.test.ts`

## What a Resume answers
`sendIbToday` sends a day that may be fixed again like one with nothing fixed, and answers `sent` with `same` true when the new orders are the voided ones. Two resumes at once fix one list. A `fill` day answers `{ kind: 'fill', fills, voided, numerator, denominator }`: the day's fills, the voided orders (`ordersOutOf`) and, behind each, its figures after the split (`scaleOrders`). The ratio is that of the latest closed event near the mark's day: the run's split answer on it, else the event's. No figures after "No split", for a removed record, and for a voided list that was planned with that split already assumed. The rest of that day is his by hand. A fill he books only after the new list went out follows the usual rules: a take-profit stands in for the new one, any other fill settles the day.
- Code: `apps/server/src/wire/ib-send-today.ts` (`sendIbToday`, `fillAnswer`, `voidedRatio`, `sameAsVoided`)
- Tests: `apps/server/test/ib-second-list-fills.test.ts`

## The voided list afterwards
The voided parts stay stored. The [opened day](cycle-view.md#get-apiibrunsidcyclesseqdaysdate) lists them as `voided`. [The log check](day-log.md) reads a sent row of a voided list as the send of a cancelled day: one written before the day's live parts (`IbParts.voidedDays`, `liveSince`), or any row of the day while it has none. A later [pause message](../../shared/split-pause.md#the-pause-message) lists the live list, the one at the broker.
- Code: `apps/server/src/domain/ib/cycle-day-detail.ts` (`cycleDayDetail`), `apps/server/src/domain/ib/log-check.ts` (`checkLog`), `apps/server/src/domain/ib/load.ts` (`loadIbParts`), `apps/server/src/domain/orders-out.ts` (`ordersOutOf`)
- Tests: `apps/server/test/http-ib-cycles-voided.test.ts`, `apps/server/test/ib-log-check-second-list.test.ts`

## Known limits
- A second list that reached no chat, repeated by a pass or by "Resend", goes out without the head; the cancel message before it already told him to cancel: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md`.
- A `fill` answer after the ratio of a split was amended shows no figures when the voided list was planned on the earlier ratio: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md`.
- The run page words a split-voided day "Nothing more is sent for this day" until the new list is stored, also when one may still follow (`ib.cancelled.split`): `apps/web/src/i18n/en.json`.
