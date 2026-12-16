import { prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import type { AssumedHead, ReplacedOrder, ViewItem, ViewLine, ViewSide, ViewTag } from '../pending-view'
import { assumption, isSettled, type IbAssumedDay, type IbAssumedDayRow } from './assumed'
import type { IbParts } from './load'
import type { IbPendingView } from './pending-list'

type Side = 'buy' | 'sell'
type AssumedTag = Extract<ViewTag, { t: 'assumed' }>

/**
 * The assumed days a group stands for, oldest first: the open days of the latest cycle's assumption (flagged ones included), the trading day
 * before the order day even when nothing is assumed filled on it (the owner can settle it with "Nothing filled": `assumedDayViews` lists it
 * too), and the day not counted yet (`closePending`). A settled day is none.
 */
export function assumedDaysOf(parts: IbParts): IbAssumedDay[] {
  const latest = parts.cycles.at(-1)
  if (latest === undefined) return []
  const a = assumption(parts, latest)
  const yesterday = prevTradingDay(parts.assumeBefore)
  const days = a.days.filter((d) => d.open || d.date === yesterday)
  if (a.closePending !== null) days.push(a.closePending)
  return days.filter((d) => !isSettled(parts, d.date)).sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0))
}

/** The assumed day a group of `day` stands for (see `assumedDaysOf`); null otherwise. */
export const assumedDayOf = (parts: IbParts, day: ISODate): IbAssumedDay | null => assumedDaysOf(parts).find((d) => d.date === day) ?? null

/**
 * The orders of the book a booked take-profit does not stand in for, with their book index: the booked fill is the day's own line, and an order
 * whose fill is booked is no assumed order to tick (it would book the take-profit twice).
 */
const orderable = (day: IbAssumedDay): { row: IbAssumedDayRow; index: number }[] =>
  day.book.flatMap((row, index) => (row.outcome === 'booked' ? [] : [{ row, index }]))

/**
 * What the day's prices say of the order. A limit sell that is not filled says its limit was above the day's high: the engine leaves such a
 * sell `uncertain` (a candle may have seen it), so a stored high under its price says it too.
 */
function closeSays(row: IbAssumedDayRow, high: bigint | null): AssumedTag['closeSays'] {
  const { type, side, price } = row.order
  if (row.outcome === 'filled' && type === 'moc') return 'at-close'
  if (row.outcome === 'filled' && type === 'loc' && side === 'buy') return 'close-le-limit'
  if (type !== 'limit' || side !== 'sell') return null
  if (row.outcome === 'not-filled') return 'high-lt-limit'
  return row.outcome === 'uncertain' && high !== null && price !== null && high < price ? 'high-lt-limit' : null
}

/**
 * Whether the day's prices say the order was not filled: it is `not-filled` or `not-placed`, or it is an `uncertain` limit sell whose limit a
 * stored high is under. An `uncertain` order the high reached or no high judges, a `filled` one and one whose fill is `booked` do not say it.
 */
const saysNotFilled = (row: IbAssumedDayRow, high: bigint | null): boolean =>
  row.outcome === 'not-filled' || row.outcome === 'not-placed' || (row.outcome === 'uncertain' && closeSays(row, high) === 'high-lt-limit')

/**
 * Whether the day's close judges every order that can be ticked: each is `filled` at a fill price, or says it was not filled (`saysNotFilled`). A
 * settle books the ticked orders and counts every unticked one as not filled, so New may tick an order only when the close has judged them all. A
 * flagged day, the day not counted yet (no stored close) and a day with an order the close leaves open (an `uncertain` one the high reached or no
 * high judges, a `filled` one with no fill price) judge nothing. An order whose fill is booked is not offered (`orderable`), so it settles nothing.
 */
const judgesDay = (day: IbAssumedDay): boolean =>
  day.flag === null && day.close !== null &&
  orderable(day).every(({ row }) => (row.outcome === 'filled' ? row.fillPrice !== null : saysNotFilled(row, day.high)))

/** The left side of an assumed day's order: `A<book index>`, priced at its assumed fill, else at its own order price. */
function assumedSide(day: IbAssumedDay, { row, index }: { row: IbAssumedDayRow; index: number }, judged: boolean): ViewSide {
  const o = row.order
  const price = row.fillPrice ?? o.price
  return {
    key: `A${index}`, side: o.side, filledOn: day.date, orderPrice: o.price, orderType: o.type, shares: o.shares, orderedShares: null, price,
    fee: row.feeCents, shot: null, badge: 'assumed', source: 'assumed', bucket: null, captureId: null, hasImage: false, imageKept: false, edited: false,
    tags: [{ t: 'assumed', outcome: row.outcome as AssumedTag['outcome'], type: o.type, kind: o.kind, closeSays: closeSays(row, day.high) }],
    handOnly: !judged || row.outcome !== 'filled' ? 'not-judged' : null,
    disabled: price === null ? 'no-fill-price' : null, notAlone: null,
  }
}

