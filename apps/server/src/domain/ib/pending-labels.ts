import type { ISODate } from '@st/core'
import type { IbAssumedRow } from '@st/strategies/infinite-buying'
import type { IbFillRow, IbPendingRow } from './repo-types'

export const IB_PENDING_LABELS = ['as-expected', 'differs', 'already-booked', 'not-expected', 'no-orders', 'not-checked'] as const
export type IbPendingLabel = (typeof IB_PENDING_LABELS)[number]

/**
 * What a day expected, from the orders sent that day and what its stored close and high imply for them. `close` and `high` are in the day's
 * own share basis, null when not stored (a stored high below the close is no high).
 * - `rows` is the engine's answer for each order sent, in the order sent; it is non-null only for a day that was checked (`checked` true).
 * - `rows === null && checked`: no orders were sent that day, or the row cannot be read.
 * - `rows === null && !checked`: orders were sent and no close is stored yet, so nothing can be said of them.
 */
export interface IbDayExpected { date: ISODate; rows: IbAssumedRow[] | null; checked: boolean; close: bigint | null; high: bigint | null }

/** `row`: the order a waiting row matches, for `as-expected`, `differs` and `already-booked` (the order a booked fill answers); null for the other labels. */
export interface IbLabelled { label: IbPendingLabel; row: IbAssumedRow | null }

type LabelInput = Pick<IbPendingRow, 'id' | 'side' | 'shares' | 'orderPrice' | 'filledOn'>
/** A fill of the run that is booked already, whatever its source. */
export type IbBookedFill = Pick<IbFillRow, 'id' | 'side' | 'shares' | 'price' | 'filledOn' | 'orderKind' | 'orderPrice'>

const byId = (a: { id: number }, b: { id: number }): number => a.id - b.id

/**
 * Which order each booked fill of the day answers, in ascending fill id: a fill with a kind takes the first unanswered order of its side and
 * kind (and its order price, when it has one). `answered` is the orders so taken. `loose` is the booked fills the app cannot tie to one sent
 * order: one with no kind, one that finds no unanswered order, and one whose order has another share count than the fill.
 */
function answerOrders(orders: readonly IbAssumedRow[], booked: readonly IbBookedFill[]): { answered: Set<IbAssumedRow>; loose: IbBookedFill[] } {
  const answered = new Set<IbAssumedRow>()
  const loose: IbBookedFill[] = []
  for (const f of [...booked].sort(byId)) {
    const found = f.orderKind === null ? undefined
      : orders.find((o) => !answered.has(o) && o.order.side === f.side && o.order.kind === f.orderKind && (f.orderPrice === null || o.order.price === f.orderPrice))
    if (found !== undefined) answered.add(found)
    if (found === undefined || found.order.shares !== f.shares) loose.push(f)
  }
  return { answered, loose }
}

/**
 * The possible-duplicate marks that loose booked fills give the waiting rows, by row id: every row of a day and side that has a loose booked
 * fill is shown at the price of the oldest such fill. On a day with no orders, or one not checked, every booked fill is loose. Never stored.
 */
export function looseMarks(rows: readonly Pick<LabelInput, 'id' | 'side' | 'filledOn'>[], days: ReadonlyMap<ISODate, IbDayExpected>, booked: readonly IbBookedFill[]): Map<number, bigint> {
  const marks = new Map<number, bigint>()
  for (const date of new Set(rows.map((r) => r.filledOn))) {
    const ofDay = booked.filter((f) => f.filledOn === date)
    const orders = days.get(date)?.rows
    const loose = orders == null ? [...ofDay].sort(byId) : answerOrders(orders, ofDay).loose
    for (const side of ['buy', 'sell'] as const) {
      const oldest = loose.find((f) => f.side === side)
      if (oldest === undefined) continue
      for (const r of rows) if (r.filledOn === date && r.side === side) marks.set(r.id, oldest.price)
    }
  }
  return marks
}

/** The labels of one day's rows (ascending id) against its orders; each order is answered at most once, by a booked fill or by a waiting row. */
function labelDay(rows: readonly LabelInput[], all: readonly IbAssumedRow[], booked: readonly IbBookedFill[], out: Map<number, IbLabelled>): void {
  const { answered } = answerOrders(all, booked)
  const orders = all.filter((o) => !answered.has(o))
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
  // A row an answered order would have matched is for a fill that is booked already. An answered order is not used up: it labels every such row.
  const mine = all.filter((o) => answered.has(o))
  for (const row of rows) {
    if (out.has(row.id)) continue
    const same = (o: IbAssumedRow) => o.order.side === row.side && (row.orderPrice === null ? o.order.shares === row.shares : o.order.price === row.orderPrice)
    const found = (row.orderPrice === null ? undefined : mine.find((o) => same(o) && o.order.shares === row.shares)) ?? mine.find(same)
    out.set(row.id, found === undefined ? { label: 'not-expected', row: null } : { label: 'already-booked', row: found })
  }
}

/**
 * Labels for waiting rows, by row id, from the orders of their own day and the fills booked for that day. Computed on every read, never stored.
 * Per day: first the orders that booked fills answer are set aside (see `answeredOrders`; a fill with no order kind answers none). Then,
 * over the other orders and in ascending id: a row with an order price takes the unused order of its side with that price, assumed filled, with its
 * shares (as expected); a row with no order price takes an unused order of its side and shares assumed filled, whatever its price or type
 * (as expected); a row with an order price still unlabelled takes an unused order of its side with that price, whatever its outcome, preferring
 * the one with its shares (differs). A row still unlabelled that an answered order would have matched (the same side and, for a row with an order
 * price, that price, otherwise its shares; whatever the outcome) is already booked, with that order; any other row is not expected. A day missing
 * from `days` counts as a day with no orders; booked fills do not matter on a day with no orders or one not checked. Fill prices never matter.
 */
export function labelRows(rows: readonly LabelInput[], days: ReadonlyMap<ISODate, IbDayExpected>, booked: readonly IbBookedFill[]): Map<number, IbLabelled> {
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
    labelDay([...dayRows].sort(byId), day.rows, booked.filter((f) => f.filledOn === date), out)
  }
  return out
}
