import { DomainError, type ISODate } from '@st/core'
import type { IbDayPlace, IbOrder } from '@st/strategies/infinite-buying'
import { withRunLock } from '../run-lock'
import { assumedFillOrders, assumption, type IbAssumedDay, type IbAssumedFlag, type IbAssumption } from './assumed'
import { parseIbFill, withFee } from './booking'
import { placeOfFill } from './fill-place'
import { beginWrite, checkWrite, cycleEndMorning, endWrite, isIsoDate, wouldBeFills } from './entry'
import { bookedSliceOf, type IbParts } from './load'
import type { IbCycleRow, IbRunRow, IbSettledHow, NewIbFill } from './repo-types'
import type { IbReadDeps } from './runs'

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
 * What an assumption counts for the days outside `settled`, as text to compare: each such day's flag and fills, and the day not counted
 * yet. Without the fills' ids, which are numbered anew when earlier days are settled.
 */
function leftDays(a: IbAssumption, settled: ReadonlySet<ISODate>): string {
  const days = a.days.filter((d) => !settled.has(d.date))
  return JSON.stringify([a.notCountedYet, days.map((d) => [d.date, d.flag, d.fills.map((f) => [f.side, f.shares, f.price.toString(), f.feeCents])])])
}

/** The settle has committed: when the next cycle cannot be opened now the failure is logged, the settle still answers, and the next read opens it. */
async function openNextCycle(run: IbRunRow, deps: IbReadDeps, target: ISODate): Promise<void> {
  try {
    await endWrite(run, deps, target)
  } catch (e) {
    console.error('ib cycle after a settle failed:', { runId: run.id }, String(e))
  }
}

type AssumedNewFill = NewIbFill & { dayPart: IbDayPlace }

export const assumedFillsOf = (runId: number, days: readonly IbAssumedDay[]): AssumedNewFill[] => days.flatMap((d) => assumedFillOrders(d).map(({ fill, order }): AssumedNewFill => ({
  runId, side: fill.side, shares: fill.shares, price: fill.price, fee: fill.feeCents, filledOn: fill.filledOn,
  source: 'assumed', orderKind: order.kind, orderPrice: order.price, dayPart: fill.place ?? 'close',
})))

/**
 * The morning on which the cycle would end once the assumed fills of `days` are booked, null when it does not end by `target`.
 * A fill dated on or after that morning would rest on a cycle that is over (`ib-fill-after-cycle-end`).
 */
function endAfterBooking(parts: IbParts, cycle: IbCycleRow, days: readonly IbAssumedDay[], target: ISODate): ISODate | null {
  const slice = bookedSliceOf(settledParts(parts, days.map((d) => d.date), 'assumed', assumedFillsOf(parts.run.id, days)), cycle)
  return cycleEndMorning(slice, slice.fills, slice.corrections, target)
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
 */
export function settleAsAssumed(run: IbRunRow, through: unknown, deps: IbReadDeps): Promise<IbSettleResult> {
  return withRunLock(run.id, async () => {
    if (!isIsoDate(through)) throw new DomainError('invalid-date')
    const { run: current, parts, target } = await beginWrite(run, deps)
    const cycle = parts.cycles.at(-1)!
    const now = assumption(parts, cycle)
    const days = now.days.filter((d) => d.date <= through)
    const unflagged = days.filter((d) => d.flag === null)
    const endsOn = unflagged.length === 0 ? null : endAfterBooking(parts, cycle, unflagged, target)
    const isLate = (d: IbAssumedDay): boolean => endsOn !== null && d.date >= endsOn
    const left = days.flatMap((d): { date: ISODate; flag: IbAssumedFlag }[] => (isLate(d) ? [{ date: d.date, flag: 'old-cycle' }] : d.flag === null ? [] : [{ date: d.date, flag: d.flag }]))
    const settled = unflagged.filter((d) => !isLate(d))
    if (settled.length === 0) return { days: [], left, fillIds: [] }
    const fills = assumedFillsOf(run.id, settled)
    const dates = settled.map((d) => d.date)
    const then = settledParts(parts, dates, 'assumed', fills)
    try {
      checkWrite(parts, then, cycle, dates[0]!, target)
    } catch (e) {
      throw e instanceof DomainError && e.kind === 'ib-settle-first' ? new DomainError('ib-settle-with-later') : e
    }
    const settledDates = new Set(dates)
    if (leftDays(now, settledDates) !== leftDays(assumption(then, cycle), settledDates)) throw new DomainError('ib-settle-flagged-first')
    const { fillIds } = await deps.repos.ibSettledDayRepo.settle(
      run.id, { cycleId: cycle.id, how: 'assumed', endedCycle: false }, dates.map((tradeDate) => ({ tradeDate, how: 'assumed' })), fills,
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
 * The day is an assumed day of the latest cycle, flagged or not. Each fill is read as a typed fill is, with `day` as its date whatever the
 * body says. The mark settles the day whatever the fills are, so its own assumed fills are gone from the would-be state.
 * The fills are stored limit orders first (`limitFirst`), so that the lines of the assumed fills leave the average where it was.
 */
export function settleByHand(run: IbRunRow, day: string, body: unknown, deps: IbReadDeps): Promise<number[]> {
  return withRunLock(run.id, async () => {
    if (!isIsoDate(day)) throw new DomainError('invalid-date')
    const given: unknown = (body as { fills?: unknown } | null | undefined)?.fills
    if (!Array.isArray(given) || given.length > MAX_FILLS) throw new DomainError('invalid-body')
    const { run: current, parts, target } = await beginWrite(run, deps)
    const cycle = parts.cycles.at(-1)!
    const assumed = assumption(parts, cycle).days.find((d) => d.date === day)
    if (assumed === undefined) throw new DomainError('ib-day-not-assumed')
    // A flagged day keeps no rows: its orders are the newest sent row's, unjudged.
    const orders = assumed.rows.length > 0 ? assumed.rows.map((r) => r.order) : parts.sent.find((s) => s.tradeDate === day)?.orders ?? []
    const fills = limitFirst(given.map((g): NewIbFill => {
      const parsed = parseIbFill({ ...g, filledOn: day }, deps.now.today)
      const dayPart = placeOfFill({ orderKind: parsed.orderKind, takeProfitType: current.takeProfitType, afterClose: parsed.afterClose ?? false })
      return { runId: run.id, ...withFee(parsed, cycle.costPpm), source: 'manual', orderPrice: null, dayPart }
    }), orders)
    checkWrite(parts, settledParts(parts, [day], 'manual', fills), cycle, day, target)
    const { fillIds } = await deps.repos.ibSettledDayRepo.settle(run.id, { cycleId: cycle.id, how: 'manual', endedCycle: false }, [{ tradeDate: day, how: 'manual' }], fills)
    await openNextCycle(current, deps, target)
    return fillIds
  })
}
