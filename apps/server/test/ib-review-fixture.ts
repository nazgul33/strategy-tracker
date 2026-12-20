import type { IbClosing, IbPendingRepo, NewIbFill } from '../src/domain/ib/repo-types'
import type { DecisionRecord, NewVisionDecision } from '../src/domain/vision-records-types'

/**
 * The read id a made-up decision cites for a row: far above any real read's, so that a decision of the real database suite (which shares its tables
 * with the others) never lands on a read another test wrote.
 */
export const readIdOf = (id: number): number => 900_000_000 + id

/** A decision for the row `id`'s read, in run `runId`, whose values nobody reads: the repositories store it and check only whose it is. */
export const decisionFor = (runId: number, id: number, captureId: number | null = 7, outcome: 'confirmed' | 'rejected' = 'confirmed'): NewVisionDecision => ({
  readId: readIdOf(id), captureId, runId, outcome, final: null, feeOverridden: false,
})

/** The `extra` of `writeOne` and of `ibPendingRepo.reject`: a decision for the row's read (its id taken for the row's) and, by default, no keep. */
export const decide = (runId: number, id: number, captureId = 7, keep = false, outcome: 'confirmed' | 'rejected' = 'confirmed') =>
  ({ record: { decision: decisionFor(runId, id, captureId, outcome), keepCaptureId: keep ? captureId : null } })

/** The same for a reject. */
export const decideReject = (runId: number, id: number, captureId = 7, keep = false) => decide(runId, id, captureId, keep, 'rejected')

/** One waiting row booked through `writeDay`: its id, or null when the row is no longer waiting. `writeDay` is called before any `await`, so two calls started together race as two writes do. */
export async function writeOne(
  repo: Pick<IbPendingRepo, 'writeDay'>, runId: number, id: number, fill: NewIbFill, extra: { record: DecisionRecord; closing?: IbClosing },
): Promise<number | null> {
  const ids = await repo.writeDay(runId, { deleteIds: [], confirm: [{ id, fill, record: extra.record }], clear: [] }, extra.closing)
  return ids === null ? null : ids[0]!
}
