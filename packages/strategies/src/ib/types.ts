import type { ISODate } from '@st/core'
import type { IbReverseSchedule } from './reverse'
import type { IbDayPlace } from './take-profit'

export const INFINITE_BUYING = 'infinite-buying'
export const IB_ENGINE_VERSION = 6

export type IbSplits = 20 | 30 | 40
export type IbTakeProfitType = 'normal' | 'loc'

export interface IbShaping {
  takeProfitPpm: number
  takeProfitType: IbTakeProfitType
  acceptancePpm: number
  firstBigPpm: number
  midBigPpm: number
  ladderCoverPpm: number
  ladderMaxRows: number
}
export interface IbSettings extends IbShaping {
  splits: IbSplits
  poolCents: number
  volatilityPpm: number
  compounding: boolean
  /** Tenths; null or absent: N − 1 of the cycle's own N. */
  reverseAboveTenths?: number | null
  /** Absent: off. */
  reverseOnPrice?: boolean
}

export function defaultIbSettings(ticker: string, poolCents: number): IbSettings {
  const soxl = ticker.trim().toUpperCase() === 'SOXL'
  return {
    splits: 40,
    poolCents,
    volatilityPpm: soxl ? 200_000 : 150_000,
    compounding: false,
    takeProfitPpm: soxl ? 200_000 : 150_000,
    takeProfitType: 'normal',
    acceptancePpm: 300_000,
    firstBigPpm: 100_000,
    midBigPpm: 150_000,
    ladderCoverPpm: 300_000,
    ladderMaxRows: 30,
  }
}

export interface IbFrac { num: bigint; den: bigint }
export interface IbCycleParams {
  startDate: ISODate; poolCents: number; surplusCents: number; splits: IbSplits; volatilityPpm: number; costPpm: number
  /** Absent: N − 1 on every morning. */
  reverse?: IbReverseSchedule
}
/** `place`: where in its day the fill happened (absent: at the close). Within a day the books apply fills in that order, then by id. */
export interface IbFill { id: number; side: 'buy' | 'sell'; shares: number; price: bigint; feeCents: number; filledOn: ISODate; place?: IbDayPlace }
export type IbCorrection =
  | { id: number; kind: 'split'; effectiveOn: ISODate; ratioNum: number; ratioDen: number }
  | { id: number; kind: 'manual'; effectiveOn: ISODate; shares: number; avgPrice: bigint; cashCents?: number }
  | { id: number; kind: 'cash'; effectiveOn: ISODate; amountCents: number }
  | { id: number; kind: 'none'; effectiveOn: ISODate }
export interface IbHold { fromDate: ISODate; toDate: ISODate | null }
export interface IbClose { date: ISODate; close: bigint }
/**
 * A recorded split of the ticker. `adjusted`: the stored closes are adjusted for it (a provider's split); false for a split
 * the owner entered, whose closes are stored as traded. `denied`: the run says it did not happen.
 */
export interface IbPriceSplit { effectiveOn: ISODate; ratioNum: number; ratioDen: number; adjusted: boolean; denied: boolean }

export interface IbBooks { shares: number; avg: bigint; cashCents: number; feesCents: number; realizedCents: number; buys: number; sells: number; t: IbFrac }

export type IbMode = 'normal' | 'reverse'
export type IbDayKind = 'first-buy' | 'first-half' | 'second-half' | 'reverse' | 'held' | 'cycle-ended'
export type IbWarning = 'forced-minimum' | 'no-cash' | 'missing-close' | 'short-closes' | 'gap-closes'
export interface IbMorning {
  date: ISODate
  kind: IbDayKind
  books: IbBooks
  t: IbFrac
  mode: IbMode
  reverseDay: number
  reverseEnteredOn: ISODate | null
  reverseReason: 't' | 'price' | null
  /** The threshold, in tenths, that applied to this morning; ibReplay always sets it (absent only in hand-built values: (splits − 1) × 10). */
  reverseAboveTenths?: number
  /** The price trigger that applied to this morning. */
  reverseOnPrice: boolean
  lastClose: bigint | null
  prevCloses: bigint[]
  /** True when a trading day lies missing between the first of prevCloses and the day before this morning. */
  gapCloses?: boolean
  warnings: IbWarning[]
}
