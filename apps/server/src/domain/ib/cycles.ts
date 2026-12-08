import { DomainError, type ISODate } from '@st/core'
import { ibReplay, type IbBooks, type IbMorning } from '@st/strategies/infinite-buying'
import { assumption } from './assumed'
import { asOfDay, closedOnOf } from './closed'
import { bookedSliceOf, booksOf, endsCycle, lastFillId, loadIbParts, type IbLoadRepos, type IbParts } from './load'
import type { IbCorrectionRow, IbCycleRow, IbRunRow, NewIbCycle } from './repo-types'
import { sliceOf } from './slice'
import { splitStates } from './splits'

const MAX_ROUNDS = 50

/** The next cycle's frozen row (§11.8, D51), or null when the reserve cannot fund one share a split. */
export function nextCycle(run: IbRunRow, prev: IbCycleRow, endCashCents: number, startDate: ISODate, openFillId: number): NewIbCycle | null {
  const reserve = endCashCents + prev.surplusCents
  const poolCents = run.compounding ? reserve : Math.min(run.poolCents, reserve)
  if (poolCents < run.splits) return null
  return {
    runId: run.id, seq: prev.seq + 1, startDate, poolCents, surplusCents: reserve - poolCents,
    splits: run.splits, volatilityPpm: run.volatilityPpm, costPpm: run.costPpm, openFillId,
    ...(run.reverseAboveTenths == null ? {} : { reverseAboveTenths: run.reverseAboveTenths }),
    ...(run.reverseOnPrice ? { reverseOnPrice: true } : {}),
  }
}

/** The cycle's books at `morning` from its booked fills and the corrections that belong to it dated before that morning. */
export function booksBefore(parts: IbParts, cycle: IbCycleRow, morning: ISODate): IbBooks {
  return booksOf(parts, cycle, bookedSliceOf(parts, cycle).corrections.filter((c) => c.effectiveOn < morning), morning)
}

/** Whether the cycle still held shares before `morning`: an end found on that morning then rests on the split or manual answer dated on it. */
export const heldBefore = (parts: IbParts, cycle: IbCycleRow, morning: ISODate): boolean => booksBefore(parts, cycle, morning).shares > 0

/**
 * The ended cycle's books from the booked fills and its corrections: those dated before the end morning and, when it still held shares
 * before it, the `split` or `manual` answer dated on it (the end rests on it). A `cash` or "no split" correction dated on the end morning
 * belongs to the next cycle, and no assumed fill funds a cycle.
 */
function endBooks(parts: IbParts, cycle: IbCycleRow, morning: ISODate): IbBooks {
  const corrections = bookedSliceOf(parts, cycle).corrections
  const before = corrections.filter((c) => c.effectiveOn < morning)
  const held = booksOf(parts, cycle, before, morning)
  if (held.shares <= 0) return held
  return booksOf(parts, cycle, [...before, ...corrections.filter((c) => c.effectiveOn === morning && endsCycle(c))], morning)
}

/** Whether an unanswered split is assumed in the end found on `morning`: one dated before it, or one dated on it that takes the last shares. */
function splitAssumed(parts: IbParts, cycle: IbCycleRow, morning: ISODate): boolean {
  const unanswered = splitStates(parts, parts.corrections).filter((s) => s.answer === null)
  return unanswered.some((s) => s.effectiveOn < morning) || (unanswered.some((s) => s.effectiveOn === morning) && heldBefore(parts, cycle, morning))
}

/**
 * Whether the end found on `morning` rests on an assumption. The next cycle's pool is frozen from that end, so every day before the end
 * morning must be decided by what is booked. The end rests on an assumption when the cycle has:
 * - a split that is only assumed: one dated before that morning, or one dated on it that takes the last shares (a reverse split rounding
 *   them down to none). Any other split dated on or after the end morning belongs to the next cycle, which assumes it in its turn;
 * - an open assumed day before that morning: one with an assumed fill that counts, or one with a flag, which the app could not judge;
 * - the not-counted-yet day before that morning: its close may still fill an order sent that day;
 * - an early take-profit dated before that morning: it is assumed filled from the candles before its day's close is counted.
 * An assumed day before the end morning with nothing assumed filled and no flag is left behind with the ended cycle, and what is assumed
 * on or after the end morning belongs to the next cycle by date.
 * When the answer is no, no assumed fill that counts (of a day or an early take-profit) is dated before the end morning: the booked fills
 * `endBooks` reads are all the fills the shown books count before that morning, so the two agree.
 */
