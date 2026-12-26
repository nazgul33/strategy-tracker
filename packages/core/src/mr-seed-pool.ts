import { buyCostCents } from './mr-fills'
import { parseUsd } from './money'

/**
 * The pool of a run seeded with held buckets: its free cash plus what the
 * seeded buckets cost, each costed as the booking of the seed takes it.
 */
export function seededPoolCents(seed: {
  cashCents: number
  buckets: ReadonlyArray<{ shares: number; buyPrice: string }>
}): { poolCents: number; costCents: number } {
  let costCents = 0
  for (const b of seed.buckets) costCents += buyCostCents(parseUsd(b.buyPrice), b.shares)
  return { poolCents: seed.cashCents + costCents, costCents }
}
