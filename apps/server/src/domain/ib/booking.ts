import { nextTradingDay } from '@st/calendar'
import { DomainError, isIsoDate, type ISODate } from '@st/core'
import { centsFromUsd, feeCents } from '@st/core/money'
import type { IbDayPlace, IbOrderKind } from '@st/strategies/infinite-buying'
import { withRunLock } from '../run-lock'
import { isInt32 } from '../int32'
import { earlyLostDates } from './early-loss'
import { beginWrite, checkWrite, endWrite, IbNotFoundError, landing, usd, WOULD_BE_FILL_ID, wouldBeFills } from './entry'
import { guardCycleEnd, guardWrite, horizonOf } from './cycle-end'
import { cycleOfFill } from './entry-views'
import { placeOfFill } from './fill-place'
import type { IbParts } from './load'
import type { IbClosing, IbCycleRow, IbFillPatch, IbFillRow, IbRepos, IbRunRow, NewIbFill } from './repo-types'
import type { IbReadDeps } from './runs'
import { canRebook, rebookLaterFills, type RebookInput } from './rebook'
import { IbEarlyLostError, IbFillAfterEndError, type IbWriteAccept } from './write-errors'

export { IbNotFoundError }

/** What a typed write reads: the run's stores, and the screenshot rows that wait (a one-step sell-out is blocked by those of the days it books). */
export interface IbBookDeps extends IbReadDeps { repos: IbReadDeps['repos'] & Pick<IbRepos, 'ibPendingRepo'> }

/** The dates of the run's waiting screenshot rows. Read only when a write needs assumed buys of earlier days (`guardWrite`). */
export const waitingDaysOf = (run: Pick<IbRunRow, 'id'>, deps: IbBookDeps): Promise<ISODate[]> =>
  deps.repos.ibPendingRepo.listForRun(run.id, 'pending').then((rows) => rows.map((r) => r.filledOn))

const TAKE_PROFIT = 'take-profit'
export const ORDER_KINDS: readonly IbOrderKind[] = ['main', 'average', 'ladder', 'quarter', 'take-profit', 'reverse-sell', 'reverse-buy']

/** `afterClose`: the body's box, undefined when the body does not have it. */
export type ParsedFill = Omit<IbFillPatch, 'fee' | 'dayPart'> & { fee: number | null; afterClose: boolean | undefined }

export function parseIbFill(body: any, today: ISODate): ParsedFill {
  const side = body?.side
  if (side !== 'buy' && side !== 'sell') throw new DomainError('invalid-side')
  const shares = body?.shares
  if (!isInt32(shares) || shares <= 0) throw new DomainError('invalid-shares')
  const price = usd(body?.price, 'invalid-price')
  if (price <= 0n) throw new DomainError('invalid-price')
  let fee: number | null = null
  if (body?.fee !== undefined && body.fee !== null) {
    const v = usd(body.fee, 'invalid-fee')
    if (v < 0n) throw new DomainError('invalid-fee')
    fee = centsFromUsd(v)
    if (!isInt32(fee)) throw new DomainError('invalid-fee')
  }
  if (!isIsoDate(body?.filledOn)) throw new DomainError('invalid-date')
  const kind = body?.orderKind
  if (kind !== undefined && kind !== null && !ORDER_KINDS.includes(kind)) throw new DomainError('invalid-order-kind')
  if (body.filledOn > today) throw new DomainError('fill-date-in-future')
  const afterClose = body.afterClose
  if (afterClose !== undefined && typeof afterClose !== 'boolean') throw new DomainError('invalid-body')
  return { side, shares, price, fee, filledOn: body.filledOn, orderKind: kind ?? null, afterClose }
}

/** An absent fee is filled in at the fee rate of the cycle the fill lands in. */
export function withFee(p: ParsedFill, costPpm: number): Omit<IbFillPatch, 'dayPart'> {
  const { afterClose: _afterClose, ...rest } = p
  const fee = p.fee ?? feeCents(p.price, p.shares, costPpm)
  if (!isInt32(fee)) throw new DomainError('invalid-fee')
  return { ...rest, fee }
}

