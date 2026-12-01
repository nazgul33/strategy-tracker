import { isTradingDay, prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { feeCents } from '@st/core/money'
import {
  ibAssumeDay, ibCloseAt, type IbAssumedOutcome, type IbDayPlace, type IbFill, type IbOrder, type IbPriceSplit,
} from '@st/strategies/infinite-buying'
import { daysThatGiveWay } from './assumed-fit'
import { bookedSliceOf, type IbParts, type IbSentOrders, type IbStoredClose } from './load'
import type { IbCorrectionRow, IbCycleRow } from './repo-types'
import { priceSplitsOf } from './splits'

export type IbAssumedFlag = 'misfit' | 'old-cycle' | 'no-close' | 'bad-log'
/**
 * `booked`: the run has a booked take-profit fill that day, which stands in for the take-profit order.
 * `place`: where in its day the assumed fill is, null for a row that is not assumed filled.
 */
export interface IbAssumedDayRow { order: IbOrder; outcome: IbAssumedOutcome | 'booked'; fillPrice: bigint | null; feeCents: number | null; place: IbDayPlace | null }
export interface IbAssumedDay {
  date: ISODate
  /** In the share basis of that day; null when not stored. A stored high below the close of its day is not a high: null. */
  close: bigint | null; high: bigint | null
  flag: IbAssumedFlag | null
  /** What the close implies for each sent order, in the order sent. Empty for bad-log, old-cycle and no-close; a misfit day keeps its rows. */
  rows: IbAssumedDayRow[]
  /** The assumed fills that count, in id order: those of limit orders first, then those of the close orders. Empty for a flagged day. */
  fills: IbFill[]
  open: boolean
}
/** `notCountedYet`: the newest finished day, while it has sent orders and its close is not stored yet. It is not one of the days. */
export interface IbAssumption { days: IbAssumedDay[]; notCountedYet: ISODate | null }

/** Above every stored fill id, so an assumed fill sorts after every booked fill of its day. */
export const ASSUMED_FILL_ID_BASE = 2_000_000_000

const TAKE_PROFIT = 'take-profit'

type SettledParts = Pick<IbParts, 'run' | 'fills' | 'settled'>

/** The settled rule with the run's marks and fills indexed once. Days are compared as they are stored. */
function settledIn(parts: SettledParts): (day: ISODate) => boolean {
  const from = parts.run.assumeFrom
  if (from === null) return () => true
  const marked = new Set(parts.settled.map((d) => d.tradeDate))
  const filled = new Set(parts.fills.filter((f) => f.orderKind !== TAKE_PROFIT).map((f) => f.filledOn))
  return (day) => day < from || marked.has(day) || filled.has(day)
}

/**
 * A day is settled when it is before the run's `assumeFrom` (or that is null), when it has a mark, or when the run has a booked fill dated
 * that day that is not a take-profit fill.
 */
export function isSettled(parts: SettledParts, day: ISODate): boolean {
  return settledIn(parts)(day)
}

interface DayInput {
  sent: IbSentOrders; cycle: IbCycleRow; stored: IbStoredClose | undefined; priceSplits: readonly IbPriceSplit[]
  takeProfitBooked: boolean
}

/**
 * A day's stored close and high read in the day's own share basis, null when not stored. A stored high below the day's close is not a high: null.
 * The one reading the assumption and the labels of waiting screenshot fills share.
 */
export function dayPrices(
  date: ISODate, stored: Pick<IbStoredClose, 'close' | 'high'> | undefined, priceSplits: readonly IbPriceSplit[],
): { close: bigint | null; high: bigint | null } {
  const at = (price: bigint): bigint => ibCloseAt({ date, close: price }, priceSplits, date)
  const close = stored === undefined ? null : at(stored.close)
  const storedHigh = stored === undefined || stored.high === null ? null : at(stored.high)
  const high = storedHigh !== null && close !== null && storedHigh >= close ? storedHigh : null
  return { close, high }
}

/**
 * The day before the fit check: its prices, its flag, its rows in the order sent, and the fills its filled rows make (`filledRows`).
 * A limit order fills during the day, before the close: the fills of limit orders are numbered before those of the close orders (LOC and MOC),
 * each group in the order sent. The average price depends on that order.
 */
function dayOf(i: DayInput): IbAssumedDay {
  const { sent, cycle } = i
  const date = sent.tradeDate
  const { close, high } = dayPrices(date, i.stored, i.priceSplits)
  const flagged = (flag: IbAssumedFlag): IbAssumedDay => ({ date, close, high, flag, rows: [], fills: [], open: true })
  if (sent.orders === null) return flagged('bad-log')
  if (sent.cycleSeq !== null && sent.cycleSeq < cycle.seq) return flagged('old-cycle')
  if (close === null) return flagged('no-close')
  const rows = ibAssumeDay(sent.orders, close, high).map((r): IbAssumedDayRow => {
    if (i.takeProfitBooked && r.order.kind === TAKE_PROFIT) return { order: r.order, outcome: 'booked', fillPrice: null, feeCents: null, place: null }
    if (r.outcome !== 'filled' || r.fillPrice === null || r.place === null) return { order: r.order, outcome: r.outcome, fillPrice: null, feeCents: null, place: null }
    return { order: r.order, outcome: 'filled', fillPrice: r.fillPrice, feeCents: feeCents(r.fillPrice, r.order.shares, cycle.costPpm), place: r.place }
  })
  // The ids here only order the fills within the day; `assumption` numbers the fills that count.
  const fills = filledRows(rows).map((r, n): IbFill => ({
    id: ASSUMED_FILL_ID_BASE + n, side: r.order.side, shares: r.order.shares, price: r.fillPrice, feeCents: r.feeCents, filledOn: date, place: r.place,
  }))
  return { date, close, high, flag: null, rows, fills, open: fills.length > 0 }
}

type FilledRow = IbAssumedDayRow & { fillPrice: bigint; feeCents: number; place: IbDayPlace }
const isFilled = (r: IbAssumedDayRow): r is FilledRow => r.outcome === 'filled' && r.fillPrice !== null && r.feeCents !== null && r.place !== null

/** The filled rows of a day in the order their fills are numbered: the limit orders first, then the close orders, each group in the order sent. */
function filledRows(rows: readonly IbAssumedDayRow[]): FilledRow[] {
  const filled = rows.filter(isFilled)
  return [...filled.filter((r) => r.order.type === 'limit'), ...filled.filter((r) => r.order.type !== 'limit')]
}

/**
 * Each assumed fill of the day that counts, next to the order it answers, in the fills' order. None for a flagged day.
 * A day's fills are made from `filledRows` of its rows, one each: the two are paired by position, never by price and share count.
 */
export function assumedFillOrders(day: IbAssumedDay): { fill: IbFill; order: IbOrder }[] {
  const filled = filledRows(day.rows)
  return day.fills.map((fill, n) => ({ fill, order: filled[n]!.order }))
}

/**
 * The assumed days of `cycle`, oldest first; none for a cycle that is not the latest. Computed on every read, never stored.
 * A day is a trading day with sent orders, from the cycle's start, before the order day (`parts.assumeBefore`) and not settled.
 * Its fills are what the day's close and high imply for the orders sent that day; they count unless the day is flagged.
 * What is booked is a fact, and an assumption that contradicts it gives way. The books are judged whole: every booked fill and correction of
 * the cycle, whatever their dates, with the assumed fills of every unflagged day. When they do not fit, `daysThatGiveWay` names the days that
 * are `misfit`: the newest day on or before the first failing date, again and again, and a day dropped on the way counts again when the
 * whole books fit with it. So whenever the booked entries alone pass the books check, the booked entries with the assumed fills that count
 * pass it too, and when everything fits together no day is dropped: not a day whose fill carries a later booked entry either.
 * The fills that count are numbered last, from `ASSUMED_FILL_ID_BASE` up without a gap.
 * `corrections`: the run's correction rows to read, for a would-be write; the stored ones by default.
 */
export function assumption(parts: IbParts, cycle: IbCycleRow, corrections: readonly IbCorrectionRow[] = parts.corrections): IbAssumption {
  if (parts.cycles.at(-1)?.id !== cycle.id) return { days: [], notCountedYet: null }
  const settled = settledIn(parts)
  const candidates = parts.sent.filter(
    (s) => s.tradeDate >= cycle.startDate && s.tradeDate < parts.assumeBefore && isTradingDay(s.tradeDate) && !settled(s.tradeDate),
  )
  const closes = new Map(parts.closes.map((c) => [c.date, c]))
  // The newest finished day waits for its close without a flag: the evening job or the next 04:30 job stores it.
  let notCountedYet: ISODate | null = null
  const newest = candidates.at(-1)
  if (newest !== undefined && !closes.has(newest.tradeDate) && newest.tradeDate === prevTradingDay(parts.assumeBefore)) {
    notCountedYet = newest.tradeDate
    candidates.pop()
  }
  if (candidates.length === 0) return { days: [], notCountedYet }

  const priceSplits = priceSplitsOf(parts.priceSplits, corrections)
  const takeProfitDays = new Set(parts.fills.filter((f) => f.orderKind === TAKE_PROFIT).map((f) => f.filledOn))
  const built = candidates.map((sent) => dayOf({
    sent, cycle, stored: closes.get(sent.tradeDate), priceSplits, takeProfitBooked: takeProfitDays.has(sent.tradeDate),
  }))
  const withFills = built.filter((d) => d.fills.length > 0)
  if (withFills.length === 0) return { days: built, notCountedYet }
  const misfit = daysThatGiveWay(bookedSliceOf(parts, cycle, corrections), withFills)
  let nextId = ASSUMED_FILL_ID_BASE
  const days = built.map((d): IbAssumedDay => {
    if (misfit.has(d.date)) return { ...d, flag: 'misfit', fills: [] }
    return { ...d, fills: d.fills.map((f) => ({ ...f, id: nextId++ })) }
  })
  return { days, notCountedYet }
}
