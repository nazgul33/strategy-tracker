import { DomainError, type ISODate } from '@st/core'
import { bookFault } from './assumed-fit'
import { guardCycleEnd, guardWrite, horizonOf, PRE_BOOK_ID_BASE } from './cycle-end'
import { checkWrite, cycleEndMorning, STORED_ID_LIMIT, WOULD_BE_FILL_ID } from './entry'
import { nextCycleAt } from './cycles'
import { bookedSliceOf, lastFillId, type IbParts } from './load'
import type { IbClosing, IbCycleRow, IbFillPatch, IbFillRow, IbRepos, IbRunRow, NewIbCycle, NewIbFill } from './repo-types'
import { IbCycleEndsError, IbRebookEndsNextError, type IbFillAfterEndError, type IbWriteAccept } from './write-errors'

/** What the write itself is, so that the store can apply it to the fills that stay in the cycle: a typed fill's add, edit or delete. */
export type RebookWrite =
  | { kind: 'add'; fill: NewIbFill }
  | { kind: 'edit'; id: number; patch: IbFillPatch }
  | { kind: 'delete'; id: number }

export interface RebookInput {
  run: IbRunRow
  /** The run and its parts as `beginWrite` read them under the lock. */
  read: { run: IbRunRow; parts: IbParts; target: ISODate }
  cycle: IbCycleRow
  /** The fills as the write would leave them, the typed fill of an add with `WOULD_BE_FILL_ID`. */
  fills: IbFillRow[]
  write: RebookWrite
  day: ISODate
  horizon: ISODate
  saleDay: ISODate | null
  accept: IbWriteAccept
  waitingDays: () => Promise<ISODate[]>
  /** The early-sale check of the write, on the books the cycle is left with. */
  checkEarly: (after: IbParts) => void
}

const newFillOf = (f: IbFillRow, source: NewIbFill['source']): NewIbFill => ({
  runId: f.runId, side: f.side, shares: f.shares, price: f.price, fee: f.fee, filledOn: f.filledOn, source, orderKind: f.orderKind, orderPrice: f.orderPrice, dayPart: f.dayPart,
  ...(f.brokerFillId != null ? { brokerFillId: f.brokerFillId } : {}),
})

/**
 * The checks of the write on the fills that stay in the cycle (`thenKept`): a delete runs `checkWrite` and `guardCycleEnd` as a plain delete
 * does; an add and an edit run `guardWrite` (its one-step end included), as they do without `rebookLater`.
 */
