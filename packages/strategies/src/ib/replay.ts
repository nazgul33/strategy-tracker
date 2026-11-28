import { roundDiv } from '@st/core/money'
import type { ISODate } from '@st/core'
import { isTradingDay, nextTradingDay, prevTradingDay } from '@st/calendar'
import { ibBooks } from './books'
import { cmpFrac, ibT, reverseExitAbove } from './math'
import type { IbClose, IbCorrection, IbCycleParams, IbDayKind, IbFill, IbHold, IbMode, IbMorning, IbWarning } from './types'

type SplitCorrection = Extract<IbCorrection, { kind: 'split' }>

function adjusted(close: IbClose, splits: readonly SplitCorrection[], asOf: ISODate): bigint {
  let top = 1n
  let bottom = 1n
  for (const s of splits) {
    if (close.date < s.effectiveOn && s.effectiveOn <= asOf) {
      top *= BigInt(s.ratioDen)
      bottom *= BigInt(s.ratioNum)
    }
  }
  return top === 1n && bottom === 1n ? close.close : roundDiv(close.close * top, bottom)
}

function isHeld(holds: readonly IbHold[], d: ISODate): boolean {
  return holds.some((h) => h.fromDate <= d && (h.toDate === null || d < h.toDate))
}

export function ibReplay(i: {
  cycle: IbCycleParams
  fills: readonly IbFill[]
  corrections: readonly IbCorrection[]
  holds: readonly IbHold[]
  closes: readonly IbClose[]
  target: ISODate
}): IbMorning {
  const { cycle, fills, corrections, holds, target } = i
  const n = cycle.splits
  const splits = i.corrections.filter((c): c is SplitCorrection => c.kind === 'split')
  const closes = [...i.closes].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  let d = isTradingDay(cycle.startDate) ? cycle.startDate : nextTradingDay(cycle.startDate)
  if (target < d) throw new RangeError('target is before the first morning of the cycle')

  let mode: IbMode = 'normal'
  let reverseDay = 0
  let reverseEnteredOn: ISODate | null = null
  let reverseReason: 't' | 'cash' | null = null
  let returned = false

  for (; d <= target; d = nextTradingDay(d)) {
    const books = ibBooks(cycle, fills, corrections, d)
    const t = ibT(books.shares, books.avg, cycle.poolCents, n)
    const prev = prevTradingDay(d)
    const before = closes.filter((c) => c.date < d)
    const prevCloses = before.slice(-5).map((c) => adjusted(c, splits, d))
    const lastRow = before.filter((c) => c.date === prev).pop()
    const lastClose = lastRow ? adjusted(lastRow, splits, d) : null
    const warnings: IbWarning[] = d === target && lastClose === null ? ['missing-close'] : []
    const out = (kind: IbDayKind): IbMorning => ({
      date: d, kind, books, t, mode, reverseDay, reverseEnteredOn, reverseReason, returned, lastClose, prevCloses, warnings,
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
    if (mode === 'reverse') {
      const exit = lastClose !== null
        && lastClose * 1_000_000n > reverseExitAbove(books.avg, cycle.volatilityPpm).num
        && cmpFrac(t, n - 1) <= 0
      if (exit) {
        mode = 'normal'
        reverseDay = 0
        reverseEnteredOn = null
        reverseReason = null
        returned = true
      } else {
        reverseDay++
      }
    } else {
      const byT = cmpFrac(t, n - 1) > 0
      const byCash = !returned && books.cashCents * n < cycle.poolCents
      if (byT || byCash) {
        mode = 'reverse'
        reverseDay = 1
        reverseEnteredOn = d
        reverseReason = byT ? 't' : 'cash'
      }
    }
    if (mode === 'normal') kind = cmpFrac(t, n / 2) < 0 ? 'first-half' : 'second-half'
    if (d === target) return out(kind)
  }
  throw new RangeError('target is not a trading day')
}
