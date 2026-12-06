# IB: The 04:30 job, changed orders and "Resend"
Scope: the 04:30 job's passes, how a pass serves a run, skipped days and waits, sending changed orders, "Resend", and the order day and New York clock. The day's reference price, provisional plans and their replacement and "Try fetching the current price" are in [reference.md](reference.md).
Read with: [Reference price](reference.md), [Telegram](telegram.md), [Log](day-log.md), [Split holds](split-holds.md), [Expected splits](split-expected.md).
Main code: `apps/server/src/pipeline/ib-day.ts`, `apps/server/src/pipeline/ib-morning-state.ts`, `apps/server/src/wire/ib-premarket.ts`, `apps/server/src/wire/ib-orders.ts`, `apps/server/src/domain/ib/resend.ts`, `apps/server/src/domain/ib/order-day.ts`, `apps/server/src/http/routes/ib-log.ts`

## The passes
The IB job runs at 04:30 New York on trading days and again at 05:00, 06:00 and 07:00 for the runs it could not serve (crons `30 4 * * 1-5`, `0 5,6 * * 1-5`, `0 7 * * 1-5`; the 07:00 pass is the last, `last: true`). On a closed day a pass answers `closed`; otherwise its counts `sent`, `paused`, `skipped` and `failed`, which the cron logs. `runIbMorning` registers each pass until it has returned or thrown: `ibMorningBusy` says whether one runs, and `ibMorningIdle` resolves when the passes running now have returned, whatever their outcome (at once when none runs; `apps/server/src/pipeline/ib-day.ts` re-exports both). A pass logs a run's orders under the run lock and sends them after it, so each step that may send orders again outside a pass (the candle job's reference and after-candles steps, "Try fetching the current price") awaits `ibMorningIdle` first: a replacement must not overtake the morning message it replaces. `POST /api/trigger/morning` does not run this job.
- Code: `apps/server/src/pipeline/ib-day.ts` (`runIbMorning`), `apps/server/src/pipeline/ib-morning-state.ts` (`registerPass`, `ibMorningBusy`, `ibMorningIdle`), `apps/server/src/pipeline/wire.ts` (`ibMorning`)
- Tests: `apps/server/test/ib-day.test.ts`, `apps/server/test/ib-after-candles-pass.test.ts`
- Spec: `docs/superpowers/specs/2026-11-28-ib-core-design.md` (Days and timing)

## What a pass does before it plans any run
In this order:
1. It lists the active and paused IB runs; a list that cannot be read is logged, `ib-warn-list-error` goes out and the pass answers `failed: 1`.
2. `askForSplits`: per distinct ticker of the active runs, one last-close request (`askTickerSplits`, `fetchCloseOutcome`) whose reported splits go to the recorder, so a split reported that morning is recorded before any run is planned. A ticker whose reported split could not be recorded (its refresh failed) is in the pass's *pending set*; an unreachable provider puts none in it.
3. `noticeSplitFractions` tells a fractional move of the last two stored closes once, for the tickers of active and paused runs not pending (`split-holds.md`).
4. `finalizePass` stores the day's reference for each distinct ticker of the active runs not in the pending set (`finalizeReference`, one ticker after the other: [its rules](reference.md#finalizereference-store-hold-tell-replace)). The 04:30 pass only stores (no sent row of the day exists yet); from the 05:00 pass on it also sends the replacing orders of a run whose provisional orders were sent, once, before 09:30, except for a run a pre-market jump holds. The pass's counts do not count those replacements.
5. Each listed run is served in turn (next section); one that throws is logged, gets `ib-warn-run-error` and counts `failed`.

