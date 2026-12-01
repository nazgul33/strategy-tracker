import { isTradingDay, prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { feeCents } from '@st/core/money'
import {
  ibAssumeDay, type IbAssumedOutcome, type IbDayPlace, type IbFill, type IbOrder, type IbPriceSplit, type IbSeen,
} from '@st/strategies/infinite-buying'
import type { DayBar } from '../repo-types'
import { earlyDaysOf, type IbEarlyDay } from './assumed-early'
import { daysThatGiveWay } from './assumed-fit'
import { dayPrices, judgeDay } from './day-judgement'
import { bookedSliceOf, type IbParts, type IbSentOrders, type IbStoredClose } from './load'
import type { IbCorrectionRow, IbCycleRow } from './repo-types'
import { priceSplitsOf } from './splits'

export type IbAssumedFlag = 'misfit' | 'old-cycle' | 'no-close' | 'bad-log'
/**
 * `booked`: the run has a booked take-profit fill that day, which stands in for the take-profit order.
 * `place`: where in its day the assumed fill is, null for a row that is not assumed filled.
 * `seen`: where the price of a limit take-profit was seen: a stored candle or the day's high; null for any other row.
 */
export interface IbAssumedDayRow {
  order: IbOrder; outcome: IbAssumedOutcome | 'booked'; fillPrice: bigint | null; feeCents: number | null; place: IbDayPlace | null; seen: IbSeen | null
}
export interface IbAssumedDay {
  date: ISODate
  /** In the share basis of that day; null when not stored. A stored high below the close of its day is not a high: null. */
  close: bigint | null; high: bigint | null
  flag: IbAssumedFlag | null
  /** What the close implies for each sent order, in the order sent (the day's orders as judged by its candles). Empty for bad-log, old-cycle and no-close; a misfit day keeps its rows. */
  rows: IbAssumedDayRow[]
  /** The assumed fills that count, in id order: those before the close, then those at the close, then those after it. Empty for a flagged day. */
  fills: IbFill[]
  open: boolean
}
/**
 * `notCountedYet`: the newest finished day, while it has sent orders and its close is not stored yet. It is not one of the days.
 * `early`: the days (at most two: that one and the order day) whose take-profit alone is assumed filled from the candles, before their close is
 * counted. They are not days: `open`, `pendingCount` and the settles never see them.
 */
export interface IbAssumption { days: IbAssumedDay[]; notCountedYet: ISODate | null; early: IbEarlyDay[] }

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
  takeProfitBooked: boolean; bars: readonly DayBar[]
}

/**
 * The day before the fit check: its prices, its flag, its rows in the order of the day's orders as judged (`judgeDay`), and the fills its
 * filled rows make (`filledRows`). A fill has a place in its day: the fills before the close (a limit take-profit reached before it) are
 * numbered before those at the close (LOC and MOC), and those after the close last, each group in the order of the rows. The average
 * price depends on that order.
 */
function dayOf(i: DayInput): IbAssumedDay {
  const { sent, cycle } = i
  const date = sent.tradeDate
  const { close, high } = dayPrices(date, i.stored, i.priceSplits)
  const flagged = (flag: IbAssumedFlag): IbAssumedDay => ({ date, close, high, flag, rows: [], fills: [], open: true })
  if (sent.orders === null) return flagged('bad-log')
  if (sent.cycleSeq !== null && sent.cycleSeq < cycle.seq) return flagged('old-cycle')
  if (close === null) return flagged('no-close')
  const judged = judgeDay({ date, rows: sent.rows, bars: i.bars, stored: i.stored, priceSplits: i.priceSplits })
  const rows = ibAssumeDay(judged.orders!, close, high, judged.judgement).map((r): IbAssumedDayRow => {
    if (i.takeProfitBooked && r.order.kind === TAKE_PROFIT) return { order: r.order, outcome: 'booked', fillPrice: null, feeCents: null, place: null, seen: null }
    if (r.outcome !== 'filled' || r.fillPrice === null || r.place === null) return { order: r.order, outcome: r.outcome, fillPrice: null, feeCents: null, place: null, seen: null }
    return { order: r.order, outcome: 'filled', fillPrice: r.fillPrice, feeCents: feeCents(r.fillPrice, r.order.shares, cycle.costPpm), place: r.place, seen: r.seen }
  })
  // The ids here only order the fills within the day; `assumption` numbers the fills that count.
  const fills = filledRows(rows).map((r, n): IbFill => ({
    id: ASSUMED_FILL_ID_BASE + n, side: r.order.side, shares: r.order.shares, price: r.fillPrice, feeCents: r.feeCents, filledOn: date, place: r.place,
  }))
  return { date, close, high, flag: null, rows, fills, open: fills.length > 0 }
}

type FilledRow = IbAssumedDayRow & { fillPrice: bigint; feeCents: number; place: IbDayPlace }
const isFilled = (r: IbAssumedDayRow): r is FilledRow => r.outcome === 'filled' && r.fillPrice !== null && r.feeCents !== null && r.place !== null

const PLACES: readonly IbDayPlace[] = ['before-close', 'close', 'after-close']

/** The filled rows of a day in the order their fills are numbered: by place, before the close first, each place in the order of the rows. */
function filledRows(rows: readonly IbAssumedDayRow[]): FilledRow[] {
  const filled = rows.filter(isFilled)
  return PLACES.flatMap((place) => filled.filter((r) => r.place === place))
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
 * `early` are the days whose take-profit alone is assumed before their close is counted (`earlyDaysOf`), judged after the days: they never
 * move one.
 */
export function assumption(parts: IbParts, cycle: IbCycleRow, corrections: readonly IbCorrectionRow[] = parts.corrections): IbAssumption {
  if (parts.cycles.at(-1)?.id !== cycle.id) return { days: [], notCountedYet: null, early: [] }
  const settled = settledIn(parts)
  const priceSplits = priceSplitsOf(parts.priceSplits, corrections)
  const takeProfitDays = new Set(parts.fills.filter((f) => f.orderKind === TAKE_PROFIT).map((f) => f.filledOn))
  const { days, notCountedYet } = assumedDays(parts, cycle, corrections, settled, priceSplits, takeProfitDays)
  const counted = days.flatMap((d) => d.fills)
  const dates = [...new Set([notCountedYet, parts.assumeBefore].filter((d): d is ISODate => d !== null))].sort()
  const early = earlyDaysOf({
    parts, cycle, corrections, dates, settled, priceSplits, takeProfitDays, counted, nextId: ASSUMED_FILL_ID_BASE + counted.length,
  })
  return { days, notCountedYet, early }
}

/** Every assumed fill that counts: those of the days, then the early ones. */
export const countedFillsOf = (a: IbAssumption): IbFill[] => [...a.days.flatMap((d) => d.fills), ...a.early.flatMap((e) => (e.fill === null ? [] : [e.fill]))]

function assumedDays(
  parts: IbParts, cycle: IbCycleRow, corrections: readonly IbCorrectionRow[], settled: (day: ISODate) => boolean,
  priceSplits: readonly IbPriceSplit[], takeProfitDays: ReadonlySet<ISODate>,
): Omit<IbAssumption, 'early'> {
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

  const built = candidates.map((sent) => dayOf({
    sent, cycle, stored: closes.get(sent.tradeDate), priceSplits, takeProfitBooked: takeProfitDays.has(sent.tradeDate), bars: parts.bars,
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
