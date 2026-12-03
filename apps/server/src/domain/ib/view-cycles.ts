import type { ISODate } from '@st/core'
import { ibBooks } from '@st/strategies/infinite-buying'
import type { IbParts } from './load'
import type { IbCycleRow } from './repo-types'
import { sliceOf } from './slice'

export interface IbLaterSplit { effectiveOn: ISODate; ratioNum: number; ratioDen: number }
export interface IbCycleView {
  id: number; seq: number; startDate: ISODate; endDate: ISODate | null; poolCents: number; surplusCents: number; splits: number; volatilityPpm: number
  costPpm: number; feesCents: number; realizedCents: number; ended: boolean
  /** The recorded splits dated after `endDate`, oldest first: an ended cycle's figures are in the shares of its own days. None for the open cycle. */
  laterSplits: IbLaterSplit[]
}
/** Whatever the source: the provider's and the owner's alike changed the share count after `day`. */
export function splitsAfter(parts: IbParts, day: ISODate): IbLaterSplit[] {
  return parts.priceSplits
    .filter((s) => s.effectiveOn > day)
    .sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))
    .map((s) => ({ effectiveOn: s.effectiveOn, ratioNum: s.numerator, ratioDen: s.denominator }))
}

/** Read from the cycle's own fills and corrections, never from a stored close: an ended cycle's figures do not move when prices are rewritten. */
export function cycleViewOf(parts: IbParts, c: IbCycleRow): IbCycleView {
  const slice = sliceOf(parts, c)
  const b = ibBooks(slice.cycle, slice.fills, slice.corrections)
  const ended = parts.cycles.at(-1)?.id !== c.id
  const lastFill = slice.fills.reduce<ISODate>((d, f) => (f.filledOn > d ? f.filledOn : d), c.startDate)
  return {
    id: c.id, seq: c.seq, startDate: c.startDate, endDate: ended ? lastFill : null, poolCents: c.poolCents, surplusCents: c.surplusCents, splits: c.splits,
    volatilityPpm: c.volatilityPpm, costPpm: c.costPpm, feesCents: b.feesCents, realizedCents: b.realizedCents, ended,
    laterSplits: ended ? splitsAfter(parts, lastFill) : [],
  }
}

/** Ascending seq. */
export function cycleViews(parts: IbParts): IbCycleView[] {
  return parts.cycles.map((c) => cycleViewOf(parts, c))
}
