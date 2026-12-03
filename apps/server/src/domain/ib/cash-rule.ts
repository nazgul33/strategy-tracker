import type { ISODate } from '@st/core'
import { countedFillsOf, type IbAssumption } from './assumed'
import { cycleFillRows, type IbParts } from './load'
import type { IbCycleRow } from './repo-types'

/** A booked buy fill of the cycle (`cycleFillRows`) or a buy among the assumed fills that count (`countedFillsOf(a)`). */
export function cycleHasBuy(parts: IbParts, cycle: IbCycleRow, a: IbAssumption): boolean {
  return cycleFillRows(parts, cycle).some((f) => f.side === 'buy') || countedFillsOf(a).some((f) => f.side === 'buy')
}

/**
 * The date a new cash correction is stored with (the cycle's start), or null when it is refused (`ib-cash-after-buy`): while the cycle waits
 * to be settled (`waiting`, ensureCycle's) or has a buy. Whatever the run's status. A cycle that ended with no funds has bought: null.
 */
export function cashLanding(parts: IbParts, cycle: IbCycleRow, a: IbAssumption, waiting: boolean): ISODate | null {
  return waiting || cycleHasBuy(parts, cycle, a) ? null : cycle.startDate
}
