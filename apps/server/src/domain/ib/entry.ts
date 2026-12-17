import { DomainError, type ISODate } from '@st/core'
import { parseUsd } from '@st/core/money'
import { ibReplay, type IbCorrection, type IbFill, type IbMorning } from '@st/strategies/infinite-buying'
import { ASSUMED_FILL_ID_BASE, assumption, isSettled } from './assumed'
import { bookFault } from './assumed-fit'
import { asOfDay, refuseAfterClose } from './closed'
import { endsOnAssumption, ensureCycle } from './cycles'
import type { IbReadDeps } from './runs'
import { bookedSliceOf, type IbParts, type IbSlice } from './load'
import { orderDay } from './order-day'
import type { IbCycleRow, IbFillRow, IbRunRow, IbSettleRow, NewIbFill } from './repo-types'
import { sliceOf, writeSliceOf } from './slice'
import { splitBooksFault } from './split-block'
import { IbFillAfterEndError } from './write-errors'

export class IbNotFoundError extends Error {}

/** Sorts after every stored id on the day it falls on. */
export const NEW_ENTRY_ID = Number.MAX_SAFE_INTEGER
/** The id of a fill that is not stored yet: after every stored fill of its day and before every assumed fill of it. */
export const WOULD_BE_FILL_ID = ASSUMED_FILL_ID_BASE - 1
/**
 * Several fills that are not stored yet, as their rows will be, in the order they will be stored: after every stored fill, before every
 * assumed one, and in the order given. One fill gets `WOULD_BE_FILL_ID`.
 */
export const wouldBeFills = (fills: readonly NewIbFill[]): IbFillRow[] =>
  fills.map((f, n) => ({ ...f, dayPart: f.dayPart ?? 'close', id: ASSUMED_FILL_ID_BASE - fills.length + n, createdAt: '' }))
/** Every stored fill's id is below this; the ids of would-be, pre-booked (`PRE_BOOK_ID_BASE`) and assumed fills are not. */
export const STORED_ID_LIMIT = ASSUMED_FILL_ID_BASE - 1_000_000
export const MAX_NOTE = 255

export function usd(v: unknown, code: string): bigint {
  if (typeof v !== 'string') throw new DomainError(code)
  try {
    return parseUsd(v)
  } catch {
    throw new DomainError(code)
  }
}

/**
 * Decision 14, pure (no cycle is opened): the latest cycle has ended when the replay to the order day finds it ended on a morning that does
 * not rest on an assumption, or when `record` (its newest settle record) says an accepted write ended it. Every cycle before the latest has
 * ended by definition.
 */
export function latestEnded(parts: IbParts, record: IbSettleRow | null): boolean {
  if (record?.endedCycle === true) return true
  const latest = parts.cycles.at(-1)!
  try {
    const morning = ibReplay({ ...sliceOf(parts, latest), target: parts.assumeBefore })
    return morning.kind === 'cycle-ended' && !endsOnAssumption(parts, latest, morning.date)
  } catch (e) {
    if (!(e instanceof RangeError)) throw e
    return false
  }
}

/** The latest cycle has ended with no funds for the next: the replay finds it ended and it does not wait on an assumption (plan `no-funds`). */
export const endedNoFunds = (morning: Pick<IbMorning, 'kind'>, waiting: boolean): boolean => morning.kind === 'cycle-ended' && !waiting

/**
 * The one rule for a locked latest cycle, shared by the write lock (`beginWrite`) and the settings save: it ended with no funds for the next
 * (`endedNoFunds`), or its newest settle record says an accepted write ended it.
 */
export const endedNow = (morning: Pick<IbMorning, 'kind'>, waiting: boolean, record: IbSettleRow | null): boolean =>
  endedNoFunds(morning, waiting) || record?.endedCycle === true

/**
 * Reads the run again under the lock and freezes the next cycle when the last one has ended. `waiting` is `ensureCycle`'s. `ended`: the latest
 * cycle is ended and locked (decision 14): the replay finds it ended with no funds for the next (a cycle that waits on an assumption has not
 * ended), or its newest settle record says an accepted write ended it.
 */
export async function beginWrite(
  run: IbRunRow, deps: IbReadDeps,
): Promise<{ run: IbRunRow; parts: IbParts; target: ISODate; morning: IbMorning; waiting: boolean; ended: boolean }> {
  const current = (await deps.repos.ibRunRepo.get(run.id)) ?? run
  const target = asOfDay(current, orderDay(deps.now))
  const { parts, morning, waiting } = await ensureCycle(current, deps.repos, target)
  const record = await deps.repos.ibSettleRepo.latestForCycle(current.id, parts.cycles.at(-1)!.id)
  const ended = endedNow(morning, waiting, record)
  return { run: current, parts, target, morning, waiting, ended }
}

