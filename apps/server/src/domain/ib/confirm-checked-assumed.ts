import { DomainError } from '@st/core'
import {
  checkTicks, DayRefused, DayStale, heldBy, type DayCounts, type PressAccept, type PressGroup, type RefusedKey,
} from '../pending-press'
import type { IbAssumedDay } from './assumed'
import type { ParsedFill, WriteRead } from './booking'
import { acceptOf, askOf } from './confirm-checked-names'
import { ibViewGroups } from './pending-view'
import { assumedDayOf, assumedDaysOf } from './pending-view-assumed'
import type { IbPendingDeps } from './pending-list'
import { IbDayChangedError, type IbRunRow } from './repo-types'
import type { IbParts } from './load'
import { settleByHandLocked } from './settle'
import { IbCycleEndBlockedError, IbClosedAfterError } from './write-errors'

const idOf = (key: string): number => Number(key.slice(1))

/**
 * The fills of the ticked book indexes of an assumed day, as the assumption stands now: each order's side, shares and kind; the price is the order's
 * assumed fill price when it has one, else the order's own price (a limit or LOC order not assumed filled); the fee is left to the cycle's own; a
 * take-profit of a normal run that is assumed filled after the close carries `afterClose`. A ticked order with neither price is refused
 * `ib-no-fill-price` on its line. An index that is no order of the day is a stale tick.
 */
export function assumedSettleFills(run: IbRunRow, day: IbAssumedDay, filled: readonly number[]): ParsedFill[] {
  return [...filled].sort((a, b) => a - b).map((i) => {
    const row = day.book[i]
    if (row === undefined || row.outcome === 'booked') throw new DayStale()
    const price = row.fillPrice ?? row.order.price
    if (price === null) throw new DayRefused([{ key: `A${i}`, error: 'ib-no-fill-price' }], 'ib-no-fill-price')
    const lateTakeProfit = row.outcome === 'filled' && row.order.kind === 'take-profit' && run.takeProfitType === 'normal' && row.place === 'after-close'
    return { side: row.order.side, shares: row.order.shares, price, fee: null, filledOn: day.date, orderKind: row.order.kind, afterClose: lateTakeProfit }
  })
}

/**
 * The earliest assumed day of the latest cycle before `day` that is neither settled nor settled earlier in this press, null when none: the days
 * the view shows (`assumedDaysOf`: flagged days and the day not counted yet included) that came first. A day is settled once its mark is stored,
 * and every day of the press reads the run again, so `settledInPress` only repeats what that read says.
 */
export function earlierUnsettled(parts: IbParts, day: string, settledInPress: ReadonlySet<string>): string | null {
  return assumedDaysOf(parts).find((d) => d.date < day && !settledInPress.has(d.date))?.date ?? null
}

/** The ticked keys of an assumed group in the order a refusal names them: its assumed orders (`A<i>`, or `N` for "Nothing filled"), then its deletes. */
const tickedOf = (group: PressGroup): string[] => [
  ...(group.settle === null ? [] : group.settle.filled.length === 0 ? ['N'] : [...group.settle.filled].sort((a, b) => a - b).map((i) => `A${i}`)),
  ...group.delete,
]

/**
 * One assumed day of an IB run with a `settle` (D-IB4, D-IB5), under the caller's hold of the run lock and on its `beginWrite` read: the day's group is
 * built again and its ticks checked; every assumed day before it must be settled already or earlier in this press (`ib-settle-oldest-first`, with
 * `on` the earlier day, on the day's first ticked key, the others held); the fills are built from the ticked orders (`assumedSettleFills`) and settled as
 * "Edit and book" settles a day (`settleByHandLocked`, with the ticked right fills of the day deleted in the same transaction). A cycle end and an
 * early sale that stops counting that the request did not accept stop the press with their ask; a store that no longer has a fill to delete is a stale
 * day. Nothing is done after the commit that could refuse the day.
 * `ctx.later`: the body's days after `day`, carried by an ask; `ctx.settledInPress`: the days this press settled, which this one adds itself to.
 */
export async function ibAssumedDay(
  run: IbRunRow, read: WriteRead, day: string, group: PressGroup, accept: PressAccept | null, deps: IbPendingDeps,
  ctx: { settledInPress: Set<string>; later: readonly string[] },
): Promise<DayCounts> {
  const rebuilt = await ibViewGroups(read.run, deps, read.parts, [day])
  checkTicks(rebuilt, [group])
  const assumed = assumedDayOf(read.parts, day)
  if (assumed === null || group.settle === null) throw new DayStale()

  const ticked = tickedOf(group)
  const earlier = earlierUnsettled(read.parts, day, ctx.settledInPress)
  if (earlier !== null) {
    throw new DayRefused(heldBy(new Map([[ticked[0]!, 'ib-settle-oldest-first']]), ticked).map((r): RefusedKey => (r.error === 'ib-settle-oldest-first' ? { ...r, on: earlier } : r)), 'ib-settle-oldest-first')
  }

  const fills = assumedSettleFills(read.run, assumed, group.settle.filled)
  const deleteIds = group.delete.map(idOf).sort((a, b) => a - b)
  const accepted = accept !== null && accept.day === day ? accept : null
  try {
    await settleByHandLocked(read, day, fills, deps, acceptOf(accepted), deleteIds)
  } catch (e) {
    const ask = askOf(e, day, ctx.later)
    if (ask !== null) throw ask
    if (e instanceof IbDayChangedError) throw new DayStale()
    if (e instanceof IbCycleEndBlockedError) throw new DayRefused(ticked.map((key): RefusedKey => ({ key, error: e.kind })), e.kind)
    if (!(e instanceof DomainError)) throw e
    throw new DayRefused(heldBy(new Map([[ticked[0]!, e.kind]]), ticked).map((r) => (e instanceof IbClosedAfterError && r.error === e.kind ? { ...r, closedOn: e.closedOn } : r)), e.kind)
  }
  ctx.settledInPress.add(day)
  return { booked: fills.length, deleted: deleteIds.length, cleared: 0, applied: 0, settled: 1 }
}
