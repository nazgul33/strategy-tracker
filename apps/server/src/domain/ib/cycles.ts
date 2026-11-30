import type { ISODate } from '@st/core'
import { ibBooks, ibReplay, type IbBooks, type IbMorning } from '@st/strategies/infinite-buying'
import { bookedSliceOf, lastFillId, loadIbParts, type IbLoadRepos, type IbParts } from './load'
import type { IbCycleRow, IbRunRow, NewIbCycle } from './repo-types'
import { sliceOf } from './slice'
import { splitStates } from './splits'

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

/**
 * The ended cycle's books from the booked fills and the corrections dated before the end morning: a correction dated on it belongs to the next
 * cycle, and no assumed fill funds a cycle.
 */
function endBooks(parts: IbParts, cycle: IbCycleRow, morning: ISODate): IbBooks {
  const slice = bookedSliceOf(parts, cycle)
  return ibBooks(slice.cycle, slice.fills, slice.corrections.filter((c) => c.effectiveOn < morning), morning)
}

/** Whether the cycle still held shares before `morning`: an end found on that morning then rests on the split dated on it. */
const heldBefore = (parts: IbParts, cycle: IbCycleRow, morning: ISODate): boolean => endBooks(parts, cycle, morning).shares > 0

/**
 * Whether the end found on `morning` rests on a split that is only assumed: one dated before that morning, or one dated on it that takes the
 * last shares (a reverse split rounding them down to none). Any other split dated on or after the end morning belongs to the next cycle,
 * which assumes it in its turn.
 */
export function endsOnAssumption(parts: IbParts, cycle: IbCycleRow, morning: ISODate): boolean {
  const unanswered = splitStates(parts, parts.corrections).filter((s) => s.answer === null)
  if (unanswered.some((s) => s.effectiveOn < morning)) return true
  return unanswered.some((s) => s.effectiveOn === morning) && heldBefore(parts, cycle, morning)
}

/**
 * The cycle before the latest, when its end rests on the split of `day`: the latest cycle starts that day and the earlier one still held
 * shares before it. Null otherwise. The answer to that split is what the latest cycle stands on.
 */
export function cycleEndedBySplit(parts: IbParts, day: ISODate): IbCycleRow | null {
  const latest = parts.cycles.at(-1)
  const earlier = parts.cycles.at(-2)
  if (latest === undefined || earlier === undefined || latest.startDate !== day) return null
  return heldBefore(parts, earlier, day) ? earlier : null
}

/**
 * Replays the latest cycle to `target`, opening the next cycle for as long as the replay finds the last one ended. Call inside the run lock.
 * `waiting`: the latest cycle looks ended, but on a split that is only assumed. No cycle is opened on an assumption, so it stays the latest.
 * The parts are loaded with `target` as their order day (`assumeBefore`).
 */
export async function ensureCycle(
  run: IbRunRow, repos: IbLoadRepos, target: ISODate,
): Promise<{ parts: IbParts; cycle: IbCycleRow; morning: IbMorning; waiting: boolean }> {
  let parts = await loadIbParts(run, repos, target)
  for (let round = 0; ; round++) {
    const cycle = parts.cycles.at(-1)
    if (!cycle) throw new Error(`ib run ${run.id} has no cycle`)
    const morning = ibReplay({ ...sliceOf(parts, cycle), target })
    if (morning.kind !== 'cycle-ended' || round >= MAX_ROUNDS) return { parts, cycle, morning, waiting: false }
    if (endsOnAssumption(parts, cycle, morning.date)) return { parts, cycle, morning, waiting: true }
    const next = nextCycle(run, cycle, endBooks(parts, cycle, morning.date).cashCents, morning.date, lastFillId(parts.fills))
    if (next === null) return { parts, cycle, morning, waiting: false }
    await repos.ibCycleRepo.open(next)
    parts = await loadIbParts(run, repos, target)
  }
}