export function endsOnAssumption(parts: IbParts, cycle: IbCycleRow, morning: ISODate): boolean {
  if (splitAssumed(parts, cycle, morning)) return true
  const { days, notCountedYet, early } = assumption(parts, cycle)
  if (notCountedYet !== null && notCountedYet < morning) return true
  if (early.some((e) => e.fill !== null && e.date < morning)) return true
  return days.some((d) => d.open && d.date < morning)
}

/**
 * The not-counted-yet day when it is before `morning` and every cause of `endsOnAssumption` is that day (an early take-profit that counts is
 * dated on it or not before `morning`), with no unanswered split (before `morning`, or on it while shares were held) and no open assumed day
 * before `morning`: the end waits for that day's close only. Null otherwise, also when the end rests on no assumption at all.
 */
export function waitingClose(parts: IbParts, cycle: IbCycleRow, morning: ISODate): ISODate | null {
  if (splitAssumed(parts, cycle, morning)) return null
  const { days, notCountedYet, early } = assumption(parts, cycle)
  if (notCountedYet === null || notCountedYet >= morning) return null
  if (early.some((e) => e.fill !== null && e.date < morning && e.date !== notCountedYet)) return null
  return days.some((d) => d.open && d.date < morning) ? null : notCountedYet
}

/**
 * What `ensureCycle` does when the latest cycle looks ended on `morning`: `waiting` while the end rests on an assumption, else the next
 * cycle's frozen row (null when the reserve cannot fund one). Pure: nothing is written.
 */
export function nextCycleAt(parts: IbParts, cycle: IbCycleRow, morning: ISODate): { waiting: true } | { waiting: false; next: NewIbCycle | null } {
  if (endsOnAssumption(parts, cycle, morning)) return { waiting: true }
  const closedOn = closedOnOf(parts.run)
  if (closedOn !== null && morning > closedOn) return { waiting: false, next: null }
  return { waiting: false, next: nextCycle(parts.run, cycle, endBooks(parts, cycle, morning).cashCents, morning, lastFillId(parts.fills)) }
}

/**
 * The cycle before the latest, when its end rests on the split of `day`: the latest cycle starts that day and the earlier one still held
 * shares before it. Null otherwise. The answer to that split is what the latest cycle stands on.
 */
export function cycleEndedBySplit(parts: IbParts, day: ISODate): IbCycleRow | null {
  const latest = parts.cycles.at(-1)
  const earlier = parts.cycles.at(-2)
  if (latest === undefined || earlier === undefined || latest.startDate !== day) return null
  return heldBefore(parts, earlier, day) ? earlier : null
}

/**
 * Replays the latest cycle to `target`, opening the next cycle for as long as the replay finds the last one ended. Call inside the run lock.
 * `waiting`: the latest cycle looks ended, but that end rests on an assumption (`endsOnAssumption`): a split that is only assumed, an open
 * assumed day or the not-counted-yet day. No cycle is opened on an assumption, so it stays the latest.
 * `waitingClose` is `waitingClose`'s while `waiting`, else null.
 * The parts are loaded with `target` as their order day (`assumeBefore`).
 */
export async function ensureCycle(
  run: IbRunRow, repos: IbLoadRepos, target: ISODate,
): Promise<{ parts: IbParts; cycle: IbCycleRow; morning: IbMorning; waiting: boolean; waitingClose: ISODate | null }> {
  target = asOfDay(run, target)
  let parts = await loadIbParts(run, repos, target)
  for (let round = 0; ; round++) {
    const cycle = parts.cycles.at(-1)
    if (!cycle) throw new Error(`ib run ${run.id} has no cycle`)
    const morning = ibReplay({ ...sliceOf(parts, cycle), target })
    if (morning.kind !== 'cycle-ended' || round >= MAX_ROUNDS) return { parts, cycle, morning, waiting: false, waitingClose: null }
    const r = nextCycleAt(parts, cycle, morning.date)
    if (r.waiting) return { parts, cycle, morning, waiting: true, waitingClose: waitingClose(parts, cycle, morning.date) }
    if (r.next === null) return { parts, cycle, morning, waiting: false, waitingClose: null }
    await repos.ibCycleRepo.open(r.next)
    parts = await loadIbParts(run, repos, target)
  }
}

/**
 * The refusal of a new correction on an end morning (decision 7): a `split` or `manual` correction dated `date` belongs to the cycle before the
 * latest while that one held shares before it (`cycleEndedBySplit`), and that cycle's end, and the pool the latest cycle was frozen from, rest on
 * what it holds. 422 `ib-end-morning-closed`. A "no split" or `cash` correction, and a date where the cycle before held nothing, are not refused.
 */
export function refuseEndMorning(parts: IbParts, kind: IbCorrectionRow['kind'], date: ISODate): void {
  if (endsCycle({ kind }) && cycleEndedBySplit(parts, date) !== null) throw new DomainError('ib-end-morning-closed')
}