/** Called only after a write has committed: when the next cycle cannot be opened now the failure is logged, the write still answers, and the next read opens it. */
export async function endWrite(run: IbRunRow, deps: IbReadDeps, target: ISODate): Promise<void> {
  try {
    await ensureCycle(run, deps.repos, target)
  } catch (e) {
    console.error('ib cycle after a committed write failed:', { runId: run.id }, String(e))
  }
}

/**
 * The lock. `date` is the date the entry will carry; `belongs` is the cycle of a fill that is edited or deleted, or of an answer that is taken
 * back (the cycle the answer is dated in), null for a new entry.
 * Throws `ib-before-start` for a date before the first cycle, `ib-run-closed-after` for a date after a closed run's close date
 * (`refuseAfterClose`), then `ib-cycle-closed` for a fill of a cycle that is not the latest, a date before
 * the latest cycle's start, or a latest cycle that has ended. Answers the latest cycle, the only one that takes writes; no cycle is reopened.
 */
export function landing(parts: IbParts, date: ISODate | null, belongs: IbCycleRow | null, ended: boolean): IbCycleRow {
  const { cycles } = parts
  if (date !== null && date < cycles[0]!.startDate) throw new DomainError('ib-before-start')
  if (date !== null) refuseAfterClose(parts.run, date)
  const latest = cycles.at(-1)!
  if (belongs !== null && belongs.id !== latest.id) throw new DomainError('ib-cycle-closed')
  if (date !== null && date < latest.startDate) throw new DomainError('ib-cycle-closed')
  if (ended) throw new DomainError('ib-cycle-closed')
  return latest
}

/** The would-be entries of the cycle must keep the shares and the cash at or above 0 and the books inside the safe integer range. */
function checkBooks(slice: IbSlice, fills: readonly IbFill[], corrections: readonly IbCorrection[]): void {
  const fault = bookFault(slice.cycle, fills, corrections)
  if (fault !== null) throw new DomainError(`ib-${fault}`)
}

/** The morning M on which the replay of the slice finds the cycle ended, null when it is not ended by `target`. */
export function cycleEndMorning(slice: IbSlice, fills: readonly IbFill[], corrections: readonly IbCorrection[], target: ISODate): ISODate | null {
  try {
    const morning = ibReplay({ cycle: slice.cycle, fills, corrections, holds: slice.holds, closes: slice.closes, priceSplits: slice.priceSplits, target })
    return morning.kind === 'cycle-ended' ? morning.date : null
  } catch (e) {
    if (!(e instanceof RangeError)) throw e
    return null
  }
}

/** The morning M on which the replay of a cycle's own slice (`sliceOf`: the shown books, or `bookedSliceOf`) to `target` finds it ended, null when it is not (a `RangeError` reads as no end). */
export function endMorningOfSlice(slice: IbSlice, target: ISODate): ISODate | null {
  return cycleEndMorning(slice, slice.fills, slice.corrections, target)
}

/**
 * The would-be entries must not end the cycle on a morning M while one of the would-be fills is dated on or after M:
 * the next cycle would start without that fill. Run after `checkBooks`, before any store is changed.
 * `lookFor`: the fills looked for on or after M, when they are not all of the fills the cycle is replayed with.
 */
function checkCycleEnd(
  slice: IbSlice, fills: readonly IbFill[], corrections: readonly IbCorrection[], target: ISODate, lookFor: readonly IbFill[] = fills,
): void {
  const endsOn = cycleEndMorning(slice, fills, corrections, target)
  if (endsOn === null) return
  const later = lookFor.filter((f) => f.filledOn >= endsOn)
  if (later.length > 0) throw new IbFillAfterEndError(endsOn, later.map((f) => f.id).filter((id) => id < STORED_ID_LIMIT).sort((a, b) => a - b))
}

/** A write's own checks, on the booked entries of `cycle` as `then` holds them: the books check and the cycle-end check, with their own codes. */
export function checkBooked(then: IbParts, cycle: IbCycleRow, target: ISODate): void {
  const slice = bookedSliceOf(then, cycle)
  checkBooks(slice, slice.fills, slice.corrections)
  checkCycleEnd(slice, slice.fills, slice.corrections, target)
}

/** Whether `checkCycleEnd` refuses the slice. */
function endsBeforeFill(slice: IbSlice, target: ISODate, lookFor?: readonly IbFill[]): boolean {
  try {
    checkCycleEnd(slice, slice.fills, slice.corrections, target, lookFor)
    return false
  } catch (e) {
    if (e instanceof DomainError) return true
    throw e
  }
}

/** The cycle-end check on the reader's would-be slice `shown`: every assumed fill is replayed, only the booked would-be fills are looked for. */
const shownEndsBeforeFill = (shown: IbSlice, then: IbParts, cycle: IbCycleRow, target: ISODate): boolean =>
  endsBeforeFill(shown, target, bookedSliceOf(then, cycle).fills)