/**
 * The run with its fills as they would be stored after the write. Rows, not engine fills: the settled rule reads a fill's order kind and
 * date, so a typed fill that is not a take-profit fill settles its day here and that day's assumed fills are gone, and the day of a fill
 * that is moved or deleted is assumed again.
 */
const withFills = (parts: IbParts, fills: IbFillRow[]): IbParts => ({ ...parts, fills })

/** A fill that is not stored yet, as its row will be: after every stored fill of its day and before every assumed one. */
const wouldBeRow = (runId: number, p: IbFillPatch & { dayPart: IbDayPlace }, origin: Pick<FillOrigin, 'source' | 'orderPrice'>): IbFillRow =>
  ({ id: WOULD_BE_FILL_ID, runId, ...p, source: origin.source, orderPrice: origin.orderPrice, createdAt: '' })

export interface FillOrigin {
  source: 'manual' | 'capture'
  orderPrice: bigint | null
  /** The place the assumption gave the order the fill answers, when it was assumed filled (`placeOfFill`'s `judged`). */
  judged?: IbDayPlace | null
  /** The request accepts that the write ends the cycle (decision 15): the end's token, or `true` for any end (in-process tests). */
  acceptCycleEnd?: true | string
  /** A typed fill only: the write is refused when it makes an early sale stop counting (decision 8), unless the request accepts it. */
  refuseEarlyLoss?: boolean
  acceptEarlyLoss?: boolean
  /** A typed fill only (no `store`): a refusal `ib-fill-after-cycle-end` moves the later fills into the next cycle (`rebookLaterFills`). */
  rebookLater?: boolean
  /** Stores the fill in place of a plain insert, with the closing of an accepted cycle end. Null: nothing was stored. */
  store?: (fill: NewIbFill, closing: IbClosing | undefined) => Promise<number | null>
}

/**
 * The early-sale check of a typed fill's write, after the cycle-end check: the sales it would make stop counting are named, nothing is written.
 * `leaveOut`: a day the owner states the fills of ("Edit and book"); its own early sale stopping counting is not named.
 */
export function checkEarlyLoss(now: IbParts, then: IbParts, cycle: IbCycleRow, accept: Pick<IbWriteAccept, 'acceptEarlyLoss'>, leaveOut?: ISODate): void {
  if (accept.acceptEarlyLoss === true) return
  const dates = earlyLostDates(now, then, cycle).filter((d) => d !== leaveOut)
  if (dates.length > 0) throw new IbEarlyLostError(dates)
}

/** A take-profit sale settles nothing, so the cycle-end check holds its day to the close (decision 17). */
export const saleDayOf = (p: { side: string; orderKind?: string | null; filledOn: ISODate }): ISODate | null =>
  p.side === 'sell' && p.orderKind === TAKE_PROFIT ? p.filledOn : null

/**
 * A typed fill's add, edit or delete that `checkWrite` refused `ib-fill-after-cycle-end` is answered by moving the later fills into the next
 * cycle when the request says `rebookLater` ([`rebookLaterFills`](./rebook.ts)); any other refusal is thrown again. A refusal of a request that
 * does not say it carries `movable` (`canRebook`), and so does one of a request that does but cannot move the fills. Answers the id of an added
 * fill; the committed write opens the next cycle (`endWrite`).
 */
async function rebookOrThrow(e: unknown, accept: IbWriteAccept, deps: IbBookDeps, input: RebookInput): Promise<number | null> {
  if (!(e instanceof IbFillAfterEndError)) throw e
  if (accept.rebookLater !== true) {
    e.movable = await canRebook(input, e)
    throw e
  }
  let id: number | null
  try {
    id = await rebookLaterFills(input, e, deps.repos)
  } catch (x) {
    if (x === e) e.movable = false
    throw x
  }
  await endWrite(input.read.run, deps, input.read.target)
  return id
}

