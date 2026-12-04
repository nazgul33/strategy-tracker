import { isTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { feeCents } from '@st/core/money'
import type { IbFill, IbOrder, IbPriceSplit, IbSeen } from '@st/strategies/infinite-buying'
import { assumption } from './assumed'
import { bookFault } from './assumed-fit'
import { judgeDay } from './day-judgement'
import { bookedSliceOf, type IbParts } from './load'
import type { IbCorrectionRow, IbCycleRow } from './repo-types'

/**
 * `assumed`: the take-profit of the day is assumed filled and `fill` counts. `misfit`: its price was reached but the run's books do not
 * hold with the sale. `booked`: a take-profit fill is booked for the day, which stands in for the order.
 */
export type IbEarlyWhy = 'assumed' | 'misfit' | 'booked'
/**
 * A day whose close is not counted yet (the order day itself, or the day not counted yet) whose take-profit the stored candles show reached.
 * Nothing else of the day is judged. `seen` is always a candle: the daily high is not stored yet.
 */
export interface IbEarlyDay {
  date: ISODate; order: IbOrder; seen: Extract<IbSeen, { by: 'candle' }>; place: 'before-close' | 'after-close'; why: IbEarlyWhy; fill: IbFill | null
}

interface EarlyInput {
  parts: IbParts; cycle: IbCycleRow; corrections: readonly IbCorrectionRow[]
  /** The days that may be early, ascending: the day not counted yet and the order day, whichever of them there is. */
  dates: readonly ISODate[]
  settled: (day: ISODate) => boolean
  priceSplits: readonly IbPriceSplit[]
  /** The days with a booked take-profit fill. */
  takeProfitDays: ReadonlySet<ISODate>
  /** The fills of the assumed days that count, and the id the first early fill takes. */
  counted: readonly IbFill[]; nextId: number
}

/**
 * The early days of `cycle`, ascending. A day is early when it is a trading day of the cycle with orders sent for the cycle and not
 * settled, and the candles alone (`judgeDay` with no stored close) show its take-profit reached. The fill is the order's shares at its price
 * with the cycle's fee, numbered after the assumed days' fills. The books are judged whole as for an assumed day: the booked entries, the
 * fills of the assumed days that count and the early fills so far must pass the books check, else the day is a `misfit` with no fill.
 * The assumed days are never judged again with an early fill: an early fill gives way, they do not.
 */
export function earlyDaysOf(i: EarlyInput): IbEarlyDay[] {
  const out: IbEarlyDay[] = []
  let counted = [...i.counted]
  let nextId = i.nextId
  let booked: ReturnType<typeof bookedSliceOf> | null = null
  for (const date of i.dates) {
    const sent = i.parts.sent.find((s) => s.tradeDate === date)
    if (sent === undefined || sent.orders === null || (sent.cycleSeq !== null && sent.cycleSeq < i.cycle.seq)) continue
    if (date < i.cycle.startDate || !isTradingDay(date) || i.settled(date)) continue
    const { judgement } = judgeDay({ date, rows: sent.rows, bars: i.parts.bars, stored: undefined, priceSplits: i.priceSplits })
    if (judgement === null || judgement.outcome !== 'filled') continue
    const { order, place, seen } = judgement
    if (place === null || seen === null || seen.by !== 'candle' || order.price === null) continue
    const day = { date, order, seen, place }
    if (i.takeProfitDays.has(date)) {
      out.push({ ...day, why: 'booked', fill: null })
      continue
    }
    const fill: IbFill = {
      id: nextId, side: order.side, shares: order.shares, price: order.price, feeCents: feeCents(order.price, order.shares, i.cycle.costPpm), filledOn: date, place,
    }
    booked ??= bookedSliceOf(i.parts, i.cycle, i.corrections)
    if (bookFault(booked.cycle, [...booked.fills, ...counted, fill], booked.corrections) !== null) {
      out.push({ ...day, why: 'misfit', fill: null })
      continue
    }
    counted = [...counted, fill]
    nextId++
    out.push({ ...day, why: 'assumed', fill })
  }
  return out
}

/**
 * The days whose early take-profit counts as assumed in `now` and no longer fits the run's books in `then` (`misfit`): the write that makes
 * `then` out of `now` makes those sales stop counting. A day that is gone from `then` (the write settled it) is not one. `then` is judged
 * only when `now` has an assumed early entry.
 */
export function earlyLostDates(now: IbParts, then: IbParts, cycle: IbCycleRow): ISODate[] {
  const assumed = assumption(now, cycle).early.filter((e) => e.why === 'assumed')
  if (assumed.length === 0) return []
  const misfit = new Set(assumption(then, cycle).early.filter((e) => e.why === 'misfit').map((e) => e.date))
  return assumed.map((e) => e.date).filter((d) => misfit.has(d))
}
