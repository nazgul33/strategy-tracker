import type { ISODate, RunState } from '@st/core'
import { ageState } from '@st/strategies'
import { emptyChoices, heldChoices, mergeableChoices } from './pending-buckets'
import { readPendingBuckets } from './pending-flags'
import { evidenceOf } from './order-type'
import type { MrPick } from './pending-view'
import type { RepoSurface } from './repo-types'
import type { CaptureReadRow } from './vision-records-types'

/** A waiting row with its read (undefined for a row with no read), as the bucket choices need it. */
export interface PickRow { id: number; side: 'buy' | 'sell'; shares: number; price: bigint; filledOn: ISODate; read: CaptureReadRow | undefined }

/** A run whose state cannot be read gets no bucket choices, like a run that is gone. */
export async function loadStateOrNull(repos: Pick<RepoSurface, 'bucketRepo'>, runId: number): Promise<RunState | null> {
  try {
    return await repos.bucketRepo.loadState(runId)
  } catch (e) {
    console.error('pending bucket state failed:', { runId }, String(e))
    return null
  }
}

/**
 * The bucket choices of a run's waiting rows, by row id: the held buckets (each with the fill day's target and stop and whether it is the bucket the
 * screenshot's order names), the mergeable ones (judged on the state aged to `today`, the page's reading), the empty ones and whether a sell needs a pick.
 * With no `state` every row has no choice and needs none.
 */
export async function pendingPicks(repos: Pick<RepoSurface, 'bucketRepo' | 'orderRepo'>, runId: number, rows: readonly PickRow[], today: ISODate, state: RunState | null): Promise<Map<number, MrPick>> {
  const flagRows = rows.map((p) => ({ id: p.id, side: p.side, shares: p.shares, price: p.price, filledOn: p.filledOn, evidence: evidenceOf(p.read) }))
  const { needing, orders } = state === null ? { needing: new Set<number>(), orders: null } : await readPendingBuckets(repos, runId, flagRows, today, state)
  const mergeable = state === null ? [] : mergeableChoices(ageState(state, today))
  const empty = state === null ? [] : emptyChoices(state)
  return new Map(rows.map((p, n) => [p.id, {
    needsBucket: needing.has(p.id),
    held: state === null ? [] : heldChoices(state, orders, { side: p.side, runId, filledOn: p.filledOn, shares: p.shares, price: p.price, evidence: flagRows[n]!.evidence }),
    mergeable,
    empty,
  }]))
}
