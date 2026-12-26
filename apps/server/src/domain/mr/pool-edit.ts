import { DomainError, type ISODate, type RunState } from '@st/core'
import type { NewLedgerEntry, RepoSurface, RunRepo } from '../repo-types'
import { assertOpen } from './require-run'
import { withRunLock } from '../run-lock'

export type PoolBucketRepo = RepoSurface['bucketRepo'] & {
  /** One transaction: the run's pool, its state, the `mr_pool_edits` row and the ledger `adjust` row are all written or none is. */
  saveStateWithPool(runId: number, state: RunState, poolCents: number, ledgerEntry: NewLedgerEntry): Promise<void>
}

export interface PoolEditDeps {
  repos: {
    runRepo: Pick<RunRepo, 'get' | 'updatePool'>
    bucketRepo: PoolBucketRepo
    poolEditRepo: { insert(input: { runId: number; poolCents: number }): Promise<void> }
  }
  today: ISODate
}

/** The pool the edit started from is not the run's pool now (another tab or edit changed it); `poolCents` is the pool now. HTTP 409 `pool-changed`. */
export class PoolChangedError extends DomainError {
  constructor(readonly poolCents: number) {
    super('pool-changed')
    this.name = 'PoolChangedError'
  }
}

// A closed run refuses it (`run-closed`), checked first under the lock; then a pool other than `fromPoolCents`
// (the pool the owner's dialog started from) refuses it (`pool-changed`, nothing written).
// Sets a run's pool and moves its stored cash by the same difference, so the books stay
// "pool minus fill history" (plus whatever difference a seed left). The run is read, the
// cash moved and the state saved under the run lock. The pool, the cash, the pool-edit row and the
// ledger row are stored together or not at all (one transaction); a retry sees a zero difference or the new pool.
export function setMrRunPool(runId: number, poolCents: number, fromPoolCents: number, deps: PoolEditDeps): Promise<{ deltaCents: number } | null> {
  return withRunLock(runId, async () => {
    const { runRepo, bucketRepo, poolEditRepo } = deps.repos
    const run = await runRepo.get(runId)
    if (!run) return null
    assertOpen(run)
    if (run.poolCents !== fromPoolCents) throw new PoolChangedError(run.poolCents)
    const state = await bucketRepo.loadState(runId)
    const deltaCents = poolCents - run.poolCents
    if (deltaCents === 0) {
      await runRepo.updatePool(runId, poolCents)
      await poolEditRepo.insert({ runId, poolCents })
      return { deltaCents }
    }
    await bucketRepo.saveStateWithPool(runId, { ...state, cashCents: state.cashCents + deltaCents }, poolCents, {
      runId, kind: 'adjust', amountCents: deltaCents,
      ref: JSON.stringify({ bookedOn: deps.today, reason: 'pool-edit', poolCents }),
    })
    return { deltaCents }
  })
}
