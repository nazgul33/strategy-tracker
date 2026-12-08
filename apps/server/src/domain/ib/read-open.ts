import type { ISODate } from '@st/core'
import { withRunLock } from '../run-lock'
import { ensureCycle } from './cycles'
import { loadIbParts, type IbLoadRepos, type IbParts } from './load'
import type { IbRunRow } from './repo-types'

/**
 * The parts of a read the owner sees, with the next cycle opened first as a write would open it (`ensureCycle`: a deterministic freeze of the
 * stored entries, so whichever reader comes first writes the row a write would have written). It takes the run lock itself and reads the run
 * again under it, so a settings change made after the caller read the run is the one the frozen row stands on: call it with no lock held.
 * A failed open is logged and the read answers the unopened parts; the next read tries again.
 */
export async function openedParts(run: IbRunRow, repos: IbLoadRepos, target: ISODate): Promise<IbParts> {
  try {
    return await withRunLock(run.id, async () => {
      const current = (await repos.ibRunRepo.get(run.id)) ?? run
      return (await ensureCycle(current, repos, target)).parts
    })
  } catch (e) {
    console.error('ib read could not open the next cycle:', { runId: run.id }, String(e))
    return loadIbParts(run, repos, target)
  }
}
