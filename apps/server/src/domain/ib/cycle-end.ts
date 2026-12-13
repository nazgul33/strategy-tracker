import { createHash } from 'node:crypto'
import { nextTradingDay } from '@st/calendar'
import { DomainError, type ISODate } from '@st/core'
import type { IbDayPlace } from '@st/strategies/infinite-buying'
import { assumedFillOrders, assumption, countedFillsOf, isSettled, type IbAssumedDay } from './assumed'
import { checkWrite, cycleEndMorning, STORED_ID_LIMIT } from './entry'
import { heldBefore } from './cycles'
import { bookedSliceOf, type IbParts } from './load'
import type { IbClosing, IbCycleRow, IbFillRow, IbRunRow, NewIbFill } from './repo-types'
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

/** `leaves`: the trade dates, ascending, of the orders sent for the cycle on or after the end morning; they belong to the next cycle once it opens. Not part of the token. */
export type IbEnds = { endsOn: ISODate; seq: number; book: IbAssumedDay[]; leaves: ISODate[] }
export type IbCycleEnd =
  | { blocked: { endsOn: ISODate; seq: number; days: IbCycleEndBlockedDay[] } }
  | { ends: IbEnds }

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
  const leaves = [...new Set(then.sent.filter((o) => o.tradeDate >= endsOn).map((o) => o.tradeDate))].sort()
  return { ends: { endsOn, seq: cycle.seq, book: a.days.filter((d) => d.date < endsOn), leaves } }
}

/** Each day with the fills it books, for the warning. */
export const bookDays = (days: readonly IbAssumedDay[]): IbCycleEndBookDay[] =>
  days.map((d) => ({ date: d.date, fills: assumedFillOrders(d).map(({ fill, order }) => ({ side: fill.side, kind: order.kind, shares: fill.shares, price: fill.price })) }))

