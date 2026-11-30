import type { ISODate } from '@st/core'
import type { IbAssumedRow } from '@st/strategies/infinite-buying'
import type { IbPendingRow } from './repo-types'

export type IbPendingLabel = 'as-expected' | 'differs' | 'not-expected' | 'no-orders' | 'not-checked'

/**
 * What a day expected, from the orders sent that day and what its stored close and high imply for them. `close` and `high` are in the day's
 * own share basis, null when not stored (a stored high below the close is no high).
 * - `rows` is the engine's answer for each order sent, in the order sent; it is non-null only for a day that was checked (`checked` true).
 * - `rows === null && checked`: no orders were sent that day, or the row cannot be read.
 * - `rows === null && !checked`: orders were sent and no close is stored yet, so nothing can be said of them.
 */
export interface IbDayExpected { date: ISODate; rows: IbAssumedRow[] | null; checked: boolean; close: bigint | null; high: bigint | null }

/** `row`: the order a waiting row matches, for `as-expected` and `differs`; null for the other labels. */
export interface IbLabelled { label: IbPendingLabel; row: IbAssumedRow | null }

type LabelInput = Pick<IbPendingRow, 'id' | 'side' | 'shares' | 'orderPrice' | 'filledOn'>

const byId = (a: LabelInput, b: LabelInput): number => a.id - b.id

/** The labels of one day's rows (ascending id) against its orders; each order is taken by at most one row. */
function labelDay(rows: readonly LabelInput[], orders: readonly IbAssumedRow[], out: Map<number, IbLabelled>): void {
  const used = new Set<IbAssumedRow>()
  const take = (row: LabelInput, label: 'as-expected' | 'differs', fits: (o: IbAssumedRow) => boolean): boolean => {
    const found = orders.find((o) => !used.has(o) && o.order.side === row.side && fits(o))
    if (found === undefined) return false
    used.add(found)
    out.set(row.id, { label, row: found })
    return true
  }
  // Exact matches first, over all rows of the day, so that a row that only differs never takes the order another row matches exactly.
  for (const row of rows) {
    if (row.orderPrice === null) continue
    take(row, 'as-expected', (o) => o.order.price === row.orderPrice && o.outcome === 'filled' && o.order.shares === row.shares)
  }
  for (const row of rows) {
    if (row.orderPrice !== null) continue
    take(row, 'as-expected', (o) => o.outcome === 'filled' && o.order.shares === row.shares)
  }
  for (const row of rows) {
    if (out.has(row.id) || row.orderPrice === null) continue
    const samePrice = (o: IbAssumedRow) => o.order.price === row.orderPrice
    if (!take(row, 'differs', (o) => samePrice(o) && o.order.shares === row.shares)) take(row, 'differs', samePrice)
  }
  for (const row of rows) if (!out.has(row.id)) out.set(row.id, { label: 'not-expected', row: null })
}

/**
 * Labels for waiting rows, by row id, from the orders of their own day. Computed on every read, never stored.
 * Per day, in ascending id: a row with an order price takes the unused order of its side with that price, assumed filled, with its shares
 * (as expected); a row with no order price takes an unused order of its side and shares assumed filled, whatever its price or type
 * (as expected); a row with an order price still unlabelled takes an unused order of its side with that price, whatever its outcome, preferring
 * the one with its shares (differs); any other row is not expected. A day missing from `days` counts as a day with no orders. Fill prices never matter.
 */
export function labelRows(rows: readonly LabelInput[], days: ReadonlyMap<ISODate, IbDayExpected>): Map<number, IbLabelled> {
  const out = new Map<number, IbLabelled>()
  const byDay = new Map<ISODate, LabelInput[]>()
  for (const row of rows) byDay.set(row.filledOn, [...(byDay.get(row.filledOn) ?? []), row])
  for (const [date, dayRows] of byDay) {
    const day = days.get(date)
    if (day === undefined || day.rows === null) {
      const label = day !== undefined && !day.checked ? 'not-checked' : 'no-orders'
      for (const row of dayRows) out.set(row.id, { label, row: null })
      continue
    }
    labelDay([...dayRows].sort(byId), day.rows, out)
  }
  return out
}
