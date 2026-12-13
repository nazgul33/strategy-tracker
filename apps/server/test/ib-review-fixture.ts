import type { NewIbFill } from '../src/domain/ib/repo-types'
import type { NewVisionDecision } from '../src/domain/vision-records-types'

/**
 * The read id a made-up decision cites for a row: far above any real read's, so that a decision of the real database suite (which shares its tables
 * with the others) never lands on a read another test wrote.
 */
export const readIdOf = (id: number): number => 900_000_000 + id

/** A decision for the row `id`'s read, in run `runId`, whose values nobody reads: the repositories store it and check only whose it is. */
export const decisionFor = (runId: number, id: number, captureId: number | null = 7, outcome: 'confirmed' | 'rejected' = 'confirmed'): NewVisionDecision => ({
  readId: readIdOf(id), captureId, runId, outcome, final: null, feeOverridden: false,
})

/** The `extra` of `ibPendingRepo.confirm` and `reject`: a decision for the row's read (its id taken for the row's) and, by default, no keep. */
export const decide = (runId: number, id: number, captureId = 7, keep = false, outcome: 'confirmed' | 'rejected' = 'confirmed') =>
  ({ record: { decision: decisionFor(runId, id, captureId, outcome), keepCaptureId: keep ? captureId : null } })

/** The same for a reject. */
export const decideReject = (runId: number, id: number, captureId = 7, keep = false) => decide(runId, id, captureId, keep, 'rejected')

/** An item of `ibPendingRepo.confirmMany`. */
export const manyOf = (runId: number, id: number, fill: NewIbFill, captureId = 7) => ({ id, fill, decision: decisionFor(runId, id, captureId) })
