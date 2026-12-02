// Wire shapes of the Infinite Buying simulator under /api/ib/sims (apps/server/src/sim/ib-sim-types.ts, http/routes/ib-sim.ts).
// Cents are integers, prices are myriadth strings, T is the engine's 3-decimal text.
import type { IbAssumedDayDto, IbAssumedFlag, IbDayKind, IbExplainStep, IbLogStateDto, IbOrderDto, IbSeenDto, IbSettingsDto, IbSplits } from './api.ib.types';

/** The body of a simulation: the ticker, the range, the run's settings and the fee rate. */
export interface IbSimBody extends IbSettingsDto {
  ticker: string;
  from: string;
  to: string;
  costPpm: number;
}

export interface IbSimListItemDto {
  id: number;
  ticker: string;
  from: string;
  to: string;
  poolCents: number;
  resultCents: number;
  createdAt: string;
}

export interface IbSimFiguresDto {
  endValueCents: number;
  resultCents: number;
  cycles: number;
  cyclesEnded: number;
  days: number;
  /** The lowest day value less the starting pool, negative; null when no day was under the starting pool. */
  deepestLossCents: number | null;
  deepestLossOn: string | null;
  reverseDays: number;
  feesCents: number;
  first30mDay: string | null;
}

export interface IbSimCycleDto {
  seq: number;
  startDate: string;
  endDate: string | null;
  days: number;
  poolCents: number;
  surplusCents: number;
  splits: IbSplits;
  volatilityPpm: number;
  costPpm: number;
  highestT: string;
  reverseDays: number;
  feesCents: number;
  resultCents: number;
  ended: boolean;
}

export type IbSimTakeProfitDto =
  | { outcome: 'filled'; shares: number; place: 'before-close' | 'after-close'; seen: IbSeenDto | null }
  | { outcome: 'uncertain' };

/** `bought`: shares of the filled buy rows; `sold`: shares of the filled sell rows other than the limit take-profit; `takeProfit`: that row, null when none was placed. */
export interface IbSimFilledDto {
  bought: number;
  sold: number;
  takeProfit: IbSimTakeProfitDto | null;
}

export interface IbSimDayDto {
  date: string;
  cycleSeq: number;
  kind: IbDayKind;
  reverseDay: number;
  t: string;
  refPrice: string | null;
  refSource: 'premarket' | 'last-close' | null;
  candles: '30m' | '1h' | 'none';
  close: string | null;
  filled: IbSimFilledDto;
  /** The books at the end of the day: the next morning's. */
  shares: number;
  avg: string | null;
  cashCents: number;
  flag: IbAssumedFlag | null;
}

export interface IbSimDto {
  id: number;
  createdAt: string;
  ticker: string;
  from: string;
  to: string;
  firstDay: string;
  lastDay: string;
  settings: IbSettingsDto;
  costPpm: number;
  engineVersion: number;
  figures: IbSimFiguresDto;
  stopReason: 'no-funds' | null;
  stoppedOn: string | null;
  cycles: IbSimCycleDto[];
}

export interface IbSimDayDetailDto extends IbSimDayDto {
  state: IbLogStateDto;
  orders: IbOrderDto[];
  explain: IbExplainStep[];
  assumed: IbAssumedDayDto | null;
  assumedExplain: IbExplainStep[];
}
