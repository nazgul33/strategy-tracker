import { isTradingDay, prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { feeCents } from '@st/core/money'
import {
  ibAssumeDay, type IbAssumedOutcome, type IbDayPlace, type IbFill, type IbOrder, type IbPriceSplit, type IbSeen,
} from '@st/strategies/infinite-buying'
import type { DayBar } from '../repo-types'
import { earlyDaysOf, type IbEarlyDay } from './assumed-early'
import { daysThatGiveWay } from './assumed-fit'
import { closeBefore, type PriorClose } from './candle-check'
import { dayPrices, judgeDay } from './day-judgement'
import type { IbStoredDay } from './day-plan'
import { bookedSliceOf, type IbParts, type IbSlice, type IbStoredClose } from './load'
import type { IbCorrectionRow, IbCycleRow } from './repo-types'
import { closedOnOf } from './closed'
import { priceSplitsOf } from './splits'

export type IbAssumedFlag = 'misfit' | 'old-cycle' | 'no-close' | 'bad-log'
/**
 * `booked`: the run has a booked take-profit fill that day, which stands in for the take-profit order.
 * `place`: where in its day the assumed fill is, null for a row that is not assumed filled.
 * `seen`: where the price of a limit take-profit was seen: a stored candle or the day's high; null for any other row.
 */
export interface IbAssumedDayRow {
  order: IbOrder; outcome: IbAssumedOutcome | 'booked'; fillPrice: bigint | null; feeCents: number | null; place: IbDayPlace | null; seen: IbSeen | null
  /** An `uncertain` limit take-profit whose price the day's high reached (`IbAssumedRow.highReached`). */
  highReached: boolean
}
export interface IbAssumedDay {
  date: ISODate
  /** In the share basis of that day; null when not stored. A stored high below the close of its day is not a high: null. */
  close: bigint | null; high: bigint | null
  flag: IbAssumedFlag | null
  /** What the close implies for each order of the day, in the stored order (the day's orders as judged by its candles). Empty for bad-log, old-cycle and no-close; a misfit day keeps its rows. */
  rows: IbAssumedDayRow[]
  /** The assumed fills that count, in id order: those before the close, then those at the close, then those after it. Empty for a flagged day. */
  fills: IbFill[]
  open: boolean
  /**
   * Every order of the day as judged, with the outcome the assumption gives it, in the stored order. The rows of an unflagged or `misfit` day; for
   * `no-close` and `old-cycle` the orders judged with the day's stored close and high (none: a null close); empty for `bad-log`. It never makes a fill.
   */
  book: IbAssumedDayRow[]
}
/**
 * `notCountedYet`: the newest finished day, while it has a stored plan and its close is not stored yet. It is not one of the days.
 * `early`: the days whose take-profit alone is assumed filled from the candles, before their close is counted: the `no-close` days (which keep
 * their flag), the not-counted-yet day and the order day. They are not days: `open`, `pendingCount` and the settles never see them.
 * `closePending`: the not-counted-yet day shaped as an assumed day (close and high null, no flag, no rows, no fills, not open) with its `book`; null when none.
 * `takeProfitBookedOn`: a take-profit fill is booked dated the order day (`parts.assumeBefore`).
 */
export interface IbAssumption {
  days: IbAssumedDay[]; notCountedYet: ISODate | null; early: IbEarlyDay[]; closePending: IbAssumedDay | null; takeProfitBookedOn: boolean
}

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
  plan: IbStoredDay; cycle: IbCycleRow; stored: IbStoredClose | undefined; priceSplits: readonly IbPriceSplit[]
  takeProfitBooked: boolean; bars: readonly DayBar[]
  ticker: string; before: PriorClose | null
}

/**
 * The day before the fit check: its prices, its flag, its rows in the order of the day's orders as judged (`judgeDay`), and the fills its
 * filled rows make (`filledRows`). A fill has a place in its day: the fills before the close (a limit take-profit reached before it) are
 * numbered before those at the close (LOC and MOC), and those after the close last, each group in the order of the rows. The average
 * price depends on that order.
 */