/**
 * A fill booked under the write rule: every check of a typed fill, then the store. The caller holds the run lock (it is not re-entrant).
 * Null when `origin.store` stored nothing; nothing else is written then. The fill lands in the latest cycle or is refused (`landing`).
 * `read`: the caller's own `beginWrite` under the same hold (a press lists its day's rows with those parts), else it is read here.
 */
export async function bookIbFillLocked(run: IbRunRow, body: unknown, origin: FillOrigin, deps: IbBookDeps, read?: WriteRead): Promise<number | null> {
  const { run: current, parts, target, ended } = read ?? await beginWrite(run, deps)
  const parsed = parseIbFill(body, deps.now.today)
  const cycle = landing(parts, parsed.filledOn, null, ended)
  const patch = { ...withFee(parsed, cycle.costPpm), dayPart: placeOfFill({ orderKind: parsed.orderKind, takeProfitType: current.takeProfitType, afterClose: parsed.afterClose ?? false, judged: origin.judged }) }
  const then = withFills(parts, [...parts.fills, wouldBeRow(run.id, patch, origin)])
  const fill: NewIbFill = { runId: run.id, ...patch, source: origin.source, orderPrice: origin.orderPrice }
  const horizon = horizonOf(target, [patch.filledOn])
  let guarded: Awaited<ReturnType<typeof guardWrite>>
  try {
    guarded = await guardWrite(run, parts, then, cycle, patch.filledOn, target, horizon, saleDayOf(patch), origin, () => waitingDaysOf(run, deps))
  } catch (e) {
    if (origin.store !== undefined) throw e
    return rebookOrThrow(e, origin, deps, {
      run, read: { run: current, parts, target }, cycle, fills: then.fills, write: { kind: 'add', fill }, day: patch.filledOn, horizon, saleDay: saleDayOf(patch), accept: origin,
      waitingDays: () => waitingDaysOf(run, deps), checkEarly: (after) => { if (origin.refuseEarlyLoss === true) checkEarlyLoss(parts, after, cycle, origin) },
    })
  }
  const { then: after, closing } = guarded
  if (origin.refuseEarlyLoss === true) checkEarlyLoss(parts, after, cycle, origin)
  const id = origin.store === undefined ? await deps.repos.ibFillRepo.insert(fill, closing) : await origin.store(fill, closing)
  if (id === null) return null
  await endWrite(current, deps, target)
  return id
}

export type DayFill = { body: unknown; orderPrice: bigint | null; judged?: IbDayPlace | null }
/** What `beginWrite` read: the run, the parts with the next cycle opened, and what a write is checked against. */
export type WriteRead = Awaited<ReturnType<typeof beginWrite>>

/** The rows a day's fills are stored as: the fee of the cycle they land in, and the place the kind, the box and the judged place give each. */
export const dayRowsOf = (run: Pick<IbRunRow, 'id' | 'takeProfitType'>, cycle: IbCycleRow, parsed: readonly ParsedFill[], fills: readonly DayFill[], source: 'manual' | 'capture'): NewIbFill[] =>
  parsed.map((p, n) => ({
    runId: run.id, ...withFee(p, cycle.costPpm), source, orderPrice: fills[n]!.orderPrice,
    dayPart: placeOfFill({ orderKind: p.orderKind, takeProfitType: run.takeProfitType, afterClose: p.afterClose ?? false, judged: fills[n]!.judged }),
  }))

