import type { ISODate } from '@st/core'
import type { IbAssumedFlag } from './assumed'

/** A day an accepted cycle end books as assumed, with its fills. */
export interface IbCycleEndBookDay { date: ISODate; fills: { side: 'buy' | 'sell'; kind: string; shares: number; price: bigint }[] }
export type IbCycleEndWhy = 'flagged' | 'wait-close' | 'sale-before-close'
/** A day before the end morning that cannot be booked, so that the end is refused. */
export interface IbCycleEndBlockedDay { date: ISODate; why: IbCycleEndWhy; flag?: IbAssumedFlag }