Inside a pass only step 4 stores a reference: `planRun` and `waitingDay` read it with `ibRefPriceRepo.get` alone (no provider request, no candle read, no store), so the provider is asked once per ticker per pass and no run planned in the loop stands on a price an earlier run did not see. A price that appears after the step is stored by the next pass's step or the next candle run, which replaces every provisional run on the ticker once.
- Code: `apps/server/src/pipeline/ib-day.ts` (`ibMorningPass`, `askForSplits`, `askTickerSplits`, `processRun`), `apps/server/src/wire/ib-premarket.ts` (`finalizePass`), `apps/server/src/pipeline/close.ts` (`fetchCloseOutcome`)
- Tests: `apps/server/test/ib-premarket-pass-step-only.test.ts`, `apps/server/test/ib-premarket-pass.test.ts`, `apps/server/test/ib-premarket-pass-more.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decisions 3 and 5)

## How a pass serves one run
`planRun` takes the first case that holds:
1. A `morning` or `resend` row for today (`SENT_KINDS`), by an earlier pass or a resend: nothing.
2. The run is paused: one `paused` row per run and day (`pausedDay`), counted `paused`.
3. Its ticker is pending: a skipped day `split-pending` on the last pass, else `failed` (one log line) and retried. Nothing is read or stored for the run: its prices are on the old basis.
4. The calendar expects a split nothing has answered (`expectedSplitNow`): `waitingDay` with `split-expected` (`split-expected.md`).
5. The last close is the previous trading day's stored close, fetched once (`fetchClose`) when missing.
6. The safety-net split check (`splitSuspected`) holds the run (trigger `closes` or `missing`), sends the hold message (kind `ib-split`): `paused` (`split-holds.md`).
7. No last close: `failed` before the last pass, a skipped day `no-data` on it.
8. Under the run lock: the run is read again (not active, or sent meanwhile: nothing); `ensureCycle`; the plan from the stored reference (`get`), the assumption, the expected split and the split block (`splitBlockFor`). Blocked `paused` writes one `paused` row; `split-jump` pauses the run with a hold and the hold message (`holdForJump`, after the lock); any other block is a skip reason (`no-close` reads `no-data`). An unblocked plan writes one `morning` row stamped with the job's clock (`epochSeconds(deps.now)`), deletes the run's day hold of today (`liftDayHold`, [the day hold](states-more.md#hold)) in the same lock and, after the lock, sends the orders message with its buttons to every allowed chat (`sendIbOrders`): `sent`.
9. A block `split-expected`, `split-merge` or `split-books` goes to `waitingDay`; `unsettled` is `failed` and retried before the last pass (the owner may still settle); any other block is a skipped day.

With no stored reference the plan and its `morning` row are [provisional](reference.md#a-provisional-plan).
- Code: `apps/server/src/pipeline/ib-day.ts` (`planRun`, `pausedDay`, `holdForJump`), `apps/server/src/wire/ib-orders.ts` (`sendIbOrders`), `apps/server/src/domain/ib/day-log.ts` (`epochSeconds`), `apps/server/src/domain/ib/resend.ts` (`liftDayHold`)
- Tests: `apps/server/test/ib-day.test.ts`, `apps/server/test/ib-day-retry.test.ts`, `apps/server/test/ib-day-hold.test.ts`, `apps/server/test/ib-day-sent-at.test.ts`, `apps/server/test/ib-day-reference-candle.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 1, "The 04:30 job")

