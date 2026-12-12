import type { ISODate } from '@st/core'
import { ibBooks } from '@st/strategies/infinite-buying'
import { closedOnOf } from './closed'
import { endsOnAssumption, heldBefore } from './cycles'
import { endMorningOfSlice } from './entry'
import { correctionCycleOf, type IbParts, type IbSlice } from './load'
import type { IbCycleRow } from './repo-types'
import { sliceOf } from './slice'
import { splitAnswerOn } from './splits'

export interface IbLaterSplit { effectiveOn: ISODate; ratioNum: number; ratioDen: number; afterClose: boolean }
export interface IbCycleView {
  id: number; seq: number; startDate: ISODate; endDate: ISODate | null; poolCents: number; surplusCents: number; splits: number; volatilityPpm: number
  costPpm: number; feesCents: number; realizedCents: number; ended: boolean
  /** The recorded splits dated after `endDate`, oldest first (an ended cycle's figures are in the shares of its own days); a closed run's splits after its close date on the cycle that holds it, `afterClose` true (`laterSplitsOf`). None for an open cycle of a live run. */
  laterSplits: IbLaterSplit[]
}
/**
 * Whatever the source: the provider's and the owner's alike changed the share count after `from` (and, with `until`, on or before it), oldest
 * first, each with `afterClose`. A split the run denied is left out, and so is one whose split or manual answer belongs to `cycle`: the cycle's
 * own answer (the one that ended it) is not a later split of it.
 */
export function splitsAfter(parts: IbParts, cycle: IbCycleRow, from: ISODate, until: ISODate | null = null, afterClose = false): IbLaterSplit[] {
  const listed = (day: ISODate): boolean => {
    const answer = splitAnswerOn(parts.corrections, day)
    if (answer === null) return true
    if (answer.kind === 'none') return false
    const row = parts.corrections.find((c) => c.id === answer.id)
    return row === undefined || correctionCycleOf(parts, parts.corrections, row).id !== cycle.id
  }
  return parts.priceSplits
    .filter((s) => s.effectiveOn > from && (until === null || s.effectiveOn <= until) && listed(s.effectiveOn))
    .sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))
    .map((s) => ({ effectiveOn: s.effectiveOn, ratioNum: s.numerator, ratioDen: s.denominator, afterClose }))
}

/**
 * Whether the cycle has ended and the date it ended on, from the replay of its own books (never from "is it the latest"). A cycle with a next
 * one has ended (an older row that the replay does not find ended keeps its last fill's date). The latest has ended when the replay to the
 * order day finds it ended on a morning that does not rest on an assumption: a cycle that waits on an unanswered split or an open assumed day
 * is not shown as ended, and the one that ended with no funds for the next, or in a closed run, is. The date is the day of the sale
 * (the last fill), or the end morning itself when a split or manual answer took the last shares.
 * `lockedLatest`: the latest cycle's newest settle record says an accepted write ended it (the order day has not reached its end morning yet,
 * so the replay sees no end); it is ended then, dated its last fill (the end is a sale in that window).
 */
function endOf(parts: IbParts, c: IbCycleRow, slice: IbSlice, lastFill: ISODate, lockedLatest: boolean): { ended: boolean; endDate: ISODate | null } {
  const next = parts.cycles.find((x) => x.seq === c.seq + 1)
  const morning = endMorningOfSlice(slice, next === undefined ? parts.assumeBefore : next.startDate)
  if (next !== undefined) return { ended: true, endDate: morning !== null && heldBefore(parts, c, morning) ? morning : lastFill }
  if (morning === null || endsOnAssumption(parts, c, morning)) return lockedLatest ? { ended: true, endDate: lastFill } : { ended: false, endDate: null }
  return { ended: true, endDate: heldBefore(parts, c, morning) ? morning : lastFill }
}

/** Read from the cycle's own fills and corrections, never from a stored close: an ended cycle's figures do not move when prices are rewritten. */
export function cycleViewOf(parts: IbParts, c: IbCycleRow, lockedLatest = false): IbCycleView {
  const slice = sliceOf(parts, c)
  const b = ibBooks(slice.cycle, slice.fills, slice.corrections)
  const lastFill = slice.fills.reduce<ISODate>((d, f) => (f.filledOn > d ? f.filledOn : d), c.startDate)
  const { ended, endDate } = endOf(parts, c, slice, lastFill, lockedLatest)
  return {
    id: c.id, seq: c.seq, startDate: c.startDate, endDate, poolCents: c.poolCents, surplusCents: c.surplusCents, splits: c.splits,
    volatilityPpm: c.volatilityPpm, costPpm: c.costPpm, feesCents: b.feesCents, realizedCents: b.realizedCents, ended,
    laterSplits: laterSplitsOf(parts, c, ended, endDate ?? lastFill),
  }
}

/**
 * A closed run's cycle lists the splits after its close once, in the latest cycle that starts on or before the close date (an ended one whose last
 * fill is before the close, when the next cycle starts after it, lists them after the ones up to the close); any other run reads as before.
 */
function laterSplitsOf(parts: IbParts, c: IbCycleRow, ended: boolean, lastFill: ISODate): IbLaterSplit[] {
  const closedOn = closedOnOf(parts.run)
  if (closedOn === null) return ended ? splitsAfter(parts, c, lastFill) : []
  if (c.startDate > closedOn) return []
  if (!ended || lastFill >= closedOn) return splitsAfter(parts, c, closedOn, null, true)
  const upToClose = splitsAfter(parts, c, lastFill, closedOn)
  const holdsClose = parts.cycles.filter((x) => x.startDate <= closedOn).at(-1)?.id === c.id
  return holdsClose ? [...upToClose, ...splitsAfter(parts, c, closedOn, null, true)] : upToClose
}

/** Ascending seq. `lockedLatest`: see `endOf`. */
export function cycleViews(parts: IbParts, lockedLatest = false): IbCycleView[] {
  return parts.cycles.map((c, i) => cycleViewOf(parts, c, lockedLatest && i === parts.cycles.length - 1))
}
