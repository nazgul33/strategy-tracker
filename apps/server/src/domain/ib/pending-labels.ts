import type { ISODate } from '@st/core'
import type { IbAssumedRow, IbDayPlace, IbOrder, IbTakeProfitJudgement } from '@st/strategies/infinite-buying'
import type { IbFillRow, IbPendingRow } from './repo-types'

export const IB_PENDING_LABELS = ['as-expected', 'differs', 'already-booked', 'not-expected', 'no-orders', 'not-checked'] as const
export type IbPendingLabel = (typeof IB_PENDING_LABELS)[number]

/**
 * What a day expected, from its stored plan and what its stored close and high imply for the plan's orders. `close` and `high` are in the day's
 * own share basis, null when not stored (a stored high below the close is no high).
 * - `rows` is the engine's answer for each order of the day, in the stored order; it is non-null only for a day that was checked (`checked` true).
 * - `rows === null && checked`: the day has no orders (no plan, a cancelled day or a plan with none), or a part cannot be read.
 * - `rows === null && !checked`: the day has orders and no close is stored yet, so nothing can be said of what they imply; `orders` are the day's
 *   orders, for naming the order of a row (and so its kind), and `judgement` is the candles' take-profit judgement of the day; the
 *   judged order's row takes its place and nothing else.
 */
export interface IbDayExpected {
  date: ISODate; rows: IbAssumedRow[] | null; checked: boolean; close: bigint | null; high: bigint | null; orders?: readonly IbOrder[]
  judgement?: IbTakeProfitJudgement | null
}

/** An order of the day; on a day not checked yet it has no outcome. `place`: where in its day the assumption puts the fill, when it is assumed filled (on a day not checked yet: the place a candle showed). */
export interface IbMatchedOrder { order: IbOrder; outcome: IbAssumedRow['outcome'] | null; fillPrice: bigint | null; place?: IbDayPlace | null }

/**
 * `row`: the order a waiting row matches, for `as-expected`, `differs` and `already-booked` (the order a booked fill answers), and on a day not
 * checked yet the order it is for, with no outcome; null for the other labels and for a row of a day not checked yet that matches no order.
 */
export interface IbLabelled { label: IbPendingLabel; row: IbMatchedOrder | null }

type LabelInput = Pick<IbPendingRow, 'id' | 'side' | 'shares' | 'orderPrice' | 'filledOn'>
/** A fill of the run that is booked already, whatever its source (`source` tells the marks a screenshot fill from the others). */
export type IbBookedFill = Pick<IbFillRow, 'id' | 'side' | 'shares' | 'price' | 'filledOn' | 'orderKind' | 'orderPrice' | 'source'>

const byId = (a: { id: number }, b: { id: number }): number => a.id - b.id

/**
 * Which order each booked fill of the day answers, in ascending fill id: a fill with a kind takes the first unanswered order of its side and
 * kind (and its order price, when it has one). `answered` is the orders so taken. `loose` is the booked fills the app cannot tie to one sent
 * order: one with no kind, one that finds no unanswered order, and one whose order has another share count than the fill.
 */