## Skipped days, waits and the replan
The split waits (`waitingDay`: `split-expected`, `split-merge`, `split-books`) are `failed` before the last pass and a skipped day on it ([split-expected.md](split-expected.md#the-0430-job-waits)). `skippedDay`, under the run lock, needs an active run with no `skipped` row today and reads the plan again with no stored reference (so no jump block; for `split-pending` with no last close). For `unsettled` nothing is written unless the plan still waits to be settled and no orders were sent today; for the split waits the read again and the replan are in [split-expected.md](split-expected.md#the-skipped-day-is-read-again-under-the-lock). Otherwise the skip is written: a hold with reason `no-data` from today to the next trading day only for `no-data` and `split-pending`, one `skipped` row, and one message (kind `ib-skipped`): the waiting message with its buttons for `unsettled` (`waitingNotice`), else `renderIbSkipped`. The texts are in [telegram-days.md](telegram-days.md#skipped-day-messages). The skip reasons (`IbSkipReason`) are `no-data`, `no-funds`, `unsettled`, `split-pending`, `split-expected`, `split-merge` and `split-books`.
- Code: `apps/server/src/pipeline/ib-day.ts` (`waitingDay`, `skippedDay`, `waitingNotice`)
- Tests: `apps/server/test/ib-day-skip-race.test.ts`, `apps/server/test/ib-day-retry.test.ts`, `apps/server/test/ib-day-expected-split.test.ts`

## Sending changed orders: sendChangedOrders and resendIfChanged
`sendChangedOrders(run, lang, deps, opts)` calls `resendIfChanged` and sends what it answers, with the plan's buttons, to every allowed chat (`sendIbOrders`, kind `ib-orders`); it never throws (a failure is logged) and is true when the orders were logged and a copy was recorded. `resendIfChanged` reads the order day's plan under the run lock (`orderDayPlan`) and answers null, writing nothing, while a split of the run's ticker is pending in `price_split_pending` (read first, `IbSendDeps`); for a blocked plan; for a provisional plan unless `sendProvisional` (the send after a recorded split); with `afterProvisional` unless the newest sent row of the day has `provisional: true` in its state (`isProvisionalRow`); for orders that are the same as the last sent ones (`sentAgainst` `same`); and with `onlyReplace` for a day with no orders sent (`none`). Otherwise `logPlan` writes the row (`resend`, or `provisional` for a provisional plan before 04:30 of its order day: `day-log.md`) and the text, with the replace line when orders were sent for the day (`differs`); the message goes out after the lock. `unsettledWithSent` reads, under the same lock, a plan that waits to be settled (`unsettled`) while orders were sent for its day, else null.
- Code: `apps/server/src/wire/ib-orders.ts` (`sendChangedOrders`), `apps/server/src/domain/ib/resend.ts` (`resendIfChanged`, `IbResendOpts`, `IbSendDeps`, `unsettledWithSent`), `apps/server/src/domain/ib/view.ts` (`sentAgainst`)
- Tests: `apps/server/test/ib-resend-changed.test.ts`, `apps/server/test/ib-resend-provisional.test.ts`

## "Resend"
`POST /api/ib/runs/:id/resend` reads no body and always sends: `logIbPlan` logs the order day's plan under the run lock (replace line when it differs from the last sent row, reason line when that row was provisional and this plan is final), then the message goes to every allowed chat. The answer is `{ logId, sent }`, `sent` false only when no copy was recorded; 409 `ib-nothing-to-send` for a blocked plan (nothing written); 404 `not found` for an unknown run. A provisional plan is sent too (`resend` or `provisional` row by the clock: `day-log.md`). The web words the log kind `resend` "Sent again" (`ib.logKind.resend`).
- Code: `apps/server/src/http/routes/ib-log.ts` (`ibLogRouter`), `apps/server/src/domain/ib/resend.ts` (`logIbPlan`)
- Tests: `apps/server/test/http-ib-log.test.ts`, `apps/server/test/http-ib-reference.test.ts`, `apps/server/test/ib-log-kind.test.ts`

## The order day and the New York clock
`nyNowOf` gives the New York date, the 'HH:MM' time and whole epoch seconds (`at`) from one reading of an injected clock; without one it reads today first, then the real time (a skew across midnight can only make the date older). `orderDay` is today on a trading day before 16:00 New York (`IB_SESSION_END`), else the next trading day. `MORNING_PASS_AT` is 04:30: the boundary of the button and of a provisional row versus a `resend` row. `AUTO_REPLACE_UNTIL` is 09:30.

`orderDay` and `IB_SESSION_END` do not change on an early-close day: until 16:00 the run page, "Resend" and the senders still treat today as the order day. The day's real close is `sessionCloseOf(day)` (the calendar's early close, else 16:00), the retry cutoff `retryUntilOf(day)` is one hour before it (`15:00`, `12:00` before a 13:00 close), and `passKindAt(day, time)` answers the kind of a slot from 07:00: the time floored to the half hour against the cutoff floored to the half hour and never later than 15:00 (a later slot `over`, the last one `final`, any earlier one `retry`; `IbPassKind` names `early`, `retry` and `final`).
- Code: `apps/server/src/domain/ib/order-day.ts` (`nyNowOf`, `orderDay`, `IB_SESSION_END`, `MORNING_PASS_AT`), `apps/server/src/wire/ib-premarket.ts` (`AUTO_REPLACE_UNTIL`), `apps/server/src/domain/ib/session-close.ts` (`sessionCloseOf`, `retryUntilOf`, `passKindAt`, `IbPassKind`)
- Tests: `apps/server/test/ib-order-day.test.ts`, `apps/server/test/ib-log-kind.test.ts`, `apps/server/test/session-close.test.ts`

## Removed or legacy
- The run page's "Save to log" and the resend route's `send: false` are gone.

## Known limits
All in the [followups](../../../superpowers/followups/2026-12-05-ib-reference-price-followups.md):
- A "Resend" in the seconds after 04:30:00, before the pass reaches the run, is a sent row: the passes then skip the run's checks for the day.
- A provisional "Resend" before 04:30 is a `provisional` row: the owner may get the orders twice.
- The reference price's limits: [reference.md](reference.md#known-limits).
