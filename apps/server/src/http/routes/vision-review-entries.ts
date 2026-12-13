import type { CaptureImageListing } from '../../db/repos-vision'
import { isEditedRead } from '../../domain/vision-records'
import type { CaptureReadRow, VisionDecisionRow } from '../../domain/vision-records-types'

// The repo lists newest first, so the cap drops the oldest entries; far above
// what one operator keeps by hand.
export const KEPT_LIMIT = 1000

function snapshot(side: string | null, shares: number | null, price: bigint | null, filledOn: string | null, fee: number | null) {
  return { side, shares, price, filledOn, fee }
}

/** One decided read of a kept screenshot: what was read, what was booked (null for a reject) and whether the owner changed it. */
function fillDto(read: CaptureReadRow, decision: VisionDecisionRow) {
  const final = decision.outcome === 'rejected' ? null : decision.final
  return {
    id: read.id,
    outcome: decision.outcome,
    edited: final !== null && isEditedRead(read, final, decision.feeOverridden),
    feeOverridden: decision.feeOverridden,
    detected: snapshot(read.side, read.shares, read.price, read.filledOn, read.fee),
    final: final === null ? null : snapshot(final.side, final.shares, final.price, final.filledOn, final.fee),
  }
}

/**
 * One entry per kept capture, in the order given, with its decided reads oldest decision first (a read decided twice shows its latest decision only);
 * a capture none of whose reads is decided is left out.
 */
export function visionReviewEntries(kept: CaptureImageListing[], reads: CaptureReadRow[], decisions: Map<number, VisionDecisionRow>) {
  return kept
    .map((k) => {
      const decided = reads
        .filter((r) => r.captureId === k.captureId && decisions.has(r.id))
        .map((r) => ({ read: r, decision: decisions.get(r.id)! }))
        .sort((a, b) => a.decision.id - b.decision.id)
      // Without a decision there is no run or ticker to show.
      if (!decided.length) return null
      const first = decided[0]!
      return {
        captureId: k.captureId, runId: first.decision.runId, ticker: first.read.ticker, createdAt: k.createdAt, mime: k.mime, byteLen: k.byteLen,
        model: k.model, promptVersion: k.promptVersion, masked: k.masked, sampleMarked: k.sampleMarked,
        fills: decided.map((d) => fillDto(d.read, d.decision)),
      }
    })
    .filter((e) => e !== null)
}
