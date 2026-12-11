# MR: Booking
Scope: how a mean-reversion fill is booked into a bucket and matched to its order, how a sell is attributed by the broker's order type, how an emptied bucket's legs are retired, manual fills, seeding, the refusal of fills dated after today and the notices a change to the fills sends.
Read with: [Edits, deletes and recalculation](edits.md), [Engine](engine.md), [Screenshot fills](capture.md), [States](states.md), [Telegram](telegram.md), [Routes](api.md), [runs-and-locks.md](../../shared/runs-and-locks.md), [notices.md](../../shared/notices.md).
Main code: `apps/server/src/domain/booking.ts`, `apps/server/src/domain/sell-attribute.ts`, `apps/server/src/domain/sell-match.ts`, `apps/server/src/domain/order-type.ts`, `apps/server/src/domain/retire-legs.ts`, `apps/server/src/domain/recompute.ts`, `apps/server/src/domain/booking-notify.ts`, `packages/core/src/fills.ts`.

## The state follows the fill history
The run state is derived from the pool and the fills (cash model A): `rebuildState` starts from empty buckets with the pool as cash and applies every fill in id order (an answered split applies at its day: [The MR adjustment](../../shared/run-split-holds.md#the-mr-adjustment)): a sell with `applySellFill`, a buy into an empty bucket with `applyBuyFill`, a buy into a bucket held at that point with `addBuyFill`, without the mergeable test, keeping the bucket's buy date; the replay ends by aging the buckets to today with `ageState` (the trading-day ages and the `force_sell` marks the morning gives, [Ages and the forced exit](engine.md#ages-and-the-forced-exit)). Every write keeps the stored state equal to that replay, except a seeded run's cash ([Seeding a run](#seeding-a-run)); a new buy and a seed store the bucket's age as of today (`bucketAge`) and leave a past-due bucket `held` until the next morning or rebuild. `mr_ledger` is an audit trail: `buy`, `sell` and `seed` rows (the cash delta, `ref` `{ bookedOn, filledOn }`) and `adjust` rows whose `ref.reason` is `fill-edit`, `capture-correction` (with `correctionId`), `fill-delete`, `recalc` or `pool-edit`. No ledger row is changed or deleted; the cash may go negative.
- Code: `apps/server/src/domain/recompute.ts` (`rebuildState`), `apps/server/src/domain/booking.ts` (`bookUnlocked`)
- Tests: `apps/server/test/rebooking.test.ts`, `apps/server/test/recalc.test.ts`
- Spec: `docs/superpowers/specs/2026-11-13-fill-edit-delete-design.md` (Approach), `docs/superpowers/specs/2026-11-14-bucket-last-fill-delete-design.md` (Constraints)

## One booking path
Every booking (a manual fill, a pending confirm from the web or from Telegram) goes through `bookUnlocked`; `runBooking` calls it under the run lock, and a caller that already holds the lock calls it directly (the lock is not reentrant). In this order:
1. `invalid-bucket` when a bucket is given and is not a non-negative integer, then `invalid-fill-date` when the trade date is not a real `YYYY-MM-DD` date ([The form of a trade date](#the-form-of-a-trade-date)), then `fill-date-in-future` when the trade date is after `deps.today` (the New York date): before anything is read.
2. The run (`run-not-found`), then the split gate (`split-held`, `split-answered`; [The split gate](../../shared/run-split-holds.md#the-split-gate)), its state, the price and the fee ([The fee of a fill](#the-fee-of-a-fill)).
3. The bucket: a buy as in [A buy](#a-buy), a sell as in [Which bucket a sell belongs to](#which-bucket-a-sell-belongs-to). A refusal here (`no-empty-bucket`, `no-bucket-for-sell`, `choose-bucket`, or the core's `bucket-not-found`, `bucket-not-held`, `bucket-not-mergeable`, `invalid-shares`, `too-many-shares`) writes nothing.
4. The writes: the pending row, when there is one, flips to `confirmed` with the booked side, shares, price, fee, date, bucket and fee-override kind (a row that is not pending any more: `pending-not-pending`); the state; the fill, always with the run's ticker; the ledger row; then the order writes last: a buy flips its matched `buy_loc`, a sell that empties its bucket retires its legs ([Retiring the legs of an emptied bucket](#retiring-the-legs-of-an-emptied-bucket)).

The notices go out once the lock is released ([Notices after a change to the fills](#notices-after-a-change-to-the-fills)).
- Code: `apps/server/src/domain/booking.ts` (`runBooking`, `bookUnlocked`, `finalFeeCents`)
- Tests: `apps/server/test/booking.test.ts`, `apps/server/test/booking-guards.test.ts`
- Spec: `docs/superpowers/specs/2026-11-12-manual-fill-ticker-design.md`, `docs/superpowers/specs/2026-11-15-capture-followups-design.md` (Lock)

## The fee of a fill
A declared fee is booked as given. With none, the fee is `feeCents(price, shares, costPpm)` of the run. `finalFeeCents` is the one place a booked fee is decided. A pending row books the fee vision read unless the confirm carries `feeCents`: a number replaces it, `null` recomputes it from the cost. The web prefills fee fields with the same half-up math (`autoFeeUsd`), so the fee shown is the fee booked.
- Code: `apps/server/src/domain/booking.ts` (`finalFeeCents`, `manualFill`), `apps/server/src/domain/confirm-pending.ts` (`confirmPendingFill`), `apps/web/src/autofee.ts` (`autoFeeUsd`)
- Tests: `apps/server/test/booking-confirm-overrides.test.ts`, `apps/web/src/autofee.test.ts`
- Spec: `docs/superpowers/specs/2026-11-12-auto-fee-prefill-design.md`

## A buy
- With a bucket given (`bucketIdx`, "Add to bucket N" on the web): the buy is added to that bucket ([Adding a buy to a held bucket](#adding-a-buy-to-a-held-bucket)); an empty bucket answers `bucket-not-held`, one that is not mergeable `bucket-not-mergeable`, one past the run's bucket count `bucket-not-found`.
- Automatic: the lowest mergeable bucket whose buy date is the fill's date takes it, so a day's buy placed as several broker orders lands in one bucket. Else `nextBuyBucketIndex(state, filledOn)`: the planner's rule ([The daily buy](engine.md#the-daily-buy)) minus every empty bucket that a sell tranche dated the fill's date closed (no sell and buy on one day in one bucket); none left: `no-empty-bucket`. A new bucket takes the fill's date as its buy date and stores its age as of today (`bucketAge`), so a fill booked late is dated and aged from the real fill date, and one booked before the 07:30 plan is no older than the plan finds it ([Ages and the forced exit](engine.md#ages-and-the-forced-exit)).
- Then the run's first `buy_loc` dated the fill's date with status `open` or `stale` flips to `filled`, whatever the fill's share count (a late buy flips the stale order of its day); with none nothing flips.
- Code: `apps/server/src/domain/booking.ts` (`bookUnlocked`), `packages/core/src/fills.ts` (`sameDayBuyBucketIndex`, `nextBuyBucketIndex`)
- Tests: `apps/server/test/booking-buy-merge.test.ts`, `packages/core/test/fills.test.ts`, `apps/server/test/booking.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-buy-add-to-bucket-design.md`, `docs/superpowers/specs/2026-11-14-buy-next-bucket-design.md`

## Adding a buy to a held bucket
`addBuyFill` sums the shares and the buy fees, sets the buy price to the share-weighted average `roundDiv(oldPrice × oldShares + price × shares, oldShares + shares)` and takes the cost plus fee off the cash as a new buy does; the bucket keeps its buy date and so its age. A bucket is mergeable (`isMergeableBucket`) when it is `held` as of today (`ageState`, so a bucket past 20 trading days is `force_sell` already: [Ages and the forced exit](engine.md#ages-and-the-forced-exit)) and no closed tranche of its index was opened on its current buy date, that is, it was not partly sold; the test is exact because a bucket emptied on a day cannot be bought into that day. The pending list offers a buy row the mergeable buckets (`mergeableBuckets`).
- Code: `packages/core/src/fills.ts` (`addBuyFill`, `isMergeableBucket`), `apps/server/src/http/routes/pending.ts` (`pendingRouter`)
- Tests: `packages/core/test/fills.test.ts`, `apps/server/test/rebooking-buy-merge.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-buy-add-to-bucket-design.md`

## A sell's order type
A sell confirmed from a screenshot carries what the screen said about its order: the pending row's `detected_order_type`, `detected_order_price` and `detected_ordered_shares` (`evidenceOf`); a manual fill carries none. `classifyOrderType` ignores whitespace and letter case and applies these tests in order: no `매도` in the text, or `정정` in it (an amended sell): `unknown`; `STOP`: `stop`; `시장가`: `market`; `LOC` or `보통`: `target`; anything else (a bare `매도` as the date-range view shows it, or no text): `unknown`. So `매도/STOP(시장가)` is a stop and a market sell is never a target. A target is matched against `sell_loc` orders, a stop against `stop_sell`, a market sell against `market_sell` (planned only for a `force_sell` bucket).
- Code: `apps/server/src/domain/order-type.ts` (`classifyOrderType`, `kindOfType`, `evidenceOf`)
- Tests: `apps/server/test/order-type.test.ts`, `apps/server/test/booking-order-type.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (3. Order type)

## What a booked fill remembers
A sell booked from a screenshot (a pending confirm, web or Telegram) stores on its `mr_fills` row the classified type (`order_type`: `target`, `stop`, `market` or `unknown`), the order price (`order_price`, myriadths) and the ordered shares (`ordered_shares`) it was booked with, after any override of the row (an override changes the fill's shares, price, date or bucket, never the screenshot's order values). A manual fill, a seed, a buy and any fill booked before migration 0045 store null in all three; null reads as an unknown type with no values. An edit (`PUT /api/runs/:id/fills/:fillId`) leaves them as they are. They are read by the edit path only ([The order that flips](#the-order-that-flips)) and by the attribution notice's values ([The attribution notice](#the-attribution-notice)).
- Code: `apps/server/src/db/schema.ts` (`mrFills`), `apps/server/src/domain/booking.ts` (`bookUnlocked`), `apps/server/src/domain/order-type.ts` (`evidenceOfFill`), `apps/server/src/domain/repo-types.ts` (`FillRow`)
- Tests: `apps/server/test/booking-fill-order-type.test.ts`, `apps/server/test/db.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (4, the follow-up #102)

## Which bucket a sell belongs to
`attributeSell` decides. The pool is the run's sell-side orders dated the fill's trade date with status `open` or `stale`; an order covers the fill when its bucket is not empty and holds at least the fill's shares; it fits when it is a `sell_loc` and the fill price is at or above its limit, a `stop_sell` and the price is at or below its trigger, or a `market_sell`. First match wins:
- A. The operator gave a bucket: that bucket, with no notice; `applySellFill` checks it (`bucket-not-found`, `bucket-not-held`, `too-many-shares`).
- B. The type is target, stop or market and at least one pool order of that kind covers and fits: those orders are the candidates ([Narrowing the candidates](#narrowing-the-candidates)).
- C. The type is target or stop and no order of that kind is a candidate: by holdings alone. Exactly one non-empty bucket holds at least the fill's shares: it takes the fill; none: `no-bucket-for-sell`; several: `choose-bucket`. Orders of the other kind are never evidence for a typed fill.
- C-market. The type is market and no `market_sell` is a candidate: `no-bucket-for-sell` when no bucket holds enough shares, else `choose-bucket`, even with one such bucket (a market sell with no forced-sell bucket behind it was not planned).
- D. The type is unknown: the buckets that have at least one pool order of any sell-side kind that covers and fits; exactly one takes the fill, several answer `choose-bucket`, none falls back to holdings as in C.

`choose-bucket` books nothing (a pending row stays pending): the operator picks the bucket. Nothing is decided at capture and stored; a dry run only flags the rows that would need a choice ([Flags on a pending row](capture.md#flags-on-a-pending-row)).
- Code: `apps/server/src/domain/sell-attribute.ts` (`attributeSell`), `apps/server/src/domain/sell-match.ts` (`poolOf`, `fits`)
- Tests: `apps/server/test/sell-attribute.test.ts`, `apps/server/test/sell-attribute-cases.test.ts`, `apps/server/test/sell-bucket-override.test.ts`, `apps/server/test/http-bucket-override.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (4. Which bucket a sell belongs to)

## Narrowing the candidates
In case B the candidates are narrowed step by step, and a step that would leave none is skipped:
1. Order price: for a target whose order price was read and is above 0, the candidates whose limit is nearest it (a stop's order price is 0 or a stop-limit's limit, never its trigger, and a market order has none).
2. Ordered shares: when the ordered shares were read, the candidates whose own share count equals them.
3. Remaining shares: the candidates whose bucket holds exactly the fill's shares.
4. Fill price: for a target or a stop, the candidates whose limit or trigger is nearest the fill price.
5. Older bucket: the earliest bucket buy date, then the lowest bucket index, then the lowest order id.

The fill books to the bucket of the order left, and that order is the one that flips when the fill empties its bucket.
- Code: `apps/server/src/domain/sell-attribute.ts` (`decideAmong`)
- Tests: `apps/server/test/sell-attribute-cases.test.ts`, `apps/server/test/sell-matching.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (4, case B)

## The order that flips
In case B it is the order left after step 5. In cases A, C and D, when the fill's type is known and the decided bucket has a pool order of that kind, that order flips whether or not its price fits (a stop can fill a little past its trigger); among several, the one sized like the ordered shares, then the one sized like the fill, then the lowest id. With a known type and no such order nothing flips, so every open leg of an emptied bucket is cancelled and announced. For an unknown type it is the pick of `matchForcedLeg` among the bucket's pool orders that fit the price: exactly one sized like the fill, else the nearest price leg (`sell_loc` before `stop_sell` on a tie, then bucket, then id), else a `market_sell`; none: nothing flips.

The edit path asks the same question of the stored fill (`flippedOrderOf`, which is `flippedOrder` over the bucket's pool): a booked fill keeps the type and the two order values it was booked with ([What a booked fill remembers](#what-a-booked-fill-remembers)), so a stop-typed fill that printed a little above its trigger still flips the stop when an edit empties its bucket. A fill with no stored type (a manual fill, a seed, a fill booked before the columns existed) takes the price fit of `matchForcedLeg`.
- Code: `apps/server/src/domain/sell-attribute.ts` (`flippedOrder`, `flippedOrderOf`), `apps/server/src/domain/sell-match.ts` (`matchForcedLeg`), `apps/server/src/domain/recompute.ts` (`rebookFillUnlocked`)
- Tests: `apps/server/test/sell-attribute.test.ts`, `apps/server/test/sell-bucket-override.test.ts`, `apps/server/test/booking-fill-order-type.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (4, Amendments)

## The attribution notice
In case B, when a candidate on another bucket existed, the booking sends `sell-attributed`: the chosen leg, the other candidates (price legs nearest the fill price first, then market legs by bucket, joined with "; ") and the step that decided (`rule`: the first of `order-price`, `ordered-shares`, `shares` and `price` whose kept candidates lie in one bucket, else `older`). It stays quiet for a target whose order-price step left one bucket whose limit equals the order price exactly (several targets filling at one close). A stop or a market sell with candidates on more than one bucket always sends it. Cases A, C, C-market and D never send it.
- Code: `apps/server/src/domain/sell-attribute.ts` (`decideAmong`), `apps/server/src/wire/booking-notifier.ts` (`makeBookingNotifier`)
- Tests: `apps/server/test/sell-attribution.test.ts`, `apps/server/test/booking-sell-notify.test.ts`, `apps/server/test/booking-notifier.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (4, The attribution notice)

## A partial sell
A sell that leaves shares in its bucket cancels nothing and leaves its order as it was (`open` or `stale`), so the rest of that leg stays a candidate for a later fill. The next morning rolls an open one to `stale`, and the plan re-sizes the bucket's legs to the shares left.
- Code: `apps/server/src/domain/booking.ts` (`bookUnlocked`), `apps/server/src/domain/retire-legs.ts` (`emptiedBuckets`)
- Tests: `apps/server/test/sell-matching.test.ts`, `apps/server/test/booking-sell-legs.test.ts`
- Spec: `docs/superpowers/decisions/2026-11-22-followup-issues.md` (ruling 3)

## Retiring the legs of an emptied bucket
`retireLegs` is the one place that retires sell legs. A writer calls it inside its lock as its last writes, only for the bucket of the fill it wrote (the booked sell's, the edited fill's, the deleted buy's), and only when that bucket was not empty before the write and is empty after (`emptiedBuckets`); a bucket the rebuild empties because the stored state had drifted from the history is repaired without touching its orders. Over the run's orders dated from the cause's date on:
- Sold (a new sell, or an edit or applied correction after which the bucket's newest fill is a sell): every other `open` sell-side order of the bucket dated on or after the sell's date is cancelled with `broker-filled` and announced (`sibling-cancelled`), so a fill confirmed for an earlier day after the morning re-plan also cancels today's legs; the bucket's `stale` sell-side orders dated exactly the sell's date are cancelled with `broker-filled` silently (that broker day is over, and a later rebuy must not let one absorb a late fill); then the sell's own order, when there is one, flips to `filled`.
- Buy removed (a delete of the bucket's buy): nothing flips; every `open` sell-side order of the bucket dated on or after the buy's date is cancelled with `other` and announced (`buy-removed-cancelled`), and its `stale` ones from that date on silently. The cause comes from the caller, never from the history.

The edit and delete paths read the orders before their first write, so a failing read stores nothing; a failing order write propagates after the fill change is stored, leaving the legs partly retired (the run's orders then need a check by hand). The writes are plain status writes, never `cancelOrder`. Since a fill dated after today is refused, a leg dated before an emptying fill is a finished day order with nothing live to pull.
- Code: `apps/server/src/domain/retire-legs.ts` (`retireLegs`, `emptiedBuckets`), `apps/server/src/domain/sell-match.ts` (`openSellLegs`, `staleSellLegs`)
- Tests: `apps/server/test/retire-legs.test.ts`, `apps/server/test/booking-sell-cancel.test.ts`, `apps/server/test/rebooking-legs.test.ts`, `apps/server/test/rebooking-delete-legs.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-emptied-bucket-legs-and-test-split-design.md` (#73), `docs/superpowers/specs/2026-11-16-cut-loss-and-sim-drafts-design.md` (Sibling cancel)

## A manual fill
`POST /api/runs/:id/fills` (404 for an unknown run) books through `manualFill` with source `manual`: the side, shares, price and an optional fee (USD text, rounded half up to the cent; none computes it), the trade date and an optional `bucketIdx`. A `ticker` in the body is ignored: the fill takes the run's ticker. Every refusal answers 422 with its code; a sell with no bucket chosen may answer `choose-bucket`.
- Code: `apps/server/src/domain/booking.ts` (`manualFill`), `apps/server/src/http/routes/runs.ts` (`runsRouter`)
- Tests: `apps/server/test/http-fills.test.ts`, `apps/server/test/booking.test.ts`
- Spec: `docs/superpowers/specs/2026-11-12-manual-fill-ticker-design.md`

## Seeding a run
`POST /api/runs` may carry `seed`: `cashCents` (a non-negative integer) and `buckets` (at most the run's bucket count, each with positive whole `shares`, a `buyPrice` string of at least 0 and a `filledOn` that is a real `YYYY-MM-DD` date). Anything else answers 400 `invalid seed`, and a bucket dated after today 422 `fill-date-in-future`, both before the run is created. `seedRun` then, under the run lock (and refusing a malformed date, `invalid-fill-date`, or a future one itself), books each bucket into `nextBuyBucketIndex` (with no date) as a buy fill of source `seed` with fee 0 and a `seed` ledger row, aged from its date, and finally overwrites the cash with `cashCents`. That cash stands until the first rebuild of any kind (an edit, a delete, an applied correction or a recalculation), whose `adjust` row books the difference ([Recalculating a run](edits.md#recalculating-a-run)).
- Code: `apps/server/src/domain/booking.ts` (`seedRun`), `apps/server/src/http/routes/runs.ts` (`runsRouter`)
- Tests: `apps/server/test/http-runs.test.ts`, `apps/server/test/booking-future-date.test.ts`
- Spec: `docs/superpowers/specs/2026-11-10-strategy-tracker-design.md` (Run creation & seeding)

## The form of a trade date
A trade date must be a real calendar date written `YYYY-MM-DD`: the exact shape, and a day that does not roll over (`2026-02-30` is not one), checked by `isIsoDate`. `bookUnlocked` refuses anything else with `invalid-fill-date` (a string with a leading space, a missing or non-string `filledOn`), before the future-date check and with nothing written, so a manual fill (`POST /api/runs/:id/fills`) and a pending confirm with a `filledOn` override (web) both answer 422 `invalid-fill-date`, the confirm leaving the row pending; `seedRun` refuses it the same way. The routes check the same rule before the domain: a seed's `filledOn` (400 `invalid seed`) and an edit's (400 `invalid-body`). The web words `invalid-fill-date` (`fillErr.invalid-fill-date`); Telegram has no text for it, because a Telegram confirm sends no typed date (its rows carry the date the extractor read, which is checked the same way).
- Code: `packages/core/src/iso-date.ts` (`isIsoDate`), `apps/server/src/domain/booking.ts` (`bookUnlocked`, `seedRun`), `apps/server/src/http/routes/runs.ts` (`validSeed`), `apps/server/src/http/routes/fills.ts` (`fillsRouter`)
- Tests: `packages/core/test/iso-date.test.ts`, `apps/server/test/booking-date-format.test.ts`, `apps/server/test/http-date-format.test.ts`
- Spec: `docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md` (#105)

## Fills dated after today
`fill-date-in-future` refuses a trade date after the server's New York date (never the browser's clock), with nothing written: in `bookUnlocked` for every booking, buys and sells; in an edit only when the edit changes the date to one after today (a fill stored with a future date can still have its price or fee corrected, or be moved to a valid date); and for a seed. A screenshot row dated after today waits on the Pending page ([Flags on a pending row](capture.md#flags-on-a-pending-row)).
- Code: `apps/server/src/domain/booking.ts` (`bookUnlocked`, `seedRun`), `apps/server/src/domain/recompute.ts` (`rebookFillUnlocked`)
- Tests: `apps/server/test/booking-future-date.test.ts`, `apps/server/test/http-future-date.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (6)

## Notices after a change to the fills
`notifyBookingOutcome` runs once the run lock is released, in this order: the attribution notice, one `sibling-cancelled` per cancelled order (`sibling-cancelled-market` without a limit for a market sell), then one `buy-removed-cancelled` per order a deleted buy left (`buy-removed-cancelled-market` likewise). Each names the run as `Run #<id> <ticker>` (`?` for the ticker when the run is gone or its lookup failed). Delivery is `broadcastNotice` ([notices.md](../../shared/notices.md)). Each failure is logged and swallowed on its own, so a notice never fails or undoes the change; the routes that change fills build their deps with `fillBookingDeps` so they carry the notifier.
- Code: `apps/server/src/domain/booking-notify.ts` (`notifyBookingOutcome`), `apps/server/src/wire/booking-notifier.ts` (`makeBookingNotifier`), `apps/server/src/http/booking-deps.ts` (`fillBookingDeps`)
- Tests: `apps/server/test/booking-notifier.test.ts`, `apps/server/test/http-sibling-notify.test.ts`
- Spec: `docs/superpowers/decisions/2026-11-22-followup-issues.md` (rulings 6, Plan B)

## Removed or legacy
- `matchSellOrder`, `pickSellBucket` and their ladder of rungs (exact price, share count, nearest price, market sell, lowest bucket): replaced by `attributeSell`; the attribution rule `market` and the copy `sell-attributed-why-market` are gone.
