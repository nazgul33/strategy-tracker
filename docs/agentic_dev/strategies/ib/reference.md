# IB: The reference price of a day
Scope: the day's reference price (`storeReference`), who stores it, what follows a store (the jump hold and the fraction notice) and a day with no price.
Read with: [The 04:30 job](morning.md), [Telegram](telegram.md#the-reference-line), [Log](day-log.md), [Split holds](split-holds.md), [Expected splits](split-expected.md).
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

## No price of today, no plan
A day with no stored reference has no orders: `planView` answers `blocked: 'no-price'`, the last thing it looks at (after `no-close`, so a missing close is named first). Such a plan has no orders, `ref: null` and `buyAmountCents` 0, and keeps the books and the star price, which does not depend on the reference. Nothing sends it or logs it as sent: a pass skips the day ([skipped days](morning.md#skipped-days-waits-and-the-replan)), the waiting orders' sender sends nothing, "Resend" answers 409. So an evening view, whose order day is the next trading day, is `no-price`. A ticker whose candles are stopped has no candle of the day: it has no orders until a price is stored from the provider by [one of the storing paths](#who-stores-the-reference-and-readings-that-never-store). The pass that finds a price sends the orders and lifts the day hold.

`blockedNow` (whether "now or next trading day" means anything for a run) counts `no-price` as not blocked: it plans with no price on purpose.

`lastCloseStands` (given by the simulator, `simDay`, and the log check, `checkLog`, only) works a plan with no stored price out from the replay's last close (through the run's splits and answers, `ibCloseAt`): `ref.source` `provisional-close`, `provisional: true`. A last close of 0 or below is no close (`blocked: 'no-close'`), and the engine's `ibPlan` throws for a reference of 0 or below. A real run's plan has `provisional: false`; `ordersViewOf` throws for a plan on the last close.
- Code: `apps/server/src/domain/ib/view-plan.ts` (`planView`, `lastCloseStands`), `apps/server/src/domain/ib/plan-blocked.ts` (`blockedNow`), `packages/strategies/src/ib/replay.ts` (`ibCloseAt`), `packages/strategies/src/ib/orders.ts` (`ibPlan`), `apps/server/src/domain/ib/day-log.ts` (`ordersViewOf`), `apps/server/src/domain/ib/log-check.ts` (`checkLog`), `apps/server/src/sim/ib-sim-day.ts` (`simDay`)
- Tests: `apps/server/test/ib-day-no-price.test.ts`, `apps/server/test/ib-view.test.ts`, `apps/server/test/ib-price-today-pass.test.ts`, `apps/server/test/ib-day-reference-candle.test.ts`, `apps/server/test/ib-log-check-ref.test.ts`

## Who stores the reference, and readings that never store
Two paths store, each knowing the split state:
1. Every pass that serves runs, for each distinct ticker of the active runs it is about to serve (a `retry` or `final` pass serves only the runs not served yet) that is not in the pending set (`storePassPrices`, before the loop). It never throws: a failing ticker is logged under `[ib-reference]`.
2. The waiting orders' sender (`sendWaitingOrders`): after a recorded split and after the other events that unblock a skipped day ([the sender](split-after.md#the-waiting-orders-sender)). It stores nothing while a split of the ticker is pending.

The candle job stores no reference; a stored candle is read by these two paths when the provider has no price.

A reading never stores: the run page (`loadIbDetail`) and `orderDayPlan` (the check after a write, a gained day or a split) read it through `readForPlan` with `ibRefPriceRepo.get` only.
- Code: `apps/server/src/wire/ib-price-today.ts` (`storePassPrices`), `apps/server/src/domain/ib/runs.ts` (`readForPlan`, `loadIbDetail`), `apps/server/src/domain/ib/day-change.ts` (`orderDayPlan`), `apps/server/src/wire/ib-after-split.ts` (`makeIbAfterSplit`), `apps/server/src/wire/ib-waiting-send.ts` (`sendWaitingOrders`)
- Tests: `apps/server/test/ib-price-today-pass.test.ts`, `apps/server/test/ib-after-split-reference.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decision 3)

## A stored price: hold and tell
Whichever path stores the row by its own insert (`storedNow`) calls `serveStoredPrice(env, ticker, runs)`: a call that finds the row stored does neither. It holds every active run of `runs` on the ticker that the price shows a split on (`holdSplitJumps`), tells a fractional move once (`noticePremarketFraction`; both in [split-holds.md](split-holds.md)) and answers the ids held. It sends no orders. A pass hands it every run it listed, the served ones too, for each ticker with a run still to serve. The other places that hold on a stored price: [the pre-market jump](split-holds.md#the-pre-market-jump).
- Code: `apps/server/src/wire/ib-price-today.ts` (`serveStoredPrice`, `PriceEnv`), `apps/server/src/wire/ib-split-jump.ts` (`holdSplitJumps`), `apps/server/src/wire/ib-split-fraction.ts` (`noticePremarketFraction`)
- Tests: `apps/server/test/ib-price-today-pass.test.ts`, `apps/server/test/ib-day-split-jump.test.ts`, `apps/server/test/ib-day-split-jump-flat.test.ts`, `apps/server/test/ib-two-runs-pass.test.ts`, `apps/server/test/ib-two-runs-sender.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (decision 4)

## Removed or legacy
- `readingReference`, `REFERENCE_FROM_CANDLE_AT` and the 07:30 rule (a reading that stored the 04:00 candle) are gone.
- The `last-close` reference source and the `ref-fallback` warning are gone: `ib_reference_prices.source` never holds it, `IbRef['source']` is `premarket`, `regular` or (the simulator and old rows) `provisional-close`, the engine never warns `ref-fallback` and the Telegram keys `ib-ref-last-close` and `ib-warn-ref-fallback` are removed. Old log rows (before G1) still hold `ref.source` `last-close` and `warnings` `ref-fallback` in their state: the cycle view shows them with their old labels (`ib.refSource.lastClose`, `ib.warning.refFallback`, `IbLoggedRefSource` for the light column) and `checkLog` replays one with its price as a stored one (`loggedRef`), with the same result (the check route answers 409 for such a row, whose engine version is an earlier one). The split recorder no longer rewrites a reference row of a split day.
- A final plan no longer answers `stored` on the button.
- `referencePrice` (`storeReference`'s row alone) is gone: every caller needs `storedNow`.
- Provisional orders are gone: a day with no stored price has no orders ([above](#no-price-of-today-no-plan)). With them went `isProvisionalRow`, `provisionalOnly`, `MESSAGE_KINDS`, `IbResendOpts.sendProvisional`, `replacesProvisional` and the Telegram keys `ib-provisional`, `ib-ref-provisional-close`, `ib-orders-replace-provisional` and `ib-skipped-provisional`. Old `ib_day_logs` rows may be of the kind `provisional` or hold `provisional: true` in their state; the run page and the log check still read them.
- The replacement of provisional orders when the day's price arrives is gone, with `ib-premarket.ts` (`finalizeReference`, `replaceProvisional`, `AUTO_REPLACE_UNTIL`, `referenceAfterCandles`, `finalizePass`, `serveStoredReference`), the candle job's reference step (`PriceBarsDeps.reference`) and `IbResendOpts.afterProvisional`.
- "Try fetching the current price" is gone: `POST /api/ib/runs/:id/reference` (`ib-reference.ts`, `ibReferenceRouter`), `fetch-reference.ts` (`fetchIbReference`, `fetchIbReferenceResult`, `IbReferenceOutcome`), `HttpDeps.askSplits`, `ibApi.fetchReference`, the Orders panel's button (`ibFetchRef`, `ibFetchRefNote`) and the `ib.fetchRef*` keys.

## Known limits
All in the [followups](../../../superpowers/followups/2026-12-05-ib-reference-price-followups.md):
- A ticker of paused runs only has no reference stored by itself; [the two-step day followups](../../../superpowers/followups/2026-12-31-ib-two-step-day-followups.md#known-limits).
