import { DomainError } from '@st/core'
import { withRunLock } from '../run-lock'
import { bookIbFillsLocked } from './booking'
import { confirmBody, dropImageIfDone } from './pending'
import { reviewOf } from './pending-review'
import { listIbPendingPlaced, type IbPendingDeps, type IbPendingView } from './pending-list'
import type { IbRunRow, NewIbFill } from './repo-types'

export interface IbConfirmAllResult {
  confirmed: number
  refused: { id: number; error: string }[]
  skippedDuplicates: number
  skippedUndated: number
  skippedLabel: number
}

/** Within a day: the fills that answer a limit order first (the take-profit is counted before the close fills), then buys, then sells. */
const rankOf = (r: IbPendingView): number => (r.order?.type === 'limit' ? 0 : r.side === 'buy' ? 1 : 2)

/**
 * One day of "Confirm all", in one hold of the run lock: the day's waiting rows are read again with their labels and marks, those that need no
 * second look (as expected, not marked as a possible duplicate, dated from the screenshot) are checked together as one write and stored together
 * with their status flips and their frozen records, or not at all; it never keeps a screenshot. The captures of the booked rows are returned for the caller to look at after the lock is released.
 */
function confirmDay(run: IbRunRow, day: string, result: IbConfirmAllResult, deps: IbPendingDeps): Promise<number[]> {
  return withRunLock(run.id, async () => {
    const placed = await listIbPendingPlaced(run, deps, [day])
    const rows = placed.map((p) => p.view)
    const judgedOf = new Map(placed.map((p) => [p.view.id, p.judged]))
    const marked = rows.filter((r) => r.dupPrice !== null)
    const unmarked = rows.filter((r) => r.dupPrice === null)
    const dated = unmarked.filter((r) => r.dateRead)
    const attempt = dated.filter((r) => r.label === 'as-expected').sort((a, b) => rankOf(a) - rankOf(b) || a.id - b.id)
    result.skippedDuplicates += marked.length
    result.skippedUndated += unmarked.length - dated.length
    result.skippedLabel += dated.length - attempt.length
    if (attempt.length === 0) return []
    const stored = new Map((await deps.repos.ibPendingRepo.listForRun(run.id, 'pending')).map((r) => [r.id, r]))
    const refuse = (error: string) => { for (const r of attempt) result.refused.push({ id: r.id, error }) }
    const store = async (fills: NewIbFill[]) => {
      const items = attempt.map((r, n) => ({ id: r.id, fill: fills[n]!, row: stored.get(r.id) }))
      if (items.some((i) => i.row === undefined)) return null
      return deps.repos.ibPendingRepo.confirmMany(run.id, items.map((i) => ({ id: i.id, fill: i.fill, review: reviewOf(i.row!, run.ticker, 'confirmed', i.fill) })))
    }
    try {
      const ids = await bookIbFillsLocked(run, attempt.map((r) => ({ body: confirmBody(r, r.order?.kind), orderPrice: r.orderPrice, judged: judgedOf.get(r.id) })), { source: 'capture', store }, deps)
      if (ids === null) { refuse('ib-not-pending'); return [] }
      result.confirmed += attempt.length
      return attempt.map((r) => r.captureId)
    } catch (e) {
      if (!(e instanceof DomainError)) throw e
      refuse(e.kind)
      return []
    }
  })
}

/**
 * Books the waiting rows that need no second look: labelled as expected, not marked as a possible duplicate, dated from the screenshot.
 * It works one day at a time, oldest first, the days being those of the waiting rows when the press arrives (one read, for the dates only).
 * A day is booked whole or not at all (`confirmDay`): when its check refuses, every row of it that was to go in is listed as refused with that
 * code, nothing of the day is written and the press goes on with the next day. Within a day the fills are stored in the order of `rankOf`.
 */
export async function confirmAllIbPending(run: IbRunRow, deps: IbPendingDeps): Promise<IbConfirmAllResult> {
  const days = [...new Set((await deps.repos.ibPendingRepo.listForRun(run.id, 'pending')).map((r) => r.filledOn))].sort()
  const result: IbConfirmAllResult = { confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0 }
  for (const day of days) {
    const captures = await confirmDay(run, day, result, deps)
    for (const id of new Set(captures)) await dropImageIfDone(id, deps)
  }
  return result
}
