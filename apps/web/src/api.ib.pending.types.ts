// Wire shapes of the waiting screenshot fills of an IB run (apps/server/src/domain/ib/{pending,pending-labels}.ts,
// apps/server/src/http/routes/ib-pending.ts). Prices are myriadth strings, a fee is cents.
import type { IbAssumedOutcome } from './api.ib.assumed.types';
import type { IbCycleEndBlockedDto, IbCycleEndDto, IbOrderKind, IbOrderType, IbSide } from './api.ib.types';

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

export interface IbPendingDto {
  id: number;
  captureId: number;
  side: IbSide;
  shares: number;
  price: string;
  /** null = computed from the cycle's cost rate when it is confirmed. */
  fee: number | null;
  filledOn: string;
  /** false = the screenshot showed no date and the reading day was used. */
  dateRead: boolean;
  dateAfterToday: boolean;
  /** Price of the fill it may duplicate: the stored mark, or one worked out when the list is read. */
  dupPrice: string | null;
  /** The order price read from the screenshot; null when it had none. */
  orderPrice: string | null;
  hasImage: boolean;
  /** The row's screenshot is kept for review: a reject or an edited confirm of this row asks nothing about keeping. */
  imageKept: boolean;
  /** True when the owner changed the row's side, shares, price, date or fee since it arrived. */
  edited: boolean;
  createdAt: string;
  label: IbPendingLabel;
  order: IbPendingOrderDto | null;
  /** Dated in a cycle that has ended: it can no longer be booked (Edit and Reject stay). */
  cycleClosed: boolean;
  /** The order kind the owner saved on the row; null for none. Labels do not read it. */
  orderKind: IbOrderKind | null;
  /** The kind a confirm books: the saved kind, else the matched order's kind, else none. */
  bookKind: IbOrderKind | null;
  /** The row's day was settled with "Edit and book": Confirm all leaves the row. */
  settledByHand: boolean;
  /** The shares already booked for the order this marked row re-reads with more shares; null for none. A hint only. */
  grownFrom: number | null;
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

export interface IbConfirmAllResult {
  confirmed: number;
  /** `closedOn` comes with `ib-run-closed-after`: the day the run was closed. */
  refused: { id: number; error: string; by?: number; closedOn?: string }[];
  skippedDuplicates: number;
  skippedUndated: number;
  skippedLabel: number;
  skippedSettledByHand: number;
  skippedClosedCycle: number;
  /** The press stopped at this day: booking it ends the cycle, and the owner has not accepted that. */
  cycleEnds: ({ date: string } & IbCycleEndDto) | null;
  /** The first day whose end could not be booked (earlier days must be settled first). */
  cycleEndBlocked: { date: string; days: IbCycleEndBlockedDto['days'] } | null;
  resent: boolean;
  /** A chat got the orders that were sent again. */
  delivered: boolean;
}
