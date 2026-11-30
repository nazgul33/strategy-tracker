// Wire shapes of the assumed days of an IB run and of the two ways to settle them (apps/server/src/domain/ib/{assumed-views,settle}.ts).
// Re-exported from api.ib.types.ts.
import type { IbFillInput, IbOrderKind, IbOrderType, IbRemark, IbSide } from './api.ib.types';

export type IbAssumedOutcome = 'filled' | 'not-filled' | 'uncertain' | 'not-placed' | 'booked';
export type IbAssumedFlag = 'misfit' | 'old-cycle' | 'no-close' | 'bad-log';

/** A sent order with what its day's close implies for it. `booked`: a take-profit fill the owner booked stands in for the order. */
export interface IbAssumedRowDto {
  side: IbSide;
  type: IbOrderType;
  kind: IbOrderKind;
  price: string | null;
  shares: number;
  remarks: IbRemark[];
  outcome: IbAssumedOutcome;
  /** Both null unless the row is filled. */
  fillPrice: string | null;
  feeCents: number | null;
}

/** A day whose fills are assumed. A flagged day counts as nothing filled; `close` is null only on a flagged day. */
export interface IbAssumedDayDto {
  date: string;
  close: string | null;
  high: string | null;
  flag: IbAssumedFlag | null;
  /** False for a listed day with nothing assumed filled and no flag. */
  open: boolean;
  rows: IbAssumedRowDto[];
}

/** A fill of "Edit and book": its date is the day being booked. */
export type IbSettleFillInput = Omit<IbFillInput, 'filledOn'>;

/** The answer to "Filled as assumed": the days booked with their fill counts, and the flagged days it left. */
export interface IbSettleResultDto {
  days: { date: string; fills: number }[];
  left: { date: string; flag: IbAssumedFlag }[];
  fillIds: number[];
  /** The orders changed and were sent to Telegram (a row was logged and a notice recorded; not a promise of delivery). */
  resent: boolean;
}

/** The answer to "Edit and book". */
export interface IbSettleByHandDto {
  ids: number[];
  resent: boolean;
}
