import { DomainError, isIsoDate, type ISODate } from '@st/core'
import type { IbOrder } from '@st/strategies/infinite-buying'
import { withRunLock } from '../run-lock'
import { assumption, type IbAssumedDay, type IbAssumedFlag, type IbAssumption } from './assumed'
import { checkEarlyLoss, parseIbFill, waitingDaysOf, withFee, type IbBookDeps, type ParsedFill, type WriteRead } from './booking'
import { acceptsEnd, assumedFillsOf, cycleEndsError, endsCycleAfter, horizonOf, settleFirstEnd, type IbEnds } from './cycle-end'
import { placeOfFill } from './fill-place'
import { beginWrite, checkWrite, endMorningOfSlice, endWrite, landing, wouldBeFills } from './entry'
import { cycleOfFill } from './entry-views'
import { bookedSliceOf, type IbParts } from './load'
import { IbDayChangedError, type IbCycleRow, type IbRunRow, type IbSettledHow, type NewIbFill } from './repo-types'
import type { IbReadDeps } from './runs'
import { IbCycleEndBlockedError, type IbWriteAccept } from './write-errors'

export { assumedFillsOf }

/** `days`: the days settled, oldest first, each with the number of fills booked for it. `left`: the days up to `through` that are not settled: the flagged ones, and with the flag `old-cycle` the days from a cycle end on. */
export interface IbSettleResult { days: { date: ISODate; fills: number }[]; left: { date: ISODate; flag: IbAssumedFlag }[]; fillIds: number[] }

const MAX_FILLS = 50

/**
 * The run as it would be after a settle: the fills as booked rows and the days marked. The marks are part of it because a fill does not
 * always settle its day: with no fill, or with only a take-profit fill, the day's assumed fills would still count.
 */
function settledParts(parts: IbParts, days: readonly ISODate[], how: IbSettledHow, fills: readonly NewIbFill[]): IbParts {
  const marks = days.map((tradeDate) => ({ runId: parts.run.id, tradeDate, how, settleId: null, createdAt: '' }))
  return { ...parts, fills: [...parts.fills, ...wouldBeFills(fills)], settled: [...parts.settled, ...marks] }
}

/**
 * What an assumption counts for the days outside `settled` (and, given `from`, dated on or after it), as text to compare: each such day's flag
 * and fills, and the day not counted yet. Without the fills' ids, which are numbered anew when earlier days are settled.
 */
function leftDays(a: IbAssumption, settled: ReadonlySet<ISODate>, from?: ISODate): string {
  const days = a.days.filter((d) => !settled.has(d.date) && (from === undefined || d.date >= from))
  return JSON.stringify([a.notCountedYet, days.map((d) => [d.date, d.flag, d.fills.map((f) => [f.side, f.shares, f.price.toString(), f.feeCents])])])
}

/** The settle or an undo has committed: `endWrite` opens the next cycle, or logs why it could not. */
export const openNextCycle = endWrite

/**
 * The morning on which the cycle would end once the assumed fills of `days` are booked, null when it does not end by `target`.
 * A fill dated on or after that morning would rest on a cycle that is over (`ib-fill-after-cycle-end`).
 */
function endAfterBooking(parts: IbParts, cycle: IbCycleRow, days: readonly IbAssumedDay[], target: ISODate): ISODate | null {
  const slice = bookedSliceOf(settledParts(parts, days.map((d) => d.date), 'assumed', assumedFillsOf(parts.run.id, days)), cycle)
  return endMorningOfSlice(slice, target)
}

/**
 * Books the assumed fills of every unflagged assumed day up to and including `through`, and marks those days.
 * What is booked is the assumption as it stands under the lock: each fill with its order's kind and price (none for a market-on-close
 * order) and the assumed fee, in the order the assumption numbers them, so the stored ids keep that order and no figure moves. A day with
 * nothing assumed filled gets its mark only. A flagged day is left: the owner settles it by hand.
 * When those fills sell the cycle out, so that it ends on a morning M, the days dated on or after M are not this press's: orders were sent
 * on them for a cycle that is over. They are left with the flag `old-cycle`, which is what they are once the next cycle has opened.
 * The booked entries must pass their checks without the days that stay assumed (`checkWrite`). When they only pass with a later assumed
 * day, the days up to `through` can only be settled together with it: `ib-settle-with-later`.
 * The press moves no figure, or it is refused. Once the fills are booked entries, the fit of the days that stay assumed is worked out from
 * other facts and can come out differently: a flagged day counting, a counted day giving way. When any day the press leaves would get
 * another flag or other fills, it is refused with `ib-settle-flagged-first`: the owner books the flagged days by hand first.
 * A press that ends the cycle (`endsCycleAfter`) is refused when a day before the end cannot be booked (`ib-cycle-end-blocked`) and otherwise asks
 * first (`IbCycleEndsError`, its book the days the press itself books before the end morning) unless `accept` says it was accepted; its record
 * then says so. The days left are only the ones from the end morning on, and only those are compared for `ib-settle-flagged-first`.
 */
