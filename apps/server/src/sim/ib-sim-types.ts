import type { ISODate } from '@st/core'
import type { OHLCBar } from '@st/market-data'
import type { IbDayKind, IbSettings, IbSplits } from '@st/strategies/infinite-buying'
import type { IbAssumedFlag } from '../domain/ib/assumed'
import type { IbSeenView } from '../domain/ib/assumed-views'
import type { IbStoredClose } from '../domain/ib/load'
import type { IbCycleRow, IbFillRow, IbRunRow } from '../domain/ib/repo-types'
import type { SimBar } from '../domain/repo-types'
import type { SimCandleSize, SimDayCandles } from './ib-sim-prices'

export interface IbSimInput { ticker: string; from: ISODate; to: ISODate; settings: IbSettings; costPpm: number }
/** `daily`: ascending, the lead included; `candles`: ascending start, both sizes. */
export interface IbSimPrices { daily: readonly OHLCBar[]; candles: readonly SimBar[] }

export type IbSimTakeProfit =
  | { outcome: 'filled'; shares: number; place: 'before-close' | 'after-close'; seen: IbSeenView | null }
  | { outcome: 'uncertain' }
/** `bought`: shares of the filled buy rows; `sold`: shares of the filled sell rows other than the limit take-profit; `takeProfit`: the limit take-profit row (null: none that day, or not placed). */
export interface IbSimFilled { bought: number; sold: number; takeProfit: IbSimTakeProfit | null }

export interface IbSimDayLight {
  date: ISODate; cycleSeq: number; kind: IbDayKind; reverseDay: number; t: string
  refPrice: bigint | null; refSource: 'premarket' | 'last-close' | null; candles: SimCandleSize
  close: bigint | null; filled: IbSimFilled
  /** The books at the end of the day: the next morning's. */
  shares: number; avg: bigint | null; cashCents: number
  /** 'no-close': a trading day with sent orders and no daily bar; 'misfit': the assumption's flag. */
  flag: IbAssumedFlag | null
}
export interface IbSimDayRecord extends IbSimDayLight {
  /** logRow's three texts, as a real run's daily log row has them. */
  stateJson: string; ordersJson: string; explainJson: string
  /** wire(IbAssumedDayView) of the day, null when nothing was judged; and wire(assumedExplain([that view])), '[]' when none. */
  assumedJson: string | null; assumedExplainJson: string
}
export interface IbSimResult {
  firstDay: ISODate; lastDay: ISODate
  days: IbSimDayRecord[]; cycles: IbCycleRow[]; fills: IbFillRow[]
  stop: { reason: 'no-funds'; on: ISODate } | null
}

export interface IbSimFigures {
  endValueCents: number; resultCents: number; cycles: number; cyclesEnded: number; days: number
  /** The lowest day value less the starting pool, negative; null when no day was under the starting pool. */
  deepestLossCents: number | null; deepestLossOn: ISODate | null
  reverseDays: number; feesCents: number; first30mDay: ISODate | null
}
export interface IbSimCycleRecord {
  seq: number; startDate: ISODate; endDate: ISODate | null; days: number; poolCents: number; surplusCents: number
  splits: IbSplits; volatilityPpm: number; costPpm: number; highestT: string; reverseDays: number; feesCents: number; resultCents: number; ended: boolean
}

export interface SimState {
  run: IbRunRow; cycles: IbCycleRow[]; fills: IbFillRow[]
  /** Every daily bar of the read as stored closes (close and high), ascending. */
  closes: IbStoredClose[]
  candles: Map<ISODate, SimDayCandles>
  nextFillId: number; nextSentId: number
}
