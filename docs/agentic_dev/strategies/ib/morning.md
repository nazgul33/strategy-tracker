# IB: The 04:30 job, the reference price and provisional orders
Scope: the 04:30 job's passes, the day's reference price and who stores it, provisional plans and their replacement, sending changed orders, "Resend" and "Try fetching the current price".
Read with: [Telegram](telegram.md), [Log](day-log.md).
Main code: `apps/server/src/pipeline/ib-day.ts`, `apps/server/src/pipeline/ib-morning-state.ts`, `apps/server/src/wire/ib-premarket.ts`, `apps/server/src/domain/ib/reference-price.ts`, `apps/server/src/domain/ib/resend.ts`, `apps/server/src/domain/ib/fetch-reference.ts`, `apps/server/src/domain/ib/order-day.ts`, `apps/server/src/http/routes/ib-reference.ts`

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
4. `finalizePass` stores the day's reference for each distinct ticker of the active runs not in the pending set (`finalizeReference`, one ticker after the other). The 04:30 pass only stores (no sent row of the day exists yet); from the 05:00 pass on it also sends the replacing orders of a run whose provisional orders were sent, once, before 09:30, except for a run a pre-market jump holds (`holdSplitJumps` runs first). The pass's counts do not count those replacements.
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
8. Under the run lock: the run is read again (not active, or sent meanwhile: nothing); `ensureCycle`; the plan from the stored reference (`get`), the assumption, the expected split and the split block (`splitBlockFor`). Blocked `paused` writes one `paused` row; `split-jump` pauses the run with a hold and the hold message (`holdForJump`, after the lock); any other block is a skip reason (`no-close` reads `no-data`). An unblocked plan writes one `morning` row stamped with the job's clock (`epochSeconds(deps.now)`) and, after the lock, sends the orders message with its buttons to every allowed chat (`sendIbOrders`): `sent`.
9. A block `split-expected`, `split-merge` or `split-books` goes to `waitingDay`; `unsettled` is `failed` and retried before the last pass (the owner may still settle); any other block is a skipped day.

With no stored reference the plan is provisional on the last close: the `morning` row has `provisional: true`, the message the provisional line.
- Code: `apps/server/src/pipeline/ib-day.ts` (`planRun`, `pausedDay`, `holdForJump`), `apps/server/src/wire/ib-orders.ts` (`sendIbOrders`), `apps/server/src/domain/ib/day-log.ts` (`epochSeconds`)
- Tests: `apps/server/test/ib-day.test.ts`, `apps/server/test/ib-day-retry.test.ts`, `apps/server/test/ib-day-sent-at.test.ts`, `apps/server/test/ib-day-reference-candle.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 1, "The 04:30 job")

## Skipped days, waits and the replan
`waitingDay` (reasons `split-expected`, `split-merge`, `split-books`) is `failed` with one log line, no row and no message before the last pass, and a skipped day on it. `skippedDay`, under the run lock, needs an active run with no `skipped` row today and reads the plan again with no stored reference (so no jump block; for `split-pending` with no last close). For `unsettled` and the three split waits: still blocked for that reason with a sent row today, nothing; no longer blocked for it, nothing if the reason was `unsettled` or a sent row exists, else `replan`: the run is planned once more in the same pass (`Pass.retried`), never a third time (blocked again, it gets one log line and is left to the next morning, with no skipped row and no message). Otherwise the skip is written: a hold with reason `no-data` from today to the next trading day only for `no-data` and `split-pending`, one `skipped` row, and one message (kind `ib-skipped`): the waiting message with its buttons for `unsettled` (`waitingNotice`), else `renderIbSkipped`. The texts are in [telegram.md](telegram.md#skipped-day-messages). The skip reasons (`IbSkipReason`) are `no-data`, `no-funds`, `unsettled`, `split-pending`, `split-expected`, `split-merge` and `split-books`.
- Code: `apps/server/src/pipeline/ib-day.ts` (`waitingDay`, `skippedDay`, `waitingNotice`)
- Tests: `apps/server/test/ib-day-skip-race.test.ts`, `apps/server/test/ib-day-retry.test.ts`, `apps/server/test/ib-day-expected-split.test.ts`

## The reference price of a day: storeReference
`storeReference(deps, ticker, day)` answers, in this order:
1. The row stored in `ib_reference_prices` for the ticker and day (one row per ticker and trade date): never replaced, whatever its source; answered with `storedNow` false, nothing asked.
2. The pre-market price the provider is asked for (`fetchPreMarketPrice`: the last 1-minute close from 04:00 through 04:30 New York of that day, above 0). A fetch that throws is logged and counts as none.
3. Only when the fetch gave no price: the close of the day's stored 30-minute candle that starts at 04:00 New York (`candleClose`: session `pre`, close above 0, its start read in New York time by `etTime`). A candle that starts at 04:30, or a regular one at 04:00, is not it.

A price is stored with the source `premarket` by `ibRefPriceRepo.insertIfAbsent`, an `INSERT IGNORE` (the first writer wins), which answers `{ row, inserted }` with `inserted` from the affected rows; `storedNow` is true only for the call whose own insert wrote the row. With none of the three nothing is stored and the answer is null: yesterday's close is never stored as a day's reference, and no code writes a `last-close` row. `referencePrice` is `storeReference`'s row alone. Its line: [`ib-ref-premarket`](telegram.md#the-provisional-line-and-the-replacement-lines).
- Code: `apps/server/src/domain/ib/reference-price.ts` (`storeReference`, `candleClose`, `referencePrice`), `apps/server/src/domain/ny-time.ts` (`etTime`), `apps/server/src/db/repos-ib.ts` (`insertIfAbsent`), `packages/market-data/src/yahoo.ts` (`fetchPreMarketPrice`)
- Tests: `apps/server/test/ib-reference-candle.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decision 1)

