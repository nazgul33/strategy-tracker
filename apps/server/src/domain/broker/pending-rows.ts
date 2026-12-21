import type { ISODate } from '@st/core'
import { centsFromUsd } from '@st/core'
import { etClock, todayEt } from '../ny-time'
import { brokerOrderTypeText, type BrokerOrderKind } from '../pending-evidence'
import type { NewPending } from '../repo-types'
import type { NewIbPending } from '../ib/repo-types-pending'
import type { NewVrPending } from '../vr/repo-types'
import type { BrokerFillRow, BrokerOrderRow } from './repo-types'

/** `feeCents`: a known fee is the cents on the first group and 0 on later ones (null would mean "auto"); an unknown fee is null on every group. */
export interface FillGroup { firstFillId: number; side: 'buy' | 'sell'; shares: number; price: bigint; filledOn: ISODate; feeCents: number | null }

/** The fee of an order is known when it was seen at the final filled shares (decision 21). */
export function feeKnown(order: Pick<BrokerOrderRow, 'fee' | 'feeShares' | 'filledShares'>): boolean {
  return order.fee !== null && order.feeShares === order.filledShares
}

/** One group per price and New York day, in the order of the first fill of each; the shares of a group are summed. */
export function groupFills(order: BrokerOrderRow, fills: readonly BrokerFillRow[]): FillGroup[] {
  const groups = new Map<string, FillGroup>()
  for (const f of fills) {
    const filledOn = todayEt(new Date(f.filledAt))
    const key = `${filledOn}|${f.price}`
    const g = groups.get(key)
    if (g) g.shares += f.shares
    else groups.set(key, { firstFillId: f.id, side: order.side, shares: f.shares, price: f.price, filledOn, feeCents: null })
  }
  const out = [...groups.values()]
  if (feeKnown(order)) out.forEach((g, i) => { g.feeCents = i === 0 ? centsFromUsd(order.fee!) : 0 })
  return out
}

const UNPRICED = new Set<string>(['market', 'moc', 'moo'])
const orderPriceOf = (o: BrokerOrderRow): bigint | null => (UNPRICED.has(o.type) ? null : o.price)

export function mrRowsOf(runId: number, order: BrokerOrderRow, groups: readonly FillGroup[]): NewPending[] {
  return groups.map((g) => ({
    runId, ticker: order.ticker, captureId: null, bucketIdx: null, brokerFillId: g.firstFillId, side: g.side, shares: g.shares, price: g.price,
    fee: g.feeCents, filledOn: g.filledOn, status: 'pending',
  }))
}

export function vrRowsOf(runId: number, order: BrokerOrderRow, groups: readonly FillGroup[]): NewVrPending[] {
  const orderTime = order.placedAt === null ? null : etClock(new Date(order.placedAt))
  return groups.map((g) => ({
    runId, captureId: null, brokerFillId: g.firstFillId, side: g.side, shares: g.shares, price: g.price, fee: g.feeCents, filledOn: g.filledOn,
    dateRead: true, dupPrice: null, orderPrice: orderPriceOf(order), orderType: brokerOrderTypeText(g.side, order.type as BrokerOrderKind),
    orderedShares: order.shares, orderTime,
  }))
}

export function ibRowsOf(runId: number, order: BrokerOrderRow, groups: readonly FillGroup[]): NewIbPending[] {
  return groups.map((g) => ({
    runId, captureId: null, brokerFillId: g.firstFillId, side: g.side, shares: g.shares, price: g.price, fee: g.feeCents, filledOn: g.filledOn,
    dateRead: true, dupPrice: null, orderPrice: orderPriceOf(order),
  }))
}
