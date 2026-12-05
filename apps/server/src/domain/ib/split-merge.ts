import type { ISODate } from '@st/core'
import { near, tradingDaysBetween } from '../split-calendar'
import type { PriceSplitRow } from '../repo-types'
import { cycleFillRows, type IbParts } from './load'
import { replaceableAnswer } from './replaceable-answer'
import { isSplitAnswerOn } from './splits'

/** An owner's split and a provider's split of one ticker that look like the same split entered a day or two off. The ratio is the provider's. */
export interface IbSplitPair { ownerOn: ISODate; providerOn: ISODate; ratioNum: number; ratioDen: number }

const sameRatio = (a: PriceSplitRow, b: PriceSplitRow): boolean => BigInt(a.numerator) * BigInt(b.denominator) === BigInt(a.denominator) * BigInt(b.numerator)

/**
 * The pairs of the ticker's recorded splits, ascending by the owner's day: an owner's row that is not kept apart and a provider's row of
 * another day, near it (`near`: within three trading days) and of the same ratio in lowest terms (cross-multiplied). An owner's row pairs
 * with the nearest such provider's row, the earlier on a tie; a provider's row pairs with one owner's row only (the earlier owner's day first).
 */
export function pairsOf(priceSplits: readonly PriceSplitRow[]): IbSplitPair[] {
  const providers = priceSplits.filter((s) => s.source === 'provider')
  const owners = priceSplits.filter((s) => s.source === 'owner' && s.keptApart !== true).sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))
  const taken = new Set<ISODate>()
  const pairs: IbSplitPair[] = []
  for (const o of owners) {
    let best: PriceSplitRow | null = null
    let bestGap = Infinity
    for (const p of providers) {
      if (p.effectiveOn === o.effectiveOn || taken.has(p.effectiveOn) || !near(o.effectiveOn, p.effectiveOn) || !sameRatio(o, p)) continue
      const gap = Math.abs(tradingDaysBetween(o.effectiveOn, p.effectiveOn))
      if (gap < bestGap || (gap === bestGap && best !== null && p.effectiveOn < best.effectiveOn)) {
        best = p
        bestGap = gap
      }
    }
    if (best === null) continue
    taken.add(best.effectiveOn)
    pairs.push({ ownerOn: o.effectiveOn, providerOn: best.effectiveOn, ratioNum: best.numerator, ratioDen: best.denominator })
  }
  return pairs
}

/** The run's latest cycle starts on or before the later of the pair's two days. A run with no cycle is not touched. */
export function touchedBy(parts: Pick<IbParts, 'cycles'>, pair: IbSplitPair): boolean {
  const latest = parts.cycles.at(-1)
  if (latest === undefined) return false
  return latest.startDate <= (pair.ownerOn > pair.providerOn ? pair.ownerOn : pair.providerOn)
}

/**
 * The run's latest cycle booked nothing between the two days: no booked fill (any source) dated from the earlier day through the day before
 * the later one, and no correction dated from the earlier day through the later one other than its answer to the owner's day. Marks carry no
 * figure and do not count; an assumed fill is not booked and does not count either. Only the latest cycle is judged (an earlier cycle has
 * ended and is locked), and a run with no cycle booked nothing.
 */
export function bookedNothingBetween(parts: IbParts, pair: IbSplitPair): boolean {
  const latest = parts.cycles.at(-1)
  if (latest === undefined) return true
  const [from, to] = pair.ownerOn < pair.providerOn ? [pair.ownerOn, pair.providerOn] : [pair.providerOn, pair.ownerOn]
  if (cycleFillRows(parts, latest).some((f) => f.filledOn >= from && f.filledOn < to)) return false
  return !parts.corrections.some((c) => c.effectiveOn >= latest.startDate && c.effectiveOn >= from && c.effectiveOn <= to && !isSplitAnswerOn(c, pair.ownerOn))
}

/**
 * The ids of the run's live answers dated the owner's day, the ones the merge moves to the provider's day: the rule of `replaceableAnswer`
 * (inside the latest cycle, not ended, no ended cycle stands on it). An answer inside an ended cycle stays where it is.
 */
export function mergeMoves(parts: IbParts, pair: IbSplitPair, ended: boolean): number[] {
  return parts.corrections.filter((c) => isSplitAnswerOn(c, pair.ownerOn) && replaceableAnswer(parts, c, ended)).map((c) => c.id)
}

/** The parts as the merge leaves them: the owner's row gone and the moved corrections dated the provider's day. */
export function mergedParts(parts: IbParts, pair: IbSplitPair, moves: readonly number[]): IbParts {
  return {
    ...parts,
    priceSplits: parts.priceSplits.filter((s) => !(s.source === 'owner' && s.effectiveOn === pair.ownerOn)),
    corrections: parts.corrections.map((c) => (moves.includes(c.id) ? { ...c, effectiveOn: pair.providerOn } : c)),
  }
}

/** The moves would date an answer before the run's latest cycle starts (the provider's day is before it), where no cycle reads it any more. */
export function strandsAnswers(parts: IbParts, pair: IbSplitPair, moves: readonly number[]): boolean {
  const latest = parts.cycles.at(-1)
  return moves.length > 0 && latest !== undefined && pair.providerOn < latest.startDate
}
