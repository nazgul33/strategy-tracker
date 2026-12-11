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
  const old = !i.recorded && i.close.date < i.effectiveOn
  return old ? splitFigures({ ...base, closeOld: i.close.close }) : splitFiguresAtNewPrice({ ...base, priceNew: i.close.close })
}

/**
 * The stored close in the old terms (before the split), the base the web computes the figures of any ratio from: a close dated before the
 * split and not recorded by the provider is in them already; one in the new terms is converted back by after / before. Null when there is no
 * close, or when it is in the new terms and the split has no ratio to convert it by.
 */
export function closeInOldTerms(i: {
  close: { date: ISODate; close: bigint } | null; numerator: number | null; denominator: number | null; effectiveOn: ISODate; recorded: boolean
}): bigint | null {
  if (i.close === null) return null
  if (!i.recorded && i.close.date < i.effectiveOn) return i.close.close
  if (i.numerator === null || i.denominator === null) return null
  return roundDiv(i.close.close * BigInt(i.numerator), BigInt(i.denominator))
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
