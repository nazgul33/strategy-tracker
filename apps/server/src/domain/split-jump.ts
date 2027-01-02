import { prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { ibCloseAt, splitBand } from '@st/strategies/infinite-buying'
import { priceSplitsOf } from './ib/splits'
import type { PriceSplitRow } from './repo-types'

export interface JumpSeen { before: bigint; beforeOn: ISODate; after: bigint; afterOn: ISODate; afterAt: number | null; ratioNum: number; ratioDen: number }

/** The earliest close a jump is looked for in: that of two trading days before `today`. */
export const jumpClosesFrom = (today: ISODate): ISODate => prevTradingDay(prevTradingDay(today))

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
