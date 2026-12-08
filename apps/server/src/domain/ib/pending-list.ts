import type { ISODate } from '@st/core'
import { ibReplay, type IbAssumedOutcome, type IbDayPlace } from '@st/strategies/infinite-buying'
import { nextCycleAt } from './cycles'
import { latestEnded } from './entry'
import { loadIbParts, type IbParts } from './load'
import { orderDay } from './order-day'
import { loadDaysExpected } from './pending-days'
import { shownMarks } from './pending-dups'
import { labelRows, type IbDayExpected, type IbLabelled, type IbPendingLabel } from './pending-labels'
import { isIbEdited } from './pending-review'
import type { IbCycleRow, IbFillRow, IbPendingRow, IbRepos, IbRunRow } from './repo-types'
import type { IbReadDeps } from './runs'
import { sliceOf } from './slice'

export interface IbPendingDeps extends IbReadDeps {
  repos: IbReadDeps['repos'] & Pick<IbRepos, 'ibPendingRepo' | 'ibVisionReviewRepo'> & {
    captureImageRepo: { deleteFor(captureId: number): Promise<void>; existingIds(ids: number[]): Promise<Set<number>>; keptIds(ids: number[]): Promise<Set<number>>; isKept(captureId: number): Promise<boolean> }
  }
}

