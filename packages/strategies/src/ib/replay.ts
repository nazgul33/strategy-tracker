import { roundDiv } from '@st/core/money'
import type { ISODate } from '@st/core'
import { isTradingDay, nextTradingDay, prevTradingDay } from '@st/calendar'
import { ibBooksStepper } from './books'
import { cmpFrac, cmpTenths, reverseExitAbove } from './math'
import { reverseAboveOn, reverseOnPriceOn } from './reverse'
import type { IbClose, IbCorrection, IbCycleParams, IbDayKind, IbFill, IbHold, IbMode, IbMorning, IbPriceSplit, IbWarning } from './types'

function isRatioPart(v: number): boolean {
  return Number.isSafeInteger(v) && v >= 1
}

/** A stored close in the share basis of `morning`, read through the splits recorded for the ticker. */
export function ibCloseAt(close: IbClose, priceSplits: readonly IbPriceSplit[], morning: ISODate): bigint {
  let top = 1n
  let bottom = 1n
  for (const s of priceSplits) {
    if (close.date >= s.effectiveOn) continue
    if (!isRatioPart(s.ratioNum) || !isRatioPart(s.ratioDen)) {
      throw new Error(`the split of ${s.effectiveOn} has a ratio part that is not a whole number of at least 1`)
    }
    const happened = !s.denied && morning >= s.effectiveOn
    if (s.adjusted && !happened) {
      top *= BigInt(s.ratioNum)
      bottom *= BigInt(s.ratioDen)
    } else if (!s.adjusted && happened) {
      top *= BigInt(s.ratioDen)
      bottom *= BigInt(s.ratioNum)
    }
  }
  return roundDiv(close.close * top, bottom)
}

const PPM = 1_000_000n

function isHeld(holds: readonly IbHold[], d: ISODate): boolean {
  return holds.some((h) => h.fromDate <= d && (h.toDate === null || d < h.toDate))
}

/** True when a trading day is missing between the first trading-day row of the window and `prev`. */
function skipsTradingDay(window: readonly IbClose[], prev: ISODate): boolean {
  const days = new Set(window.map((c) => c.date))
  const first = window.find((c) => isTradingDay(c.date))
  if (!first) return false
  for (let x = first.date; x <= prev; x = nextTradingDay(x)) if (!days.has(x)) return true
  return false
}

/**
 * The books, T and mode on the `target` morning, replayed from the cycle's first morning.
 * Throws a RangeError when `target` is before that morning, or when it is not a trading day, unless the cycle
 * ended on an earlier morning: the walk stops there and answers `cycle-ended` for that morning.
 */
export function ibReplay(i: {
  cycle: IbCycleParams
  fills: readonly IbFill[]
  corrections: readonly IbCorrection[]
  holds: readonly IbHold[]
  closes: readonly IbClose[]
  priceSplits: readonly IbPriceSplit[]
  target: ISODate
}): IbMorning {
  const { cycle, fills, corrections, holds, priceSplits, target } = i
  const n = cycle.splits
  const closes = [...i.closes].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  let d = isTradingDay(cycle.startDate) ? cycle.startDate : nextTradingDay(cycle.startDate)
  if (target < d) throw new RangeError('target is before the first morning of the cycle')

  let mode: IbMode = 'normal'
  let reverseDay = 0
  let reverseEnteredOn: ISODate | null = null
  let reverseReason: 't' | 'price' | null = null
  const booksAt = ibBooksStepper(cycle, fills, corrections)
  let seen = 0

  for (; d <= target; d = nextTradingDay(d)) {
    const books = booksAt(d)
    const t = books.t
    const prev = prevTradingDay(d)
    while (seen < closes.length && closes[seen]!.date < d) seen++
    const window = closes.slice(Math.max(0, seen - 5), seen)
    const prevCloses = window.map((c) => ibCloseAt(c, priceSplits, d))
    const gapCloses = skipsTradingDay(window, prev)
    let row = seen - 1
    while (row >= 0 && closes[row]!.date > prev) row--
    const lastRow = row >= 0 && closes[row]!.date === prev ? closes[row] : undefined
    const lastClose = lastRow ? ibCloseAt(lastRow, priceSplits, d) : null
    const warnings: IbWarning[] = d === target && lastClose === null ? ['missing-close'] : []
    const above = reverseAboveOn(cycle, d)
    const onPrice = reverseOnPriceOn(cycle, d)
    const out = (kind: IbDayKind): IbMorning => ({
      date: d, kind, books, t, mode, reverseDay, reverseEnteredOn, reverseReason, reverseAboveTenths: above, reverseOnPrice: onPrice, lastClose, prevCloses, gapCloses, warnings,
    })

    if (books.shares === 0 && books.sells > 0) return out('cycle-ended')
    if (isHeld(holds, d)) {
      if (d === target) return out('held')
      continue
    }
    if (books.shares === 0) {
      mode = 'normal'
      reverseDay = 0
      reverseEnteredOn = null
      reverseReason = null
      if (d === target) return out('first-buy')
      continue
    }

    let kind: IbDayKind = 'reverse'
    const exit = reverseExitAbove(books.avg, cycle.volatilityPpm)
    const overT = cmpTenths(t, above) > 0
    if (mode === 'reverse') {
      const below = lastClose === null || lastClose * exit.den < exit.num
      const short = lastClose !== null && lastClose * (PPM + BigInt(cycle.costPpm)) > BigInt(books.cashCents) * 100n * PPM
      if (below || short || overT) {
        reverseDay++
      } else {
        mode = 'normal'
        reverseDay = 0
        reverseEnteredOn = null
        reverseReason = null
      }
    } else {
      const byPrice = onPrice && lastClose !== null && lastClose * exit.den < exit.num
      if (overT || byPrice) {
        mode = 'reverse'
        reverseDay = 1
        reverseEnteredOn = d
        reverseReason = overT ? 't' : 'price'
      }
    }
    if (mode === 'normal') kind = cmpFrac(t, n / 2) < 0 ? 'first-half' : 'second-half'
    if (d === target) return out(kind)
  }
  throw new RangeError('target is not a trading day')
}