## A provisional plan
A day with no stored reference goes out *provisional*: `planView` takes the replay's last close (through the run's splits and answers, `ibCloseAt`) as the reference, source `provisional-close`, `provisional: true`. A last close of 0 or below is no close (`blocked: 'no-close'`), and the engine's `ibPlan` throws for a reference of 0 or below. The logged state carries `provisional: true`, and the message and the run page carry the provisional line (`ib-provisional`, `ib.provisional`; [texts](telegram.md#the-provisional-line-and-the-replacement-lines)). The plan's `ref.source` is `premarket`, or `provisional-close` for a provisional plan. A ticker whose candles are stopped has no candle of the day: its orders stay provisional until a pass or the button gets the provider's price.
- Code: `apps/server/src/domain/ib/view.ts` (`planView`), `packages/strategies/src/ib/replay.ts` (`ibCloseAt`), `packages/strategies/src/ib/orders.ts` (`ibPlan`)
- Tests: `apps/server/test/ib-premarket-pass.test.ts`, `apps/server/test/ib-day-reference-candle.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decisions 1 and 9)

## Who stores the reference, and readings that never store
Four paths store, each knowing the split state:
1. Every pass, for each distinct ticker of its active runs not in the pending set (`finalizePass`, before the loop).
2. The candle job's reference step (`referenceAfterCandles`, the second of its three IB steps): each distinct ticker (`normTicker`) of an active or paused IB run whose 30-minute outcome in the run (`PriceBarsCounts.outcomes`, upper-case keys) is `stored`. The collector records every split its answer reports before it stores a candle and answers `split-pending` while one cannot be recorded, so `stored` means no reported split is pending. The step returns 0 at once when the order day is not today (after 16:00) or the repositories have no IB, waits for a running pass (`ibMorningIdle`, one log line), asks `stillCurrent` before each ticker and stops once the order day is not today. A paused run's ticker is stored too (a run resumed later is final at once); only active runs get replacements.
3. "Try fetching the current price" (below).
4. The send after a recorded split (`makeIbAfterSplit`, through `referencePrice`; `split-expected.md`).

A reading never stores: the run page (`loadIbDetail`) and `orderDayPlan` ("Resend", every send after a settle, a confirm or a gained day) read it through `readForPlan` with `ibRefPriceRepo.get` only. A reading cannot know that a split is pending, and the run that stores the 04:00 candle runs the reference step at its end.
- Code: `apps/server/src/wire/ib-premarket.ts` (`finalizePass`, `referenceAfterCandles`), `apps/server/src/pipeline/price-bars.ts` (`storeReferences`), `apps/server/src/domain/ib/runs.ts` (`readForPlan`, `loadIbDetail`), `apps/server/src/domain/ib/resend.ts` (`orderDayPlan`), `apps/server/src/wire/ib-after-split.ts` (`makeIbAfterSplit`)
- Tests: `apps/server/test/ib-premarket-candles.test.ts`, `apps/server/test/price-bars-job-reference.test.ts`, `apps/server/test/http-ib-reference-candle.test.ts`, `apps/server/test/ib-after-split-reference.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decision 3)

