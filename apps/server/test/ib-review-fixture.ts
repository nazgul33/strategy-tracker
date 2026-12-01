import type { NewIbFill, NewIbVisionReview } from '../src/domain/ib/repo-types'

/** A frozen record for row `id` of run `runId` whose values nobody reads: the repositories store it and check only whose it is. */
export const reviewFor = (runId: number, id: number, captureId = 7, outcome: 'confirmed' | 'rejected' = 'confirmed'): NewIbVisionReview => ({
  runId, captureId, pendingFillId: id, ticker: 'TQQQ', outcome,
  detectedSide: null, detectedShares: null, detectedPrice: null, detectedFilledOn: null, detectedFee: null,
  finalSide: null, finalShares: null, finalPrice: null, finalFilledOn: null, finalFee: null, edited: false, feeOverridden: false,
})

/** The `extra` of `ibPendingRepo.confirm` and `reject`: a record for the row and, by default, no keep. */
export const decide = (runId: number, id: number, captureId = 7, keep = false, outcome: 'confirmed' | 'rejected' = 'confirmed') =>
  ({ review: reviewFor(runId, id, captureId, outcome), keep })

/** The same for a reject. */
export const decideReject = (runId: number, id: number, captureId = 7, keep = false) => decide(runId, id, captureId, keep, 'rejected')

/** An item of `ibPendingRepo.confirmMany`. */
export const manyOf = (runId: number, id: number, fill: NewIbFill, captureId = 7) => ({ id, fill, review: reviewFor(runId, id, captureId) })
