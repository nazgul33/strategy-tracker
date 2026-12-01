import type { ISODate } from '@st/core'
import type { IbAssumedOutcome } from '@st/strategies/infinite-buying'
import { loadDaysExpected } from './pending-days'
import { currentMarks } from './pending-dups'
import { labelRows, looseMarks, type IbLabelled, type IbPendingLabel } from './pending-labels'
import { isIbEdited } from './pending-review'
import type { IbFillRow, IbPendingRow, IbRepos, IbRunRow } from './repo-types'
import type { IbReadDeps } from './runs'

export interface IbPendingDeps extends IbReadDeps {
  repos: IbReadDeps['repos'] & Pick<IbRepos, 'ibPendingRepo' | 'ibVisionReviewRepo'> & {
    captureImageRepo: { deleteFor(captureId: number): Promise<void>; existingIds(ids: number[]): Promise<Set<number>>; isKept(captureId: number): Promise<boolean> }
  }
}

export interface IbPendingView extends Omit<IbPendingRow, 'runId' | 'status' | 'detectedSide' | 'detectedShares' | 'detectedPrice' | 'detectedFee' | 'detectedFilledOn' | 'detectedAt'> {
  /** The stored mark, or failing that the one computed now: against the fills booked since the row arrived (`currentMarks`), or from a booked fill of its day and side that no one sent order explains (`looseMarks`). The price of the fill it may duplicate. Never stored. */
  dupPrice: bigint | null
  dateAfterToday: boolean
  hasImage: boolean
  label: IbPendingLabel
  /** The owner changed side, shares, price, date or fee from what the intake wrote (`isIbEdited`). The values read are not part of the view. */
  edited: boolean
  /**
   * The order the row matches (as-expected, differs) or that a booked fill answers (already-booked): what was sent, and what the close implied for it.
   * On a day not checked yet it is the order the row is for, and `outcome` and `fillPrice` are null.
   */
  order: { side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; outcome: IbAssumedOutcome | null; fillPrice: bigint | null } | null
}

/**
 * The labels of the waiting rows together, by row id, as the list and the intake count them: against the day's orders and the fills booked for
 * those days. `loose` is the marks the booked fills the app cannot tie to one order give (`looseMarks`). The orders are read once for both.
 */
async function labelWaiting(
  run: IbRunRow, rows: IbPendingRow[], fills: readonly IbFillRow[], deps: IbPendingDeps,
): Promise<{ labelled: Map<number, IbLabelled>; loose: Map<number, bigint> }> {
  const days = await loadDaysExpected(run, rows.map((r) => r.filledOn), deps.repos)
  return { labelled: labelRows(rows, days, fills), loose: looseMarks(rows, days, fills) }
}

/**
 * The waiting rows by day then id, labelled together so the labels are the ones the intake counted: those of the given days, or of every day
 * when `dates` is omitted. Labels, the possible-duplicate matching and the loose rule are all per day, so a day read alone is the day as the
 * full list shows it. The view's `dupPrice` is the stored mark or, failing that, the one the intake's rule gives now against the fills booked
 * since the row arrived (`currentMarks`), or the one a loose booked fill gives (`looseMarks`); it is computed on every list and never stored.
 */
export async function listIbPendingDays(run: IbRunRow, deps: IbPendingDeps, dates?: readonly ISODate[]): Promise<IbPendingView[]> {
  const wanted = dates === undefined ? null : new Set(dates)
  const rows = (await deps.repos.ibPendingRepo.listForRun(run.id, 'pending')).filter((r) => wanted === null || wanted.has(r.filledOn))
  const days = new Set(rows.map((r) => r.filledOn))
  const booked = (await deps.repos.ibFillRepo.listForRun(run.id)).filter((f) => days.has(f.filledOn))
  const [withImage, labels] = await Promise.all([
    deps.repos.captureImageRepo.existingIds([...new Set(rows.map((r) => r.captureId))]),
    labelWaiting(run, rows, booked, deps),
  ])
  const { labelled, loose } = labels
  const marks = currentMarks(run.ticker, rows, booked, deps.now.today)
  return rows.map((r) => {
    const { label, row } = labelled.get(r.id)!
    return {
      id: r.id, captureId: r.captureId, side: r.side, shares: r.shares, price: r.price, fee: r.fee, filledOn: r.filledOn, dateRead: r.dateRead,
      dateAfterToday: r.filledOn > deps.now.today, dupPrice: r.dupPrice ?? marks.get(r.id) ?? loose.get(r.id) ?? null, orderPrice: r.orderPrice, hasImage: withImage.has(r.captureId), createdAt: r.createdAt,
      label, edited: isIbEdited(r),
      order: row === null ? null : {
        side: row.order.side, type: row.order.type, kind: row.order.kind, price: row.order.price, shares: row.order.shares, outcome: row.outcome, fillPrice: row.fillPrice,
      },
    }
  })
}

export const listIbPending = (run: IbRunRow, deps: IbPendingDeps): Promise<IbPendingView[]> => listIbPendingDays(run, deps)