## finalizeReference: store, hold, tell, replace
`finalizeReference(deps, ticker, runs)` stores the reference for New York's today (`storeReference`) and does more only when its own insert stored it (`storedNow`): a call that finds the row stored sends nothing, whatever the plan now is, since the price is the one cause this step answers for. Then, before any replacement, it holds every active run on the ticker that the price shows a split on (`holdSplitJumps`), tells a fractional move once (`noticePremarketFraction`; both in `split-holds.md`) and then calls `replaceProvisional` for the runs it did not hold. It runs inside a pass, so it never waits for one; it never throws (a failing ticker is logged under `[ib-reference]`) and answers the number of runs sent orders. The button's route holds and tells the same way when its own insert stored the row, and a resume on the order day holds the resumed run likewise.
- Code: `apps/server/src/wire/ib-premarket.ts` (`finalizeReference`), `apps/server/src/wire/ib-split-jump.ts` (`holdSplitJumps`), `apps/server/src/wire/ib-split-fraction.ts` (`noticePremarketFraction`)
- Tests: `apps/server/test/ib-premarket-pass.test.ts`, `apps/server/test/http-ib-reference-jump.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decision 4)

## replaceProvisional: the replacement before 09:30
`replaceProvisional(env, ticker, runs)` (shared with the button's route) serves each active run of `runs` on the ticker (`normTicker`) in turn, reading the clock right before each, and stops once it is 09:30 New York or later (`AUTO_REPLACE_UNTIL`) or the order day is not today. For each run it calls `sendChangedOrders(..., { onlyReplace: true, afterProvisional: true })`, so nothing is sent for a blocked plan, a plan still provisional, orders equal to the last sent ones, a day with no orders sent, or a day whose newest sent row is not a provisional one (`isProvisionalRow`). The owner gets one message that replaces the provisional orders and says why: `ib-orders-replace-provisional` right after `ib-orders-replace`, set by `logPlan` when the sent row it replaces has `provisional: true` and the new plan is final (`replacesProvisional` of `ordersViewOf` and `IbOrdersView`). A run that throws is logged and the others go on.

Not sent by itself (the owner presses "Resend"): equal order lines (the page reads final and `sent: 'same'`); a fill typed afterwards, which resends nothing by design (`differs`); a run paused or blocked when the price was stored; a replacement whose send failed (its `resend` row is written first, so the page reads `same`). After 09:30 the step stores and sends nothing: the page shows the final plan with `sent: 'differs'` and "Resend" sends it (a 04:00 candle first stored at 09:33 replaces nothing).
- Code: `apps/server/src/wire/ib-premarket.ts` (`replaceProvisional`, `AUTO_REPLACE_UNTIL`), `apps/server/src/domain/ib/resend.ts` (`isProvisionalRow`, `logPlan`), `apps/server/src/domain/ib/day-log.ts` (`ordersViewOf`)
- Tests: `apps/server/test/ib-premarket-pass.test.ts`, `apps/server/test/ib-premarket-pass-more.test.ts`, `apps/server/test/ib-premarket-candles.test.ts`, `apps/server/test/ib-resend-provisional.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decisions 4 and 6)

