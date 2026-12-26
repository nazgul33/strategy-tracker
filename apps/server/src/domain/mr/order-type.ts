import { parseUsd } from '@st/core/money'

export type SellOrderType = 'target' | 'stop' | 'market' | 'unknown'
// orderTime is the "HH:MM:SS" the screenshot showed; absent or null = none.
export interface OrderEvidence { type: SellOrderType; orderPrice: bigint | null; orderedShares: number | null; orderTime?: string | null }
export const NO_EVIDENCE: OrderEvidence = { type: 'unknown', orderPrice: null, orderedShares: null }

// The broker's order-type text ("매도/STOP(시장가)", "매도/LOC", ...). The tests run in this
// order, so a stop-market is a stop and a market sell is never a target.
export function classifyOrderType(raw: string | null | undefined): SellOrderType {
  const text = (raw ?? '').replace(/\s+/g, '').toUpperCase()
  if (!text.includes('매도') || text.includes('정정')) return 'unknown'
  if (text.includes('STOP')) return 'stop'
  if (text.includes('시장가')) return 'market'
  if (text.includes('LOC') || text.includes('보통')) return 'target'
  return 'unknown'
}

export function kindOfType(type: SellOrderType): 'sell_loc' | 'stop_sell' | 'market_sell' | null {
  switch (type) {
    case 'target': return 'sell_loc'
    case 'stop': return 'stop_sell'
    case 'market': return 'market_sell'
    default: return null
  }
}

// What a screenshot read said about the order: the order columns of a `capture_reads` row (a read of no waiting row, or none at all, is no evidence).
// `orderPriceRead` false: no order price was read, whatever `orderPrice` holds.
export interface ReadOrder { orderType?: string | null; orderPrice?: bigint | null; orderPriceRead?: boolean; orderedShares?: number | null; orderTime?: string | null }

export function evidenceOf(read: ReadOrder | null | undefined): OrderEvidence {
  if (read == null) return { ...NO_EVIDENCE, orderTime: null }
  return {
    type: classifyOrderType(read.orderType), orderPrice: read.orderPriceRead === false ? null : read.orderPrice ?? null,
    orderedShares: read.orderedShares ?? null, orderTime: read.orderTime ?? null,
  }
}

// The evidence of a fill as the extractor returned it (before it is stored as a read).
export function evidenceOfRaw(f: { orderType?: string | null; orderPrice?: string | null; orderedShares?: number | null; orderTime?: string | null }): OrderEvidence {
  return evidenceOf({ orderType: f.orderType, orderPrice: f.orderPrice != null ? parseUsd(f.orderPrice) : null, orderedShares: f.orderedShares, orderTime: f.orderTime })
}

// The evidence a booked fill kept (mr_fills.order_type and its two values); a fill with none is an unknown type.
export function evidenceOfFill(row: { orderType?: SellOrderType | null; orderPrice?: bigint | null; orderedShares?: number | null; orderTime?: string | null }): OrderEvidence {
  return { type: row.orderType ?? 'unknown', orderPrice: row.orderPrice ?? null, orderedShares: row.orderedShares ?? null, orderTime: row.orderTime ?? null }
}
