import type { ISODate } from '@st/core'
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
  const n = BigInt(i.numerator)
  const d = BigInt(i.denominator)
  const scaled = BigInt(i.sharesBefore) * n
  const sharesAfter = Number(scaled / d)
  const rest = scaled % d
  if (i.close === null || rest === 0n) return { sharesAfter, cashInLieuCents: 0 }
  const old = !i.recorded && i.close.date < i.effectiveOn
  const price = old ? roundDiv(i.close.close * d, n) : i.close.close
  // rest / d shares at `price` myriadths; 100 myriadths make a cent
  return { sharesAfter, cashInLieuCents: Number(roundDiv(rest * price, d * 100n)) }
}

/** A stored close in the terms of `day`, through the run's answered splits the provider has not recorded (the owner case of `ibCloseAt`). */
export function closeThroughAnswers(
  close: { date: ISODate; close: bigint }, answers: readonly RunSplitAnswerRow[], splits: readonly PriceSplitRow[], day: ISODate,
): bigint {
  let top = 1n
  let bottom = 1n
  for (const a of answers) {
    if (a.kind === 'none' || !(close.date < a.effectiveOn && a.effectiveOn <= day)) continue
    if (splits.some((s) => s.source === 'provider' && near(s.effectiveOn, a.effectiveOn))) continue
    top *= BigInt(a.denominator)
    bottom *= BigInt(a.numerator)
  }
  return roundDiv(close.close * top, bottom)
}
