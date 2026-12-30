import type { ISODate } from '@st/core'
import type { CaptureReadRepo, CaptureReadRow, PendingStrategy } from './vision-records-types'

export type BrokerOrderKind = 'limit' | 'market' | 'loc' | 'moc' | 'loo' | 'moo'

/** A broker fill's order, shaped like the order columns of a screenshot read (it is a `ReadOrder` to `evidenceOf`). */
export interface BrokerEvidence {
  brokerFillId: number
  side: 'buy' | 'sell'
  /** The trade date of the fill's order. */
  filledOn: ISODate
  /** `brokerOrderTypeText(side, type)`. */
  orderType: string
  /** Myriadths; 0n for market, moc and moo. */
  orderPrice: bigint
  orderPriceRead: true
  orderedShares: number
  /** 'HH:MM:SS', New York; null when unknown. */
  orderTime: string | null
}

export type PendingEvidence = CaptureReadRow | BrokerEvidence
/** Keyed by broker fill id. */
export interface BrokerEvidenceRepo { forFills(brokerFillIds: readonly number[]): Promise<Map<number, BrokerEvidence>> }
export interface EvidenceRepos { captureReadRepo: Pick<CaptureReadRepo, 'forPending'>; brokerEvidenceRepo?: BrokerEvidenceRepo }
export interface EvidenceRow { id: number; brokerFillId?: number | null }

export function isBrokerRow<T extends { brokerFillId?: number | null }>(row: T): row is T & { brokerFillId: number } {
  return row.brokerFillId != null
}

export function isBrokerEvidence(ev: PendingEvidence): ev is BrokerEvidence {
  return 'brokerFillId' in ev
}

export function readOf(ev: PendingEvidence | undefined): CaptureReadRow | undefined {
  return ev === undefined || isBrokerEvidence(ev) ? undefined : ev
}

const ORDER_TYPE_TEXT: Record<BrokerOrderKind, string> = {
  limit: '보통(지정가)', market: '시장가', loc: 'LOC', moc: 'MOC(시장가)', loo: 'LOO(지정가)', moo: 'MOO(시장가)',
}

export function brokerOrderTypeText(side: 'buy' | 'sell', type: BrokerOrderKind): string {
  return `${side === 'buy' ? '매수' : '매도'}/${ORDER_TYPE_TEXT[type]}`
}

const UNPRICED = new Set<BrokerOrderKind>(['market', 'moc', 'moo'])

export function brokerEvidenceOf(o: { brokerFillId: number; side: 'buy' | 'sell'; filledOn: ISODate; type: BrokerOrderKind; price: bigint | null; shares: number; orderTime: string | null }): BrokerEvidence {
  if (!UNPRICED.has(o.type) && o.price === null) throw new Error('priced broker order without a price')
  return {
    brokerFillId: o.brokerFillId, side: o.side, filledOn: o.filledOn, orderType: brokerOrderTypeText(o.side, o.type),
    orderPrice: UNPRICED.has(o.type) ? 0n : o.price ?? 0n, orderPriceRead: true, orderedShares: o.shares, orderTime: o.orderTime,
  }
}

/** Keyed by row id: a screenshot row through `forPending`, a broker row through `brokerEvidenceRepo.forFills`; a miss is no entry. */
export async function pendingEvidence(strategy: PendingStrategy, rows: readonly EvidenceRow[], repos: EvidenceRepos): Promise<Map<number, PendingEvidence>> {
  const out = new Map<number, PendingEvidence>()
  const shots = rows.filter((r) => !isBrokerRow(r)).map((r) => r.id)
  const brokers = rows.filter(isBrokerRow)
  if (shots.length > 0) for (const [id, read] of await repos.captureReadRepo.forPending(strategy, shots)) out.set(id, read)
  if (brokers.length > 0 && repos.brokerEvidenceRepo !== undefined) {
    const found = await repos.brokerEvidenceRepo.forFills(brokers.map((r) => r.brokerFillId))
    for (const r of brokers) {
      const ev = found.get(r.brokerFillId)
      if (ev !== undefined) out.set(r.id, ev)
    }
  }
  return out
}
