import type { ISODate } from '@st/core'
import type { RawFill } from '@st/ingest'
import { VR_CYCLE_DAYS, addDays } from '@st/strategies/value-rebalancing'
import { readOfFill, withoutRow, type IntakeCall } from '../capture-reads'
import type { IntakeReads, NewCaptureRead, ReadCites } from '../vision-records-types'
import { knownOrderPrice, type VrExisting } from './capture-match'
import type { VrCaptureMatch } from './capture-identity'
import type { VrCycleRow } from './repo-types'

/** What a drop was matched against: the entry's kind (VR's mark kinds), id, day, shares, price and known order price. */
export const citeOf = (e: VrExisting): ReadCites => ({ kind: e.kind, id: e.id ?? null, day: e.filledOn, shares: e.shares, price: e.price, orderPrice: knownOrderPrice(e.orderPrice) })

/** The last day of a cycle: the day before its next scheduled start. */
const cycleEnd = (c: Pick<VrCycleRow, 'scheduledStart'>): ISODate => addDays(c.scheduledStart, VR_CYCLE_DAYS - 1)

/**
 * The last day a set-aside read is listed, null when it never is. A fill with no date read is dated today, as the intake dates its row. The day a cycle
 * spans: that cycle's last day. A day after the newest cycle's last day (the run is held past its due day while rows wait, so the cycle that will hold
 * the fill has not opened): the anchored schedule projected forward, the first cycle end (`scheduledStart` + 14 k + 13) not before the day; a later
 * re-anchoring roll can only start later. A past day no cycle spans (before the first cycle, or in a gap) is never listed, like one inside an ended cycle.
 * A run with no cycle yet lists a fill dated today or later for a cycle's length from today.
 */
export function setAsideUntilOf(day: ISODate | null, cycles: readonly Pick<VrCycleRow, 'seq' | 'scheduledStart' | 'startDate'>[], today: ISODate): ISODate | null {
  const at = day ?? today
  const newest = [...cycles].sort((a, b) => b.seq - a.seq)[0]
  if (newest === undefined) return at < today ? null : addDays(today, VR_CYCLE_DAYS - 1)
  const spanning = cycles.find((c) => at >= c.startDate && at <= cycleEnd(c))
  if (spanning !== undefined) return cycleEnd(spanning)
  if (at <= cycleEnd(newest)) return null
  let end = cycleEnd(newest)
  while (end < at) end = addDays(end, VR_CYCLE_DAYS)
  return end
}

/**
 * The reads of one screenshot: a row for each fill that became a waiting row (`matched`, in the order the rows are inserted), and for the others a
 * `duplicate` (an identity drop; it cites its entry), a `set-aside` (a guess drop; it cites its entry and is listed until `setAsideUntil`) or a `copy`
 * (a repeat within the screenshot).
 */
export function vrIntakeReads(
  call: IntakeCall, captureId: number, match: Pick<VrCaptureMatch, 'rows' | 'drops' | 'copies'>, cycles: readonly Pick<VrCycleRow, 'seq' | 'scheduledStart' | 'startDate'>[], today: ISODate,
): IntakeReads {
  const dropped = match.drops.map(({ fill, entry, by }): NewCaptureRead => {
    const cites = { cites: citeOf(entry) }
    if (by === 'identity') return withoutRow(readOfFill(fill, call, captureId, 'duplicate', cites))
    return withoutRow({ ...readOfFill(fill, call, captureId, 'set-aside', cites), setAsideUntil: setAsideUntilOf(fill.date ?? null, cycles, today) })
  })
  const copies = match.copies.map((fill: RawFill) => withoutRow(readOfFill(fill, call, captureId, 'copy')))
  return { ofRows: match.rows.map(({ fill }) => readOfFill(fill, call, captureId, 'row')), others: [...dropped, ...copies] }
}
