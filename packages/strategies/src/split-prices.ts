import { roundDiv } from '@st/core/money'
import type { ISODate } from '@st/core'
import type { IbClose, IbPriceSplit } from './ib/types'

export function splitBand(prevClose: bigint, lastClose: bigint): { ratioNum: number; ratioDen: number } | null {
  if (prevClose <= 0n || lastClose <= 0n) return null
  for (let k = 2; k <= 100; k++) {
    const kb = BigInt(k)
    if (lastClose * 100n >= prevClose * kb * 85n && lastClose * 100n <= prevClose * kb * 115n) return { ratioNum: 1, ratioDen: k }
    if (lastClose * kb * 100n >= prevClose * 85n && lastClose * kb * 100n <= prevClose * 115n) return { ratioNum: k, ratioDen: 1 }
  }
  return null
}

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
