import { parseUsd, type ISODate } from '@st/core'
import type { RawFill } from '@st/ingest'
import { classifyOrderType, type SellOrderType } from './order-type'

// A screenshot fill's order is identified by (side, date read, order type, ordered shares, order price, order time);
// the ticker is the run's.
// It applies only when every part was read or stored: a part left out (the date substituted, no order time, no order price, no ordered
// shares, no order type text) leaves the fill unidentified and it takes the exact and loose rules of capture-dedup.ts. An order price of 0
// (a market or stop-market order) is a read price. A waiting row keeps the type text as read, a booked fill keeps it classified, so an
// incoming fill carries both spellings and is compared with each kind of entry in its own.

export interface FillIdentity { raw: string; classed: string }

const key = (side: string, ticker: string, date: string, type: string, ordered: number, price: bigint, time: string): string =>
  JSON.stringify([side, ticker, date, type, ordered, price.toString(), time])

function readPrice(v: string | undefined): bigint | null {
  if (v === undefined || v.trim() === '') return null
  try { return parseUsd(v) } catch { return null }
}

export function incomingIdentity(f: RawFill): FillIdentity | null {
  const type = f.orderType?.trim() ?? ''
  const price = readPrice(f.orderPrice)
  const time = f.orderTime ?? ''
  if (f.date == null || type === '' || f.orderedShares == null || price === null || time === '') return null
  return {
    raw: key(f.side, f.ticker, f.date, type, f.orderedShares, price, time),
    classed: key(f.side, f.ticker, f.date, classifyOrderType(type), f.orderedShares, price, time),
  }
}

// The parts a booked fill (`mr_fills`) stores; `filledOn` is its booked date, which the operator may have changed since the screenshot.
export interface IdentityFill {
  side: 'buy' | 'sell'; ticker: string; filledOn: ISODate
  orderType?: SellOrderType | null; orderPrice?: bigint | null; orderedShares?: number | null; orderTime?: string | null
}

// The parts a waiting row stores from its screenshot read: `detectedFilledOn` is the date read (null when it was substituted).
export interface IdentityPending {
  side: 'buy' | 'sell'; ticker: string
  detectedFilledOn?: ISODate | null; detectedOrderType?: string | null; detectedOrderPrice?: bigint | null
  detectedOrderedShares?: number | null; detectedOrderTime?: string | null
}

export function fillEntryKey(b: IdentityFill): string | null {
  const type = b.orderType ?? null, price = b.orderPrice ?? null, ordered = b.orderedShares ?? null, time = b.orderTime ?? null
  if (type === null || price === null || ordered === null || time === null) return null
  return key(b.side, b.ticker, b.filledOn, type, ordered, price, time)
}

export function pendingEntryKey(p: IdentityPending): string | null {
  const date = p.detectedFilledOn ?? null, type = p.detectedOrderType?.trim() ?? '', price = p.detectedOrderPrice ?? null
  const ordered = p.detectedOrderedShares ?? null, time = p.detectedOrderTime ?? null
  if (date === null || type === '' || price === null || ordered === null || time === null) return null
  return key(p.side, p.ticker, date, type, ordered, price, time)
}
