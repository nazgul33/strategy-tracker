import { DomainError, type ISODate } from '@st/core'
import type { IbDayPlace } from '@st/strategies/infinite-buying'
import { withRunLock } from '../run-lock'
import { bookIbFillsLocked } from './booking'
import { placeOfFill } from './fill-place'
import { confirmBody, dropImageIfDone } from './pending'
import { reviewOf } from './pending-review'
import { listIbPendingPlaced, type IbPendingDeps, type IbPendingView } from './pending-list'
import type { IbClosing, IbRunRow, NewIbFill } from './repo-types'
import { IbCycleEndBlockedError, IbCycleEndsError, type IbCycleEndBlockedDay, type IbCycleEndBookDay, type IbWriteAccept } from './write-errors'

export interface IbConfirmAllResult {
  confirmed: number
  refused: { id: number; error: string; by?: number }[]
  skippedDuplicates: number
  skippedUndated: number
  skippedLabel: number
  skippedSettledByHand: number
  skippedClosedCycle: number
  cycleEnds: { date: ISODate; endsOn: ISODate; seq: number; book: IbCycleEndBookDay[] } | null
  cycleEndBlocked: { date: ISODate; days: IbCycleEndBlockedDay[] } | null
}

/**
 * Within a day, by the place the row's fill is stored with: the fills before the close first (the take-profit is counted before the close
 * fills), then the close fills, buys before sells, then the fills after the close. Ids follow this order, so they match the day's.
 */
export const rankOf = (side: IbPendingView['side'], place: IbDayPlace): number =>
  place === 'before-close' ? 0 : place === 'after-close' ? 3 : side === 'buy' ? 1 : 2

/** What one day of "Confirm all" did: the captures of the rows it booked, whether it booked the end of a cycle, and whether the press stops here. */
interface DayOutcome { captures: number[]; ended: boolean; stop: boolean }

/**
 * One day of "Confirm all", in one hold of the run lock: the day's waiting rows are read again with their labels and marks, those that need no
 * second look (as expected, not marked as a possible duplicate, dated from the screenshot) are checked together as one write and stored together
 * with their status flips and their frozen records, or not at all; it never keeps a screenshot. The captures of the booked rows are returned for the caller to look at after the lock is released.
 * A day whose booking ends the cycle is booked with the closing when `accepting`, else the press stops here (`result.cycleEnds`, the day's rows
 * stay waiting and its skipped rows are not counted); a day whose end cannot be booked is refused like any refused day.
 */
function confirmDay(run: IbRunRow, day: string, result: IbConfirmAllResult, deps: IbPendingDeps, accepting: boolean): Promise<DayOutcome> {
  return withRunLock(run.id, async () => {
    const none: DayOutcome = { captures: [], ended: false, stop: false }
    const placed = await listIbPendingPlaced(run, deps, [day])
    const rows = placed.map((p) => p.view)
    const judgedOf = new Map(placed.map((p) => [p.view.id, p.judged]))
    // The place `bookIbFillsLocked` stores each row with: a confirmed row is never read with the box.
    const placeOf = (r: IbPendingView): IbDayPlace =>
      placeOfFill({ orderKind: r.order?.kind ?? null, takeProfitType: run.takeProfitType, afterClose: false, judged: judgedOf.get(r.id) })
    const closed = rows.filter((r) => r.cycleClosed)
    const open = rows.filter((r) => !r.cycleClosed)
    const byHand = open.filter((r) => r.settledByHand)
    const rest = open.filter((r) => !r.settledByHand)
    const marked = rest.filter((r) => r.dupPrice !== null)
    const unmarked = rest.filter((r) => r.dupPrice === null)
    const dated = unmarked.filter((r) => r.dateRead)
    // A saved kind that is not the matched order's is the owner's own statement: the row is not "as expected" any more.
    const attempt = dated.filter((r) => r.label === 'as-expected' && (r.orderKind === null || r.orderKind === r.order?.kind))
      .sort((a, b) => rankOf(a.side, placeOf(a)) - rankOf(b.side, placeOf(b)) || a.id - b.id)
    const skipped = () => {
      result.skippedClosedCycle += closed.length
      result.skippedSettledByHand += byHand.length
      result.skippedDuplicates += marked.length
      result.skippedUndated += unmarked.length - dated.length
      result.skippedLabel += dated.length - attempt.length
    }
    if (attempt.length === 0) { skipped(); return none }
    const stored = new Map((await deps.repos.ibPendingRepo.listForRun(run.id, 'pending')).map((r) => [r.id, r]))
    const refuse = (error: string) => { for (const r of attempt) result.refused.push({ id: r.id, error }) }
    let ended = false
    const store = async (fills: NewIbFill[], closing: IbClosing | undefined) => {
      ended = closing !== undefined
      const items = attempt.map((r, n) => ({ id: r.id, fill: fills[n]!, row: stored.get(r.id) }))
      if (items.some((i) => i.row === undefined)) return null
      return deps.repos.ibPendingRepo.confirmMany(run.id, items.map((i) => ({ id: i.id, fill: i.fill, review: reviewOf(i.row!, run.ticker, 'confirmed', i.fill) })), closing)
    }
    try {
      const ids = await bookIbFillsLocked(run, attempt.map((r) => ({ body: confirmBody(r, r.bookKind ?? undefined), orderPrice: r.orderPrice, judged: judgedOf.get(r.id) })), { source: 'capture', acceptCycleEnd: accepting, store }, deps)
      skipped()
      if (ids === null) { refuse('ib-not-pending'); return none }
      result.confirmed += attempt.length
      return { captures: attempt.map((r) => r.captureId), ended, stop: false }
    } catch (e) {
      if (e instanceof IbCycleEndsError) {
        result.cycleEnds = { date: day, endsOn: e.endsOn, seq: e.seq, book: e.book }
        return { ...none, stop: true }
      }
      if (!(e instanceof DomainError)) throw e
      skipped()
      if (e instanceof IbCycleEndBlockedError) result.cycleEndBlocked ??= { date: day, days: e.days }
      refuse(e.kind)
      return none
    }
  })
}

/**
 * Books the waiting rows that need no second look: labelled as expected, not marked as a possible duplicate, dated from the screenshot.
 * It works one day at a time, oldest first, the days being those of the waiting rows when the press arrives (one read, for the dates only).
 * A day is booked whole or not at all (`confirmDay`): when its check refuses, every row of it that was to go in is listed as refused with that
 * code, nothing of the day is written and the press goes on with the next day. A day that would end the cycle is the exception: without the
 * owner's acceptance the press stops there (`cycleEnds`). Within a day the fills are stored in the order of `rankOf`: by place, then buys before sells, then by id.
 */
export async function confirmAllIbPending(run: IbRunRow, deps: IbPendingDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<IbConfirmAllResult> {
  const days = [...new Set((await deps.repos.ibPendingRepo.listForRun(run.id, 'pending')).map((r) => r.filledOn))].sort()
  const result: IbConfirmAllResult = {
    confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0,
    skippedSettledByHand: 0, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null,
  }
  // The flag accepts one end only: a later day that would end the next cycle stops the press again.
  let accepting = accept?.acceptCycleEnd === true
  for (const day of days) {
    const { captures, ended, stop } = await confirmDay(run, day, result, deps, accepting)
    for (const id of new Set(captures)) await dropImageIfDone(id, deps)
    if (ended) accepting = false
    if (stop) break
  }
  return result
}