export interface IbPendingView extends Omit<IbPendingRow, 'runId' | 'status' | 'detectedSide' | 'detectedShares' | 'detectedPrice' | 'detectedFee' | 'detectedFilledOn' | 'detectedAt'> {
  /** The stored mark, or failing that the one computed now: against the fills booked since the row arrived (`currentMarks`), or from a booked fill of its day and side that no one sent order explains (`looseMarks`). The price of the fill it may duplicate. Never stored. */
  dupPrice: bigint | null
  dateAfterToday: boolean
  hasImage: boolean
  /** The row is dated in a cycle that has ended (decision 14): before the latest cycle's start, or the latest cycle has ended. It cannot be booked. */
  cycleClosed: boolean
  /** The row's screenshot is kept for review (the flag is only ever raised): a decision on this row asks nothing about keeping. */
  imageKept: boolean
  /** The order kind the owner saved on the row (`orderKind` of the row itself), null for none. Labels and marks do not read it. */
  orderKind: string | null
  /** The kind a confirm books: the saved one, else the matched order's, else none. */
  bookKind: string | null
  /** The row's day was settled with "Edit and book" (a `manual` mark): "Confirm all" leaves its rows. */
  settledByHand: boolean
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
 * those days. The days are returned too: the orders are read once for the labels and the marks.
 */
async function labelWaiting(
  run: IbRunRow, rows: IbPendingRow[], fills: readonly IbFillRow[], deps: IbPendingDeps,
): Promise<{ labelled: Map<number, IbLabelled>; days: Map<ISODate, IbDayExpected> }> {
  const days = await loadDaysExpected(run, rows.map((r) => r.filledOn), deps.repos)
  return { labelled: labelRows(rows, days, fills), days }
}

/**
 * The morning M on which the replay of the latest cycle to the order day finds it ended, null when it does not (a `RangeError` reads as no end).
 * The parts' own order day (`assumeBefore`) is the replay's target.
 */
function endMorningOf(parts: IbParts, latest: IbCycleRow): ISODate | null {
  try {
    const morning = ibReplay({ ...sliceOf(parts, latest), target: parts.assumeBefore })
    return morning.kind === 'cycle-ended' ? morning.date : null
  } catch (e) {
    if (!(e instanceof RangeError)) throw e
    return null
  }
}

/**
 * Whether a waiting row dated so is in an ended cycle (decision 14): any row once the latest cycle has itself ended, otherwise a row dated on
 * or after the first cycle's start and before the latest cycle's start. A row dated before the run began is in no cycle: its confirm answers
 * `ib-before-start`. The parts are loaded for the order day, the one a write would be checked on, unless the caller hands in the parts it read.
 * An end the replay finds on M that a write would answer with a next cycle (`nextCycleAt`: not waiting, funded) closes only the rows dated before
 * M: a row dated on or after it belongs to the cycle that write would open. Any other ended latest cycle (a record-locked end, one with no funds
 * for the next) closes every row. Pure: no cycle is opened here.
 */
async function inEndedCycleOf(run: IbRunRow, deps: IbPendingDeps, given?: IbParts): Promise<(date: ISODate) => boolean> {
  const parts = given ?? await loadIbParts(run, deps.repos, orderDay(deps.now))
  const first = parts.cycles[0]
  const latest = parts.cycles.at(-1)
  if (first === undefined || latest === undefined) return () => true
  if (latestEnded(parts, await deps.repos.ibSettleRepo.latestForCycle(run.id, latest.id))) {
    const end = endMorningOf(parts, latest)
    if (end === null) return () => true
    const next = nextCycleAt(parts, latest, end)
    return !next.waiting && next.next !== null ? (date) => date < end : () => true
  }
  return (date) => date >= first.startDate && date < latest.startDate
}

/**
 * The waiting rows by day then id, labelled together so the labels are the ones the intake counted: those of the given days, or of every day
 * when `dates` is omitted. Labels, the possible-duplicate matching and the loose rule are all per day, so a day read alone is the day as the
 * full list shows it. The view's `dupPrice` is the stored mark or, failing that, the one the intake's rule gives now against the fills booked
 * since the row arrived (`currentMarks`), or the one a loose booked fill gives (`looseMarks`); it is computed on every list and never stored.
 */
export async function listIbPendingDays(run: IbRunRow, deps: IbPendingDeps, dates?: readonly ISODate[]): Promise<IbPendingView[]> {
  return (await listIbPendingPlaced(run, deps, dates)).map((r) => r.view)
}

/**
 * The same rows, each with `judged`: the place the assumption gives the order the row is labelled against, when that order was assumed filled,
 * otherwise null. What a confirm stores as the fill's place; the view itself does not show it. `parts`: the parts the caller read for the order day
 * (a write's `beginWrite`, which has opened the next cycle), so a confirm loads them once.
 */
export async function listIbPendingPlaced(
  run: IbRunRow, deps: IbPendingDeps, dates?: readonly ISODate[], parts?: IbParts,
): Promise<{ view: IbPendingView; judged: IbDayPlace | null }[]> {
  const wanted = dates === undefined ? null : new Set(dates)
  const rows = (await deps.repos.ibPendingRepo.listForRun(run.id, 'pending')).filter((r) => wanted === null || wanted.has(r.filledOn))
  const days = new Set(rows.map((r) => r.filledOn))
  const booked = (await deps.repos.ibFillRepo.listForRun(run.id)).filter((f) => days.has(f.filledOn))
  const captureIds = [...new Set(rows.map((r) => r.captureId))]
  const [withImage, keptImage, labels, inEndedCycle, marks] = await Promise.all([
    deps.repos.captureImageRepo.existingIds(captureIds),
    deps.repos.captureImageRepo.keptIds(captureIds),
    labelWaiting(run, rows, booked, deps),
    inEndedCycleOf(run, deps, parts),
    deps.repos.ibSettledDayRepo.listForRun(run.id),
  ])
  const byHand = new Set(marks.filter((m) => m.how === 'manual').map((m) => m.tradeDate))
  const { labelled, days: expected } = labels
  const dups = shownMarks(run.ticker, rows, expected, booked, deps.now.today)
  return rows.map((r) => {
    const { label, row } = labelled.get(r.id)!
    const view: IbPendingView = {
      id: r.id, captureId: r.captureId, side: r.side, shares: r.shares, price: r.price, fee: r.fee, filledOn: r.filledOn, dateRead: r.dateRead,
      dateAfterToday: r.filledOn > deps.now.today, dupPrice: dups.get(r.id) ?? null, orderPrice: r.orderPrice, hasImage: withImage.has(r.captureId), imageKept: keptImage.has(r.captureId), createdAt: r.createdAt,
      label, edited: isIbEdited(r), cycleClosed: inEndedCycle(r.filledOn),
      orderKind: r.orderKind, bookKind: r.orderKind ?? row?.order.kind ?? null, settledByHand: byHand.has(r.filledOn),
      order: row === null ? null : {
        side: row.order.side, type: row.order.type, kind: row.order.kind, price: row.order.price, shares: row.order.shares, outcome: row.outcome, fillPrice: row.fillPrice,
      },
    }
    return { view, judged: row?.outcome === 'filled' ? row.place ?? null : null }
  })
}

export const listIbPending = (run: IbRunRow, deps: IbPendingDeps): Promise<IbPendingView[]> => listIbPendingDays(run, deps)
