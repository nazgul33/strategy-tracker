// Wire shapes of the assumed days of an IB run and of the two ways to settle them (apps/server/src/domain/ib/{assumed-views,settle}.ts).
// Re-exported from api.ib.types.ts.
import type { IbFillInput, IbOrderDto, IbOrderKind, IbOrderType, IbRemark, IbSide } from './api.ib.types';

export type IbAssumedOutcome = 'filled' | 'not-filled' | 'uncertain' | 'not-placed' | 'booked';
export type IbAssumedFlag = 'misfit' | 'old-cycle' | 'no-close' | 'bad-log';

export type IbSessionDto = 'pre' | 'regular' | 'post';
/** Where in its day a fill is: a limit take-profit that filled in the pre-market or the regular session, every LOC and MOC fill, or one that filled after the close. */
export type IbDayPartDto = 'before-close' | 'close' | 'after-close';
/** Where the price of a take-profit was seen: a stored 30-minute candle (its start as an ISO instant and its session) or the day's high. */
export type IbSeenDto = { by: 'candle'; at: string; session: IbSessionDto } | { by: 'day-high' };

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
  /** Where in its day an assumed fill is, and where a take-profit's price was seen. Both null for a row that is not assumed filled; a log written before candles was read lacks them. */
  place: IbDayPartDto | null;
  seen: IbSeenDto | null;
  /** An uncertain take-profit: the day's high reached its price, but not while the order was live. Absent in a log written before it. */
  highReached?: boolean;
}

/**
 * `assumed`: the take-profit of the day is assumed filled and counts. `misfit`: its price was reached but the run's books do not hold with
 * the sale, so nothing is assumed. `booked`: a take-profit fill is booked for the day, which stands in for the order.
 */
export type IbEarlyWhy = 'assumed' | 'misfit' | 'booked';

/** A day whose close is not counted yet, whose take-profit the stored candles show reached. */
export interface IbEarlyDto {
  date: string;
  order: IbOrderDto;
  seen: Extract<IbSeenDto, { by: 'candle' }>;
  place: 'before-close' | 'after-close';
  why: IbEarlyWhy;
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
  /** Every order sent that day with its mark, in the order sent. Absent in a logged state and in a simulator day: read `rows` then. */
  book?: IbAssumedRowDto[];
}

/** A fill of "Edit and book": its date is the day being booked. */
export type IbSettleFillInput = Omit<IbFillInput, 'filledOn'>;

/** The answer to "Filled as assumed": the days booked with their fill counts, and the flagged days it left. */
export interface IbSettleResultDto {
  days: { date: string; fills: number }[];
  left: { date: string; flag: IbAssumedFlag }[];
  fillIds: number[];
  /** The orders changed and a row was logged (the orders were sent again). */
  resent: boolean;
  /** A chat got those orders; false with `resent` true: logged, not delivered. */
  delivered: boolean;
}

/** The answer to "Edit and book". */
export interface IbSettleByHandDto {
  ids: number[];
  resent: boolean;
  delivered: boolean;
}
