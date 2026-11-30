import { isTradingDay, prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { feeCents } from '@st/core/money'
import {
  ibAssumeDay, ibBookIssue, ibBooks, ibCloseAt,
  type IbAssumedOutcome, type IbCorrection, type IbCycleParams, type IbFill, type IbOrder, type IbPriceSplit,
} from '@st/strategies/infinite-buying'
import { bookedSliceOf, type IbParts, type IbSentOrders, type IbStoredClose } from './load'
import type { IbCorrectionRow, IbCycleRow } from './repo-types'
import { priceSplitsOf } from './splits'

export type IbAssumedFlag = 'misfit' | 'old-cycle' | 'no-close' | 'bad-log'
/** `booked`: the run has a booked take-profit fill that day, which stands in for the take-profit order. */
export interface IbAssumedDayRow { order: IbOrder; outcome: IbAssumedOutcome | 'booked'; fillPrice: bigint | null; feeCents: number | null }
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

/** As a write is judged: no negative shares or cash at the end of any day, and figures the books can count. */
function fits(cycle: IbCycleParams, fills: readonly IbFill[], corrections: readonly IbCorrection[]): boolean {
  try {
    if (ibBookIssue(cycle, fills, corrections) !== null) return false
    ibBooks(cycle, fills, corrections)
    return true
  } catch (e) {
    if (e instanceof RangeError) return false
    throw e
  }
}

interface DayInput {
  sent: IbSentOrders; cycle: IbCycleRow; stored: IbStoredClose | undefined; priceSplits: readonly IbPriceSplit[]
  takeProfitBooked: boolean
  /** The id of the day's first assumed fill. */
  firstId: number
}

/**
 * The day before the fit check: its prices, its flag, its rows in the order sent, and the fills its filled rows make.
 * A limit order fills during the day, before the close: the fills of limit orders are numbered before those of the close orders (LOC and MOC),
 * each group in the order sent. The average price depends on that order.
 */
function dayOf(i: DayInput): IbAssumedDay {
  const { sent, cycle } = i
  const date = sent.tradeDate
  const at = (price: bigint): bigint => ibCloseAt({ date, close: price }, i.priceSplits, date)
  const close = i.stored === undefined ? null : at(i.stored.close)
  const storedHigh = i.stored === undefined || i.stored.high === null ? null : at(i.stored.high)
  const high = storedHigh !== null && close !== null && storedHigh >= close ? storedHigh : null
  const flagged = (flag: IbAssumedFlag): IbAssumedDay => ({ date, close, high, flag, rows: [], fills: [], open: true })
  if (sent.orders === null) return flagged('bad-log')
  if (sent.cycleSeq !== null && sent.cycleSeq < cycle.seq) return flagged('old-cycle')
  if (close === null) return flagged('no-close')
  const rows: IbAssumedDayRow[] = []
  const duringDay: Omit<IbFill, 'id'>[] = []
  const atClose: Omit<IbFill, 'id'>[] = []
  for (const r of ibAssumeDay(sent.orders, close, high)) {
    if (i.takeProfitBooked && r.order.kind === TAKE_PROFIT) {
      rows.push({ order: r.order, outcome: 'booked', fillPrice: null, feeCents: null })
    } else if (r.outcome !== 'filled' || r.fillPrice === null) {
      rows.push({ order: r.order, outcome: r.outcome, fillPrice: null, feeCents: null })
    } else {
      const fee = feeCents(r.fillPrice, r.order.shares, cycle.costPpm)
      rows.push({ order: r.order, outcome: 'filled', fillPrice: r.fillPrice, feeCents: fee })
      const group = r.order.type === 'limit' ? duringDay : atClose
      group.push({ side: r.order.side, shares: r.order.shares, price: r.fillPrice, feeCents: fee, filledOn: date })
    }
  }
  const fills = [...duringDay, ...atClose].map((f, n): IbFill => ({ id: i.firstId + n, ...f }))
  return { date, close, high, flag: null, rows, fills, open: fills.length > 0 }
}

/**
 * The assumed days of `cycle`, oldest first; none for a cycle that is not the latest. Computed on every read, never stored.
 * A day is a trading day with sent orders, from the cycle's start, before the order day (`parts.assumeBefore`) and not settled.
 * Its fills are what the day's close and high imply for the orders sent that day; they count unless the day is flagged.
 * What is booked is a fact, and an assumption that contradicts it gives way: a day's fills count only when the books hold with every booked
 * fill and every correction of the cycle, whatever their dates, the earlier days' assumed fills that count, and the day's own. So whenever
 * the booked entries alone pass the books check, the booked entries with the assumed fills that count pass it too.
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
  // Read only when a day has fills to fit.
  let booked: ReturnType<typeof bookedSliceOf> | null = null
  const counted: IbFill[] = []
  const days = candidates.map((sent): IbAssumedDay => {
    const day = dayOf({
      sent, cycle, stored: closes.get(sent.tradeDate), priceSplits, takeProfitBooked: takeProfitDays.has(sent.tradeDate),
      firstId: ASSUMED_FILL_ID_BASE + counted.length,
    })
    if (day.fills.length === 0) return day
    booked ??= bookedSliceOf(parts, cycle, corrections)
    // Oldest first, and the whole set is judged each time a day is added: what is booked for a later day is read too.
    if (!fits(booked.cycle, [...booked.fills, ...counted, ...day.fills], booked.corrections)) return { ...day, flag: 'misfit', fills: [] }
    counted.push(...day.fills)
    return day
  })
  return { days, notCountedYet }
}
