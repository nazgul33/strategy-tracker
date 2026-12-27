# MR: Sell attribution
Scope: how a mean-reversion sell is matched to a bucket: the broker's order type read from a screenshot, the rule that picks the bucket and the order, how the candidates are narrowed and what a partial sell leaves.
Read with: [Booking](booking.md), [The order a sell fills](booking-orders.md), [Screenshot fills](capture.md), [Edits, deletes and recalculation](edits.md), [Engine](engine.md), [States](states.md).
Main code: `apps/server/src/domain/mr/sell-attribute.ts`, `apps/server/src/domain/mr/sell-match.ts`, `apps/server/src/domain/mr/order-type.ts`, `apps/server/src/domain/mr/retire-legs.ts`, `apps/server/src/domain/mr/booking.ts`.

## A sell's order type
A sell confirmed from a screenshot carries what the screen said about its order: the row's read (`capture_reads`: `orderType`, `orderPrice` when `orderPriceRead`, `orderedShares`, `orderTime`; `evidenceOf`); a broker row carries the same values from the broker's order (`pendingEvidence`); a row with no read carries none; a manual fill carries none. `classifyOrderType` ignores whitespace and letter case and applies these tests in order: no `매도` in the text, or `정정` in it (an amended sell): `unknown`; `STOP`: `stop`; `시장가`: `market`; `LOC` or `보통`: `target`; anything else (a bare `매도` as the date-range view shows it, or no text): `unknown`. So `매도/STOP(시장가)` is a stop and a market sell is never a target. A target is matched against `sell_loc` orders, a stop against `stop_sell`, a market sell against `market_sell` (planned only for a `force_sell` bucket).
- Code: `apps/server/src/domain/mr/order-type.ts` (`classifyOrderType`, `kindOfType`, `evidenceOf`), `apps/server/src/domain/pending-evidence.ts` (`pendingEvidence`, `brokerEvidenceOf`)
- Tests: `apps/server/test/mr-order-type.test.ts`, `apps/server/test/mr-booking-order-type.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (3. Order type)

## Which bucket a sell belongs to
`attributeSell` decides. The pool is the run's sell-side orders dated the fill's trade date with status `open` or `stale`; an order covers the fill when its bucket is not empty and holds at least the fill's shares; it fits when it is a `sell_loc` and the fill price is at or above its limit, a `stop_sell` and the price is at or below its trigger, or a `market_sell`. First match wins:
- A. The operator gave a bucket: that bucket, with no notice; `applySellFill` checks it (`bucket-not-found`, `bucket-not-held`, `too-many-shares`).
- B. The type is target, stop or market and at least one pool order of that kind covers and fits: those orders are the candidates ([Narrowing the candidates](#narrowing-the-candidates)).
- C. The type is target or stop and no order of that kind is a candidate: by holdings alone. Exactly one non-empty bucket holds at least the fill's shares: it takes the fill; none: `no-bucket-for-sell`; several: `choose-bucket`. Orders of the other kind are never evidence for a typed fill.
- C-market. The type is market and no `market_sell` is a candidate: `no-bucket-for-sell` when no bucket holds enough shares, else `choose-bucket`, even with one such bucket (a market sell with no forced-sell bucket behind it was not planned).
- D. The type is unknown: the buckets that have at least one pool order of any sell-side kind that covers and fits; exactly one takes the fill, several answer `choose-bucket`, none falls back to holdings as in C.

`choose-bucket` books nothing (a pending row stays pending): the operator picks the bucket. Nothing is decided at capture and stored; a dry run only flags the rows that would need a choice ([Flags on a pending row](capture.md#flags-on-a-pending-row)).
- Code: `apps/server/src/domain/mr/sell-attribute.ts` (`attributeSell`), `apps/server/src/domain/mr/sell-match.ts` (`poolOf`, `fits`)
- Tests: `apps/server/test/mr-sell-attribute.test.ts`, `apps/server/test/mr-sell-attribute-cases.test.ts`, `apps/server/test/mr-sell-bucket-override.test.ts`, `apps/server/test/http-mr-bucket-override.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (4. Which bucket a sell belongs to)

## Narrowing the candidates
In case B the candidates are narrowed step by step, and a step that would leave none is skipped:
1. Order price: for a target whose order price was read and is above 0, the candidates whose limit is nearest it (a stop's order price is 0 or a stop-limit's limit, never its trigger, and a market order has none).
2. Ordered shares: when the ordered shares were read, the candidates whose own share count equals them.
3. Remaining shares: the candidates whose bucket holds exactly the fill's shares.
4. Fill price: for a target or a stop, the candidates whose limit or trigger is nearest the fill price.
5. Older bucket: the earliest bucket buy date, then the lowest bucket index, then the lowest order id.

The fill books to the bucket of the order left, and that order is the one that flips when the fill empties its bucket ([The order that flips](booking-orders.md#the-order-that-flips)).
- Code: `apps/server/src/domain/mr/sell-attribute.ts` (`decideAmong`)
- Tests: `apps/server/test/mr-sell-attribute-cases.test.ts`, `apps/server/test/mr-sell-matching.test.ts`
- Spec: `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md` (4, case B)

## A partial sell
A sell that leaves shares in its bucket cancels nothing and leaves its order as it was (`open` or `stale`), so the rest of that leg stays a candidate for a later fill. The next morning rolls an open one to `stale`, and the plan re-sizes the bucket's legs to the shares left.
- Code: `apps/server/src/domain/mr/booking.ts` (`bookUnlocked`), `apps/server/src/domain/mr/retire-legs.ts` (`emptiedBuckets`)
- Tests: `apps/server/test/mr-sell-matching.test.ts`, `apps/server/test/mr-booking-sell-legs.test.ts`
- Spec: `docs/superpowers/decisions/2026-11-22-followup-issues.md` (ruling 3)
