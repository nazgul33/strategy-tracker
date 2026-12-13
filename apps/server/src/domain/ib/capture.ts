import type { ISODate } from '@st/core'
import { centsFromUsd, parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { sha256 } from '../hash'
import { claimCapture } from '../capture-claim'
import { readOfFill, withoutRow, type IntakeCall } from '../capture-reads'
import type { IntakeReads, ReadCites } from '../vision-records-types'
import { storeCaptureImage } from '../capture-image'
import type { RepoSurface } from '../repo-types'
import { withRunLock } from '../run-lock'
import { existingEntry, knownOrderPrice, matchIbFills, type IbExisting } from './capture-match'
import { shownMarks } from './pending-dups'
import { labelRows, type IbPendingLabel } from './pending-labels'
import { loadDaysExpected, type IbDayRepos } from './pending-days'
import type { IbRepos, IbRunRow, NewIbPending } from './repo-types'

export type IbCaptureOutcome = 'duplicate' | { waiting: number; dropped: number; possibleDuplicates: number; labels: Record<IbPendingLabel, number> }

export interface IbCaptureRepos extends Pick<IbRepos, 'ibFillRepo' | 'ibPendingRepo'>, IbDayRepos, Pick<RepoSurface, 'captureRepo' | 'captureImageRepo'> {}

/** `today` is the day the screenshot arrived; it dates a fill that has no date. `call` is the vision call that read it: with it, every fill is also recorded as a read, in the rows' transaction. */
/** `imageHash`: the hash of the screenshot as it arrived, when the caller stores a masked copy of it (left out: the hash of `image`). */
export interface IbCaptureDeps { repos: IbCaptureRepos; today: ISODate; call?: IntakeCall; imageHash?: string }

const feeOf = (fee: string | null | undefined): number | null => (fee == null ? null : centsFromUsd(parseUsd(fee)))

const citeOf = (e: IbExisting): ReadCites => ({ kind: e.kind, id: e.id ?? null, day: e.filledOn, shares: e.shares, price: e.price, orderPrice: e.orderPrice })

const NO_LABELS = (): Record<IbPendingLabel, number> => ({
  'as-expected': 0, differs: 0, 'already-booked': 0, 'not-expected': 0, 'no-orders': 0, 'not-checked': 0,
})

/** Takes the fills of one screenshot that are for this run's ticker in as waiting rows. Books nothing. */
export async function ingestIbCapture(
  run: IbRunRow, image: { base64: string; mime: string }, fills: readonly RawFill[], deps: IbCaptureDeps,
): Promise<IbCaptureOutcome> {
  const { repos, today } = deps
  // Routing already hands over this run's ticker only; a stray fill must not become a row under the wrong ticker.
  const own = fills.filter((f) => f.ticker === run.ticker)
  const hash = deps.imageHash ?? await sha256(new TextEncoder().encode(image.base64))

  return withRunLock(run.id, async () => {
    const claim = await claimCapture({
      captureRepo: repos.captureRepo,
      pendingRepo: {
        // A screenshot that already produced rows for this run is never taken in again, whatever became of them.
        hasLiveForCapture: (id) => repos.ibPendingRepo.hasAnyForCapture(id),
        hasConfirmedForCapture: async () => false,
      },
      correctionRepo: { hasOpenForCapture: async () => false },
    }, run.id, hash, 'parsed', deps.call?.id)
    if (claim === null) { deps.call?.markResent?.(); return 'duplicate' }

    // Confirmed rows are not entries: their fills are among the booked ones already.
    const [booked, waiting, rejected] = await Promise.all([
      repos.ibFillRepo.listForRun(run.id),
      repos.ibPendingRepo.listForRun(run.id, 'pending'),
      repos.ibPendingRepo.listForRun(run.id, 'rejected'),
    ])
    const existing = [...booked.map(existingEntry('booked')), ...waiting.map(existingEntry('waiting')), ...rejected.map(existingEntry('rejected'))]
    const { rows: matched, dropped, drops } = matchIbFills(existing, own, today)
    const rows = matched.map(({ fill: f, dupPrice }): NewIbPending => ({
      runId: run.id, captureId: claim.id, side: f.side, shares: f.shares, price: parseUsd(f.price), fee: feeOf(f.fee),
      filledOn: f.date ?? today, dateRead: f.date != null, dupPrice, orderPrice: knownOrderPrice(f.orderPrice),
    }))

    const labels = NO_LABELS()
    let possibleDuplicates = 0
    if (rows.length > 0) {
      // Labelled before anything is written, so a failed read leaves no row. The list labels all waiting rows of a day together, older ids first,
      // so the new rows are labelled with the rows that wait on the same days: they are inserted in this order, so their ids will ascend above every existing one.
      const dates = new Set(rows.map((r) => r.filledOn))
      const days = await loadDaysExpected(run, [...dates], repos)
      const firstNew = waiting.reduce((top, r) => Math.max(top, r.id), 0) + 1
      const newRows = rows.map((r, n) => ({ ...r, id: firstNew + n }))
      const bookedOfDays = booked.filter((f) => dates.has(f.filledOn))
      const waitingOfDays = waiting.filter((r) => dates.has(r.filledOn))
      const labelled = labelRows([...waitingOfDays, ...newRows], days, bookedOfDays)
      // The reply counts what the list will show: the marks of the list's own rule, over the rows that wait on those days and the new ones.
      const shown = shownMarks(run.ticker, [...waitingOfDays, ...newRows], days, bookedOfDays, today)
      for (let n = 0; n < rows.length; n++) {
        labels[labelled.get(firstNew + n)!.label] += 1
        if (shown.has(firstNew + n)) possibleDuplicates += 1
      }
    }
    const reads: IntakeReads | undefined = deps.call && {
      ofRows: matched.map(({ fill }) => readOfFill(fill, deps.call!, claim.id, 'row')),
      others: drops.map(({ fill, entry }) => withoutRow(readOfFill(fill, deps.call!, claim.id, 'duplicate', { cites: citeOf(entry) }))),
    }
    if (rows.length > 0 || (reads && reads.others.length > 0)) await repos.ibPendingRepo.insertMany(rows, reads)
    if (rows.length > 0) await storeCaptureImage(repos, claim.id, image)
    return { waiting: rows.length, dropped, possibleDuplicates, labels }
  })
}
