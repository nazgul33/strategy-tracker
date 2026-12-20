// Wire shapes of the waiting screenshot fills of an IB run (apps/server/src/domain/ib/{pending-list,pending-labels}.ts). Prices are myriadth strings, a fee is cents.
import type { IbAssumedOutcome } from './api.ib.assumed.types';
import type { IbOrderKind, IbOrderType, IbSide } from './api.ib.types';

/** How a waiting row stands against the orders sent for its day; computed on every read, never stored. */
export type IbPendingLabel = 'as-expected' | 'differs' | 'already-booked' | 'not-expected' | 'no-orders' | 'not-checked';

/** The order a row matches (or that a booked fill answers), with what was sent and what the day's close implied for it. */
export interface IbPendingOrderDto {
  side: IbSide;
  type: IbOrderType;
  kind: IbOrderKind;
  /** null for a market-on-close order. */
  price: string | null;
  shares: number;
  /** What the day's close implied for the order; never `booked` (a booked fill is a label, not an outcome). null on a day whose close is not stored yet: the row only names its order. */
  outcome: Exclude<IbAssumedOutcome, 'booked'> | null;
  fillPrice: string | null;
}

/** USD strings; a blank or missing fee is left to the server at confirm. */
export interface IbPendingInput {
  side: IbSide;
  shares: number;
  price: string;
  fee?: string;
  filledOn: string;
  /** The order the fill answers; null clears it (the row books the matched order's kind). Left out, the server stores null. */
  orderKind?: IbOrderKind | null;
}