## Sending changed orders: sendChangedOrders and resendIfChanged
`sendChangedOrders(run, lang, deps, opts)` calls `resendIfChanged` and sends what it answers, with the plan's buttons, to every allowed chat (`sendIbOrders`, kind `ib-orders`); it never throws (a failure is logged) and is true when the orders were logged and a copy was recorded. `resendIfChanged` reads the order day's plan under the run lock (`orderDayPlan`) and answers null, writing nothing, for a blocked plan; for a provisional plan unless `sendProvisional` (the send after a recorded split); with `afterProvisional` unless the newest sent row of the day has `provisional: true` in its state (`isProvisionalRow`); for orders that are the same as the last sent ones (`sentAgainst` `same`); and with `onlyReplace` for a day with no orders sent (`none`). Otherwise `logPlan` writes the row (`resend`, or `provisional` for a provisional plan before 04:30 of its order day: `day-log.md`) and the text, with the replace line when orders were sent for the day (`differs`); the message goes out after the lock. `unsettledWithSent` reads, under the same lock, a plan that waits to be settled (`unsettled`) while orders were sent for its day, else null.
- Code: `apps/server/src/wire/ib-orders.ts` (`sendChangedOrders`), `apps/server/src/domain/ib/resend.ts` (`resendIfChanged`, `IbResendOpts`, `unsettledWithSent`), `apps/server/src/domain/ib/view.ts` (`sentAgainst`)
- Tests: `apps/server/test/ib-resend-changed.test.ts`, `apps/server/test/ib-resend-provisional.test.ts`

## "Resend"
`POST /api/ib/runs/:id/resend` reads no body and always sends: `logIbPlan` logs the order day's plan under the run lock (replace line when it differs from the last sent row, reason line when that row was provisional and this plan is final), then the message goes to every allowed chat. The answer is `{ logId, sent }`, `sent` false only when no copy was recorded; 409 `ib-nothing-to-send` for a blocked plan (nothing written); 404 `not found` for an unknown run. A provisional plan is sent too (`resend` or `provisional` row by the clock: `day-log.md`). The web words the log kind `resend` "Sent again" (`ib.logKind.resend`).
- Code: `apps/server/src/http/routes/ib-log.ts` (`ibLogRouter`), `apps/server/src/domain/ib/resend.ts` (`logIbPlan`)
- Tests: `apps/server/test/http-ib-log.test.ts`, `apps/server/test/http-ib-reference.test.ts`, `apps/server/test/ib-log-kind.test.ts`

