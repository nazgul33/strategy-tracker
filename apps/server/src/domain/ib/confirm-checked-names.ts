import { DomainError, type ISODate } from '@st/core'
import type { IbDayPlace } from '@st/strategies/infinite-buying'
import { DayAsks, DayRefused, heldBy, namedByPrefix, type PressAccept, type RefusedKey } from '../pending-press'
import { dayRowsOf, parseIbFill, saleDayOf, type WriteRead } from './booking'
import { checkWrite, landing, wouldBeFills } from './entry'
import { cycleOfFill } from './entry-views'
import type { IbParts } from './load'
import type { IbCycleRow, IbRunRow, NewIbFill } from './repo-types'
import type { IbReadDeps } from './runs'
import { IbCycleEndsError, IbEarlyLostError, type IbCycleEndBlockedError, type IbWriteAccept } from './write-errors'

/** The accepts of the request that count on a day, as a typed write carries them. */
export const acceptOf = (a: PressAccept | null): IbWriteAccept => ({
  ...(a?.acceptCycleEnd !== undefined ? { acceptCycleEnd: a.acceptCycleEnd } : {}), ...(a?.acceptEarlyLoss === true ? { acceptEarlyLoss: true } : {}),
  ...(a?.rebookLater === true ? { rebookLater: true } : {}),
})

/**
 * The ask a day's error is: an unaccepted cycle end (`moves`: the ids a `rebookLater` write moves, only when it moves any) or an early sale that
 * stops counting. `later`: the body's days after `day`. Null for any other error.
 */
export function askOf(e: unknown, day: string, later: readonly string[]): DayAsks | null {
  if (e instanceof IbCycleEndsError) {
    return new DayAsks({
      day, kind: 'cycle-end', endsOn: e.endsOn, seq: e.seq, book: e.book, token: e.token, leaves: e.leaves, later: [...later], ...(e.later.length > 0 ? { moves: e.later } : {}),
    })
  }
  return e instanceof IbEarlyLostError ? new DayAsks({ day, kind: 'early-loss', dates: e.dates }) : null
}

/** A day whose cycle end cannot be booked: the first key carries the code and the days that block the end, every other key is held by it. */
export function endBlocked(e: IbCycleEndBlockedError, keys: readonly string[]): DayRefused {
  return new DayRefused(keys.length === 0 ? [] : heldBy(new Map([[keys[0]!, e.kind]]), keys).map((r): RefusedKey => (r.error === e.kind ? { ...r, days: e.days } : r)), e.kind)
}

/**
 * Within a day, by the place the row's fill is stored with: the fills before the close first (the take-profit is counted before the close
 * fills), then the close fills, buys before sells, then the fills after the close. Ids follow this order, so they match the day's.
 */
export const rankOf = (side: 'buy' | 'sell', place: IbDayPlace): number =>
  place === 'before-close' ? 0 : place === 'after-close' ? 3 : side === 'buy' ? 1 : 2

/** One line of a press day's write: a ticked fill to delete, or a ticked row to book (read as a typed fill, with the place its fill is stored with). */
export type IbDayOp =
  | { kind: 'delete'; key: string; fillId: number }
  | { kind: 'book'; key: string; body: unknown; orderPrice: bigint | null; judged: IbDayPlace | null; brokerFillId?: number }

/** What a day's ops write, checked on: the run's fills less the deletes plus the would-be fills of the bookings. */
export interface IbDayThen { day: ISODate; cycle: IbCycleRow; rows: NewIbFill[]; then: IbParts; saleDay: ISODate | null }

/**
 * The write of `ops` as the run would hold it after it: each booking read as a typed fill (`parseIbFill`, one date for all), the day lands in the
 * latest cycle (`landing`: a date after a closed run's close date, a cycle that has ended) and so does each deleted fill. `rows` are the
 * bookings' fills in the order given. A day with no booking is the day of its deleted fills.
 */
export function dayThen(run: IbRunRow, read: WriteRead, ops: readonly IbDayOp[], deps: IbReadDeps): IbDayThen {
  const books = ops.filter((o): o is Extract<IbDayOp, { kind: 'book' }> => o.kind === 'book')
  const gone = new Set(ops.flatMap((o) => (o.kind === 'delete' ? [o.fillId] : [])))
  const parsed = books.map((b) => parseIbFill(b.body, deps.now.today))
  const day = parsed[0]?.filledOn ?? read.parts.fills.find((f) => gone.has(f.id))!.filledOn
  if (parsed.some((p) => p.filledOn !== day)) throw new DomainError('invalid-date')
  const cycle = landing(read.parts, books.length > 0 ? day : null, null, read.ended)
  for (const id of gone) landing(read.parts, null, cycleOfFill(read.parts.cycles, id), read.ended)
  const rows = dayRowsOf(
    { id: run.id, takeProfitType: read.run.takeProfitType }, cycle, parsed, books.map((b) => ({ body: b.body, orderPrice: b.orderPrice, judged: b.judged, ...(b.brokerFillId !== undefined ? { brokerFillId: b.brokerFillId } : {}) })), 'capture',
  )
  const then: IbParts = { ...read.parts, fills: [...read.parts.fills.filter((f) => !gone.has(f.id)), ...wouldBeFills(rows)] }
  return { day, cycle, rows, then, saleDay: rows.length > 0 && rows.every((r) => saleDayOf(r) !== null) ? day : null }
}

/**
 * D25 for a refused day, inside the day's lock hold on its own `beginWrite` read; it writes nothing. A booking that fails to be read as a fill on its
 * own is named with its own code; with none, the shortest prefix of `ops` (in write order: deletes, then bookings) that `checkWrite` refuses names its
 * last op with that code; when no prefix is refused (the refusal is the day's as a whole, the cycle-end step's) every op carries `dayCode`. Every
 * other op is held by the first named one (`pending-day-held`).
 */
export function namedRefusals(run: IbRunRow, read: WriteRead, ops: readonly IbDayOp[], dayCode: string, deps: IbReadDeps): RefusedKey[] {
  const parse = (op: IbDayOp): void => { if (op.kind === 'book') parseIbFill(op.body, deps.now.today) }
  const check = (prefix: readonly IbDayOp[]): void => {
    const { day, cycle, then } = dayThen(run, read, prefix, deps)
    checkWrite(read.parts, then, cycle, day, read.target)
  }
  return namedByPrefix(ops, (op) => op.key, parse, check, dayCode)
}