/**
 * The assumed orders of a day as left items (no order key, no link: an assumed order is a plan, never paired with a fill). Every order is hand
 * only unless the close judges the whole day (`judgesDay`); an order not `filled` is hand only always.
 */
export function assumedItems(day: IbAssumedDay): ViewItem[] {
  const judged = judgesDay(day)
  return orderable(day).map((o) => ({ view: assumedSide(day, o, judged), orderKey: null, link: null }))
}

/**
 * The group head of an assumed day. "Nothing filled" is hand only on a flagged day, where the close judges nothing; New ticks it on an
 * unflagged day whose stored close says no order filled (`saysNotFilled` of every order of the book).
 */
export const assumedHead = (day: IbAssumedDay, notCountedYet: ISODate | null): AssumedHead => ({
  close: day.close, high: day.high, flag: day.flag, notCountedYet: notCountedYet === day.date,
  nothing: {
    handOnly: day.flag === null ? null : 'not-judged',
    byNew: day.flag === null && day.close !== null && day.book.every((r) => saysNotFilled(r, day.high)),
  },
})

const replacedOf = (r: IbAssumedDayRow): ReplacedOrder => ({
  side: r.order.side, type: r.order.type, kind: r.order.kind, price: r.order.price, shares: r.order.shares, filled: r.outcome === 'filled',
})

/** Every order of the day's book, for a day the screenshot rows replace (D7). */
export const replacedOrders = (day: IbAssumedDay): ReplacedOrder[] => day.book.map(replacedOf)

type RowOrder = Pick<NonNullable<IbPendingView['order']>, 'side' | 'kind' | 'price' | 'shares'>

/**
 * The orders of a day that were assumed filled and that no waiting row of the day names as its order, when a row would settle the day (one
 * whose matched order is not the take-profit: that fill stands in for that order only). A flagged day counts as nothing filled, so it has none.
 */
export function unmatchedFilled(day: IbAssumedDay, rows: readonly { order: RowOrder | null }[]): ReplacedOrder[] {
  if (day.flag !== null || !rows.some((r) => r.order?.kind !== 'take-profit')) return []
  const named = (o: IbAssumedDayRow) => rows.some((r) => r.order !== null && r.order.side === o.order.side && r.order.kind === o.order.kind && r.order.price === o.order.price && r.order.shares === o.order.shares)
  return day.book.filter((o) => o.outcome === 'filled' && !named(o)).map(replacedOf)
}

/**
 * One side of an assumed day with no screenshot rows: the assumed orders (`new`) and the day's booked fills (`booked-only`), never paired
 * (an assumed order is a plan, not a fill), merged by price in the side's order (buys high to low, sells low to high; the order first on a tie).
 * An order with no price at all comes last. A booked fill of the day is hand only (`assumed-day-fill`): no button deletes it there.
 */
export function unpairedLines(side: Side, left: readonly ViewItem[], right: readonly ViewItem[]): ViewLine[] {
  const before = (a: bigint, b: bigint) => (side === 'buy' ? a > b : a < b)
  const byPrice = (a: ViewItem, b: ViewItem) => (a.view.price === b.view.price ? 0 : before(a.view.price!, b.view.price!) ? -1 : 1)
  const priced = (items: readonly ViewItem[]) => items.filter((i) => i.view.price !== null).sort(byPrice)
  const l = priced(left), r = priced(right)
  const lines: ViewLine[] = []
  let i = 0, j = 0
  while (i < l.length || j < r.length) {
    if (i < l.length && (j >= r.length || !before(r[j]!.view.price!, l[i]!.view.price!))) lines.push({ kind: 'new', left: { ...l[i++]!.view }, right: null, note: null })
    else {
      const view = r[j++]!.view
      lines.push({ kind: 'booked-only', left: null, right: { ...view, handOnly: view.handOnly ?? 'assumed-day-fill' }, note: null })
    }
  }
  for (const it of left) if (it.view.price === null) lines.push({ kind: 'new', left: { ...it.view }, right: null, note: null })
  return lines
}