/** What a day's fills are checked on: each read as a typed fill, the lock, and the run with every would-be fill stored. */
function checkedFills(run: IbRunRow, read: WriteRead, fills: DayFill[], source: 'manual' | 'capture', deps: IbReadDeps) {
  const { run: current, parts, ended } = read
  const parsed = fills.map((f) => parseIbFill(f.body, deps.now.today))
  const day = parsed[0]?.filledOn
  if (day === undefined || parsed.some((p) => p.filledOn !== day)) throw new DomainError('invalid-date')
  const cycle = landing(parts, day, null, ended)
  const rows = dayRowsOf({ id: run.id, takeProfitType: current.takeProfitType }, cycle, parsed, fills, source)
  const then = withFills(parts, [...parts.fills, ...wouldBeFills(rows)])
  return { rows, then, cycle, day }
}

/**
 * What `bookIbFillsLocked` checks before the cycle-end check (parse, landing, `checkWrite`), with no cycle-end check and no store: it throws
 * what the booking would throw and writes nothing. The caller holds the run lock and has called `beginWrite` for `read`.
 */
export function checkIbFillsLocked(run: IbRunRow, read: WriteRead, fills: DayFill[], deps: IbReadDeps): void {
  const { then, cycle, day } = checkedFills(run, read, fills, 'capture', deps)
  checkWrite(read.parts, then, cycle, day, read.target)
}

/**
 * Several fills of one day booked as one write: each read as a typed fill, all checked together (`checkWrite` over every would-be fill, as
 * `settleByHand` checks a day) and stored by `store` in the order given, or nothing. The caller holds the run lock and must have established
 * under that hold that `store` will store. Null when `store` stored nothing. Every fill must carry the same date.
 * `given`: the caller's own `beginWrite` under the same hold, else it is read here.
 */
export async function bookIbFillsLocked(
  run: IbRunRow, fills: DayFill[],
  origin: {
    source: 'manual' | 'capture'; acceptCycleEnd?: true | string; store: (fills: NewIbFill[], closing: IbClosing | undefined) => Promise<number[] | null>
    /** The typed add with other fills only (the press lets an early sale stop counting): refused as a typed fill's write is, unless `acceptEarlyLoss`. */
    refuseEarlyLoss?: boolean; acceptEarlyLoss?: boolean
    /** The fills are a typed add with the day's other fills: the set may end the cycle only on the morning after their day (`ib-also-end-elsewhere`). */
    endsNextDay?: boolean
  }, deps: IbBookDeps,
  given?: WriteRead,
): Promise<number[] | null> {
  const read = given ?? await beginWrite(run, deps)
  const { run: current, target } = read
  const { rows, then, cycle, day } = checkedFills(run, read, fills, origin.source, deps)
  // A day is a take-profit sale only when every row is: any other row settles the day.
  const { then: after, closing } = await guardWrite(
    run, read.parts, then, cycle, day, target, horizonOf(target, [day]), rows.every((r) => saleDayOf(r) !== null) ? day : null, origin, () => waitingDaysOf(run, deps), origin.endsNextDay === true ? nextTradingDay(day) : undefined,
  )
  if (origin.refuseEarlyLoss === true) checkEarlyLoss(read.parts, after, cycle, origin)
  const ids = await origin.store(rows, closing)
  if (ids === null) return null
  await endWrite(current, deps, target)
  return ids
}

export function addIbFill(run: IbRunRow, body: unknown, deps: IbBookDeps, accept: IbWriteAccept = {}): Promise<number> {
  return withRunLock(run.id, async () => (await bookIbFillLocked(run, body, { source: 'manual', orderPrice: null, refuseEarlyLoss: true, ...accept }, deps))!)
}

/**
 * The place of an edited fill: the stored one stays, unless the body has the box (`afterClose`) or the edit changes the kind to or from
 * take-profit, in which case the place is worked out as for a typed fill.
 */
function editedPlace(stored: IbFillRow, parsed: ParsedFill, run: Pick<IbRunRow, 'takeProfitType'>): IbDayPlace {
  const kindMoved = (stored.orderKind === TAKE_PROFIT) !== (parsed.orderKind === TAKE_PROFIT)
  if (parsed.afterClose === undefined && !kindMoved) return stored.dayPart
  return placeOfFill({ orderKind: parsed.orderKind, takeProfitType: run.takeProfitType, afterClose: parsed.afterClose ?? false })
}

