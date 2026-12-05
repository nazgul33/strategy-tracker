import type { ISODate } from '@st/core'
import { near, tradingDaysBetween } from '../split-calendar'
import type { PriceSplitRow } from '../repo-types'
import type { IbParts } from './load'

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
