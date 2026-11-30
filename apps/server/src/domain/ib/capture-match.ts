import type { ISODate } from '@st/core'
import { formatUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { matchVrFills, type VrExisting, type VrMatch } from '../vr/capture-match'
import type { IbPendingRow } from './repo-types'

export type IbExisting = VrExisting

/** VR's matching with one cell changed: in IB every limit-on-close order of a side fills at the same close and every ladder row is one share, so equal shares and price under different order prices is the normal case and is not marked. */
export function matchIbFills(existing: readonly IbExisting[], incoming: readonly RawFill[], today: ISODate): VrMatch {
  return matchVrFills(existing, incoming, today, { markOtherOrderSameFill: false })
}

/** A booked fill, a waiting row or a rejected row as an entry of the match. */
export const existingEntry = (kind: IbExisting['kind']) => (r: Omit<IbExisting, 'kind'>): IbExisting =>
  ({ kind, side: r.side, shares: r.shares, price: r.price, filledOn: r.filledOn, orderPrice: r.orderPrice })

/** A waiting row as the fill the match takes, with the day it is dated. */
export const rowAsFill = (r: Pick<IbPendingRow, 'side' | 'shares' | 'price' | 'filledOn' | 'orderPrice'>, ticker: string): RawFill => ({
  side: r.side, ticker, shares: r.shares, price: formatUsd(r.price), date: r.filledOn,
  ...(r.orderPrice === null ? {} : { orderPrice: formatUsd(r.orderPrice) }),
})