function answerOrders(orders: readonly IbMatchedOrder[], booked: readonly IbBookedFill[]): { answered: Set<IbMatchedOrder>; loose: IbBookedFill[] } {
  const answered = new Set<IbMatchedOrder>()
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
 * fill is shown at the price of the oldest such fill. A checked day's fills are tied to its rows, a day not checked yet to the day's orders
 * with no outcome (as `labelUnchecked` does), so a take-profit booked at midday marks no other sell; on any other day (no orders sent, the
 * day cancelled, the row unreadable, the day missing from `days`) every booked fill is loose. Then a fill booked from a screenshot (source `capture`) is left
 * out: it still answers its order (`answerOrders` runs over every booked fill of the day) but is never loose itself, as the intake judged the
 * waiting rows to be other fills. Never stored.
 */
export function looseMarks(rows: readonly Pick<LabelInput, 'id' | 'side' | 'filledOn'>[], days: ReadonlyMap<ISODate, IbDayExpected>, booked: readonly IbBookedFill[]): Map<number, bigint> {
  const marks = new Map<number, bigint>()
  for (const date of new Set(rows.map((r) => r.filledOn))) {
    const ofDay = booked.filter((f) => f.filledOn === date)
    const day = days.get(date)
    const orders = day === undefined ? null
      : day.checked ? day.rows
      : day.orders !== undefined && day.orders.length > 0 ? day.orders.map((order): IbMatchedOrder => ({ order, outcome: null, fillPrice: null })) : null
    const loose = (orders === null ? [...ofDay].sort(byId) : answerOrders(orders, ofDay).loose).filter((f) => f.source !== 'capture')
    for (const side of ['buy', 'sell'] as const) {
      const oldest = loose.find((f) => f.side === side)
      if (oldest === undefined) continue
      for (const r of rows) if (r.filledOn === date && r.side === side) marks.set(r.id, oldest.price)
    }
  }
  return marks
}

/** The labels of one day's rows (ascending id) against its orders; each order is answered at most once, by a booked fill or by a waiting row. */
function labelDay(rows: readonly LabelInput[], all: readonly IbMatchedOrder[], booked: readonly IbBookedFill[], out: Map<number, IbLabelled>): void {
  const { answered } = answerOrders(all, booked)
  const orders = all.filter((o) => !answered.has(o))
  const used = new Set<IbMatchedOrder>()
  const take = (row: LabelInput, label: 'as-expected' | 'differs', fits: (o: IbMatchedOrder) => boolean): boolean => {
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
    const samePrice = (o: IbMatchedOrder) => o.order.price === row.orderPrice
    if (!take(row, 'differs', (o) => samePrice(o) && o.order.shares === row.shares)) take(row, 'differs', samePrice)
  }
  // A take-profit fill is often read without its order price, and its limit order is not assumed filled when the day's high did not reach it.
  for (const row of rows) {
    if (!out.has(row.id) && row.orderPrice === null) take(row, 'differs', (o) => o.order.kind === 'take-profit' && o.order.shares === row.shares)
  }
  // A row with no order price takes any free order of its side and shares, whatever its outcome or kind, before it can read as booked.
  for (const row of rows) {
    if (!out.has(row.id) && row.orderPrice === null) take(row, 'differs', (o) => o.order.shares === row.shares)
  }
  // A row an answered order would have matched is for a fill that is booked already. An answered order is not used up: it labels every such row.
  const mine = all.filter((o) => answered.has(o))
  for (const row of rows) {
    if (out.has(row.id)) continue
    const same = (o: IbMatchedOrder) => o.order.side === row.side && (row.orderPrice === null ? o.order.shares === row.shares : o.order.price === row.orderPrice)
    const found = (row.orderPrice === null ? undefined : mine.find((o) => same(o) && o.order.shares === row.shares)) ?? mine.find(same)
    out.set(row.id, found === undefined ? { label: 'not-expected', row: null } : { label: 'already-booked', row: found })
  }
}

/**
 * The rows of a day not checked yet stay `not-checked`; each is matched to a sent order for its kind only, with no outcome. After the orders that
 * booked fills answer are set aside, in ascending id: a row with an order price takes the unused order of its side with that price, preferring the
 * one with its shares; then a sell with no order price takes the unused take-profit order when its shares equal the row's.
 * The order the candles judged filled (`judgement.order`, by identity) carries the judgement's `place`, when a candle showed it; the label, the
 * outcome and the fill price stay as they are.
 */
export function labelUnchecked(
  rows: readonly LabelInput[], sent: readonly IbOrder[], booked: readonly IbBookedFill[], out: Map<number, IbLabelled>, judgement: IbTakeProfitJudgement | null,
): void {
  const judged = judgement?.outcome === 'filled' && judgement.seen?.by === 'candle' ? judgement : null
  const all = sent.map((order): IbMatchedOrder => (judged?.order === order ? { order, outcome: null, fillPrice: null, place: judged.place } : { order, outcome: null, fillPrice: null }))
  const { answered } = answerOrders(all, booked)
  const orders = all.filter((o) => !answered.has(o))
  const used = new Set<IbMatchedOrder>()
  for (const row of rows) out.set(row.id, { label: 'not-checked', row: null })
  const take = (row: LabelInput, fits: (o: IbMatchedOrder) => boolean): boolean => {
    const found = orders.find((o) => !used.has(o) && o.order.side === row.side && fits(o))
    if (found === undefined) return false
    used.add(found)
    out.set(row.id, { label: 'not-checked', row: found })
    return true
  }
  for (const row of rows) {
    if (row.orderPrice === null) continue
    const samePrice = (o: IbMatchedOrder) => o.order.price === row.orderPrice
    if (!take(row, (o) => samePrice(o) && o.order.shares === row.shares)) take(row, samePrice)
  }
  for (const row of rows) {
    if (row.orderPrice === null && row.side === 'sell') take(row, (o) => o.order.kind === 'take-profit' && o.order.shares === row.shares)
  }
}

/**
 * Labels for waiting rows, by row id, from the orders of their own day and the fills booked for that day. Computed on every read, never stored.
 * Per day: first the orders that booked fills answer are set aside (see `answerOrders`; a fill with no order kind answers none). Then,
 * over the other orders and in ascending id: a row with an order price takes the unused order of its side with that price, assumed filled, with its
 * shares (as expected); a row with no order price takes an unused order of its side and shares assumed filled, whatever its price or type
 * (as expected); a row with an order price still unlabelled takes an unused order of its side with that price, whatever its outcome, preferring
 * the one with its shares (differs). A row still unlabelled that an answered order would have matched (the same side and, for a row with an order
 * price, that price, otherwise its shares; whatever the outcome) is already booked, with that order; any other row is not expected. A day missing
 * from `days` counts as a day with no orders; booked fills change no label on a day with no orders (they still mark its rows: `looseMarks`). Fill prices never matter.
 * After those passes, a row with no order price still unlabelled takes the unused take-profit order of its side with its shares, whatever its
 * outcome (differs): the order is often not assumed filled when the day's high did not reach it. Then a row with no order price still unlabelled
 * takes the first unused order of its side and shares, whatever its outcome or kind (differs); it reads already booked only when no such order is
 * left. A day not checked yet is `labelUnchecked`.
 */
export function labelRows(rows: readonly LabelInput[], days: ReadonlyMap<ISODate, IbDayExpected>, booked: readonly IbBookedFill[]): Map<number, IbLabelled> {
  const out = new Map<number, IbLabelled>()
  const byDay = new Map<ISODate, LabelInput[]>()
  for (const row of rows) byDay.set(row.filledOn, [...(byDay.get(row.filledOn) ?? []), row])
  for (const [date, dayRows] of byDay) {
    const day = days.get(date)
    if (day !== undefined && !day.checked) {
      labelUnchecked([...dayRows].sort(byId), day.orders ?? [], booked.filter((f) => f.filledOn === date), out, day.judgement ?? null)
      continue
    }
    if (day === undefined || day.rows === null) {
      for (const row of dayRows) out.set(row.id, { label: 'no-orders', row: null })
      continue
    }
    labelDay([...dayRows].sort(byId), day.rows, booked.filter((f) => f.filledOn === date), out)
  }
  return out
}
