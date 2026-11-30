import { DomainError } from '@st/core'
import type { IbAssumedOutcome } from '@st/strategies/infinite-buying'
import { withRunLock } from '../run-lock'
import { IbNotFoundError, parseIbFill } from './booking'
import { loadDaysExpected } from './pending-days'
import { labelRows, type IbPendingLabel } from './pending-labels'
import type { IbPendingRow, IbRepos, IbRunRow } from './repo-types'
import type { IbReadDeps } from './runs'

export interface IbPendingDeps extends IbReadDeps {
  repos: IbReadDeps['repos'] & Pick<IbRepos, 'ibPendingRepo'> & {
    captureImageRepo: { deleteFor(captureId: number): Promise<void>; existingIds(ids: number[]): Promise<Set<number>> }
  }
}

export interface IbPendingView extends Omit<IbPendingRow, 'runId' | 'status'> {
  dateAfterToday: boolean
  hasImage: boolean
  label: IbPendingLabel
  /** The order the row matches (as-expected, differs): what was sent, and what the close implied for it. */
  order: { side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; outcome: IbAssumedOutcome; fillPrice: bigint | null } | null
}

/** A waiting row may be dated after today (it then cannot be confirmed), so an edit reads its date for the format only. */
const ANY_DAY = '9999-12-31'

export async function loadIbPending(run: IbRunRow, id: number, deps: IbPendingDeps): Promise<IbPendingRow> {
  const row = await deps.repos.ibPendingRepo.get(run.id, id)
  if (!row) throw new IbNotFoundError()
  if (row.status !== 'pending') throw new DomainError('ib-not-pending')
  return row
}

/** Deletes the screenshot of a capture once none of its rows waits. The decision is committed already, so any failure here is only logged: the screenshot sweep removes an orphan at the next start. */
export async function dropImageIfDone(captureId: number, deps: IbPendingDeps): Promise<void> {
  try {
    if (await deps.repos.ibPendingRepo.hasPendingForCapture(captureId)) return
    await deps.repos.captureImageRepo.deleteFor(captureId)
  } catch (e) {
    console.error('capture image delete failed:', captureId, String(e))
  }
}

/** The waiting rows by day then id, labelled together so the labels are the ones the intake counted. */
export async function listIbPending(run: IbRunRow, deps: IbPendingDeps): Promise<IbPendingView[]> {
  const rows = await deps.repos.ibPendingRepo.listForRun(run.id, 'pending')
  const [withImage, days] = await Promise.all([
    deps.repos.captureImageRepo.existingIds([...new Set(rows.map((r) => r.captureId))]),
    loadDaysExpected(run, rows.map((r) => r.filledOn), deps.repos),
  ])
  const labelled = labelRows(rows, days)
  return rows.map((r) => {
    const { label, row } = labelled.get(r.id)!
    return {
      id: r.id, captureId: r.captureId, side: r.side, shares: r.shares, price: r.price, fee: r.fee, filledOn: r.filledOn, dateRead: r.dateRead,
      dateAfterToday: r.filledOn > deps.now.today, dupPrice: r.dupPrice, orderPrice: r.orderPrice, hasImage: withImage.has(r.captureId), createdAt: r.createdAt,
      label,
      order: row === null ? null : {
        side: row.order.side, type: row.order.type, kind: row.order.kind, price: row.order.price, shares: row.order.shares, outcome: row.outcome, fillPrice: row.fillPrice,
      },
    }
  })
}

export function editIbPending(run: IbRunRow, id: number, body: unknown, deps: IbPendingDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    await loadIbPending(run, id, deps)
    const b: any = body !== null && typeof body === 'object' ? body : {}
    const noFee = b.fee === undefined || b.fee === null || b.fee === ''
    // A waiting row has no order kind: the body's is not read.
    const p = parseIbFill({ ...b, fee: noFee ? undefined : b.fee, orderKind: undefined }, ANY_DAY)
    const patch = { side: p.side, shares: p.shares, price: p.price, fee: noFee ? null : p.fee, filledOn: p.filledOn }
    if (!(await deps.repos.ibPendingRepo.update(run.id, id, patch))) throw new DomainError('ib-not-pending')
  })
}

export function rejectIbPending(run: IbRunRow, id: number, deps: IbPendingDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    const row = await loadIbPending(run, id, deps)
    if (!(await deps.repos.ibPendingRepo.reject(run.id, id))) throw new DomainError('ib-not-pending')
    await dropImageIfDone(row.captureId, deps)
  })
}
