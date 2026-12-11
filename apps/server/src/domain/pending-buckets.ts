import { isMergeableBucket, type Bucket, type ISODate, type RunState } from '@st/core'
import { kindOfType, type OrderEvidence } from './order-type'
import { orderMatchBuckets, ownOrder } from './sell-attribute'
import { matchForcedLeg, poolOf, type OrderRow } from './sell-match'

// What the operator needs to tell one bucket from another on a pending row: when and at what price it was
// bought, the target and stop the tracker planned for it on the fill's day, and whether the order the
// screenshot showed is that bucket's.
export interface BucketChoice {
  index: number
  shares: number
  buyPrice: bigint
  boughtOn: ISODate
  target: bigint | null
  stop: bigint | null
  matchesOrder: boolean
}

export interface ChoiceRow { side: 'buy' | 'sell'; runId: number; filledOn: ISODate; shares: number; price: bigint; evidence: OrderEvidence }

const held = (state: RunState): Bucket[] => state.buckets.filter((b) => b.state !== 'empty').sort((a, b) => a.index - b.index)

const plain = (b: Bucket): BucketChoice => ({ index: b.index, shares: b.shares, buyPrice: b.buyPrice, boughtOn: b.filledOn, target: null, stop: null, matchesOrder: false })

// The held buckets a sell can be booked to, each with the fill day's target and stop from `orders` (null: no
// order read, or a buy row): the orders booking would flip for that kind. The buckets the booking's
// attribution keeps after it reads the screenshot's order price and ordered shares are marked, each of
// them even when several fit.
export function heldChoices(state: RunState, orders: OrderRow[] | null, row: ChoiceRow): BucketChoice[] {
  const buckets = held(state)
  if (orders === null || row.side !== 'sell') return buckets.map(plain)
  const pool = poolOf(orders, row)
  const matching = orderMatchBuckets(orders, state, row, pool)
  const typed = kindOfType(row.evidence.type)
  // The order booking flips for the kind: a typed row's by `ownOrder`, an untyped row's by the price fit
  // (`matchForcedLeg`); an untyped row whose price fits no order of the kind still shows its lowest id.
  const limitOf = (b: Bucket, kind: string): bigint | null => {
    if (typed !== null) return ownOrder(pool, b.index, kind, row.shares, typed === kind ? row.evidence.orderedShares : null)?.limitPrice ?? null
    const fit = matchForcedLeg(orders, { ...row, bucketIdx: b.index }, kind, pool)
    return (fit ?? ownOrder(pool, b.index, kind, row.shares, null))?.limitPrice ?? null
  }
  return buckets.map((b) => ({ ...plain(b), target: limitOf(b, 'sell_loc'), stop: limitOf(b, 'stop_sell'), matchesOrder: matching.has(b.index) }))
}

// The indexes of the empty buckets a buy can start, ascending.
export function emptyChoices(state: RunState): number[] {
  return state.buckets.filter((b) => b.state === 'empty').map((b) => b.index).sort((a, b) => a - b)
}

// The held buckets a buy can be added to: held, not force-sell, not partly sold.
export function mergeableChoices(state: RunState): BucketChoice[] {
  return held(state).filter((b) => isMergeableBucket(state, b.index)).map(plain)
}
