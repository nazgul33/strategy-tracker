import { knownOrderPrice } from './capture-match'
import type { IbMarkRow } from './pending-dups'
import type { IbBookedFill } from './pending-labels'

/**
 * The hint for a marked row that re-reads a booked order with more shares, by row id: the shares already booked. A row is grown when it is marked,
 * has a known order price, and the booked fills of its day and side with that same order price (the entries mark A cites) add up to fewer shares than the row, and to more than none.
 * Only a hint: no mark, label or confirm changes, and nothing is stored.
 */
export function grownHints(rows: readonly IbMarkRow[], marks: ReadonlyMap<number, bigint>, booked: readonly Pick<IbBookedFill, 'side' | 'shares' | 'filledOn' | 'orderPrice'>[]): Map<number, number> {
  const out = new Map<number, number>()
  for (const r of rows) {
    const op = knownOrderPrice(r.orderPrice)
    if (op === null || !marks.has(r.id)) continue
    const sum = booked.filter((b) => b.side === r.side && b.filledOn === r.filledOn && knownOrderPrice(b.orderPrice) === op).reduce((n, b) => n + b.shares, 0)
    if (sum > 0 && sum < r.shares) out.set(r.id, sum)
  }
  return out
}
