import type { CaptureImageListing } from '../../db/repos-vision'

// The repo lists newest first, so the cap drops the oldest entries; far above
// what one operator keeps by hand.
export const KEPT_LIMIT = 1000

/** What both strategies' frozen records carry that a Vision review page shows. */
export interface FrozenFill {
  id: number; runId: number; captureId: number; ticker: string; outcome: 'confirmed' | 'rejected'
  detectedSide: string | null; detectedShares: number | null; detectedPrice: bigint | null; detectedFilledOn: string | null; detectedFee: number | null
  finalSide: string | null; finalShares: number | null; finalPrice: bigint | null; finalFilledOn: string | null; finalFee: number | null
  edited: boolean; feeOverridden: boolean; createdAt: string
}

function snapshot(side: string | null, shares: number | null, price: bigint | null, filledOn: string | null, fee: number | null) {
  return { side, shares, price, filledOn, fee }
}

function fillDto(r: FrozenFill) {
  return {
    id: r.id,
    outcome: r.outcome,
    edited: r.edited,
    feeOverridden: r.feeOverridden,
    detected: snapshot(r.detectedSide, r.detectedShares, r.detectedPrice, r.detectedFilledOn, r.detectedFee),
    final: r.outcome === 'rejected' ? null : snapshot(r.finalSide, r.finalShares, r.finalPrice, r.finalFilledOn, r.finalFee),
  }
}

const byCreatedThen = <T extends { createdAt: string }>(tie: (a: T, b: T) => number) => (a: T, b: T) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : tie(a, b)

/** One entry per kept capture, in the order given, with its frozen fills oldest first; a capture with no record is left out. */
export function visionReviewEntries(kept: CaptureImageListing[], reviews: FrozenFill[]) {
  return kept
    .map((k) => {
      const fills = reviews.filter((v) => v.captureId === k.captureId).sort(byCreatedThen((a, b) => a.id - b.id))
      // A kept image normally has a frozen row. The keep is written before the confirm or reject
      // flips its row, so a crash before the freeze can leave one without; the boot repair
      // (`refreezeKept`) rebuilds it, and until then there is no run or ticker to show.
      if (!fills.length) return null
      return { captureId: k.captureId, runId: fills[0]!.runId, ticker: fills[0]!.ticker, createdAt: k.createdAt, mime: k.mime, byteLen: k.byteLen, fills: fills.map(fillDto) }
    })
    .filter((e) => e !== null)
}