export function settleAsAssumed(run: IbRunRow, through: unknown, deps: IbReadDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<IbSettleResult> {
  return withRunLock(run.id, async () => {
    if (!isIsoDate(through)) throw new DomainError('invalid-date')
    const { run: current, parts, target, ended } = await beginWrite(run, deps)
    const cycle = parts.cycles.at(-1)!
    const now = assumption(parts, cycle)
    const days = now.days.filter((d) => d.date <= through)
    const unflagged = days.filter((d) => d.flag === null)
    const endsOn = unflagged.length === 0 ? null : endAfterBooking(parts, cycle, unflagged, target)
    const isLate = (d: IbAssumedDay): boolean => endsOn !== null && d.date >= endsOn
    const left = days.flatMap((d): { date: ISODate; flag: IbAssumedFlag }[] => (isLate(d) ? [{ date: d.date, flag: 'old-cycle' }] : d.flag === null ? [] : [{ date: d.date, flag: d.flag }]))
    const settled = unflagged.filter((d) => !isLate(d))
    if (settled.length === 0) return { days: [], left, fillIds: [] }
    landing(parts, settled.at(-1)!.date, null, ended)
    const fills = assumedFillsOf(run.id, settled)
    const dates = settled.map((d) => d.date)
    const then = settledParts(parts, dates, 'assumed', fills)
    try {
      checkWrite(parts, then, cycle, dates[0]!, target)
    } catch (e) {
      throw e instanceof DomainError && e.kind === 'ib-settle-first' ? new DomainError('ib-settle-with-later') : e
    }
    const end = endsCycleAfter(then, cycle, horizonOf(target, dates), null)
    if (end !== null && 'blocked' in end) throw new IbCycleEndBlockedError(end.blocked.endsOn, end.blocked.seq, end.blocked.days)
    // Ruling B adds no day here: every unflagged day before the end morning is among `settled`, and a flagged one blocks the end.
    const endsAt = end === null ? undefined : end.ends.endsOn
    if (end !== null) {
      const asked = { ...end.ends, book: settled.filter((d) => d.date < end.ends.endsOn) }
      if (!acceptsEnd(accept, asked)) throw cycleEndsError(asked)
    }
    const settledDates = new Set(dates)
    if (leftDays(now, settledDates, endsAt) !== leftDays(assumption(then, cycle), settledDates, endsAt)) throw new DomainError('ib-settle-flagged-first')
    const { fillIds } = await deps.repos.ibSettledDayRepo.settle(
      run.id, { cycleId: cycle.id, how: 'assumed', endedCycle: end !== null }, dates.map((tradeDate) => ({ tradeDate, how: 'assumed' })), fills,
    )
    await openNextCycle(current, deps, target)
    return { days: settled.map((d) => ({ date: d.date, fills: d.fills.length })), left, fillIds }
  })
}

/**
 * The fills that answer a limit order sent that day first, the others after, each group in the order given; the fills after the close
 * are stored last. A limit order fills during the day, before the close, and the average price depends on that order: the assumption
 * counts them so (`filledRows`), and the lines of the dialog come in the order the orders were sent. A fill after the close is
 * not put first, whatever it answers. Without the day's orders (they cannot be read) only the fills after the close move.
 * `orders` are the day's orders as judged: an earlier row's take-profit that was reached is a limit order of the day.
 */
function limitFirst(fills: NewIbFill[], orders: readonly IbOrder[]): NewIbFill[] {
  const limitKinds = new Set<string>(orders.filter((o) => o.type === 'limit').map((o) => o.kind))
  const late = (f: NewIbFill): boolean => f.dayPart === 'after-close'
  const isLimit = (f: NewIbFill): boolean => !late(f) && f.orderKind !== null && limitKinds.has(f.orderKind)
  return [...fills.filter(isLimit), ...fills.filter((f) => !isLimit(f) && !late(f)), ...fills.filter(late)]
}

/**
 * Books the given fills for one assumed day as manual fills and marks it; no fills records that nothing filled.
 * The day is an assumed day of the latest cycle, flagged or not, or the day not counted yet (`closePending`: its close is not stored; the
 * order day is not one). A close stored later changes nothing: the mark settles the day. Each fill is read as a typed fill is, with `day` as its date whatever the
 * body says. The mark settles the day whatever the fills are, so its own assumed fills are gone from the would-be state.
 * The fills are stored limit orders first (`limitFirst`), so that the lines of the assumed fills leave the average where it was.
 * Fills that need the assumed buys of earlier days end the cycle with those days booked, when they sell it out (`settleFirstEnd`).
 * After the cycle-end step the early-sale check (`checkEarlyLoss`, on the books `settleFirstEnd` answers on that path) names another day's early
 * sale that would stop counting (`IbEarlyLostError`) unless `accept` has `acceptEarlyLoss`; the settled day's own is left out.
 */
export function settleByHand(run: IbRunRow, day: string, body: unknown, deps: IbBookDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd' | 'acceptEarlyLoss'>): Promise<number[]> {
  return withRunLock(run.id, async () => {
    if (!isIsoDate(day)) throw new DomainError('invalid-date')
    const given: unknown = (body as { fills?: unknown } | null | undefined)?.fills
    if (!Array.isArray(given) || given.length > MAX_FILLS) throw new DomainError('invalid-body')
    // The order of decision 14: the body, then the lock, then the write's own rules (is the day one to settle).
    const parsedFills = given.map((g) => parseIbFill({ ...g, filledOn: day }, deps.now.today))
    return settleByHandLocked(await beginWrite(run, deps), day, parsedFills, deps, accept)
  })
}

/**
 * "Edit and book"'s write under the caller's run lock and the caller's `beginWrite` (`read`); `settleByHand` is the lock, the body and the
 * read around it. `parsed` are the day's fills read as typed fills (`parseIbFill`, dated `day`).
 * `deleteIds`: fills of `day` that the same transaction deletes. They are left out of the books every check below reads (the assumption of
 * the day, `checkWrite`, the cycle end, and the books the early-sale check judges the write's result by), as if already deleted; the early-sale
 * check compares that result with the run as stored (`read.parts`), so another day's early sale that stops counting by the delete is named.
 * An id that is not a fill of `day` in `read`, or one the store no longer has, is `IbDayChangedError` and nothing is written; a fill of a cycle
 * that is not the latest is `ib-cycle-closed` (`landing`, as a hand delete). The Undo of the record does not bring such a fill back (a known limit).
 * Answers the ids of the new fills.
 */
export async function settleByHandLocked(
  read: WriteRead, day: string, parsed: readonly ParsedFill[], deps: IbBookDeps,
  accept?: Pick<IbWriteAccept, 'acceptCycleEnd' | 'acceptEarlyLoss'>, deleteIds: readonly number[] = [],
): Promise<number[]> {
  if (!isIsoDate(day)) throw new DomainError('invalid-date')
  const { run, target, ended } = read
  landing(read.parts, day, null, ended)
  const gone = new Set(deleteIds)
  const ofDay = new Set(read.parts.fills.filter((f) => f.filledOn === day).map((f) => f.id))
  if ([...gone].some((id) => !ofDay.has(id))) throw new IbDayChangedError()
  for (const id of gone) landing(read.parts, null, cycleOfFill(read.parts.cycles, id), ended)
  const parts: IbParts = gone.size === 0 ? read.parts : { ...read.parts, fills: read.parts.fills.filter((f) => !gone.has(f.id)) }
  const cycle = parts.cycles.at(-1)!
  const a = assumption(parts, cycle)
  const assumed = a.days.find((d) => d.date === day) ?? (a.closePending?.date === day ? a.closePending : undefined)
  if (assumed === undefined) throw new DomainError('ib-day-not-assumed')
  // A flagged day and the day not counted yet keep no rows: their orders are the newest sent row's, unjudged.
  const orders = assumed.rows.length > 0 ? assumed.rows.map((r) => r.order) : parts.sent.find((s) => s.tradeDate === day)?.orders ?? []
  const fills = limitFirst(parsed.map((p): NewIbFill => {
    const dayPart = placeOfFill({ orderKind: p.orderKind, takeProfitType: run.takeProfitType, afterClose: p.afterClose ?? false })
    return { runId: run.id, ...withFee(p, cycle.costPpm), source: 'manual', orderPrice: null, dayPart }
  }), orders)
  const then = settledParts(parts, [day], 'manual', fills)
  // The day is settled by its mark whatever the fills are, so a sale among them is never held to the close (`saleDay` null).
  const horizon = horizonOf(target, [day])
  let ends: IbEnds | null
  let after = then
  try {
    checkWrite(parts, then, cycle, day, target)
    const end = endsCycleAfter(then, cycle, horizon, null)
    if (end !== null && 'blocked' in end) throw new IbCycleEndBlockedError(end.blocked.endsOn, end.blocked.seq, end.blocked.days)
    ends = end === null ? null : end.ends
  } catch (e) {
    // The booked fills need earlier assumed buys (decision 1): the press ends the cycle with those days or asks to.
    if (!(e instanceof DomainError) || e.kind !== 'ib-settle-first') throw e
    const one = settleFirstEnd(parts, then, cycle, day, target, horizon, null, await waitingDaysOf(run, deps))
    ends = one.end
    after = one.then
  }
  if (ends !== null && !acceptsEnd(accept, ends)) throw cycleEndsError(ends)
  // The owner states what filled `day`, so its own early sale is left out; another day's that stops counting is named. The run as stored
  // (`read.parts`, with the fills to delete) is what it stops counting against: a delete is held to the checks of a hand delete.
  checkEarlyLoss(read.parts, after, cycle, accept ?? {}, day)
  const book = ends === null ? [] : ends.book
  const booked = assumedFillsOf(run.id, book)
  const { fillIds } = await deps.repos.ibSettledDayRepo.settle(
    run.id, { cycleId: cycle.id, how: 'manual', endedCycle: ends !== null },
    [{ tradeDate: day, how: 'manual' }, ...book.map((d) => ({ tradeDate: d.date, how: 'assumed' as const }))],
    [...booked, ...fills], [...gone],
  )
  await openNextCycle(run, deps, target)
  // The ruling-B fills come first in the store; the answer is the owner's own.
  return fillIds.slice(booked.length)
}
