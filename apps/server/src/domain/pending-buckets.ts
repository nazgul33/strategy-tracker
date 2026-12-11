import { isMergeableBucket, type Bucket, type ISODate, type RunState } from '@st/core'
import { kindOfType, type OrderEvidence } from './order-type'
import type { OrderRow } from './sell-match'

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

export interface ChoiceRow { side: 'buy' | 'sell'; filledOn: ISODate; evidence: OrderEvidence }

const held = (state: RunState): Bucket[] => state.buckets.filter((b) => b.state !== 'empty').sort((a, b) => a.index - b.index)

const plain = (b: Bucket): BucketChoice => ({ index: b.index, shares: b.shares, buyPrice: b.buyPrice, boughtOn: b.filledOn, target: null, stop: null, matchesOrder: false })

// The orders the matcher can pick from: sell-side, open or stale, dated on the fill's day.
const LIVE = ['open', 'stale']

// The one order shown for a kind: an open one over a stale one, then the later plan.
function shown(orders: OrderRow[], kind: string): OrderRow | undefined {
  return orders.filter((o) => o.kind === kind).sort((a, b) => Number(a.status !== 'open') - Number(b.status !== 'open') || b.id - a.id)[0]
}

// The held buckets a sell can be booked to, each with the fill day's target and stop from `orders` (null: no
// order read, or a buy row). The bucket whose order has the screenshot's order price and ordered shares is
// marked, unless every one of several buckets fits (nothing then tells them apart).
export function heldChoices(state: RunState, orders: OrderRow[] | null, row: ChoiceRow): BucketChoice[] {
  const buckets = held(state)
  if (orders === null || row.side !== 'sell') return buckets.map(plain)
  const { orderPrice, orderedShares, type } = row.evidence
  const kind = kindOfType(type)
  const fits = (o: OrderRow): boolean =>
    (kind === null || o.kind === kind) &&
    (orderPrice === null || orderPrice <= 0n || o.limitPrice === orderPrice) &&
    (orderedShares === null || o.shares === orderedShares)
  const checks = (orderPrice !== null && orderPrice > 0n) || orderedShares !== null
  const choices = buckets.map((b) => {
    const day = orders.filter((o) => o.bucketIdx === b.index && o.tradeDate === row.filledOn && LIVE.includes(o.status))
    return { ...plain(b), target: shown(day, 'sell_loc')?.limitPrice ?? null, stop: shown(day, 'stop_sell')?.limitPrice ?? null, matchesOrder: checks && day.some(fits) }
  })
  const matching = choices.filter((c) => c.matchesOrder).length
  if (matching === choices.length && matching > 1) return choices.map((c) => ({ ...c, matchesOrder: false }))
  return choices
}

// The held buckets a buy can be added to: held, not force-sell, not partly sold.
export function mergeableChoices(state: RunState): BucketChoice[] {
  return held(state).filter((b) => isMergeableBucket(state, b.index)).map(plain)
}