async function guardKept(input: RebookInput, thenKept: IbParts, accept: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<{ then: IbParts; closing: IbClosing | undefined }> {
  const { run, read, cycle } = input
  if (input.write.kind === 'delete') {
    checkWrite(read.parts, thenKept, cycle, input.day, read.target)
    return { then: thenKept, closing: guardCycleEnd(run, thenKept, cycle, input.horizon, null, accept) }
  }
  return guardWrite(run, read.parts, thenKept, cycle, input.day, read.target, input.horizon, input.saleDay, accept, input.waitingDays)
}

/**
 * Cycle `next` as the move leaves it, read as its own booked entries: the moved fills with ids above its `openFillId`. Refused when the books
 * fail (`ib-negative-shares`, `ib-negative-cash`, `ib-too-large`) and, whatever follows, when the moved fills end it themselves
 * (`IbRebookEndsNextError` with the second end morning): that end was never shown to the owner, and fills after it would be stranded.
 */
function checkNextCycle(thenKept: IbParts, ended: IbParts, next: NewIbCycle, later: readonly IbFillRow[], target: ISODate): void {
  const openFillId = lastFillId(ended.fills)
  const nextRow: IbCycleRow = { ...next, id: -1, openFillId, createdAt: '' }
  const moved: IbFillRow[] = later.map((f, n) => ({ ...f, id: openFillId + 1 + n }))
  const after: IbParts = { ...ended, cycles: [...thenKept.cycles, nextRow], fills: [...ended.fills, ...moved] }
  const slice = bookedSliceOf(after, nextRow)
  const fault = bookFault(slice.cycle, slice.fills, slice.corrections)
  if (fault !== null) throw new DomainError(`ib-${fault}`)
  const endsOn = cycleEndMorning(slice, slice.fills, slice.corrections, horizonOf(target, later.map((f) => f.filledOn)))
  if (endsOn !== null) throw new IbRebookEndsNextError(endsOn)
}

interface Planned { later: IbFillRow[]; stored: IbFillRow[]; thenKept: IbParts; closing: IbClosing; next: NewIbCycle }

/**
 * Everything `rebookLater` decides before it asks or writes, with every end accepted (the request's own acceptance is judged afterwards):
 * the fills that stay and those that move, the write checked on the stay, the closing it accepts, the next cycle's frozen row and the checks
 * of the next cycle with the moved fills (`checkNextCycle`). Throws `err` when nothing can be moved: no end to accept, an end that rests on an
 * assumption, no funds or no run left for a next cycle, or an added fill that itself falls past the end; any other refusal as it is.
 */
async function plan(input: RebookInput, err: IbFillAfterEndError): Promise<Planned> {
  const { run, read, cycle, fills } = input
  const kept = fills.filter((f) => f.filledOn < err.endsOn)
  const later = fills.filter((f) => f.filledOn >= err.endsOn).sort((a, b) => a.id - b.id)
  if (later.length === 0 || later.some((f) => f.id === WOULD_BE_FILL_ID)) throw err
  const thenKept: IbParts = { ...read.parts, fills: kept }
  const { closing } = await guardKept(input, thenKept, { acceptCycleEnd: true })
  if (closing === undefined) throw err
  const closingRows: IbFillRow[] = closing.fills.map((f, n) => ({ ...f, dayPart: f.dayPart ?? 'close', id: PRE_BOOK_ID_BASE + n, createdAt: '' }))
  const marks = closing.days.map((tradeDate) => ({ runId: run.id, tradeDate, how: 'assumed' as const, settleId: null, createdAt: '' }))
  const ended: IbParts = { ...thenKept, fills: [...kept, ...closingRows], settled: [...thenKept.settled, ...marks] }
  const next = nextCycleAt(ended, cycle, err.endsOn)
  if (next.waiting || next.next === null) throw err
  const nextRow = { ...next.next, openFillId: cycle.openFillId }
  checkNextCycle(thenKept, ended, nextRow, later, read.target)
  return { later, stored: later.filter((f) => f.id < STORED_ID_LIMIT), thenKept, closing, next: nextRow }
}

/**
 * Whether `rebookLaterFills` would move the later fills of this refusal (nothing is asked or written): a refusal of a typed fill's write
 * carries the answer as `movable`, so that the web asks only for what can be done.
 */
export async function canRebook(input: RebookInput, err: IbFillAfterEndError): Promise<boolean> {
  try {
    await plan(input, err)
    return true
  } catch (e) {
    if (e instanceof DomainError) return false
    throw e
  }
}

/**
 * `rebookLater` (decision 11): the write ends cycle `cycle` on a morning `err.endsOn` while fills are dated on or after it. In one
 * transaction (`ibFillRepo.rebook`), under the run lock the caller holds, the fills dated on or after that morning are deleted, the write is
 * stored with the accepted cycle end, the next cycle opens and those fills are booked again into it, keeping their dates, places, prices,
 * fees, sources and order kinds. Only fills move: corrections and cash rows stay (R3).
 * The write is checked as the cycle is left with it (the fills before the morning), and the next cycle with the moved fills is checked before
 * the owner is asked anything (`plan`). Then the request must accept the end (409 `ib-cycle-ends`, carrying `later`, the ids that move);
 * the early-sale check follows. Answers the id of an added fill. The caller runs `endWrite` after it.
 */
export async function rebookLaterFills(input: RebookInput, err: IbFillAfterEndError, repos: Pick<IbRepos, 'ibFillRepo'>): Promise<number | null> {
  const { run, write, accept } = input
  const planned = await plan(input, err)
  const later = planned.stored.map((f) => f.id)
  let guarded: Awaited<ReturnType<typeof guardKept>>
  try {
    guarded = await guardKept(input, planned.thenKept, accept)
  } catch (e) {
    if (e instanceof IbCycleEndsError) throw new IbCycleEndsError(e.endsOn, e.seq, e.book, e.token, e.leaves, later)
    throw e
  }
  if (guarded.closing === undefined) throw err
  input.checkEarly(guarded.then)
  const editedMoves = write.kind === 'edit' && planned.stored.some((f) => f.id === write.id)
  const out = await repos.ibFillRepo.rebook(run.id, {
    deleteIds: [...later, ...(write.kind === 'delete' ? [write.id] : [])],
    ...(write.kind === 'edit' && !editedMoves ? { update: { id: write.id, patch: write.patch } } : {}),
    ...(write.kind === 'add' ? { insert: write.fill } : {}),
    closing: guarded.closing,
    next: planned.next,
    moved: planned.later.map((f) => newFillOf(f, write.kind === 'edit' && f.id === write.id && f.source === 'assumed' ? 'manual' : f.source)),
  })
  return out.id
}
