import type { ISODate } from '@st/core'
import { ibBooks, type IbCorrection, type IbPriceSplit } from '@st/strategies/infinite-buying'
import type { PriceSplitRow } from '../repo-types'
import { sliceOf, type IbParts } from './load'
import type { IbCorrectionRow, IbCycleRow } from './repo-types'

export interface IbSplitState {
  effectiveOn: ISODate; ratioNum: number; ratioDen: number; source: 'provider' | 'owner'
  answer: 'split' | 'manual' | 'none' | null; correctionId: number | null
}

export interface IbAssumedSplitView {
  effectiveOn: ISODate; ratioNum: number; ratioDen: number; source: 'provider' | 'owner'
  sharesBefore: number; avgBefore: bigint | null; shares: number; avg: bigint | null
}

interface Answer { kind: 'split' | 'manual' | 'none'; id: number }

/** The run's answer to a split of `day`: its split, manual or no-split correction dated exactly that day, the one with the highest id when there are several. */
function answerOn(corrections: readonly IbCorrectionRow[], day: ISODate): Answer | null {
  let answer: Answer | null = null
  for (const c of corrections) {
    if (c.kind === 'cash' || c.effectiveOn !== day) continue
    if (answer === null || c.id > answer.id) answer = { kind: c.kind, id: c.id }
  }
  return answer
}

/** The recorded splits of the ticker dated on or after the latest cycle's start, oldest first, each with the run's answer. */
export function splitStates(parts: Pick<IbParts, 'cycles' | 'priceSplits'>, corrections: readonly IbCorrectionRow[]): IbSplitState[] {
  const latest = parts.cycles.at(-1)
  if (latest === undefined) return []
  return parts.priceSplits
    .filter((s) => s.effectiveOn >= latest.startDate)
    .sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))
    .map((s) => {
      const answer = answerOn(corrections, s.effectiveOn)
      return {
        effectiveOn: s.effectiveOn, ratioNum: s.numerator, ratioDen: s.denominator, source: s.source,
        answer: answer?.kind ?? null, correctionId: answer?.id ?? null,
      }
    })
}

/** One computed split correction per unanswered state. Ids are negative and unique, so they never meet a stored id. */
export function assumedCorrections(states: readonly IbSplitState[]): IbCorrection[] {
  const out: IbCorrection[] = []
  states.forEach((s, n) => {
    if (s.answer === null) out.push({ id: -(n + 1), kind: 'split', effectiveOn: s.effectiveOn, ratioNum: s.ratioNum, ratioDen: s.ratioDen })
  })
  return out
}

/**
 * The unanswered splits of the latest cycle with the books of the split morning without and with each. Every other correction, stored or
 * assumed, is in both sides. An average is null when that side holds no shares. Empty for an earlier cycle: nothing is assumed there.
 */
export function assumedSplitViews(parts: IbParts, cycle: IbCycleRow): IbAssumedSplitView[] {
  if (parts.cycles.at(-1)?.id !== cycle.id) return []
  const unanswered = splitStates(parts, parts.corrections).filter((s) => s.answer === null)
  if (unanswered.length === 0) return []
  const slice = sliceOf(parts, cycle)
  return unanswered.map((s) => {
    // The computed correction of this split: the only one with a negative id dated that day.
    const others = slice.corrections.filter((c) => c.id >= 0 || c.effectiveOn !== s.effectiveOn)
    const before = ibBooks(slice.cycle, slice.fills, others, s.effectiveOn)
    const after = ibBooks(slice.cycle, slice.fills, slice.corrections, s.effectiveOn)
    return {
      effectiveOn: s.effectiveOn, ratioNum: s.ratioNum, ratioDen: s.ratioDen, source: s.source,
      sharesBefore: before.shares, avgBefore: before.shares > 0 ? before.avg : null, shares: after.shares, avg: after.shares > 0 ? after.avg : null,
    }
  })
}

/** Every recorded split of the ticker; `adjusted` for a provider's; denied when the run's answer to it is a no-split correction. */
export function priceSplitsOf(priceSplits: readonly PriceSplitRow[], corrections: readonly IbCorrectionRow[]): IbPriceSplit[] {
  return priceSplits.map((s) => ({
    effectiveOn: s.effectiveOn, ratioNum: s.numerator, ratioDen: s.denominator, adjusted: s.source === 'provider',
    denied: answerOn(corrections, s.effectiveOn)?.kind === 'none',
  }))
}
