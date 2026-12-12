# MR: Engine
Scope: a mean-reversion run's settings, buckets and budget, the orders planned each morning (buy, target sell, cut-loss stop, forced exit), partial fills, stale and cancelled orders, the morning pipeline and its unconfirmed-orders line.
Read with: [Booking](booking.md), [Edits, deletes and recalculation](edits.md), [Screenshot fills](capture.md), [Simulator](sim.md), [States](states.md), [Telegram](telegram.md), [Routes](api.md), [runs-and-locks.md](../../shared/runs-and-locks.md), [prices-and-closes.md](../../shared/prices-and-closes.md), [notices.md](../../shared/notices.md), [jobs.md](../../shared/jobs.md).
Main code: `packages/strategies/src/mean-reversion.ts`, `packages/core/src/fills.ts`, `packages/core/src/domain.ts`, `packages/core/src/money.ts`, `apps/server/src/pipeline/day.ts`, `apps/server/src/domain/pool-edit.ts`, `apps/server/src/domain/ppm.ts`, `apps/server/src/domain/order-ops.ts`.

## Where a run's data lives
A mean-reversion run is its shared `strategy_runs` row ([runs-and-locks.md](../../shared/runs-and-locks.md)) plus an `mr_runs` row with the same id: `pool_cents`, `buy_gap_ppm`, `sell_gap_ppm`, `cut_loss_ppm` and `state_json`. The run state is the JSON in `mr_runs.state_json` (bigints as strings): the buckets (`index`, `state` `empty` / `held` / `force_sell`, `shares`, `buyPrice`, `buyFeeCents`, `filledOn`), `cashCents`, `closed` (one row per sell tranche) and `ages` (the age per held bucket index, [Ages and the forced exit](#ages-and-the-forced-exit)). Every save of the state also rewrites the run's `mr_buckets` rows, one per bucket (`buy_price_myriadths` and `filled_on` null for an empty bucket). The other MR tables are `mr_orders`, `mr_fills`, `mr_ledger`, `mr_pool_edits`, `mr_pending_fills`, `mr_fill_corrections`, `mr_vision_reviews`, `mr_sim_runs` and `mr_sim_days`.
- Code: `apps/server/src/db/schema.ts` (`mrRuns`, `mrBuckets`, `mrOrders`, `mrFills`, `mrLedger`), `apps/server/src/db/repos-mr-runs.ts` (`getMrRunRepos`, `saveStateWith`), `packages/core/src/domain.ts` (`RunState`, `Bucket`, `ClosedBucket`)
- Tests: `apps/server/test/db-mr-split.test.ts`, `apps/server/test/db-run-scope.test.ts`
- Spec: `docs/superpowers/specs/2026-11-24-mr-table-split-design.md`

## Units and the fee
Prices are bigint myriadths (1 USD = 10 000), cash and fees integer cents, shares whole, and cost, gaps and cut-loss integer ppm (1 % = 10 000 ppm). The fee of a fill is `roundDiv(price × shares × costPpm, 100 000 000)` cents, half up; the cash a fill moves is `roundDiv(price × shares, 100)` cents (`tradeValueCents`, the one rule of the buy and sell fills) plus or minus the fee. `ceilCents` rounds myriadths up to a whole cent, `floorCents` down.
- Code: `packages/core/src/money.ts` (`feeCents`, `roundDiv`, `ceilCents`, `floorCents`), `packages/core/src/fills.ts` (`tradeValueCents`)
- Tests: `packages/core/test/money.test.ts`, `packages/core/test/fills.test.ts`, `packages/core/test/fills-buckets.test.ts`
- Spec: `docs/superpowers/specs/2026-11-10-strategy-tracker-design.md` (Money & precision)

## Run settings and their checks
- `costPpm`: an integer from 0 to 1 000 000 and a multiple of 10 (the web shows a percent with three decimals); absent at creation it is the env default `DEFAULT_COST_PERCENT` (a percent with at most three decimals, at most 100; unset 0.07, that is 700 ppm; a malformed value stops the server at start). It is set at creation only.
- `buyGapPpm`, `sellGapPpm`: integers from 0 to 1 000 000; 0 keeps the default formula.
- `cutLossPpm`: a multiple of 1 000 from 0 to 500 000 (one decimal of a percent, at most 50 %); 0 is off.
- The bucket count: `params.bucketCount` at creation, a positive integer, default 10; any other key in `params` answers 400 `unsupported param`.

`POST /api/runs/:id/gaps` sets both gaps (both required) and, when the body carries it, the cut-loss (absent keeps the stored value), in any run status; the pool has its own route (below).
- Code: `apps/server/src/domain/ppm.ts` (`isValidCostPpm`, `isValidPpm`, `isValidCutLossPpm`), `apps/server/src/wire/deps.ts` (`parseEnv`), `apps/server/src/http/routes/runs-create.ts` (`runsCreateRouter`), `apps/server/src/http/routes/runs.ts` (`runsRouter`)
- Tests: `apps/server/test/ppm.test.ts`, `apps/server/test/http-runs-cutloss.test.ts`, `apps/server/test/http-runs-fills-gaps.test.ts`
- Spec: `docs/superpowers/specs/2026-11-11-buy-sell-gap-design.md`, `docs/superpowers/specs/2026-11-16-cut-loss-and-sim-drafts-design.md` (Design 1 Validation, Design 4)

## The bucket budget
A bucket's budget is `floor(poolCents / 10)`, whatever the run's bucket count. Only new buy orders use it: a held bucket keeps the shares and price it was bought with when the pool changes.
- Code: `packages/core/src/domain.ts` (`bucketBudgetCents`), `packages/strategies/src/mean-reversion.ts` (`bucketBudgetCents`, `buyShares`)
- Tests: `packages/strategies/test/mean-reversion.test.ts`
- Spec: `docs/superpowers/specs/2026-11-10-strategy-tracker-design.md` (Strategy)

## Changing the pool
Setting a run's pool (`POST /api/runs/:id/pool` with `amountCents`, a positive integer, else 400 `invalid amountCents`; 404 for an unknown run) runs under the run lock: a closed run refuses it first (409 `run-closed`, nothing written: [a closed run is a record](edits.md#a-closed-run-is-a-record)); it reads the run and its state and moves the stored cash by the difference (new pool minus old). With a difference it writes the pool and the moved cash in one transaction, inserts an `mr_pool_edits` row and books one `adjust` ledger row (`ref.reason` `pool-edit`, with `bookedOn` and the new `poolCents`); with no difference it writes the pool and the `mr_pool_edits` row only. A failure after the transaction can lose only the audit rows, and a retry sees a zero difference. Since the derived cash is linear in the pool, a run whose cash matched "pool minus fill history" still does, and a run seeded before its pool was cash plus holdings at cost keeps its seed difference (see [Recalculating a run](edits.md#recalculating-a-run)).
- Code: `apps/server/src/domain/pool-edit.ts` (`setRunPool`), `apps/server/src/db/repos-mr-runs.ts` (`saveStateWithPool`)
- Tests: `apps/server/test/pool-edit.test.ts`, `apps/server/test/db-pool-edit.test.ts`, `apps/server/test/http-closed-writes.test.ts`
- Spec: `docs/superpowers/specs/2026-11-14-partial-sell-history-design.md` (Recalc and drift)

## Order kinds
`computeOrders` plans four kinds: `buy_loc` (limit on close), `sell_loc` (the target, limit on close), `stop_sell` (the cut-loss; its `limitPrice` holds the trigger, the order is market on trigger) and `market_sell` (`limitPrice` 0). The plan lists the buy first, then for each held bucket by ascending index its `sell_loc` followed by its `stop_sell`, then the market sells by index. Every sell-side order carries `ageDays`, the bucket's age that morning (after the morning's bump); a buy carries none. `computeOrders` never reads existing orders, and its `skips` list is always empty. Orders are stored in `mr_orders` with status `open`, `filled`, `stale` or `cancelled` (the transitions are in [Stale orders](#stale-orders), [Cancelling an order](#cancelling-an-order) and [Booking](booking.md)).
- Code: `packages/strategies/src/mean-reversion.ts` (`computeOrders`), `packages/core/src/domain.ts` (`OrderKind`, `PlannedOrder`)
- Tests: `packages/strategies/test/mean-reversion.test.ts`, `packages/strategies/test/mean-reversion-prices.test.ts`, `packages/strategies/test/orders-cover-buckets.test.ts`
- Spec: `docs/superpowers/specs/2026-11-11-planned-orders-age-cancel-design.md`, `docs/superpowers/specs/2026-11-16-cut-loss-and-sim-drafts-design.md` (computeOrders)

## The daily buy
One buy a day, into the bucket `nextBuyBucketIndex` picks: the lowest empty index that no closed tranche has used, else the lowest empty index that was used before, else none (every bucket is `held` or `force_sell`: the notice `no-bucket-available` and no buy). The planner calls it without a date; booking uses the same rule with one more condition (see [A buy](booking.md#a-buy)). The limit is `buyLimit(lastClose, buyGapPpm)`: with no gap `ceilCents(lastClose − 0.01)`, else `ceilCents(lastClose × (1 000 000 − buyGapPpm) / 1 000 000)`. The shares are `floor(budget × 100 / limit)` (0 for a limit of 0); 0 shares give the notice `shares-zero` with the limit and no order.
- Code: `packages/core/src/fills.ts` (`nextBuyBucketIndex`), `packages/strategies/src/mean-reversion.ts` (`buyLimit`, `buyShares`, `computeOrders`)
- Tests: `packages/core/test/fills-buckets.test.ts`, `packages/strategies/test/mean-reversion.test.ts`, `packages/strategies/test/mean-reversion-prices.test.ts`
- Spec: `docs/superpowers/specs/2026-11-14-buy-next-bucket-design.md`, `docs/superpowers/specs/2026-11-11-buy-sell-gap-design.md`

## The target sell
Every `held` bucket gets a `sell_loc` for all its shares at `sellLimit(buyPrice, costPpm, shares, sellGapPpm)`: with no sell gap `buyPrice + 0.01 + roundDiv(buyPrice × 2 × costPpm, 1 000 000)` (`sellTarget`), else `floorCents(buyPrice × (1 000 000 + sellGapPpm) / 1 000 000)`. There is no cap on the number of sells.
- Code: `packages/strategies/src/mean-reversion.ts` (`sellLimit`, `sellTarget`), `packages/core/src/domain.ts` (`sellTarget`)
- Tests: `packages/strategies/test/mean-reversion-prices.test.ts`
- Spec: `docs/superpowers/specs/2026-11-11-buy-sell-gap-design.md`

## The cut-loss stop
With `cutLossPpm` above 0, every `held` bucket also gets a `stop_sell` for all its shares with the trigger `stopPrice(buyPrice, cutLossPpm) = floorCents(buyPrice × (1 000 000 − cutLossPpm) / 1 000 000)`; a `force_sell` bucket gets none. It is a day order planned afresh each morning like the target, and yesterday's rolls to `stale`. When any planned trigger is at or above the last close the plan carries the notice `cut-loss-immediate` with the count `n`: those stops may fire as soon as they are placed. The web's edit dialog counts the same buckets before a save with the planner's own `stopPrice` and warns without blocking.
- Code: `packages/strategies/src/mean-reversion.ts` (`stopPrice`, `computeOrders`), `apps/web/src/cutloss.ts` (`underwaterStopCount`, `stopCheckUnavailable`)
- Tests: `packages/strategies/test/mean-reversion-prices.test.ts`, `apps/web/src/cutloss.test.ts`
- Spec: `docs/superpowers/specs/2026-11-16-cut-loss-and-sim-drafts-design.md` (Design 1)

## Ages and the forced exit
A bucket's age on a day is one rule: the trading days after its buy date up to and including that day (`bucketAge`: 0 on or before the buy date; `ageState` keeps the stored age for a bucket with no buy date, and a held bucket always has one). It is derived from the buy date and the day, never counted up, so a pause, a failed morning or a day on which the 07:30 job never ran leaves nothing behind. A bucket bought on day B is 0 old on B and 1 old on the next trading day: the buy day itself does not count, and today counts from the first moment of the day, before the 07:30 plan, so the morning's plan finds the age a booking or a rebuild made earlier that day already stored. `ageState(state, day, maxAgeDays)` is the whole ageing: every `held` and `force_sell` bucket gets its `bucketAge`, and a `held` bucket above `maxAgeDays` (20; the morning pipeline always plans with the default parameters) becomes `force_sell`, so a bucket bought on B is forced out on its 21st trading day after B, the same day the old per-morning count gave for a run planned every morning. The morning plan (`computeAndSave`) ages the loaded state with it before `computeOrders`; planning a day again, or after a paused or failed morning, gives the same ages. A booking that opens a bucket (a buy into an empty bucket, a seed) stores `bucketAge(filledOn, today)`; every rebuild (`rebuildState`: an edit, a delete, an applied correction, a recalculation) ends with `ageState` for today, so it keeps a past-due bucket `force_sell` as the morning would mark it. Every reader that judges a bucket `held` or `force_sell` reads the stored state through `ageState` for today: `GET /api/runs/:id` (a run that is not `closed`), the Telegram `/status` lines, the pending list's `mergeableBuckets` and the merge decision of a buy booking (a due bucket is neither offered nor merged into: `bucket-not-mergeable`). So the run page can show today's ages and `force_sell` before the 07:30 plan, and for a paused run before its next morning; that is intended (the plan will agree). The reads write nothing, and a resume recomputes nothing. A `force_sell` bucket gets a `market_sell` for all its shares and no target or stop, so the market sell replaces the target sell. A buy added to a held bucket keeps the bucket's buy date and age. The live engine ages by the calendar's trading days since the buy date; the simulator ages one per bar with `advanceDay` (add 1 to every held bucket), because the provider's bars are trading days by definition, and it does not depend on the calendar table, which covers 2024 to 2028 only (outside it a holiday would count as a day). The two agree while the bars are the calendar's open days.
- Code: `packages/strategies/src/mean-reversion.ts` (`bucketAge`, `ageBuckets`, `ageState`, `DEFAULT_MR_PARAMS`, `computeOrders`), `packages/core/src/fills.ts` (`advanceDay`), `apps/server/src/pipeline/day-plan.ts` (`computeAndSave`), `apps/server/src/domain/recompute.ts` (`rebuildState`), `apps/server/src/http/routes/runs.ts` (`runsRouter`), `apps/server/src/wire/capture-status.ts` (`onStatus`), `apps/server/src/http/routes/pending.ts` (`pendingRouter`), `apps/server/src/domain/booking.ts` (`bookUnlocked`)
- Tests: `packages/strategies/test/mr-ages.test.ts`, `apps/server/test/mr-ages.test.ts`, `apps/server/test/mr-ages-readers.test.ts`, `packages/core/test/fills-age.test.ts`, `packages/strategies/test/mean-reversion.test.ts`
- Spec: `docs/superpowers/specs/2026-11-10-strategy-tracker-design.md` (Strategy, Settled builder calls)

## Partial fills
A buy books the shares that filled: the bucket holds them and the budget not spent stays in cash. A sell for fewer shares than the bucket holds appends a tranche row to `closed` (the sold shares, the bucket's buy price and buy date, the sale price, the sell fill's whole fee and the share of the buy fee `Math.round(buyFeeCents × sold / held)`) and leaves the bucket `held` with the rest of its shares and buy fee, so a bucket's tranches always add up to its whole buy fee. The next morning re-plans the bucket's target and stop for the remaining shares at the same prices (they depend on the buy price only), and its age keeps counting from its buy date. A sell above the bucket's shares is refused (`too-many-shares`). How a partial fill treats its order is in [A partial sell](booking.md#a-partial-sell).
- Code: `packages/core/src/fills.ts` (`applySellFill`, `applyBuyFill`)
- Tests: `packages/core/test/fills.test.ts`
- Spec: `docs/superpowers/specs/2026-11-14-partial-sell-history-design.md`, `docs/superpowers/specs/2026-11-10-strategy-tracker-design.md` (Partial fills)

## The progress view
`progressView` gives the held count (buckets not `empty`), cash, exposure (the sum of `roundDiv(buyPrice × shares, 100)` over them), the realized amount (per `closed` row, `roundDiv((soldPrice − buyPrice) × shares, 100)` less its buy and sell fees, summed) and the win rate (rows with a positive realized amount over all rows; null with none), so each tranche of a bucket counts on its own.
- Code: `packages/strategies/src/mean-reversion.ts` (`progressView`)
- Tests: `packages/strategies/test/mean-reversion.test.ts`
- Spec: `docs/superpowers/specs/2026-11-14-partial-sell-history-design.md` (Strategy view)

## Stale orders
At the start of each morning pipeline `rollStale` marks every `open` order of every run dated before today `stale`: its day ended without a booked fill. It is a scheduled job, not an owner write: a close cancels its run's open orders itself ([Cancelling an order](#cancelling-an-order)), so the roll finds none of a closed run. A failing roll is logged and the morning goes on; the orders it missed stay `open` and are rolled by a later morning. A stale order still takes a late fill of its day (see [Booking](booking.md)).
- Code: `apps/server/src/domain/order-ops.ts` (`rollStale`), `apps/server/src/db/repos.ts` (`markStale`)
- Tests: `apps/server/test/booking.test.ts`, `apps/server/test/day-failures.test.ts`
- Spec: `docs/superpowers/specs/2026-11-10-strategy-tracker-design.md` (Unbooked fills)

## Cancelling an order
`POST /api/runs/:id/orders/:orderId/cancel` with `{ reason }` cancels an `open` order of that run. The reason is one of `broker-filled`, `strategy-change`, `stale-price` and `other` (else 400 `invalid-reason`); an unknown order or one of another run answers 404 `order-not-found`, one that is not `open` 409 `order-not-open`. The reason is stored in `cancel_reason`, and the `order-cancelled` notice goes out through `broadcastNotice` against the run ([notices.md](../../shared/notices.md)). Closing a run (`PATCH /api/runs/:id` to `closed`, or `POST /api/runs/bulk-status`, per run it closes) cancels every `open` order of that run, on any date, with the reason `strategy-change` (`cancelOpenOrders`, `CLOSE_CANCEL_REASON`, written through the order repo, not `cancelOrder`: the status write already holds the run lock). It runs under that lock just before the status write (two repositories, no shared transaction: a failure between leaves an active run with cancelled orders that a retried close finishes, not a closed run with orders nothing can cancel); a refused transition, a pause and a VR or IB close cancel none. The answer then carries `cancelledOrders` and, when it is above 0, one `run-closed-orders-cancelled` notice per closed run says to cancel them at the broker too ([Order and booking notices](telegram.md#order-and-booking-notices)). The cancel route is a status write under the run lock, which a closed run refuses first (409 `run-closed`, no order read, no notice: [a closed run is a record](edits.md#a-closed-run-is-a-record)).
- Code: `apps/server/src/domain/order-ops.ts` (`cancelOrder`, `cancelOpenOrders`, `CLOSE_CANCEL_REASON`, `CANCEL_REASONS`), `apps/server/src/http/routes/order-cancel.ts` (`orderCancelRouter`), `apps/server/src/http/routes/runs-status.ts` (`runsStatusRouter`), `apps/server/src/http/close-notice.ts` (`announceClosedRun`)
- Tests: `apps/server/test/booking-guards.test.ts`, `apps/server/test/http-orders.test.ts`, `apps/server/test/http-closed-writes.test.ts`, `apps/server/test/http-close-cancels-orders.test.ts`, `apps/server/test/wire-close-orders.test.ts`
- Spec: `docs/superpowers/specs/2026-11-11-cancel-reason-design.md`

## The morning pipeline
The 07:30 New York job (`runMorningPipeline`): after the weekend guard, the closed-day notice and the calendar cross-check ([jobs.md](../../shared/jobs.md)), it rolls stale orders, plans every `active` MR run (paused and closed runs are not planned; a paused run is only asked its split question), then runs the Value Rebalancing step and the close catch-up. Each MR run, one at a time:
0. A split of the ticker that no answer covers holds the run ([the split hold](../../shared/run-split-holds-jobs.md#the-morning-plan-and-the-split-hold)): it is asked its question once (or, holding no shares, answered by itself) and a held run plans nothing and sends one line (`split-hold-digest-line`, kind `split-held`); it counts as completed.
1. A run that already has orders dated today is skipped with the notice `run-already-planned` and counts as completed.
2. The last close is fetched and checked (`fetchCheckedClose`: it must be dated the previous trading day, [prices-and-closes.md](../../shared/prices-and-closes.md)); a missing one sends `warn-data-error` naming the run's id and ticker, recorded against the run, and the run fails.
3. Under the run lock: the orders-today check again, the hold again (the close fetch may have recorded a split), then the state is loaded, aged to today (`ageState`) and planned (`computeOrders`) on the close read through the run's answers (C9, [closes through an answer](../../shared/run-split-holds.md#closes-through-an-answer)), the unconfirmed-orders notices are added, and the orders (status `open`, dated today) and the aged state are written in one transaction.
4. The digest is sent and recorded (`digest`); see the next section for what is marked afterwards.

Any throw inside a run sends `warn-run-error` for that run and counts it as failed; the other runs go on. The result is `weekend`, `closed`, `conflict`, `data-error` (some run failed and none completed) or `sent`. A throw outside the runs sends `warn-pipeline-error` (no run) and rethrows. The manual trigger (`POST /api/trigger/morning`, [jobs.md](../../shared/jobs.md)) is safe to repeat: a planned run is skipped, so after a failed-run warning only that run is planned, and a run with no orders today is planned, and since the ages are derived from the buy dates, planning a day again gives the same ages.
- Code: `apps/server/src/pipeline/day.ts` (`runMorningPipeline`, `planRun`, `processRun`, `skipPlanned`), `apps/server/src/pipeline/day-plan.ts` (`computeAndSave`, `sendDigest`), `apps/server/src/pipeline/close.ts` (`fetchCheckedClose`)
- Tests: `apps/server/test/day.test.ts`, `apps/server/test/day-split-hold.test.ts`, `apps/server/test/day-failures.test.ts`, `apps/server/test/day-data-error.test.ts`, `apps/server/test/day-run-lock.test.ts`, `apps/server/test/day-notices.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-pipeline-notices-and-system-feed-design.md`, `docs/superpowers/specs/2026-11-23-digest-data-error-and-orders-ticker-design.md`

## The unconfirmed-orders line
Inside the run lock the plan reads the run's `stale` orders whose `reported_at` is null (`listUnreportedStale`) and adds one `unconfirmed` notice per trade date, oldest first, with the count of that date ("⚠️ Unconfirmed orders from {date}: {count}"). Only when at least one copy of the digest was recorded are those orders stamped `reported_at` (`markReported`; a failure is logged), so each one is named exactly once, and named again the next morning when the digest could not be recorded or the stamp failed. A partially filled order stays `open` (see [A partial sell](booking.md#a-partial-sell)), so it rolls to `stale` and is counted here too.
- Code: `apps/server/src/pipeline/day-plan.ts` (`computeAndSave`, `sendDigest`), `apps/server/src/db/repos.ts` (`listUnreportedStale`, `markReported`)
- Tests: `apps/server/test/day-unconfirmed.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-notice-followups-design.md`

## Removed or legacy
- A run closed before closing cancelled its open orders (#263) can still hold `open` orders on old rows; the next `rollStale` marks them `stale` and nothing cancels them.
- `mr_orders.skip_reason` is no longer written (no plan stores a skipped order), but the web still renders it on old rows: `orderReasonText` in `apps/web/src/viewmodels.ts` shows a row's cancel reason, else its skip reason (catalog keys `orderReason` plus the code in camel case, such as `orderReasonMaxOpen`).

## Known limits
Details: `docs/superpowers/followups/2026-12-11-mr-wave1-followups.md`.
- A seed, or a buy booked with a buy date already more than 20 trading days back, is stored `held` until the next morning or rebuild marks it `force_sell`; the run page and the readers above derive it already.
- If the status write fails after a close has cancelled the run's open orders, no summary notice is sent, and the retried close cancels 0 orders and stays silent: [wave 4 followups](../../../superpowers/followups/2026-12-12-wave4-followups.md).
