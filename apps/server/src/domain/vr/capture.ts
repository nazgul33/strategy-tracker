import type { ISODate } from '@st/core'
import { centsFromUsd, formatUsd, parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { sha256 } from '../hash'
import { claimCapture } from '../capture-claim'
import type { IntakeCall } from '../capture-reads'
import { storeCaptureImage } from '../capture-image'
import type { RepoSurface } from '../repo-types'
import { withRunLock } from '../run-lock'
import { matchVrCapture, vrEntryOf } from './capture-identity'
import { requireOpenVrRunNow } from './closed'
import { knownOrderPrice, type VrExisting } from './capture-match'
import { markColumns } from './pending-dups'
import type { NewVrPending, NewVrShown, VrRepos, VrRunRow } from './repo-types'

/** A fill the heuristic passes dropped, with the kind of entry it matched (USD strings). */
export interface VrDroppedFill { side: 'buy' | 'sell'; shares: number; price: string; date: ISODate; orderPrice: string | null; kind: 'booked' | 'waiting' | 'rejected' }

/** `dropped` counts every fill not added again (by identity, heuristic or repeated in the screenshot); `droppedFills` names the heuristic ones, and is absent when there are none. */
export type VrCaptureOutcome = 'duplicate' | { waiting: number; dropped: number; possibleDuplicates: number; droppedFills?: VrDroppedFill[] }

export interface VrCaptureRepos extends Pick<VrRepos, 'vrRunRepo' | 'vrFillRepo' | 'vrPendingRepo' | 'vrCaptureShownRepo'>, Pick<RepoSurface, 'captureRepo' | 'captureImageRepo'> {}

/** `call`: the vision call that read the screenshot; its capture row records it (VR writes no reads yet). */
export interface VrCaptureDeps { repos: VrCaptureRepos; today: ISODate; call?: IntakeCall; imageHash?: string }

const feeOf = (fee: string | null | undefined): number | null => (fee == null ? null : centsFromUsd(parseUsd(fee)))

/**
 * What this screenshot showed: a record per entry a fill was dropped against or updates, never one without an entry id.
 * A screenshot read again (it produced no row the first time) writes the records it already has only once.
 */
async function newShown(
  runId: number, captureId: number, used: { entry: VrExisting; updates: boolean }[], repos: VrCaptureRepos,
): Promise<NewVrShown[]> {
  const had = new Set((await repos.vrCaptureShownRepo.listForRun(runId)).filter((r) => r.captureId === captureId).map((r) => JSON.stringify([r.fillId, r.pendingId, r.updates])))
  const out: NewVrShown[] = []
  for (const { entry: e, updates } of used) {
    if (e.id === undefined) continue
    const fillId = e.kind === 'booked' ? e.id : null, pendingId = e.kind === 'booked' ? null : e.id
    const key = JSON.stringify([fillId, pendingId, updates])
    if (had.has(key)) continue
    had.add(key)
    out.push({ captureId, runId, filledOn: e.filledOn, side: e.side, fillId, pendingId, updates })
  }
  return out
}

/** Turns the fills read from a screenshot into waiting rows on a VR run. A run closed since the caller read it is `run-closed` (DomainError), nothing written. */
export async function ingestVrCapture(
  run: VrRunRow, image: { base64: string; mime: string }, fills: readonly RawFill[], deps: VrCaptureDeps,
): Promise<VrCaptureOutcome> {
  const { repos, today } = deps
  // Routing already hands over this run's ticker only; a stray fill must not become a row under the wrong ticker.
  const own = fills.filter((f) => f.ticker === run.ticker)
  const hash = deps.imageHash ?? await sha256(new TextEncoder().encode(image.base64))

  return withRunLock(run.id, async () => {
    // The vision read takes a while: a close that took the lock meanwhile still refuses the screenshot.
    await requireOpenVrRunNow(repos.vrRunRepo, run.id)
    const claim = await claimCapture({
      captureRepo: repos.captureRepo,
      pendingRepo: {
        // A screenshot that already produced rows for this run is never taken in again, whatever became of them.
        hasLiveForCapture: (id) => repos.vrPendingRepo.hasAnyForCapture(id),
        hasConfirmedForCapture: async () => false,
      },
      correctionRepo: { hasOpenForCapture: async () => false },
    }, run.id, hash, 'parsed', deps.call?.id)
    if (claim === null) { deps.call?.markResent?.(); return 'duplicate' }

    // Confirmed rows are not entries: their fills are among the booked ones already.
    const [booked, waiting, rejected] = await Promise.all([
      repos.vrFillRepo.listForRun(run.id),
      repos.vrPendingRepo.listForRun(run.id, 'pending'),
      repos.vrPendingRepo.listForRun(run.id, 'rejected'),
    ])
    const existing = [...booked.map(vrEntryOf('booked')), ...waiting.map(vrEntryOf('waiting')), ...rejected.map(vrEntryOf('rejected'))]
    const { rows: matched, drops, copies } = matchVrCapture(existing, own, today)
    const rows = matched.map(({ fill: f, mark }): NewVrPending => ({
      runId: run.id, captureId: claim.id, side: f.side, shares: f.shares, price: parseUsd(f.price), fee: feeOf(f.fee),
      filledOn: f.date ?? today, dateRead: f.date != null, ...markColumns(mark), orderPrice: knownOrderPrice(f.orderPrice),
      orderType: f.orderType ?? null, orderedShares: f.orderedShares ?? null, orderTime: f.orderTime ?? null,
    }))
    const shown = await newShown(run.id, claim.id, [...drops.map((d) => ({ entry: d.entry, updates: false })),
      ...matched.flatMap((m) => (m.updates ? [{ entry: m.updates, updates: true }] : []))], repos)
    if (rows.length > 0 || shown.length > 0) await repos.vrPendingRepo.insertCapture(rows, shown)
    if (rows.length > 0) await storeCaptureImage(repos, claim.id, image)
    const droppedFills = drops.filter((d) => d.by === 'match').map(({ fill: f, entry: e }): VrDroppedFill => {
      const op = knownOrderPrice(f.orderPrice)
      return { side: f.side, shares: f.shares, price: formatUsd(parseUsd(f.price)), date: f.date ?? today, orderPrice: op === null ? null : formatUsd(op), kind: e.kind }
    })
    return {
      waiting: rows.length, dropped: drops.length + copies.length, possibleDuplicates: rows.filter((r) => r.dupPrice !== null).length,
      ...(droppedFills.length > 0 ? { droppedFills } : {}),
    }
  })
}
