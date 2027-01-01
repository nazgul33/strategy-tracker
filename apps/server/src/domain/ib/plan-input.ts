import type { ISODate } from '@st/core'
import { assumption } from './assumed'
import { ensureCycle } from './cycles'
import { expectedSplitFor } from './expected-split'
import type { IbLoadRepos } from './load'
import type { IbRunRow } from './repo-types'

/**
 * The read a morning plan starts from: `ensureCycle` for `day` (it freezes the next cycle when the last one has ended), the cycle's assumption,
 * the split the calendar expects on `day` and whether `day` has a cancel mark. Inside the run lock. It is not `readForPlan`: that one works out the order day from the clock,
 * reads the day's stored reference and the pending splits, and the morning passes take the day as given and read the reference themselves.
 */
export async function readDay(repos: IbLoadRepos, run: IbRunRow, day: ISODate) {
  const read = await ensureCycle(run, repos, day)
  const days = assumption(read.parts, read.cycle)
  const expectedSplit = await expectedSplitFor(read.parts, repos, day)
  const cancelled = (await repos.ibDayCancelRepo.get(run.id, day)) !== null
  return { ...read, days, expectedSplit, cancelled }
}
