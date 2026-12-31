# IB: The reference price and provisional orders
Scope: the day's reference price (`storeReference`), who stores it, what follows a store (the jump hold and the fraction notice) and provisional plans.
Read with: [The 04:30 job](morning.md), [Telegram](telegram.md#the-provisional-line-and-the-replacement-lines), [Log](day-log.md), [Split holds](split-holds.md), [Expected splits](split-expected.md).
Main code: `apps/server/src/domain/ib/reference-price.ts`, `apps/server/src/wire/ib-price-today.ts`

## The reference price of a day: storeReference
The day's reference may be any price of today, from the pre-market or the regular session. `storeReference(deps, ticker, day)` answers, in this order:
1. The row stored in `ib_reference_prices` for the ticker and day (one row per ticker and trade date): never replaced, whatever its source; answered with `storedNow` false, nothing asked.
2. The provider's price of today ([`fetchPriceOfToday`](../../shared/prices-and-closes.md#the-price-of-today)), when above 0. A fetch that throws is logged and counts as none.
3. Only when the fetch gave no price: the close of the day's newest stored 30-minute candle that ended by `deps.at` (the real clock when absent), of the session `pre` or `regular`, close above 0 (`candlePriceOfToday`). A running candle, a `post` one and another day's are not it.

The row keeps the `source`, `premarket` for a price of the pre-market and `regular` for one of the regular session, and the moment `priced_at` (`pricedAt`, epoch seconds): the provider's minute, or the candle's end; null on a row that has none. It is written by `ibRefPriceRepo.insertIfAbsent`, an `INSERT IGNORE` (the first writer wins), which answers `{ row, inserted }` with `inserted` from the affected rows; `storedNow` is true only for the call whose own insert wrote the row. With none of the three nothing is stored and the answer is null: yesterday's close is never stored as a day's reference ([no `last-close` row](#removed-or-legacy)).
- Code: `apps/server/src/domain/ib/reference-price.ts` (`storeReference`, `candlePriceOfToday`), `apps/server/src/db/repos-ib.ts` (`insertIfAbsent`), `packages/market-data/src/yahoo.ts` (`fetchPriceOfToday`)
- Tests: `apps/server/test/ib-reference-candle.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decision 1)

## A provisional plan
A day with no stored reference goes out *provisional*: `planView` takes the replay's last close (through the run's splits and answers, `ibCloseAt`) as the reference, source `provisional-close`, `provisional: true`. A last close of 0 or below is no close (`blocked: 'no-close'`), and the engine's `ibPlan` throws for a reference of 0 or below. The logged state carries `provisional: true`, and the message and the run page carry the provisional line (`ib-provisional`, `ib.provisional`; [texts](telegram.md#the-provisional-line-and-the-replacement-lines)). The plan's `ref.source` is the stored row's (`premarket` or `regular`), or `provisional-close` for a provisional plan. A ticker whose candles are stopped has no candle of the day: its orders stay provisional until a price is stored from the provider by [one of the storing paths](#who-stores-the-reference-and-readings-that-never-store).

A price stored after provisional orders went out replaces nothing by itself: the page shows the final plan with `sent: 'differs'` and "Resend" sends it. A later [send of changed orders](morning-resend.md#sending-changed-orders-sendchangedorders-and-resendifchanged) for another cause (a settle, a gained day, the start-up check, say) replaces them too. A message that replaces provisional orders says why: `ib-orders-replace-provisional` right after `ib-orders-replace`, set by `logPlan` when the sent row it replaces has `provisional: true`, the new plan is final and some sent row of the day may have reached the owner (`reachedOwner`; with none, the message carries neither line) (`replacesProvisional` of `ordersViewOf` and `IbOrdersView`).
- Code: `apps/server/src/domain/ib/view-plan.ts` (`planView`), `packages/strategies/src/ib/replay.ts` (`ibCloseAt`), `packages/strategies/src/ib/orders.ts` (`ibPlan`), `apps/server/src/domain/ib/resend.ts` (`isProvisionalRow`, `logPlan`, `reachedOwner`), `apps/server/src/domain/ib/day-log.ts` (`ordersViewOf`)
- Tests: `apps/server/test/ib-price-today-pass.test.ts`, `apps/server/test/ib-day-reference-candle.test.ts`, `apps/server/test/ib-resend-provisional.test.ts`, `apps/server/test/ib-resend-retry-head.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decisions 1, 6 and 9)

## Who stores the reference, and readings that never store
Two paths store, each knowing the split state:
1. Every pass that serves runs, for each distinct ticker of the active runs it is about to serve (a `retry` or `final` pass serves only the runs not served yet) that is not in the pending set (`storePassPrices`, before the loop). It never throws: a failing ticker is logged under `[ib-reference]`.
2. The waiting orders' sender (`sendWaitingOrders`): after a recorded split and after the other events that unblock a skipped day ([the sender](split-after.md#the-waiting-orders-sender)). It stores nothing while a split of the ticker is pending.

The candle job stores no reference; a stored candle is read by these two paths when the provider has no price.

A reading never stores: the run page (`loadIbDetail`) and `orderDayPlan` ("Resend", every send after a settle or a gained day) read it through `readForPlan` with `ibRefPriceRepo.get` only.
- Code: `apps/server/src/wire/ib-price-today.ts` (`storePassPrices`), `apps/server/src/domain/ib/runs.ts` (`readForPlan`, `loadIbDetail`), `apps/server/src/domain/ib/resend.ts` (`orderDayPlan`), `apps/server/src/wire/ib-after-split.ts` (`makeIbAfterSplit`), `apps/server/src/wire/ib-waiting-send.ts` (`sendWaitingOrders`)
- Tests: `apps/server/test/ib-price-today-pass.test.ts`, `apps/server/test/ib-after-split-reference.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decision 3)

## A stored price: hold and tell
Whichever path stores the row by its own insert (`storedNow`) calls `serveStoredPrice(env, ticker, runs)`: a call that finds the row stored does neither. It holds every active run of `runs` on the ticker that the price shows a split on (`holdSplitJumps`), tells a fractional move once (`noticePremarketFraction`; both in [split-holds.md](split-holds.md)) and answers the ids held. It sends no orders. A pass hands it every run it listed, the served ones too, for each ticker with a run still to serve. The other places that hold on a stored price: [the pre-market jump](split-holds.md#the-pre-market-jump).
- Code: `apps/server/src/wire/ib-price-today.ts` (`serveStoredPrice`, `PriceEnv`), `apps/server/src/wire/ib-split-jump.ts` (`holdSplitJumps`), `apps/server/src/wire/ib-split-fraction.ts` (`noticePremarketFraction`)
- Tests: `apps/server/test/ib-price-today-pass.test.ts`, `apps/server/test/ib-day-split-jump.test.ts`, `apps/server/test/ib-day-split-jump-flat.test.ts`, `apps/server/test/ib-two-runs-pass.test.ts`, `apps/server/test/ib-two-runs-sender.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decision 4)

## Removed or legacy
- `readingReference`, `REFERENCE_FROM_CANDLE_AT` and the 07:30 rule (a reading that stored the 04:00 candle) are gone.
- The `last-close` reference source and the `ref-fallback` warning are gone: `ib_reference_prices.source` never holds it, `IbRef['source']` is `premarket`, `regular` or `provisional-close`, the engine never warns `ref-fallback` and the Telegram keys `ib-ref-last-close` and `ib-warn-ref-fallback` are removed. Old log rows (before G1) still hold `ref.source` `last-close` and `warnings` `ref-fallback` in their state: the cycle view shows them with their old labels (`ib.refSource.lastClose`, `ib.warning.refFallback`, `IbLoggedRefSource` for the light column) and `checkLog` replays one with its price as a stored one (`loggedRef`), with the same result (the check route answers 409 for such a row, whose engine version is an earlier one). The split recorder no longer rewrites a reference row of a split day.
- A final plan no longer answers `stored` on the button.
- `referencePrice` (`storeReference`'s row alone) is gone: every caller needs `storedNow`.
- The replacement of provisional orders when the day's price arrives is gone, with `ib-premarket.ts` (`finalizeReference`, `replaceProvisional`, `AUTO_REPLACE_UNTIL`, `referenceAfterCandles`, `finalizePass`, `serveStoredReference`), the candle job's reference step (`PriceBarsDeps.reference`) and `IbResendOpts.afterProvisional`.
- "Try fetching the current price" is gone: `POST /api/ib/runs/:id/reference` (`ib-reference.ts`, `ibReferenceRouter`), `fetch-reference.ts` (`fetchIbReference`, `fetchIbReferenceResult`, `IbReferenceOutcome`), `HttpDeps.askSplits`, `ibApi.fetchReference`, the Orders panel's button (`ibFetchRef`, `ibFetchRefNote`) and the `ib.fetchRef*` keys.

## Known limits
All in the [followups](../../../superpowers/followups/2026-12-05-ib-reference-price-followups.md):
- `ib-provisional` and `ib.provisional` still promise replacement orders when a price is stored before 09:30; no path sends them by itself.
- A ticker of paused runs only has no reference stored by itself.
- A provisional reference after "fix shares and price" with no split row is the last close on the old basis (#141, #195).