/** An edit that moves a fill is a write on the earlier of its two days. The fill keeps its id, so it keeps its place among the stored fills. */
export function editIbFill(run: IbRunRow, fillId: number, body: unknown, deps: IbBookDeps, accept: IbWriteAccept = {}): Promise<void> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target, ended } = await beginWrite(run, deps)
    const stored = parts.fills.find((f) => f.id === fillId)
    if (stored === undefined) throw new IbNotFoundError()
    const parsed = parseIbFill(body, deps.now.today)
    const cycle = landing(parts, parsed.filledOn, cycleOfFill(parts.cycles, fillId), ended)
    const patch = { ...withFee(parsed, cycle.costPpm), dayPart: editedPlace(stored, parsed, current) }
    const day = patch.filledOn < stored.filledOn ? patch.filledOn : stored.filledOn
    const then = withFills(parts, parts.fills.map((f) => (f.id === fillId ? { ...f, ...patch } : f)))
    const horizon = horizonOf(target, [stored.filledOn, patch.filledOn])
    let guarded: Awaited<ReturnType<typeof guardWrite>>
    try {
      guarded = await guardWrite(run, parts, then, cycle, day, target, horizon, saleDayOf(patch), accept, () => waitingDaysOf(run, deps))
    } catch (e) {
      await rebookOrThrow(e, accept, deps, {
        run, read: { run: current, parts, target }, cycle, fills: then.fills, write: { kind: 'edit', id: fillId, patch }, day, horizon, saleDay: saleDayOf(patch), accept,
        waitingDays: () => waitingDaysOf(run, deps), checkEarly: (after) => checkEarlyLoss(parts, after, cycle, accept),
      })
      return
    }
    const { then: after, closing } = guarded
    checkEarlyLoss(parts, after, cycle, accept)
    await deps.repos.ibFillRepo.update(run.id, fillId, patch, closing)
    await endWrite(current, deps, target)
  })
}

/**
 * A typed fill writes no mark: its day is settled only while the fill is there, so deleting the last one brings the day's assumption back.
 * The caller holds the run lock and has called `beginWrite` for `read`.
 */
export async function deleteIbFillLocked(run: IbRunRow, read: WriteRead, fillId: number, deps: IbBookDeps, accept: IbWriteAccept = {}): Promise<void> {
  const { run: current, parts, target, ended } = read
  const stored = parts.fills.find((f) => f.id === fillId)
  if (stored === undefined) throw new IbNotFoundError()
  const cycle = landing(parts, null, cycleOfFill(parts.cycles, fillId), ended)
  const then = withFills(parts, parts.fills.filter((f) => f.id !== fillId))
  const horizon = horizonOf(target, [stored.filledOn])
  try {
    checkWrite(parts, then, cycle, stored.filledOn, target)
  } catch (e) {
    await rebookOrThrow(e, accept, deps, {
      run, read: { run: current, parts, target }, cycle, fills: then.fills, write: { kind: 'delete', id: fillId }, day: stored.filledOn, horizon, saleDay: null, accept,
      waitingDays: () => waitingDaysOf(run, deps), checkEarly: (after) => checkEarlyLoss(parts, after, cycle, accept),
    })
    return
  }
  const closing = guardCycleEnd(run, then, cycle, horizon, null, accept)
  checkEarlyLoss(parts, then, cycle, accept)
  await deps.repos.ibFillRepo.deleteById(run.id, fillId, closing)
  await endWrite(current, deps, target)
}

export const deleteIbFill = (run: IbRunRow, fillId: number, deps: IbBookDeps, accept: IbWriteAccept = {}): Promise<void> =>
  withRunLock(run.id, async () => deleteIbFillLocked(run, await beginWrite(run, deps), fillId, deps, accept))
