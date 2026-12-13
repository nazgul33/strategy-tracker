import { DomainError, type ISODate } from '@st/core'
import type { IbDayPlace } from '@st/strategies/infinite-buying'
import { withRunLock } from '../run-lock'
import { bookIbFillsLocked, checkIbFillsLocked, parseIbFill, type WriteRead } from './booking'
import { beginWrite } from './entry'
import { placeOfFill } from './fill-place'
import { confirmBody, dropIbImageIfDone } from './pending'
import { decisionOfRow } from './pending-review'
import { listIbPendingPlaced, type IbPendingDeps, type IbPendingView } from './pending-list'
import type { IbClosing, IbRunRow, NewIbFill } from './repo-types'
import { IbClosedAfterError, IbCycleEndBlockedError, IbCycleEndsError, type IbCycleEndBlockedDay, type IbCycleEndBookDay, type IbWriteAccept } from './write-errors'

/** A refused row: its code, the row that held it (`by`), and for `ib-run-closed-after` the day the run was closed (`closedOn`, the refusal's own). */
export interface IbRefusedRow { id: number; error: string; by?: number; closedOn?: ISODate }

export interface IbConfirmAllResult {
  confirmed: number
  refused: IbRefusedRow[]
  skippedDuplicates: number
  skippedUndated: number
  skippedLabel: number
  skippedSettledByHand: number
  skippedClosedCycle: number
  cycleEnds: { date: ISODate; endsOn: ISODate; seq: number; book: IbCycleEndBookDay[]; token: string; leaves: ISODate[] } | null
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
 * The press stopped on an error that is not a refusal, after it booked `result.confirmed` rows of earlier days: the caller sends the orders
 * those days changed, and then raises `cause`. The message is the cause's, so that a caller that only reads the message sees what it saw before.
 */
export class IbConfirmAllAborted extends Error {
  constructor(readonly result: IbConfirmAllResult, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause })
  }
}

type AttemptBody = { body: unknown; orderPrice: bigint | null; judged?: IbDayPlace | null }

/**
 * Names the fill a refused day failed on (decision 7), inside the day's lock hold, on the day's own `beginWrite` read; it writes nothing. A row that fails to be read as a fill on
 * its own is named with its own code; with none, the shortest prefix of the rows in storing order that the day's check refuses names its last
 * row with that code; when the check refuses none (the refusal is the day's as a whole) every row carries the day's code. Every row that is not
 * named is held by the first named one (`ib-confirm-day-held`, `by`). The answer is in storing order.
 */
async function namedRefusals(
  run: IbRunRow, read: WriteRead, attempt: IbPendingView[], dayCode: string, bodyOf: (r: IbPendingView) => AttemptBody, deps: IbPendingDeps,
): Promise<{ id: number; error: string; by?: number }[]> {
  const named = new Map<number, string>()
  for (const r of attempt) {
    try { parseIbFill(bodyOf(r).body, deps.now.today) } catch (e) { if (e instanceof DomainError) named.set(r.id, e.kind); else throw e }
  }
  if (named.size === 0) {
    for (let k = 1; k <= attempt.length; k++) {
      try { checkIbFillsLocked(run, read, attempt.slice(0, k).map(bodyOf), deps) } catch (e) {
        if (!(e instanceof DomainError)) throw e
        named.set(attempt[k - 1]!.id, e.kind)
        break
      }
    }
  }
  if (named.size === 0) return attempt.map((r) => ({ id: r.id, error: dayCode }))
  const by = attempt.find((r) => named.has(r.id))!.id
  return attempt.map((r) => (named.has(r.id) ? { id: r.id, error: named.get(r.id)! } : { id: r.id, error: 'ib-confirm-day-held', by }))
}

/**
 * One day of "Confirm all", in one hold of the run lock: the day's waiting rows are read again with their labels and marks, those that need no
 * second look (as expected, not marked as a possible duplicate, dated from the screenshot) are checked together as one write and stored together
 * with their status flips and their decisions, or not at all; it never keeps a screenshot. The captures of the booked rows are returned for the caller to look at after the lock is released.
 * A day whose booking ends the cycle is booked with the closing when `accepting` accepts that end (`true`, or its token), else the press stops here (`result.cycleEnds`, the day's rows
 * stay waiting and its skipped rows are not counted); a day whose end cannot be booked is refused like any refused day.
 */
