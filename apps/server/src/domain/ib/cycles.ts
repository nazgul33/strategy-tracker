import type { ISODate } from '@st/core'
import { ibBooks, ibReplay, type IbMorning } from '@st/strategies/infinite-buying'
import { lastFillId, loadIbParts, sliceOf, type IbLoadRepos, type IbParts } from './load'
import type { IbCycleRow, IbRunRow, NewIbCycle } from './repo-types'

const MAX_ROUNDS = 50

/** The next cycle's frozen row (§11.8, D51), or null when the reserve cannot fund one share a split. */
export function nextCycle(run: IbRunRow, prev: IbCycleRow, endCashCents: number, startDate: ISODate, openFillId: number): NewIbCycle | null {
  const reserve = endCashCents + prev.surplusCents
  const poolCents = run.compounding ? reserve : Math.min(run.poolCents, reserve)
  if (poolCents < run.splits) return null
  return {
    runId: run.id, seq: prev.seq + 1, startDate, poolCents, surplusCents: reserve - poolCents,
    splits: run.splits, volatilityPpm: run.volatilityPpm, costPpm: run.costPpm, openFillId,
  }
}

/** The ended cycle's cash from fills and corrections dated before the end morning: a correction dated on it belongs to the next cycle. */
function endCash(parts: IbParts, cycle: IbCycleRow, morning: ISODate): number {
  const slice = sliceOf(parts, cycle)
  return ibBooks(slice.cycle, slice.fills, slice.corrections.filter((c) => c.effectiveOn < morning), morning).cashCents
}

/** Replays the latest cycle to `target`, opening the next cycle for as long as the replay finds the last one ended. Call inside the run lock. */
export async function ensureCycle(run: IbRunRow, repos: IbLoadRepos, target: ISODate): Promise<{ parts: IbParts; cycle: IbCycleRow; morning: IbMorning }> {
  let parts = await loadIbParts(run, repos)
  for (let round = 0; ; round++) {
    const cycle = parts.cycles.at(-1)
    if (!cycle) throw new Error(`ib run ${run.id} has no cycle`)
    const morning = ibReplay({ ...sliceOf(parts, cycle), target })
    if (morning.kind !== 'cycle-ended' || round >= MAX_ROUNDS) return { parts, cycle, morning }
    const next = nextCycle(run, cycle, endCash(parts, cycle, morning.date), morning.date, lastFillId(parts.fills))
    if (next === null) return { parts, cycle, morning }
    await repos.ibCycleRepo.open(next)
    parts = await loadIbParts(run, repos)
  }
}