function dayOf(i: DayInput): IbAssumedDay {
  const { plan, cycle } = i
  const date = plan.tradeDate
  const { close, high } = dayPrices(date, i.stored, i.priceSplits)
  const flagged = (flag: IbAssumedFlag, book: IbAssumedDayRow[] = []): IbAssumedDay => ({ date, close, high, flag, rows: [], fills: [], open: true, book })
  if (plan.orders === null) return flagged('bad-log')
  const judged = judgeDay({ date, day: plan, bars: i.bars, stored: i.stored, priceSplits: i.priceSplits, ticker: i.ticker, before: i.before })
  const rows = ibAssumeDay(judged.orders!, close, high, judged.judgement).map((r): IbAssumedDayRow => {
    const { order, outcome, highReached } = r
    if (i.takeProfitBooked && order.kind === TAKE_PROFIT) return { order, outcome: 'booked', fillPrice: null, feeCents: null, place: null, seen: null, highReached: false }
    // A MOC row filled on a day with no close has no price: it stays filled, with none.
    if (outcome !== 'filled' || r.fillPrice === null || r.place === null) return { order, outcome, fillPrice: null, feeCents: null, place: r.place, seen: null, highReached }
    return { order, outcome: 'filled', fillPrice: r.fillPrice, feeCents: feeCents(r.fillPrice, order.shares, cycle.costPpm), place: r.place, seen: r.seen, highReached }
  })
  if (plan.cycleSeq !== null && plan.cycleSeq < cycle.seq) return flagged('old-cycle', rows)
  if (close === null) return flagged('no-close', rows)
  // The ids here only order the fills within the day; `assumption` numbers the fills that count.
  const fills = filledRows(rows).map((r, n): IbFill => ({
    id: ASSUMED_FILL_ID_BASE + n, side: r.order.side, shares: r.order.shares, price: r.fillPrice, feeCents: r.feeCents, filledOn: date, place: r.place,
  }))
  return { date, close, high, flag: null, rows, fills, open: fills.length > 0, book: rows }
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
 * A day is a trading day with a stored plan (a cancelled day has none), from the cycle's start, before the order day (`parts.assumeBefore`)
 * and not settled. Its fills are what the day's close and high imply for the orders of that day; they count unless the day is flagged.
 * What is booked is a fact, and an assumption that contradicts it gives way. The books are judged whole: every booked fill and correction of
 * the cycle, whatever their dates, with the assumed fills of every unflagged day. When they do not fit, `daysThatGiveWay` names the days that
 * are `misfit`: the newest day on or before the first failing date, again and again, and a day dropped on the way counts again when the
 * whole books fit with it. So whenever the booked entries alone pass the books check, the booked entries with the assumed fills that count
 * pass it too, and when everything fits together no day is dropped: not a day whose fill carries a later booked entry either.
 * The fills that count are numbered last, from `ASSUMED_FILL_ID_BASE` up without a gap.
 * `corrections`: the run's correction rows to read, for a would-be write; the stored ones by default.
 * `early` are the days whose take-profit alone is assumed before their close is counted (`earlyDaysOf`), judged after the days: they never
 * move one.
 * The answer for the stored corrections is kept on the parts object and the cycle row it was computed for, so a read computes it once: no
 * flow changes a parts object in place after `loadIbParts` (a would-be write copies it, a write that stores reads it again), and the answer is
 * never changed by its readers. A would-be write's own `corrections` are computed each time.
 * `booked`: `bookedSliceOf(parts, cycle, corrections)` when the caller has built it (`sliceOf`), so the fit check and the early days do not build it again.
 */
export function assumption(
  parts: IbParts, cycle: IbCycleRow, corrections: readonly IbCorrectionRow[] = parts.corrections, booked?: IbSlice,
): IbAssumption {
  if (corrections !== parts.corrections) return computeAssumption(parts, cycle, corrections, booked)
  let byCycle = memo.get(parts)
  if (byCycle === undefined) memo.set(parts, (byCycle = new WeakMap()))
  let a = byCycle.get(cycle)
  if (a === undefined) byCycle.set(cycle, (a = computeAssumption(parts, cycle, corrections, booked)))
  return a
}

const memo = new WeakMap<IbParts, WeakMap<IbCycleRow, IbAssumption>>()

function computeAssumption(parts: IbParts, cycle: IbCycleRow, corrections: readonly IbCorrectionRow[], given?: IbSlice): IbAssumption {
  if (parts.cycles.at(-1)?.id !== cycle.id) return { days: [], notCountedYet: null, early: [], closePending: null, takeProfitBookedOn: false }
  const settled = settledIn(parts)
  let built = given
  const booked = (): IbSlice => (built ??= bookedSliceOf(parts, cycle, corrections))
  const priceSplits = priceSplitsOf(parts.priceSplits, corrections, closedOnOf(parts.run))
  const takeProfitDays = new Set(parts.fills.filter((f) => f.orderKind === TAKE_PROFIT).map((f) => f.filledOn))
  const { days, notCountedYet, closePending } = assumedDays(parts, cycle, booked, settled, priceSplits, takeProfitDays)
  const counted = days.flatMap((d) => d.fills)
  const dates = [...new Set([...days.filter((d) => d.flag === 'no-close').map((d) => d.date), notCountedYet, parts.assumeBefore].filter((d): d is ISODate => d !== null))].sort()
  const early = earlyDaysOf({
    parts, cycle, booked, dates, settled, priceSplits, takeProfitDays, counted, nextId: ASSUMED_FILL_ID_BASE + counted.length,
  })
  return { days, notCountedYet, early, closePending, takeProfitBookedOn: takeProfitDays.has(parts.assumeBefore) }
}

/** Every assumed fill that counts: those of the days, then the early ones. */
export const countedFillsOf = (a: IbAssumption): IbFill[] => [...a.days.flatMap((d) => d.fills), ...a.early.flatMap((e) => (e.fill === null ? [] : [e.fill]))]

function assumedDays(
  parts: IbParts, cycle: IbCycleRow, booked: () => IbSlice, settled: (day: ISODate) => boolean,
  priceSplits: readonly IbPriceSplit[], takeProfitDays: ReadonlySet<ISODate>,
): Pick<IbAssumption, 'days' | 'notCountedYet' | 'closePending'> {
  const candidates = parts.plans.filter(
    (s) => s.tradeDate >= cycle.startDate && s.tradeDate < parts.assumeBefore && isTradingDay(s.tradeDate) && !settled(s.tradeDate),
  )
  const closes = new Map(parts.closes.map((c) => [c.date, c]))
  // The newest finished day waits for its close without a flag: the evening job or the next 04:30 job stores it.
  let notCountedYet: ISODate | null = null
  let closePending: IbAssumedDay | null = null
  const newest = candidates.at(-1)
  if (newest !== undefined && !closes.has(newest.tradeDate) && newest.tradeDate === prevTradingDay(parts.assumeBefore)) {
    notCountedYet = newest.tradeDate
    candidates.pop()
    const pending = dayOf({
      plan: newest, cycle, stored: undefined, priceSplits, takeProfitBooked: takeProfitDays.has(newest.tradeDate), bars: parts.bars,
      ticker: parts.run.ticker, before: closeBefore(parts.closes, newest.tradeDate),
    })
    closePending = { ...pending, flag: null, rows: [], fills: [], open: false }
  }
  if (candidates.length === 0) return { days: [], notCountedYet, closePending }

  const built = candidates.map((plan) => dayOf({
    plan, cycle, stored: closes.get(plan.tradeDate), priceSplits, takeProfitBooked: takeProfitDays.has(plan.tradeDate), bars: parts.bars,
    ticker: parts.run.ticker, before: closeBefore(parts.closes, plan.tradeDate),
  }))
  const withFills = built.filter((d) => d.fills.length > 0)
  if (withFills.length === 0) return { days: built, notCountedYet, closePending }
  const misfit = daysThatGiveWay(booked(), withFills)
  let nextId = ASSUMED_FILL_ID_BASE
  const days = built.map((d): IbAssumedDay => {
    if (misfit.has(d.date)) return { ...d, flag: 'misfit', fills: [] }
    return { ...d, fills: d.fills.map((f) => ({ ...f, id: nextId++ })) }
  })
  return { days, notCountedYet, closePending }
}