## "Try fetching the current price"
`POST /api/ib/runs/:id/reference` turns the order day's provisional orders into final ones when the passes found no price (issue #203). The route, in this order:
1. 404 `not found` for an unknown run (a run of any status is read).
2. 503 `off` without `HttpDeps.askSplits`.
3. When the clock (`nyNowOf(deps).time`) is before 04:30 New York (`MORNING_PASS_AT`): 200 `{ outcome: 'too-early', resent: false }` at once, with no wait for a pass and no provider request (issue #210). A blocked plan pressed then reads `too-early` too.
4. It waits for a running pass (`HttpDeps.morningIdle`, `ibMorningIdle` when absent).
5. `HttpDeps.askSplits(ticker, today)` (`askTickerSplits` over the job's `DayDeps`, wired in `main.ts` with `HttpDeps.fetchPreMarketPrice`, the job's own function; both optional) is the pass's split step: one last-close request whose reported splits go to the recorder. It answers true while a reported split cannot be recorded: 409 `ib-split-pending`, nothing stored.
6. `fetchIbReference` (through `fetchIbReferenceResult`), under the run lock, reads the plan as "Resend" does (`orderDayPlan`): `blocked` for a blocked plan (a pause or hold, an expected split, a split block, a cycle ended with no funds or waiting to be settled, no close; it never unblocks one); `final` for a final plan (a stored reference is never replaced); `not-today` for a provisional plan of another day; `too-early` for one of today when `deps.now.time` is before 04:30, nothing fetched or stored (for a press that crosses 04:30 while it waits: the method's reference is the 04:30 one); else `storeReference` (pre-market price, else the 04:00 candle's close, never the last close): `no-price` or `stored`.
7. When the press's own insert stored the row (`storedNow`), it holds the runs on the ticker the price shows a split on (`holdSplitJumps`), then calls `noticePremarketFraction`, before any send.
8. Only for `stored` and a pressing run not held: `sendChangedOrders(..., { onlyReplace: true })` at any hour (the owner's press is no send by itself: no 09:30 limit), with the reason line when they replace provisional orders; nothing for a day with no orders sent (a press never sends a day's first orders) or for orders equal to the last sent row.
9. When `storedNow`, `replaceProvisional` for the other active runs on the ticker that were not held (only before 09:30 and while the order day is today). A press that finds the row stored sends nothing to anyone else.
10. The answer is 200 `{ outcome, resent }`; `{ outcome: 'split-held', resent: false }` when the pressing run was held (`IbReferenceOutcome`; `fetchIbReference` itself never answers it).

The Orders tab shows the button (test id `ibFetchRef`, label `ib.fetchRef`) while the plan is provisional, not blocked and dated today and the detail's `nowTime` (New York time of the read, 'HH:MM') is 04:30 or later; every button of the panel is off while one request runs. The outcome is worded by `ib.fetchRef.*` (`stored` with `resent` is `ib.fetchRef.storedSent`: "... were sent to Telegram, replacing the earlier ones"; `split-held` is `ib.fetchRef.splitHeld`) and a 409 `ib-split-pending` by `ibErr.ib-split-pending`. The note shows under both branches of the panel (a `blocked` note survives the re-read), in the warning tone for `blocked`, `not-today`, `too-early`, `no-price` and `split-held`, positive for `stored` and `final`.
- Code: `apps/server/src/http/routes/ib-reference.ts` (`ibReferenceRouter`, `httpReplaceEnv`), `apps/server/src/domain/ib/fetch-reference.ts` (`fetchIbReference`, `fetchIbReferenceResult`, `IbReferenceOutcome`), `apps/server/src/pipeline/ib-day.ts` (`askTickerSplits`), `apps/server/src/main.ts` (`askSplits`), `apps/web/src/components/ib/IbOrdersPanel.tsx` (`canFetch`, `NEUTRAL_OUTCOMES`, `fetchRefKey`)
- Tests: `apps/server/test/ib-fetch-reference.test.ts`, `apps/server/test/http-ib-reference.test.ts`, `apps/server/test/http-ib-reference-others.test.ts`, `apps/server/test/http-ib-reference-jump.test.ts`, `apps/web/src/components/ib/IbOrdersPanel.test.tsx`, `apps/web/src/components/ib/IbOrdersPanelSplit.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-03-ib-fetch-reference-design.md` (How it works), `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decision 11)

## The order day and the New York clock
`nyNowOf` gives the New York date, the 'HH:MM' time and whole epoch seconds (`at`) from one reading of an injected clock; without one it reads today first, then the real time (a skew across midnight can only make the date older). `orderDay` is today on a trading day before 16:00 New York (`IB_SESSION_END`), else the next trading day. `MORNING_PASS_AT` is 04:30: the boundary of the button and of a provisional row versus a `resend` row. `AUTO_REPLACE_UNTIL` is 09:30.
- Code: `apps/server/src/domain/ib/order-day.ts` (`nyNowOf`, `orderDay`, `IB_SESSION_END`, `MORNING_PASS_AT`), `apps/server/src/wire/ib-premarket.ts` (`AUTO_REPLACE_UNTIL`)
- Tests: `apps/server/test/ib-order-day.test.ts`, `apps/server/test/ib-log-kind.test.ts`

## Removed or legacy
- `readingReference`, `REFERENCE_FROM_CANDLE_AT` and the 07:30 rule (a reading that stored the 04:00 candle) are gone.
- No code writes a `last-close` reference row. The source value stays, the engine still warns `ref-fallback` for it (`ib-warn-ref-fallback`, `ib-ref-last-close`) and the split recorder still rewrites such a row of a split day: only an old row meets them.
- A final plan no longer answers `stored` on the button.
- The run page's "Save to log" and the resend route's `send: false` are gone.

## Known limits
All in the [followups](../../../superpowers/followups/2026-12-05-ib-reference-price-followups.md):
- A "Resend" in the seconds after 04:30:00, before the pass reaches the run, is a sent row: the passes then skip the run's checks for the day.
- A provisional "Resend" before 04:30 is a `provisional` row: the owner may get the orders twice.
- A replacement is tried once, by the call that stored the price.
- Until a ticker's row exists every candle run that stored it asks the provider again: with no 04:00 candle and no provider price, once per candle run all day, serially, 15 seconds at most each.
- A ticker of paused runs only is stored by the candle step alone.
- A provisional reference after "fix shares and price" with no split row is the last close on the old basis (#141, #195).
- `POST /reference` can answer 500 after it stored the price (nothing sent), or `stored` for a price another writer stored.
