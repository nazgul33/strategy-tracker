import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import type { IbDayPlace } from '@st/strategies/infinite-buying'
import { assumedFillOrders, assumption, countedFillsOf, isSettled, type IbAssumedDay } from './assumed'
import { cycleEndMorning } from './entry'
import { heldBefore } from './cycles'
import { bookedSliceOf, type IbParts } from './load'
import type { IbClosing, IbCycleRow, IbRunRow, NewIbFill } from './repo-types'
import { splitStates } from './splits'
import { IbCycleEndBlockedError, IbCycleEndsError, type IbCycleEndBlockedDay, type IbCycleEndBookDay, type IbWriteAccept } from './write-errors'

type AssumedNewFill = NewIbFill & { dayPart: IbDayPlace }

/** The assumed fills of the days as booked fills: source `assumed`, the order's kind, price and place, in the order the assumption numbers them. */
export const assumedFillsOf = (runId: number, days: readonly IbAssumedDay[]): AssumedNewFill[] => days.flatMap((d) => assumedFillOrders(d).map(({ fill, order }): AssumedNewFill => ({
  runId, side: fill.side, shares: fill.shares, price: fill.price, fee: fill.feeCents, filledOn: fill.filledOn,
  source: 'assumed', orderKind: order.kind, orderPrice: order.price, dayPart: fill.place ?? 'close',
})))

/** The later of `target` and the trading day after the newest date written (decision 15), so that a sell-out typed during its own day is caught at the write. */
export function horizonOf(target: ISODate, written: readonly ISODate[]): ISODate {
  if (written.length === 0) return target
  const next = nextTradingDay(written.reduce((m, d) => (d > m ? d : m)))
  return next > target ? next : target
}

export type IbCycleEnd =
  | { blocked: { endsOn: ISODate; seq: number; days: IbCycleEndBlockedDay[] } }
  | { ends: { endsOn: ISODate; seq: number; book: IbAssumedDay[] } }

const hasClose = (parts: Pick<IbParts, 'closes'>, day: ISODate): boolean => parts.closes.some((c) => c.date === day)

/**
 * Whether the run as the write would leave it (`then`: the write's own entries and nothing else) ends the latest cycle `cycle`, and what ending
 * it asks (decisions 15 to 17). The write ends the cycle when the booked entries alone and the booked entries with every assumed fill that
 * counts both find it ended on the same morning M within `horizon`, and no recorded split is unanswered before M (or on M while shares were held).
 * Then every day before M must be an unflagged assumed day with its close stored, to be booked with the write (`ends.book`); a flagged day, a day
 * whose close is not stored yet, or the write's own day when it is a take-profit sale (`saleDay`: it settles nothing) before its close, blocks it.
 */
export function endsCycleAfter(then: IbParts, cycle: IbCycleRow, horizon: ISODate, saleDay: ISODate | null): IbCycleEnd | null {
  const booked = bookedSliceOf(then, cycle)
  const endsOn = cycleEndMorning(booked, booked.fills, booked.corrections, horizon)
  if (endsOn === null) return null
  const a = assumption(then, cycle)
  const shownFills = [...booked.fills, ...countedFillsOf(a)]
  if (cycleEndMorning(booked, shownFills, booked.corrections, horizon) !== endsOn) return null
  const unanswered = splitStates(then, then.corrections).filter((s) => s.answer === null)
  if (unanswered.some((s) => s.effectiveOn < endsOn)) return null
  if (unanswered.some((s) => s.effectiveOn === endsOn) && heldBefore(then, cycle, endsOn)) return null

  const blocked = new Map<ISODate, IbCycleEndBlockedDay>()
  const block = (day: IbCycleEndBlockedDay): void => { if (!blocked.has(day.date)) blocked.set(day.date, day) }
  for (const d of a.days) if (d.date < endsOn && d.flag !== null) block({ date: d.date, why: 'flagged', flag: d.flag })
  if (saleDay !== null && saleDay < endsOn && !hasClose(then, saleDay)) block({ date: saleDay, why: 'sale-before-close' })
  if (a.notCountedYet !== null && a.notCountedYet < endsOn) block({ date: a.notCountedYet, why: 'wait-close' })
  const od = then.assumeBefore
  if (od < endsOn && then.sent.some((s) => s.tradeDate === od) && !hasClose(then, od) && !isSettled(then, od)) block({ date: od, why: 'wait-close' })
  if (blocked.size > 0) {
    return { blocked: { endsOn, seq: cycle.seq, days: [...blocked.values()].sort((x, y) => (x.date < y.date ? -1 : 1)) } }
  }
  return { ends: { endsOn, seq: cycle.seq, book: a.days.filter((d) => d.date < endsOn) } }
}

/** Each day with the fills it books, for the warning. */
export const bookDays = (days: readonly IbAssumedDay[]): IbCycleEndBookDay[] =>
  days.map((d) => ({ date: d.date, fills: assumedFillOrders(d).map(({ fill, order }) => ({ side: fill.side, kind: order.kind, shares: fill.shares, price: fill.price })) }))

/** The repository writes of an accepted end: the record with the days' marks and ruling B's fills. */
export const closingOf = (runId: number, cycle: IbCycleRow, book: readonly IbAssumedDay[]): IbClosing =>
  ({ cycleId: cycle.id, days: book.map((d) => d.date), fills: assumedFillsOf(runId, book) })

/**
 * The cycle-end step of a write, after its own checks have passed: nothing for a write that ends no cycle, a refusal for an end that cannot be
 * booked (`ib-cycle-end-blocked`, whatever the request accepts) or that the request did not accept (`ib-cycle-ends`), else the closing the
 * store must write with the write, in its transaction.
 */
export function guardCycleEnd(
  run: Pick<IbRunRow, 'id'>, then: IbParts, cycle: IbCycleRow, horizon: ISODate, saleDay: ISODate | null, accept: Pick<IbWriteAccept, 'acceptCycleEnd'> | undefined,
): IbClosing | undefined {
  const end = endsCycleAfter(then, cycle, horizon, saleDay)
  if (end === null) return undefined
  if ('blocked' in end) throw new IbCycleEndBlockedError(end.blocked.endsOn, end.blocked.seq, end.blocked.days)
  if (accept?.acceptCycleEnd !== true) throw new IbCycleEndsError(end.ends.endsOn, end.ends.seq, bookDays(end.ends.book))
  return closingOf(run.id, cycle, end.ends.book)
}