/** Names an end: the first 12 hex characters of the SHA-256 of `[endsOn, seq, book]` as JSON, a price as its decimal string. The same run state gives the same token. */
export const endToken = (endsOn: ISODate, seq: number, book: readonly IbCycleEndBookDay[]): string =>
  createHash('sha256').update(JSON.stringify([endsOn, seq, book], (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).digest('hex').slice(0, 12)

/** Whether the request accepts this end: `true` accepts any end (in-process tests), a string only the end it names. */
export const acceptsEnd = (accept: Pick<IbWriteAccept, 'acceptCycleEnd'> | undefined, end: IbEnds): boolean =>
  accept?.acceptCycleEnd === true || (typeof accept?.acceptCycleEnd === 'string' && accept.acceptCycleEnd === endToken(end.endsOn, end.seq, bookDays(end.book)))

/** The refusal that asks the owner to accept `end`: its book as days, its token and its leaves. */
export function cycleEndsError(end: IbEnds): IbCycleEndsError {
  const book = bookDays(end.book)
  return new IbCycleEndsError(end.endsOn, end.seq, book, endToken(end.endsOn, end.seq, book), end.leaves)
}

/** The repository writes of an accepted end: the record with the days' marks and ruling B's fills. */
export const closingOf = (runId: number, cycle: IbCycleRow, book: readonly IbAssumedDay[]): IbClosing =>
  ({ cycleId: cycle.id, days: book.map((d) => d.date), fills: assumedFillsOf(runId, book) })

/** A write that books fills of one day with its own (`endsOnly`) may end the cycle only on the morning after that day: `ib-also-end-elsewhere` otherwise. */
function checkEndMorning(endsOn: ISODate, endsOnly: ISODate): void {
  if (endsOn !== endsOnly) throw new DomainError('ib-also-end-elsewhere')
}

/**
 * The cycle-end step of a write, after its own checks have passed: nothing for a write that ends no cycle, a refusal for an end that cannot be
 * booked (`ib-cycle-end-blocked`, whatever the request accepts) or that the request did not accept (`ib-cycle-ends`), else the closing the
 * store must write with the write, in its transaction.
 */
export function guardCycleEnd(
  run: Pick<IbRunRow, 'id'>, then: IbParts, cycle: IbCycleRow, horizon: ISODate, saleDay: ISODate | null, accept: Pick<IbWriteAccept, 'acceptCycleEnd'> | undefined,
  endsOnly?: ISODate,
): IbClosing | undefined {
  const end = endsCycleAfter(then, cycle, horizon, saleDay)
  if (end === null) return undefined
  if (endsOnly !== undefined) checkEndMorning('blocked' in end ? end.blocked.endsOn : end.ends.endsOn, endsOnly)
  if ('blocked' in end) throw new IbCycleEndBlockedError(end.blocked.endsOn, end.blocked.seq, end.blocked.days)
  if (!acceptsEnd(accept, end.ends)) throw cycleEndsError(end.ends)
  return closingOf(run.id, cycle, end.ends.book)
}

/** The id of the first fill `settleFirstEnd` books for a `pre` day: after every stored fill and before the ids of the write's own would-be fills. */
export const PRE_BOOK_ID_BASE = STORED_ID_LIMIT

/**
 * Decision 1, pure. Runs only after `checkWrite` threw exactly `ib-settle-first`. `pre`: the unflagged assumed days of `assumption(then, cycle)`
 * dated before `day`. Throws the original `DomainError('ib-settle-first')` when `pre` is empty, when `checkWrite(now, then', …)` fails, or when
 * `endsCycleAfter(then', …)` is null; `IbCycleEndBlockedError` for a blocked end or for `pre` days in `waitingDays` (`rows-waiting`, merged with
 * the other blocked days, ascending). Else `then'` (`then` with the fills of `pre` booked as `closingOf` writes them and a mark for each day) and
 * the end whose book is `pre` then `ends.book`, ascending.
 */
export function settleFirstEnd(
  now: IbParts, then: IbParts, cycle: IbCycleRow, day: ISODate, target: ISODate, horizon: ISODate, saleDay: ISODate | null, waitingDays: readonly ISODate[],
): { then: IbParts; end: IbEnds } {
  const pre = assumption(then, cycle).days.filter((d) => d.flag === null && d.date < day)
  if (pre.length === 0) throw new DomainError('ib-settle-first')
  const runId = then.run.id
  const booked: IbFillRow[] = assumedFillsOf(runId, pre).map((f, n) => ({ ...f, id: PRE_BOOK_ID_BASE + n, createdAt: '' }))
  const marks = pre.map((d) => ({ runId, tradeDate: d.date, how: 'assumed' as const, settleId: null, createdAt: '' }))
  const after: IbParts = { ...then, fills: [...then.fills, ...booked], settled: [...then.settled, ...marks] }
  try {
    checkWrite(now, after, cycle, day, target)
  } catch (e) {
    throw e instanceof DomainError ? new DomainError('ib-settle-first') : e
  }
  const end = endsCycleAfter(after, cycle, horizon, saleDay)
  if (end === null) throw new DomainError('ib-settle-first')
  const waiting = pre.filter((d) => waitingDays.includes(d.date)).map((d): IbCycleEndBlockedDay => ({ date: d.date, why: 'rows-waiting' }))
  if ('blocked' in end || waiting.length > 0) {
    const { endsOn, seq } = 'blocked' in end ? end.blocked : end.ends
    const days = 'blocked' in end ? end.blocked.days : []
    const merged = [...days, ...waiting.filter((w) => !days.some((b) => b.date === w.date))]
    throw new IbCycleEndBlockedError(endsOn, seq, merged.sort((x, y) => (x.date < y.date ? -1 : 1)))
  }
  return { then: after, end: { ...end.ends, book: [...pre, ...end.ends.book] } }
}

/**
 * A write's checks and its cycle-end step: `checkWrite`, then `guardCycleEnd`. When `checkWrite` refuses `ib-settle-first`, a write that ends
 * the cycle once the assumed days before it are booked asks to end it with those days (`settleFirstEnd`, `acceptsEnd`, `closingOf`): the
 * answer's `then` is what the early-loss check reads (`then'` on that path, else `then`).
 */
export async function guardWrite(
  run: Pick<IbRunRow, 'id'>, now: IbParts, then: IbParts, cycle: IbCycleRow, day: ISODate, target: ISODate, horizon: ISODate, saleDay: ISODate | null,
  accept: Pick<IbWriteAccept, 'acceptCycleEnd'> | undefined, waitingDays: () => Promise<ISODate[]>, endsOnly?: ISODate,
): Promise<{ then: IbParts; closing: IbClosing | undefined }> {
  try {
    checkWrite(now, then, cycle, day, target)
  } catch (e) {
    if (!(e instanceof DomainError) || e.kind !== 'ib-settle-first') throw e
    const one = settleFirstEnd(now, then, cycle, day, target, horizon, saleDay, await waitingDays())
    if (endsOnly !== undefined) checkEndMorning(one.end.endsOn, endsOnly)
    if (!acceptsEnd(accept, one.end)) throw cycleEndsError(one.end)
    return { then: one.then, closing: closingOf(run.id, cycle, one.end.book) }
  }
  return { then, closing: guardCycleEnd(run, then, cycle, horizon, saleDay, accept, endsOnly) }
}
