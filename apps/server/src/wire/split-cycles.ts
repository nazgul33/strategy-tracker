import type { ISODate } from '@st/calendar'
import { normTicker } from '../db/repos-bars'
import type { IbCycleRepo, IbRunRepo } from '../domain/ib/repo-types'

/**
 * Whether an IB run whose latest cycle is `cycle` assumes a split of `day`: a cycle that began after the day assumes nothing of it; one that
 * began on the day or before, or none (or one that could not be read), does.
 */
export function cycleAssumes(cycle: { startDate: ISODate } | null, day: ISODate): boolean {
  return cycle === null || cycle.startDate <= day
}

/** The latest cycle's startDate of every active or paused IB run on the ticker (normTicker), from ibRunRepo.list and ibCycleRepo.latest. */
export function cycleStartsOf(repos: { ibRunRepo: Pick<IbRunRepo, 'list'>; ibCycleRepo: Pick<IbCycleRepo, 'latest'> }): (ticker: string) => Promise<ISODate[]> {
  return async (ticker) => {
    const want = normTicker(ticker)
    const runs = (await repos.ibRunRepo.list()).filter((r) => (r.status === 'active' || r.status === 'paused') && normTicker(r.ticker) === want)
    const starts: ISODate[] = []
    for (const run of runs) {
      const cycle = await repos.ibCycleRepo.latest(run.id)
      if (cycle !== null) starts.push(cycle.startDate)
    }
    return starts
  }
}
