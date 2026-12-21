import type { OrderState } from '../types'

const keyOf = (date: string, orderNo: string) => `${date}|${orderNo}`

/**
 * Meritz lists a modify or a cancel as a row of its own. A confirmed cancel row marks its target `cancelled` (followed back
 * through the modify chain) and is dropped; a confirmed modify row ends its target as `cancelled` and stays as its own order.
 * Today's read confirms a cancel by its confirmed shares; the history has no such quantity, so a cancel row in state 0 (not
 * refused, not cancelled) is confirmed and cancels the target's shares not yet filled. A cancel row that is not confirmed stays.
 */
export function foldAmendments(rows: readonly OrderState[], source: 'today' | 'history'): OrderState[] {
  const byKey = new Map<string, OrderState>()
  const out = rows.map((r) => {
    const copy = { ...r }
    byKey.set(keyOf(r.ref.orderDate, r.ref.orderNo), copy)
    return copy
  })
  const target = (r: OrderState) => (r.originalOrderNo === null ? undefined : byKey.get(keyOf(r.ref.orderDate, r.originalOrderNo)))
  const live = (r: OrderState) => r.status !== 'refused' && r.status !== 'cancelled'
  const open = (o: OrderState) => o.status !== 'refused' && o.status !== 'cancelled' && o.status !== 'filled'
  const end = (o: OrderState, cancelledShares: number) => {
    o.status = 'cancelled'
    o.cancelledShares = cancelledShares
  }

  for (const r of out) {
    if (r.kind !== 'modify' || !live(r)) continue
    const t = target(r)
    if (t && open(t)) end(t, t.shares - t.filledShares)
  }

  const confirmed = new Set<OrderState>()
  for (const r of out) {
    if (r.kind !== 'cancel') continue
    if (!(source === 'today' ? r.cancelledShares > 0 : live(r))) continue
    confirmed.add(r)
    const seen = new Set<OrderState>()
    for (let t = target(r), first = true; t && !seen.has(t); t = t.kind === 'modify' ? target(t) : undefined, first = false) {
      seen.add(t)
      const shares = first && source === 'today' ? r.cancelledShares : t.shares - t.filledShares
      if (open(t) && shares > 0) end(t, shares)
    }
  }
  return out.filter((r) => !confirmed.has(r))
}
