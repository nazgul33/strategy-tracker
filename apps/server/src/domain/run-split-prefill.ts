import { splitFigures, splitFiguresAtNewPrice, type ISODate } from '@st/core'
import { roundDiv } from '@st/core/money'
import type { PriceSplitRow } from './repo-types'
import type { RunSplitAnswerRow } from './run-split-types'
import { near } from './split-calendar'

/**
 * The pre-fill of a split answer: whole shares after, and the cash for the fraction in whole cents (half up) at the close in the new
 * terms. A close dated before the split and not recorded by the provider is in the old terms and is converted by d / n. No close: 0.
 */
export function splitPrefill(i: {
  sharesBefore: number; numerator: number; denominator: number; close: { date: ISODate; close: bigint } | null; effectiveOn: ISODate; recorded: boolean
}): { sharesAfter: number; cashInLieuCents: number } {
  const base = { sharesBefore: i.sharesBefore, after: i.numerator, before: i.denominator }
  if (i.close === null) return splitFigures({ ...base, closeOld: null })
  return inOldTerms(i.close, i.effectiveOn, i.recorded) ? splitFigures({ ...base, closeOld: i.close.close }) : splitFiguresAtNewPrice({ ...base, priceNew: i.close.close })
}

/** Whether a stored close is in the old terms: dated before the split and not recorded by the provider (whose stored closes are adjusted). */
const inOldTerms = (close: { date: ISODate }, effectiveOn: ISODate, recorded: boolean): boolean => !recorded && close.date < effectiveOn

/**
 * The stored close as the web needs it to compute the figures of any ratio: its price (myriadths, a string) and the terms it is in, the same
 * decision `splitPrefill` makes. Never converted; null when no close is stored.
 */
export function closeOfPrefill(close: { date: ISODate; close: bigint } | null, effectiveOn: ISODate, recorded: boolean): { price: string; terms: 'old' | 'new' } | null {
  return close === null ? null : { price: close.close.toString(), terms: inOldTerms(close, effectiveOn, recorded) ? 'old' : 'new' }
}

/** A stored close in the terms of `day`, through the run's answered splits the provider has not recorded (the owner case of `ibCloseAt`). */
export function closeThroughAnswers(
  close: { date: ISODate; close: bigint }, answers: readonly RunSplitAnswerRow[], splits: readonly PriceSplitRow[], day: ISODate,
): bigint {
  let top = 1n
  let bottom = 1n
  for (const a of answers) {
    if (a.kind === 'none' || a.numerator === null || a.denominator === null || !(close.date < a.effectiveOn && a.effectiveOn <= day)) continue
    if (splits.some((s) => s.source === 'provider' && near(s.effectiveOn, a.effectiveOn))) continue
    top *= BigInt(a.denominator)
    bottom *= BigInt(a.numerator)
  }
  return roundDiv(close.close * top, bottom)
}
