import type { ISODate } from '@st/core'
import { centsFromUsd, parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { sha256 } from '../booking'
import { claimCapture } from '../capture-claim'
import { storeCaptureImage } from '../capture-image'
import type { RepoSurface } from '../repo-types'
import { withRunLock } from '../run-lock'
import { knownOrderPrice } from '../vr/capture-match'
import { matchIbFills, type IbExisting } from './capture-match'
import { labelRows, type IbPendingLabel } from './pending-labels'
import { loadDaysExpected, type IbDayRepos } from './pending-days'
import type { IbRepos, IbRunRow, NewIbPending } from './repo-types'

export type IbCaptureOutcome = 'duplicate' | { waiting: number; dropped: number; possibleDuplicates: number; labels: Record<IbPendingLabel, number> }

export interface IbCaptureRepos extends Pick<IbRepos, 'ibFillRepo' | 'ibPendingRepo'>, IbDayRepos, Pick<RepoSurface, 'captureRepo' | 'captureImageRepo'> {}

/** `today` is the day the screenshot arrived; it dates a fill that has no date. */
export interface IbCaptureDeps { repos: IbCaptureRepos; today: ISODate }

const feeOf = (fee: string | null | undefined): number | null => (fee == null ? null : centsFromUsd(parseUsd(fee)))

const NO_LABELS = (): Record<IbPendingLabel, number> => ({ 'as-expected': 0, differs: 0, 'not-expected': 0, 'no-orders': 0, 'not-checked': 0 })

/** Takes the fills of one screenshot that are for this run's ticker in as waiting rows. Books nothing. */
export async function ingestIbCapture(
  run: IbRunRow, image: { base64: string; mime: string }, fills: readonly RawFill[], deps: IbCaptureDeps,
): Promise<IbCaptureOutcome> {
  const { repos, today } = deps
  // Routing already hands over this run's ticker only; a stray fill must not become a row under the wrong ticker.
  const own = fills.filter((f) => f.ticker === run.ticker)
  const hash = await sha256(new TextEncoder().encode(image.base64))

  return withRunLock(run.id, async () => {
    const claim = await claimCapture({
      captureRepo: repos.captureRepo,
      pendingRepo: {
        // A screenshot that already produced rows for this run is never taken in again, whatever became of them.
        hasLiveForCapture: (id) => repos.ibPendingRepo.hasAnyForCapture(id),
        hasConfirmedForCapture: async () => false,
      },
      correctionRepo: { hasOpenForCapture: async () => false },
    }, run.id, hash, 'parsed')
    if (claim === null) return 'duplicate'

    // Confirmed rows are not entries: their fills are among the booked ones already.
    const [booked, waiting, rejected] = await Promise.all([
      repos.ibFillRepo.listForRun(run.id),
      repos.ibPendingRepo.listForRun(run.id, 'pending'),
      repos.ibPendingRepo.listForRun(run.id, 'rejected'),
    ])
    const entry = (kind: IbExisting['kind']) => (r: Omit<IbExisting, 'kind'>): IbExisting =>
      ({ kind, side: r.side, shares: r.shares, price: r.price, filledOn: r.filledOn, orderPrice: r.orderPrice })
    const existing = [...booked.map(entry('booked')), ...waiting.map(entry('waiting')), ...rejected.map(entry('rejected'))]
    const { rows: matched, dropped } = matchIbFills(existing, own, today)
    const rows = matched.map(({ fill: f, dupPrice }): NewIbPending => ({
      runId: run.id, captureId: claim.id, side: f.side, shares: f.shares, price: parseUsd(f.price), fee: feeOf(f.fee),
      filledOn: f.date ?? today, dateRead: f.date != null, dupPrice, orderPrice: knownOrderPrice(f.orderPrice),
    }))

    const labels = NO_LABELS()
    if (rows.length > 0) {
      // Labelled before anything is written, so a failed read leaves no row. The rows are inserted in this order, so their ids ascend as the positions do.
      const days = await loadDaysExpected(run, rows.map((r) => r.filledOn), repos)
      const labelled = labelRows(rows.map((r, n) => ({ id: n, side: r.side, shares: r.shares, orderPrice: r.orderPrice, filledOn: r.filledOn })), days)
      for (const { label } of labelled.values()) labels[label] += 1
      await repos.ibPendingRepo.insertMany(rows)
      await storeCaptureImage(repos, claim.id, image)
    }
    return { waiting: rows.length, dropped, possibleDuplicates: rows.filter((r) => r.dupPrice !== null).length, labels }
  })
}
