import { parseUsd } from '@st/core'
import { centsFromUsd, formatUsd } from '@st/core/money'
import type { ExtractResult, RawFill } from '@st/ingest'
import type { BookingDeps, CaptureOutcome, PendingFillRow } from './booking'
import { claimCapture } from './capture-claim'
import { recordCorrections } from './capture-corrections'
import { matchCapturedFillsDetailed, type CaptureConflict, type FillOutcome } from './capture-dedup'
import { storeCaptureImage } from './capture-image'
import { readOfFill, withoutRow, type IntakeCall } from './capture-reads'
import { sha256 } from './hash'
import { evidenceOf } from './order-type'
import { rowsNeedingBucket, type FlagRow } from './pending-flags'
import { withRunLock } from './run-lock'
import type { IntakeReads } from './vision-records-types'

/** `call`: the vision call that read the screenshot; with it every fill is also recorded as a read, in the rows' transaction. */
/** `imageHash`: the hash of the screenshot as it arrived, when the caller stores a masked copy of it (left out: the hash of `image`). */
export interface IngestDeps extends BookingDeps { call?: IntakeCall; imageHash?: string }

// A fresh fill is a `row` read (in the order of the rows); a drop is a `duplicate` and a conflict a `conflict` (with its correction when one was recorded), both citing their entry.
function readsOf(captureId: number, fills: readonly RawFill[], outcomes: readonly FillOutcome[], conflicts: readonly CaptureConflict[], call: IntakeCall): IntakeReads {
  const reads: IntakeReads = { ofRows: [], others: [] }
  let conflict = 0
  fills.forEach((f, i) => {
    const o = outcomes[i]!
    if (o.kind === 'fresh') reads.ofRows.push(readOfFill(f, call, captureId, 'row'))
    else if (o.kind === 'duplicate') reads.others.push(withoutRow(readOfFill(f, call, captureId, 'duplicate', { cites: o.cite })))
    else {
      const c = conflicts[conflict++]
      reads.others.push(withoutRow(readOfFill(f, call, captureId, 'conflict', { cites: o.cite, correctionId: c?.matchedKind === 'booked' ? c.correction?.id ?? null : null })))
    }
  })
  return reads
}

export async function ingestCapture(runId: number, image: { base64: string; mime: string }, extract: ExtractResult, deps: IngestDeps): Promise<CaptureOutcome> {
  const hash = deps.imageHash ?? await sha256(new TextEncoder().encode(image.base64))
  const repos = deps.repos
  const call = deps.call

  // The capture claim, dedup reads and the pending inserts are one decide→write
  // span: a concurrent capture of the same image or trades must see the first
  // one's rows, not re-book them. Runs under the per-run lock, so this must
  // never nest with another withRunLock on this runId.
  return withRunLock(runId, async () => {
    const claim = await claimCapture(repos, runId, hash, extract.ok ? 'parsed' : 'unparseable', call?.id)
    if (claim === null) { call?.markResent?.(); return 'duplicate' }
    const captureId = claim.id
    if (!extract.ok) return 'rejected'

    const match = await matchCapturedFillsDetailed(repos, runId, extract.fills, deps.today)
    const { fresh, conflicts: matched } = match
    if (fresh.length === 0 && matched.length === 0) {
      // Everything was known already: no row, but the reads are recorded.
      if (call) await repos.pendingRepo.insertMany([], readsOf(captureId, extract.fills, match.outcomes, [], call))
      return 'duplicate'
    }
    const conflicts = await recordCorrections(repos, runId, captureId, matched)

    const rows = fresh.map((f) => {
      const feeCentsVal = f.fee != null ? centsFromUsd(parseUsd(f.fee)) : null
      return {
        runId, captureId, bucketIdx: null, side: f.side, ticker: f.ticker, shares: f.shares,
        price: parseUsd(f.price), fee: feeCentsVal, filledOn: f.date ?? deps.today, status: 'pending' as const,
        // Frozen vision snapshot: the extractor's own values, so a missing date stays null
        // rather than taking the filledOn substitute.
        detectedSide: f.side, detectedShares: f.shares, detectedPrice: parseUsd(f.price),
        detectedFilledOn: f.date ?? null, detectedFee: feeCentsVal, detectedAt: deps.today,
        detectedOrderType: f.orderType ?? null, detectedOrderPrice: f.orderPrice != null ? parseUsd(f.orderPrice) : null,
        detectedOrderedShares: f.orderedShares ?? null, detectedOrderTime: f.orderTime ?? null,
      }
    })
    const ids = await repos.pendingRepo.insertMany(rows, call && readsOf(captureId, extract.fills, match.outcomes, conflicts, call))

    const pendingRows: PendingFillRow[] = []
    const flagRows: FlagRow[] = []
    rows.forEach((r, n) => {
      const id = ids[n]!
      pendingRows.push({
        id, runId, captureId, side: r.side, ticker: r.ticker, shares: r.shares,
        price: formatUsd(r.price),
        fee: r.fee === null ? null : formatUsd(BigInt(r.fee) * 100n),
        filledOn: r.filledOn, detectedFilledOn: r.detectedFilledOn, status: 'pending',
        needsBucket: false, dateAfterToday: r.filledOn > deps.today, mergeHint: false,
      })
      flagRows.push({ id, side: r.side, shares: r.shares, price: r.price, filledOn: r.filledOn, evidence: evidenceOf({ detectedOrderType: r.detectedOrderType, detectedOrderPrice: r.detectedOrderPrice, detectedOrderedShares: r.detectedOrderedShares, detectedOrderTime: r.detectedOrderTime }) })
    })
    if (pendingRows.length > 0) await storeCaptureImage(repos, captureId, image)
    const needingBucket = await rowsNeedingBucket(repos, runId, flagRows, deps.today)
    for (const row of pendingRows) row.needsBucket = needingBucket.has(row.id)
    // Two or more buys in one capture may belong to one bucket: point the operator at the web view.
    const buyCount = pendingRows.filter(r => r.side === 'buy').length
    for (const row of pendingRows) row.mergeHint = row.side === 'buy' && buyCount >= 2
    if (fresh.length === 0) return { conflicts }
    const earlier = claim.bookedEarlier ? { bookedEarlier: true as const } : {}
    if (conflicts.length > 0) return { pending: pendingRows, conflicts, ...earlier }
    return { pending: pendingRows, ...earlier }
  })
}
