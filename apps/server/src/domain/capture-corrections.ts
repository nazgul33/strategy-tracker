import { parseUsd } from '@st/core'
import { centsFromUsd, feeCents } from '@st/core/money'
import type { CaptureConflict } from './capture-dedup'
import { isCorrectionStale, type CorrectionRepo, type CorrectionRow, type SnapshotFill } from './correction-types'

// Only the booked-fill fields the snapshot needs, declared here so this module
// stays independent of booking.ts (which imports the recorder, never the other
// way round). FillRow satisfies it structurally.
interface RecorderFill extends SnapshotFill {
  id: number
}

export interface CorrectionRecorderRepos {
  runRepo: { get(id: number): Promise<{ costPpm: number } | null> }
  fillRepo: { listForRun(runId: number): Promise<RecorderFill[]> }
  correctionRepo: CorrectionRepo
}

// First non-stale open row wins over a non-stale dismissed one; none → undefined. Only a row proposing the
// same shares counts (null = keep the booked shares), so a dismissed 4→10 never hides a 4→12.
function pickBlocking(rows: CorrectionRow[], fill: SnapshotFill, proposedShares: number | null): CorrectionRow | undefined {
  const live = rows.filter((r) => !isCorrectionStale(r, fill) && (r.proposedShares ?? null) === proposedShares)
  return live.find((r) => r.status === 'open') ?? live.find((r) => r.status === 'dismissed')
}

/**
 * Turns each booked-fill conflict into a correction proposal and stamps the
 * conflict with it. A grown order (the conflict's grewFrom) proposes the extracted shares, anything else keeps
 * the booked ones. A correction for the same fill + extracted price + proposed shares that is
 * still open is reused; a dismissed one is reported but never re-created
 * (dismiss sticks) — both only while the fill still matches their snapshot.
 * A stale row (the fill was hand-edited since) is ignored, so a new open
 * correction snapshots the booked fill as it is now.
 * A booked-fill conflict whose fill is no longer there is stamped 'fill-gone'
 * (nothing is inserted). A conflict flagged `several` (one order booked in several fills) is stamped
 * 'several' and gets no proposal. Pending-row conflicts pass through untouched.
 * A grown order's proposed fee is the fee read, else the fee of the read shares at the run's cost, so the list
 * shows the fee Apply books.
 * Must run inside the run lock, right after matchCapturedFills, so the cited
 * fills cannot move.
 */
export async function recordCorrections(
  repos: CorrectionRecorderRepos,
  runId: number,
  captureId: number,
  conflicts: CaptureConflict[],
): Promise<CaptureConflict[]> {
  if (!conflicts.some((c) => c.matchedKind === 'booked')) return conflicts
  const fills = new Map((await repos.fillRepo.listForRun(runId)).map((f) => [f.id, f]))
  const out: CaptureConflict[] = []
  for (const c of conflicts) {
    if (c.matchedKind === 'pending') {
      out.push(c)
      continue
    }
    if (c.several) {
      out.push({ ...c, correction: { id: null, status: 'several' } })
      continue
    }
    const fill = fills.get(c.bookedId)
    if (!fill) {
      out.push({ ...c, correction: { id: null, status: 'fill-gone' } })
      continue
    }
    const proposedPrice = parseUsd(c.extractedPrice)
    const proposedShares = c.grewFrom !== undefined ? c.shares : null
    const blocking = pickBlocking(await repos.correctionRepo.listBlocking(fill.id, proposedPrice), fill, proposedShares)
    if (blocking) {
      out.push({ ...c, correction: { id: blocking.id, status: blocking.status === 'dismissed' ? 'dismissed' : 'open' } })
      continue
    }
    let proposedFee = c.extractedFee ? centsFromUsd(parseUsd(c.extractedFee)) : null
    if (proposedFee === null && proposedShares !== null) {
      const run = await repos.runRepo.get(runId)
      if (run) proposedFee = feeCents(proposedPrice, proposedShares, run.costPpm)
    }
    const id = await repos.correctionRepo.insert({
      runId, fillId: fill.id, captureId, side: fill.side, ticker: fill.ticker,
      bookedShares: fill.shares, bookedFilledOn: fill.filledOn, bookedPrice: fill.price, bookedFee: fill.fee,
      proposedPrice, proposedFee, proposedShares,
    })
    out.push({ ...c, correction: { id, status: 'open' } })
  }
  return out
}