/**
 * What a write dated `day` owes the assumed days before it, once its own checks have passed. `now` is the run as stored and `then` the run
 * as it would be after the write, both with `cycle` as their latest. Refused with `ib-settle-first`:
 * - an earlier assumed day that counts now would give way (`writeSliceOf`); or
 * - the cycle would end before a fill in both of two readings. The booked entries alone passed the cycle-end check, so such an end comes
 *   from an assumed fill.
 *   1. The write slice: the would-be booked entries with the assumed fills of the days before `day`. A later day's assumed fill is not in
 *      it, so an assumed sell-out dated on or after `day` alone never refuses the write.
 *   2. The reader's would-be slice (`sliceOf(then)`): every assumed fill that counts then, with only the booked would-be fills looked for
 *      on or after the end morning. The first reading leaves out an assumed buy dated on or after `day` that keeps the cycle alive; with
 *      it the cycle does not end, and the write is innocent. An assumed fill dated on or after an end morning is never what refuses a write.
 */
export function checkSettleFirst(now: IbParts, then: IbParts, cycle: IbCycleRow, day: ISODate, target: ISODate): void {
  if (!endsBeforeFill(writeSliceOf(now, then, cycle, day), target)) return
  if (shownEndsBeforeFill(sliceOf(then, cycle), then, cycle, target)) throw new DomainError('ib-settle-first')
}

/**
 * `then` with a mark for every day that is settled in `now` and is not in `then`: the days the write itself puts back on assumed fills stay
 * settled, so that the reader's slice is judged without the assumption the write brings back.
 */
function keepSettled(now: IbParts, then: IbParts): IbParts {
  const days = [...new Set(now.fills.map((f) => f.filledOn))].filter((d) => isSettled(now, d) && !isSettled(then, d))
  if (days.length === 0) return then
  const marks = days.map((tradeDate) => ({ runId: then.run.id, tradeDate, how: 'manual' as const, settleId: null, createdAt: '' }))
  return { ...then, settled: [...then.settled, ...marks] }
}

/** Whether the books check and the cycle-end check both pass on the reader's would-be slice: the books with every assumed fill that counts then. */
function shownPasses(then: IbParts, cycle: IbCycleRow, target: ISODate): boolean {
  const shown = sliceOf(then, cycle)
  return bookFault(shown.cycle, shown.fills, shown.corrections) === null && !shownEndsBeforeFill(shown, then, cycle, target)
}

/**
 * The day not counted yet (its close is not stored) is on or before `day` and has a sent buy: the books do not hold that buy's fill yet.
 * Not when the write settles that day itself (a mark in `then`, as "Edit and book" writes): the owner is already booking it.
 */
function uncountedBuys(now: IbParts, then: IbParts, cycle: IbCycleRow, day: ISODate): boolean {
  const { notCountedYet, closePending } = assumption(now, cycle)
  return notCountedYet !== null && notCountedYet <= day && !then.settled.some((d) => d.tradeDate === notCountedYet)
    && (closePending?.book.some((row) => row.order.side === 'buy') ?? false)
}

/**
 * Every check of a write dated `day`: its own on the would-be booked entries (`checkBooked`), then `checkSettleFirst`.
 * The invariant: the booked entries always pass the books check and the cycle-end check on their own, so no booked fill ever rests on an
 * assumed one. A write the booked entries alone refuse stays refused. Its code is the check's own when the reader's would-be slice
 * (`sliceOf(then)`) fails too; when that slice passes both checks, only an assumed fill is missing, the write is right once the assumed
 * days are settled, and the refusal is `ib-settle-first`. That slice is judged with the days the write itself puts back on assumed fills
 * kept settled (`keepSettled`): only a day assumed now can carry the write.
 * When the run as stored fails the books check only because of an assumed split (`splitBooksFault`), a write that still fails is refused
 * `ib-split-answer-first` instead of any of those codes: the split is to be answered first (a write that fixes the books passes).
 * Before the check's own code is thrown, `ib-negative-shares` becomes `ib-negative-shares-uncounted` when the run as stored has a day not
 * counted yet, on or before `day`, with a sent buy (`uncountedBuys`), unless the write settles that day with a mark.
 * `now` is the run as stored and `then` the run as the write would leave it; the cycle is always the latest (`landing`).
 */
export function checkWrite(now: IbParts, then: IbParts, cycle: IbCycleRow, day: ISODate, target: ISODate): void {
  try {
    checkBooked(then, cycle, target)
  } catch (e) {
    // The run as stored already fails the books check only because of an assumed split: whatever else the write does, the split is answered first.
    if (e instanceof DomainError && splitBooksFault(now, cycle) !== null) throw new DomainError('ib-split-answer-first')
    if (e instanceof DomainError && shownPasses(keepSettled(now, then), cycle, target)) throw new DomainError('ib-settle-first')
    if (e instanceof DomainError && e.kind === 'ib-negative-shares' && uncountedBuys(now, then, cycle, day)) throw new DomainError('ib-negative-shares-uncounted')
    throw e
  }
  checkSettleFirst(now, then, cycle, day, target)
}
