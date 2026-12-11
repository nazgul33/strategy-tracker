import { emptyState, type RunState } from '@st/core'
import { SPLIT_HOLD_FROM } from '../src/domain/run-split-types'
import type { DayDeps } from '../src/pipeline/day'
import { setup as setupDay } from './vr-day-fixture'

// Shared by the day-split-hold, vr-day-split-hold and split-hold-jobs tests: the morning of Monday 2026-12-07, a 1-for-10 split of SOXL
// listed by the calendar for that day, held from 2026-11-20, and the Friday close in the old terms ($5.00).
export const SPLIT_DAY = '2026-12-07'
export const OLD_CLOSE = { date: '2026-12-04', close: 50_000n }
export const mondayAt = (time: string) => new Date(`2026-12-07T${time}:00Z`) // winter: New York is UTC-5

const held = (shares: number): RunState => {
  const st = emptyState(10)
  st.buckets[1] = { index: 1, state: 'held', shares, buyPrice: 3402300n, buyFeeCents: 0, filledOn: '2026-11-03' }
  st.ages[1] = 3
  st.cashCents = 1000000
  return st
}

/** `mr`: the stored shares of each MR run on SOXL (0: none held, the state is empty); `vr`: a VR run on SOXL; `paused`: the MR runs by index that the owner paused. */
export async function setup(o: { mr?: number[]; vr?: boolean; paused?: number[]; calendar?: boolean; now?: Date; over?: Partial<DayDeps> } = {}) {
  const day = await setupDay({ fetchLastClose: async () => OLD_CLOSE, ...o.over }, { vr: o.vr ? 'SOXL' : null, close: OLD_CLOSE })
  const { f, deps } = day
  const mrIds: number[] = []
  for (const shares of o.mr ?? []) {
    mrIds.push(await f.repos.runRepo.create({
      strategyKey: 'mean-reversion', ticker: 'SOXL', name: `m${mrIds.length + 1}`, poolCents: 1000000, costPpm: 30, initialRunState: shares > 0 ? held(shares) : emptyState(10),
    }))
  }
  for (const i of o.paused ?? []) await f.repos.runRepo.updateStatus(mrIds[i]!, 'paused')
  f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
  if (o.calendar !== false) f.cal.seed([{ ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10 }])
  if (o.now) deps.now = () => o.now!
  const asked = () => day.sent.filter((s) => s.includes('is held until you answer'))
  return { ...day, mrIds, asked }
}
export type World = Awaited<ReturnType<typeof setup>>