function confirmDay(run: IbRunRow, day: string, result: IbConfirmAllResult, deps: IbPendingDeps, accepting: true | string | undefined): Promise<DayOutcome> {
  return withRunLock(run.id, async () => {
    const none: DayOutcome = { captures: [], ended: false, stop: false }
    // The run is read once, with the next cycle opened as the booking below would open it (`beginWrite`): the day is listed and checked on the same parts.
    const read = await beginWrite(run, deps)
    const placed = await listIbPendingPlaced(run, deps, [day], read.parts)
    const rows = placed.map((p) => p.view)
    const judgedOf = new Map(placed.map((p) => [p.view.id, p.judged]))
    // The place each row is stored with: a confirmed row is never read with the box, and the run is the one re-read under the lock. It is
    // handed to the booking as `judged`, which `placeOfFill` always takes, so the place the rank sort uses is the place that is stored.
    const placeOf = (r: IbPendingView): IbDayPlace =>
      placeOfFill({ orderKind: r.bookKind, takeProfitType: read.run.takeProfitType, afterClose: false, judged: judgedOf.get(r.id) })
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
    const bodyOf = (r: IbPendingView) => ({ body: confirmBody(r, r.bookKind ?? undefined), orderPrice: r.orderPrice, judged: placeOf(r) })
    let ended = false
    const store = async (fills: NewIbFill[], closing: IbClosing | undefined) => {
      ended = closing !== undefined
      const items = attempt.map((r, n) => ({ id: r.id, fill: fills[n]!, row: stored.get(r.id) }))
      if (items.some((i) => i.row === undefined)) return null
      const reads = await deps.repos.captureReadRepo.forPending('ib', items.map((i) => i.id))
      return deps.repos.ibPendingRepo.confirmMany(run.id, items.map((i) => ({ id: i.id, fill: i.fill, decision: decisionOfRow(reads.get(i.id), i.row!, 'confirmed', i.fill) })), closing)
    }
    try {
      const ids = await bookIbFillsLocked(run, attempt.map(bodyOf), { source: 'capture', acceptCycleEnd: accepting, store }, deps, read)
      skipped()
      if (ids === null) { refuse('ib-not-pending'); return none }
      result.confirmed += attempt.length
      return { captures: attempt.map((r) => r.captureId), ended, stop: false }
    } catch (e) {
      if (e instanceof IbCycleEndsError) {
        result.cycleEnds = { date: day, endsOn: e.endsOn, seq: e.seq, book: e.book, token: e.token, leaves: e.leaves }
        return { ...none, stop: true }
      }
      if (!(e instanceof DomainError)) throw e
      skipped()
      if (e instanceof IbCycleEndBlockedError) {
        result.cycleEndBlocked ??= { date: day, days: e.days }
        refuse(e.kind)
      } else {
        for (const r of await namedRefusals(run, read, attempt, e.kind, bodyOf, deps)) {
          result.refused.push(e instanceof IbClosedAfterError && r.error === e.kind ? { ...r, closedOn: e.closedOn } : r)
        }
      }
      return none
    }
  })
}

/**
 * Books the waiting rows that need no second look: labelled as expected, not marked as a possible duplicate, dated from the screenshot.
 * It works one day at a time, oldest first, the days being those of the waiting rows when the press arrives (one read, for the dates only).
 * A day is booked whole or not at all (`confirmDay`): when its check refuses, nothing of the day is written, the rows that were to go in are
 * listed as refused (the fill the check failed on with its code, the others as `ib-confirm-day-held` with `by`, see `namedRefusals`) and the
 * press goes on with the next day. An error that is not a refusal ends the press as `IbConfirmAllAborted`, which carries what was booked so far. A day that would end the cycle is the exception: without the
 * owner's acceptance the press stops there (`cycleEnds`, with the end's token and leaves). An end is accepted only on the day the owner's warning named (`acceptCycleEndOn`) and only by an equal token. Within a day the fills are stored in the order of `rankOf`: by place, then buys before sells, then by id.
 */
export async function confirmAllIbPending(run: IbRunRow, deps: IbPendingDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd' | 'acceptCycleEndOn'>): Promise<IbConfirmAllResult> {
  const days = [...new Set((await deps.repos.ibPendingRepo.listForRun(run.id, 'pending')).map((r) => r.filledOn))].sort()
  const result: IbConfirmAllResult = {
    confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0,
    skippedSettledByHand: 0, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null,
  }
  // The acceptance covers one end only: a later day that would end the next cycle stops the press again. A token counts on the day named only.
  let accepting = true
  const acceptedOn = (day: string): true | string | undefined => {
    if (!accepting) return undefined
    const named = accept?.acceptCycleEndOn
    return named === undefined ? (accept?.acceptCycleEnd === true ? true : undefined) : named === day ? accept?.acceptCycleEnd : undefined
  }
  try {
    for (const day of days) {
      const { captures, ended, stop } = await confirmDay(run, day, result, deps, acceptedOn(day))
      for (const id of new Set(captures)) await dropIbImageIfDone(id, deps)
      if (ended) accepting = false
      if (stop) break
    }
  } catch (e) {
    if (e instanceof DomainError) throw e
    throw new IbConfirmAllAborted(result, e)
  }
  return result
}
