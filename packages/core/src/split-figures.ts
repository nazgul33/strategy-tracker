import { roundDiv } from './money'

/** The largest part of a split ratio, in lowest terms, the provider, the server and the web take. */
export const MAX_SPLIT_PART = 1_000_000

export type SplitFigures = { sharesAfter: number; cashInLieuCents: number }

/**
 * The figures of a split `after : before` (7 : 10 turns 50 shares into 35) at a price already in the new terms (myriadths):
 * whole shares after, and the cash for the dropped fraction in whole cents, half up. No price: 0 cash.
 */
export function splitFiguresAtNewPrice(i: { sharesBefore: number; after: number; before: number; priceNew: bigint | null }): SplitFigures {
  const n = BigInt(i.after)
  const d = BigInt(i.before)
  const scaled = BigInt(i.sharesBefore) * n
  const sharesAfter = Number(scaled / d)
  const rest = scaled % d
  if (i.priceNew === null || rest === 0n) return { sharesAfter, cashInLieuCents: 0 }
  // rest / d shares at `priceNew` myriadths; 100 myriadths make a cent
  return { sharesAfter, cashInLieuCents: Number(roundDiv(rest * i.priceNew, d * 100n)) }
}

/** The figures of a split `after : before` from a close in the old terms (converted by before / after); no close: 0 cash. */
export function splitFigures(i: { sharesBefore: number; after: number; before: number; closeOld: bigint | null }): SplitFigures {
  const priceNew = i.closeOld === null ? null : roundDiv(i.closeOld * BigInt(i.before), BigInt(i.after))
  return splitFiguresAtNewPrice({ sharesBefore: i.sharesBefore, after: i.after, before: i.before, priceNew })
}

/** An average cost in myriadths in the new terms: old average x before / after, half up. */
export function averageAfterSplit(avg: bigint, after: number, before: number): bigint {
  return roundDiv(avg * BigInt(before), BigInt(after))
}
