import { prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { ibCloseAt, splitBand } from '@st/strategies/infinite-buying'
import { priceSplitsOf } from './ib/splits'
import type { PriceSplitRow } from './repo-types'

export interface JumpSeen { before: bigint; beforeOn: ISODate; after: bigint; afterOn: ISODate; afterAt: number | null; ratioNum: number; ratioDen: number }

/** The earliest close a jump is looked for in: that of two trading days before `today`. */
export const jumpClosesFrom = (today: ISODate): ISODate => prevTradingDay(prevTradingDay(today))

/** A price of `day`, with what it is judged on: the stored closes and the recorded splits of its ticker. */
export interface DayPrice {
  day: ISODate; price: bigint; closes: readonly { tradeDate: string; close: bigint }[]; splits: readonly PriceSplitRow[]
}

/** The split recorded for `day` and the close of the trading day before, read through the recorded splits; null without either. */
function splitDayOf(i: DayPrice): { split: PriceSplitRow; lastClose: bigint } | null {
  const split = i.splits.find((s) => s.effectiveOn === i.day)
  const prev = prevTradingDay(i.day)
  const row = i.closes.find((c) => c.tradeDate === prev)
  if (split === undefined || row === undefined) return null
  return { split, lastClose: ibCloseAt({ date: prev, close: row.close }, priceSplitsOf(i.splits, [], null), i.day) }
}

/** Nearer `lastClose` in the terms from before the split than in those from it on, by the geometric middle. */
function inTermsBefore({ numerator, denominator }: PriceSplitRow, lastClose: bigint, price: bigint): boolean {
  // price² against close² × ratio, in whole numbers
  const priced = price * price * BigInt(denominator)
  const middle = lastClose * lastClose * BigInt(numerator)
  return numerator > denominator ? priced > middle : priced < middle
}

/**
 * The split recorded for `day` that `price` is from before (`inTermsBefore`). `lastClose` is the close of the trading day before, read through
 * the recorded splits. Null with no split recorded for `day`, with no such close, and for a price nearer the new terms.
 */
export function oldTermsOf(i: DayPrice): { split: PriceSplitRow; lastClose: bigint } | null {
  const at = splitDayOf(i)
  return at !== null && inTermsBefore(at.split, at.lastClose, i.price) ? at : null
}

/**
 * The split recorded for `day` that `price` does not fit: it is from before the split (`oldTermsOf`), or it is a jump from the last close
 * (`splitBand`), as one in the terms of a ratio the record no longer has can be.
 */
export function misfitOf(i: DayPrice): { split: PriceSplitRow; lastClose: bigint } | null {
  const at = splitDayOf(i)
  if (at === null) return null
  return inTermsBefore(at.split, at.lastClose, i.price) || splitBand(at.lastClose, i.price) !== null ? at : null
}

/**
 * A move of one ticker's stored prices that fits a split (`splitBand`): the close of the trading day before the last one against the last close,
 * dated the later, or the last close against today's stored price, dated today; the older is answered first. The closes are read through the
 * recorded splits (`ibCloseAt`), so a recorded split is not found again. A comparison with a close or the price missing is not made.
 */
export function jumpOn(i: {
  today: ISODate; closes: readonly { tradeDate: string; close: bigint }[]
  price: { price: bigint; pricedAt: number | null } | null; splits: readonly PriceSplitRow[]
}): { effectiveOn: ISODate; seen: JumpSeen } | null {
  const prev = prevTradingDay(i.today)
  const prev2 = jumpClosesFrom(i.today)
  const priceSplits = priceSplitsOf(i.splits, [], null)
  const closeOf = (date: ISODate): bigint | null => {
    const row = i.closes.find((c) => c.tradeDate === date)
    return row === undefined ? null : ibCloseAt({ date, close: row.close }, priceSplits, i.today)
  }
  const jump = (before: bigint | null, beforeOn: ISODate, after: bigint | null, afterOn: ISODate, afterAt: number | null) => {
    if (before === null || after === null) return null
    const band = splitBand(before, after)
    return band === null ? null : { effectiveOn: afterOn, seen: { before, beforeOn, after, afterOn, afterAt, ...band } }
  }
  const last = closeOf(prev)
  return jump(closeOf(prev2), prev2, last, prev, null) ?? jump(last, prev, i.price?.price ?? null, i.today, i.price?.pricedAt ?? null)
}
