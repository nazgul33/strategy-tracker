import type { ISODate } from '@st/core'
import { ibBooks } from '@st/strategies/infinite-buying'
import type { IbParts } from './load'
import type { IbCycleRow } from './repo-types'
import { sliceOf } from './slice'
import { splitStates } from './splits'

export interface IbAssumedSplitView {
  effectiveOn: ISODate; ratioNum: number; ratioDen: number; source: 'provider' | 'owner'
  sharesBefore: number; avgBefore: bigint | null; shares: number; avg: bigint | null
}

/** A split the run answered with a ratio other than the recorded one: the books are on the answer's ratio, the prices on the recorded one. */
export interface IbSplitMismatchView { effectiveOn: ISODate; ratioNum: number; ratioDen: number; recordedNum: number; recordedDen: number }

/** The latest cycle's answers whose ratio is not the recorded one, oldest first; empty for an earlier cycle. */
export function splitMismatchViews(parts: IbParts, cycle: IbCycleRow): IbSplitMismatchView[] {
  if (parts.cycles.at(-1)?.id !== cycle.id) return []
  const out: IbSplitMismatchView[] = []
  for (const s of splitStates(parts, parts.corrections)) {
    if (!s.ratioMismatch || s.answerRatio === null) continue
    out.push({ effectiveOn: s.effectiveOn, ratioNum: s.answerRatio.ratioNum, ratioDen: s.answerRatio.ratioDen, recordedNum: s.ratioNum, recordedDen: s.ratioDen })
  }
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
