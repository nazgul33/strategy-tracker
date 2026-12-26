# IB: The reference price and provisional orders
Scope: the day's reference price (`storeReference`) and who stores it, provisional plans, `finalizeReference` and `replaceProvisional` (the replacement before 09:30), and "Try fetching the current price".
Read with: [The 04:30 job](morning.md), [Telegram](telegram.md#the-provisional-line-and-the-replacement-lines), [Log](day-log.md), [Split holds](split-holds.md), [Expected splits](split-expected.md).
Main code: `apps/server/src/domain/ib/reference-price.ts`, `apps/server/src/wire/ib-premarket.ts`, `apps/server/src/domain/ib/fetch-reference.ts`, `apps/server/src/http/routes/ib-reference.ts`

## The reference price of a day: storeReference
`storeReference(deps, ticker, day)` answers, in this order:
1. The row stored in `ib_reference_prices` for the ticker and day (one row per ticker and trade date): never replaced, whatever its source; answered with `storedNow` false, nothing asked.
2. The pre-market price the provider is asked for ([`fetchPreMarketPrice`](../../shared/prices-and-closes.md#the-pre-market-price)). A fetch that throws is logged and counts as none.
3. Only when the fetch gave no price: the close of the day's stored 30-minute candle that starts at 04:00 New York (`candleClose`: session `pre`, close above 0, its start read in New York time by `etTime`). A candle that starts at 04:30, or a regular one at 04:00, is not it.

A price is stored with the source `premarket` by `ibRefPriceRepo.insertIfAbsent`, an `INSERT IGNORE` (the first writer wins), which answers `{ row, inserted }` with `inserted` from the affected rows; `storedNow` is true only for the call whose own insert wrote the row. With none of the three nothing is stored and the answer is null: yesterday's close is never stored as a day's reference ([no `last-close` row](#removed-or-legacy)). `referencePrice` is `storeReference`'s row alone. Its line: [`ib-ref-premarket`](telegram.md#the-provisional-line-and-the-replacement-lines).
- Code: `apps/server/src/domain/ib/reference-price.ts` (`storeReference`, `candleClose`, `referencePrice`), `apps/server/src/domain/ny-time.ts` (`etTime`), `apps/server/src/db/repos-ib.ts` (`insertIfAbsent`), `packages/market-data/src/yahoo.ts` (`fetchPreMarketPrice`)
- Tests: `apps/server/test/ib-reference-candle.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decision 1)

## A provisional plan
A day with no stored reference goes out *provisional*: `planView` takes the replay's last close (through the run's splits and answers, `ibCloseAt`) as the reference, source `provisional-close`, `provisional: true`. A last close of 0 or below is no close (`blocked: 'no-close'`), and the engine's `ibPlan` throws for a reference of 0 or below. The logged state carries `provisional: true`, and the message and the run page carry the provisional line (`ib-provisional`, `ib.provisional`; [texts](telegram.md#the-provisional-line-and-the-replacement-lines)). The plan's `ref.source` is `premarket`, or `provisional-close` for a provisional plan. A ticker whose candles are stopped has no candle of the day: its orders stay provisional until a pass or the button gets the provider's price.
- Code: `apps/server/src/domain/ib/view-plan.ts` (`planView`), `packages/strategies/src/ib/replay.ts` (`ibCloseAt`), `packages/strategies/src/ib/orders.ts` (`ibPlan`)
- Tests: `apps/server/test/ib-premarket-pass.test.ts`, `apps/server/test/ib-day-reference-candle.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decisions 1 and 9)

## Who stores the reference, and readings that never store
Four paths store, each knowing the split state:
1. Every pass, for each distinct ticker of its active runs not in the pending set (`finalizePass`, before the loop).
2. The candle job's reference step (`referenceAfterCandles`, the second of its three IB steps): each distinct ticker (`normTicker`) of an active or paused IB run whose 30-minute outcome in the run (`PriceBarsCounts.outcomes`, upper-case keys) is `stored`. The collector records every split its answer reports before it stores a candle and answers `split-pending` while one cannot be recorded, so `stored` means no reported split is pending. The step returns 0 at once when the order day is not today (after the day's close, `sessionCloseOf`) or the repositories have no IB, does not wait for a running pass (the send turns keep a replacement behind the pass's message), asks `stillCurrent` before each ticker and stops once the order day is not today. A paused run's ticker is stored too (a run resumed later is final at once); only active runs get replacements.
3. "Try fetching the current price" (below).
4. The send after a recorded split (`makeIbAfterSplit`, through `referencePrice`; [split-expected.md](split-expected.md)).

A reading never stores: the run page (`loadIbDetail`) and `orderDayPlan` ("Resend", every send after a settle, a press or a gained day) read it through `readForPlan` with `ibRefPriceRepo.get` only. A reading cannot know that a split is pending, and the run that stores the 04:00 candle runs the reference step at its end.
- Code: `apps/server/src/wire/ib-premarket.ts` (`finalizePass`, `referenceAfterCandles`), `apps/server/src/pipeline/price-bars.ts` (`storeReferences`), `apps/server/src/domain/ib/runs.ts` (`readForPlan`, `loadIbDetail`), `apps/server/src/domain/ib/resend.ts` (`orderDayPlan`), `apps/server/src/wire/ib-after-split.ts` (`makeIbAfterSplit`)
- Tests: `apps/server/test/ib-premarket-candles.test.ts`, `apps/server/test/price-bars-job-reference.test.ts`, `apps/server/test/http-ib-reference-candle.test.ts`, `apps/server/test/ib-after-split-reference.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decision 3)

## finalizeReference: store, hold, tell, replace
`finalizeReference(deps, ticker, runs)` stores the reference for New York's today (`storeReference`) and does more only when its own insert stored it (`storedNow`): a call that finds the row stored sends nothing, whatever the plan now is, since the price is the one cause this step answers for. Then, before any replacement, it holds every active run on the ticker that the price shows a split on (`holdSplitJumps`), tells a fractional move once (`noticePremarketFraction`; both in [split-holds.md](split-holds.md)) and then calls `replaceProvisional` for the runs it did not hold. Both a pass (`finalizePass`) and the candle job's step call it, and it never waits for a pass; it never throws (a failing ticker is logged under `[ib-reference]`) and answers the number of runs sent orders. The other places that hold on a stored price: [the pre-market jump](split-holds.md#the-pre-market-jump).
- Code: `apps/server/src/wire/ib-premarket.ts` (`finalizeReference`), `apps/server/src/wire/ib-split-jump.ts` (`holdSplitJumps`), `apps/server/src/wire/ib-split-fraction.ts` (`noticePremarketFraction`)
- Tests: `apps/server/test/ib-premarket-pass.test.ts`, `apps/server/test/http-ib-reference-jump.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decision 4)

## replaceProvisional: the replacement before 09:30
`replaceProvisional(env, ticker, runs)` (shared with the button's route) serves each active run of `runs` on the ticker (`normTicker`) in turn, reading the clock right before each, and stops once it is 09:30 New York or later (`AUTO_REPLACE_UNTIL`) or the order day is not today. For each run it calls `sendChangedOrders(..., { onlyReplace: true, afterProvisional: true })`, so nothing is sent for a blocked plan, a plan still provisional, orders equal to the last sent ones, a day with no orders sent, or a day whose newest sent row is not a provisional one (`isProvisionalRow`). The owner gets one message that replaces the provisional orders and says why: `ib-orders-replace-provisional` right after `ib-orders-replace`, set by `logPlan` when the sent row it replaces has `provisional: true` and the new plan is final (`replacesProvisional` of `ordersViewOf` and `IbOrdersView`). A run that throws is logged and the others go on.

Not sent by itself (the owner presses "Resend"): equal order lines (the page reads final and `sent: 'same'`); a fill typed afterwards, which resends nothing by design (`differs`); a run paused or blocked when the price was stored; a replacement whose send failed (its `resend` row is written first, so the page reads `same`). After 09:30 the step stores and sends nothing: the page shows the final plan with `sent: 'differs'` and "Resend" sends it (a 04:00 candle first stored at 09:33 replaces nothing).
- Code: `apps/server/src/wire/ib-premarket.ts` (`replaceProvisional`, `AUTO_REPLACE_UNTIL`), `apps/server/src/domain/ib/resend.ts` (`isProvisionalRow`, `logPlan`), `apps/server/src/domain/ib/day-log.ts` (`ordersViewOf`)
- Tests: `apps/server/test/ib-premarket-pass.test.ts`, `apps/server/test/ib-premarket-pass-more.test.ts`, `apps/server/test/ib-premarket-candles.test.ts`, `apps/server/test/ib-resend-provisional.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decisions 4 and 6)

## "Try fetching the current price"
`POST /api/ib/runs/:id/reference` turns the order day's provisional orders into final ones when the passes found no price (issue #203). The route, in this order:
1. 404 `not found` for an unknown run (a run of any status is read).
2. 503 `off` without `HttpDeps.askSplits`.
3. When the clock (`nyNowOf(deps).time`) is before 04:30 New York (`MORNING_PASS_AT`): 200 `{ outcome: 'too-early', resent: false, delivered: false }` at once, with no wait for a pass and no provider request (issue #210). A blocked plan pressed then reads `too-early` too.
4. It waits for a running pass (`HttpDeps.morningIdle`, `ibMorningIdle` when absent); the step after candles does not.
5. `HttpDeps.askSplits(ticker, today)` (`askTickerSplits` over the job's `DayDeps`, wired in `apps/server/src/main.ts` with `HttpDeps.fetchPreMarketPrice`, the job's own function; both optional) is the pass's split step: one last-close request whose reported splits go to the recorder. It answers true while a reported split cannot be recorded: 409 `ib-split-pending`, nothing stored.
6. `fetchIbReference` (through `fetchIbReferenceResult`), under the run lock, reads the plan as "Resend" does (`orderDayPlan`): `blocked` for a blocked plan (a pause or hold, an expected split, a split block, a cycle ended with no funds or waiting to be settled, no close; it never unblocks one); `final` for a final plan (a stored reference is never replaced); `not-today` for a provisional plan of another day; `too-early` for one of today when `deps.now.time` is before 04:30, nothing fetched or stored (for a press that crosses 04:30 while it waits: the method's reference is the 04:30 one); else `storeReference` (pre-market price, else the 04:00 candle's close, never the last close): `no-price` or `stored`.
7. When the press's own insert stored the row (`storedNow`), it holds the runs on the ticker the price shows a split on (`holdSplitJumps`), then calls `noticePremarketFraction`, before any send.
8. Only for `stored` and a pressing run not held: `sendChangedOrders(..., { onlyReplace: true })` at any hour (the owner's press is no send by itself: no 09:30 limit), with the reason line when they replace provisional orders; nothing for a day with no orders sent (a press never sends a day's first orders) or for orders equal to the last sent row.
9. When `storedNow`, `replaceProvisional` for the other active runs on the ticker that were not held (only before 09:30 and while the order day is today). A press that finds the row stored sends nothing to anyone else.
10. The answer is 200 `{ outcome, resent, delivered }`; `{ outcome: 'split-held', resent: false, delivered: false }` when the pressing run was held (`IbReferenceOutcome`; `fetchIbReference` itself never answers it).

The Orders tab shows the button (test id `ibFetchRef`, label `ib.fetchRef`) while the plan is provisional, not blocked and dated today and the detail's `nowTime` (New York time of the read, 'HH:MM') is 04:30 or later; every button of the panel is off while one request runs. The outcome is worded by `ib.fetchRef.*` (`stored` with `resent` is `ib.fetchRef.storedSent` when `delivered` ("... were sent to Telegram, replacing the earlier ones") and `ib.fetchRef.storedLogged` when not ("... logged but not delivered to Telegram"); `split-held` is `ib.fetchRef.splitHeld`) and a 409 `ib-split-pending` by `ibErr.ib-split-pending`. The note shows under both branches of the panel (a `blocked` note survives the re-read), in the warning tone for `blocked`, `not-today`, `too-early`, `no-price` and `split-held`, positive for `stored` (warning for `ib.fetchRef.storedLogged`: a message that did not reach Telegram is not a positive outcome) and `final`.
- Code: `apps/server/src/http/routes/ib-reference.ts` (`ibReferenceRouter`, `httpReplaceEnv`), `apps/server/src/domain/ib/fetch-reference.ts` (`fetchIbReference`, `fetchIbReferenceResult`, `IbReferenceOutcome`), `apps/server/src/pipeline/ib-day.ts` (`askTickerSplits`), `apps/server/src/main.ts` (`askSplits`), `apps/web/src/components/ib/IbOrdersPanel.tsx` (`canFetch`, `NEUTRAL_OUTCOMES`, `fetchRefKey`)
- Tests: `apps/server/test/ib-fetch-reference.test.ts`, `apps/server/test/http-ib-reference.test.ts`, `apps/server/test/http-ib-reference-others.test.ts`, `apps/server/test/http-ib-reference-jump.test.ts`, `apps/web/src/components/ib/IbOrdersPanel.test.tsx`, `apps/web/src/components/ib/IbOrdersPanelSplit.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-03-ib-fetch-reference-design.md` (How it works), `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decision 11)

## Removed or legacy
- `readingReference`, `REFERENCE_FROM_CANDLE_AT` and the 07:30 rule (a reading that stored the 04:00 candle) are gone.
- The `last-close` reference source and the `ref-fallback` warning are gone: `ib_reference_prices.source` is `premarket` alone ([migration 0046](../../shared/migrations-2.md#0046-the-reference-source-narrows-to-premarket)), `IbRef['source']` is `premarket` or `provisional-close`, the engine never warns `ref-fallback` and the Telegram keys `ib-ref-last-close` and `ib-warn-ref-fallback` are removed. Old log rows (before G1) still hold `ref.source` `last-close` and `warnings` `ref-fallback` in their state: the cycle view shows them with their old labels (`ib.refSource.lastClose`, `ib.warning.refFallback`, `IbLoggedRefSource` for the light column) and `checkLog` replays one with its price as a stored one (`loggedRef`), with the same result (the check route answers 409 for such a row, whose engine version is an earlier one). The split recorder no longer rewrites a reference row of a split day.
- A final plan no longer answers `stored` on the button.

## Known limits
All in the [followups](../../../superpowers/followups/2026-12-05-ib-reference-price-followups.md):
- A replacement is tried once, by the call that stored the price.
- Until a ticker's row exists every candle run that stored it asks the provider again: with no 04:00 candle and no provider price, once per candle run all day, serially, 15 seconds at most each.
- A ticker of paused runs only is stored by the candle step alone.
- A split older than the `5d` candle answer that stays pending is not seen by the candle step; the passes still leave the run unplanned.
- A provisional reference after "fix shares and price" with no split row is the last close on the old basis (#141, #195).
- `POST /reference` can answer 500 after it stored the price (nothing sent), or `stored` for a price another writer stored.
