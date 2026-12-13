// Wire shapes of the cycle-end refusals and the settle record of the IB routes (apps/server/src/domain/ib/cycle-end*.ts, settle*.ts).
import type { IbFillInput, IbOrderKind, IbSide } from './api.ib.types';

/**
 * What a write may carry: the token of the cycle-end warning the owner accepted, the day "Confirm all" named, the early-loss flag and the
 * `rebookLater` flag (only when true; a typed fill's add, edit or delete that would end the cycle before booked fills moves them into the next cycle).
 * `alsoFills` (a typed fill's add only, never with `rebookLater`): the day's other fills, booked in the same write; they carry the main fill's date.
 */
export interface IbAccept {
  acceptCycleEnd?: string;
  acceptCycleEndOn?: string;
  acceptEarlyLoss?: boolean;
  rebookLater?: boolean;
  alsoFills?: Omit<IbFillInput, 'filledOn'>[];
}

/** The days a write that ends a cycle books at the same time, with the fills that are assumed for them (prices are myriadth strings). */
export interface IbCycleEndBookDto {
  date: string;
  fills: { side: IbSide; kind: IbOrderKind; shares: number; price: string }[];
}

/** The body of a 409 `ib-cycle-ends`. */
export interface IbCycleEndDto {
  endsOn: string;
  seq: number;
  book: IbCycleEndBookDto[];
  /** Names the end and its book: Accept sends it back, and the server answers the warning again when the run changed. */
  token: string;
  /** The trade dates of the orders sent for the ending cycle on or after the end morning; they belong to the next cycle. */
  leaves: string[];
  /** Only for a `rebookLater` write: the ids of the later fills that move into the next cycle with it. */
  later?: number[];
}

/** The body of a 422 `ib-cycle-end-blocked`: the days that cannot be booked as assumed yet. */
export interface IbCycleEndBlockedDto {
  endsOn: string;
  seq: number;
  days: { date: string; why: 'flagged' | 'wait-close' | 'sale-before-close' | 'rows-waiting'; flag?: string }[];
}

/** The newest settle record of a run's latest cycle: what the Undo offers to take back. */
export interface IbLastSettleDto {
  id: number;
  how: 'assumed' | 'manual' | 'close';
  days: string[];
  fills: number;
  at: string;
  undoable: boolean;
  blockedBy: 'ended-cycle' | 'later-entry' | 'ends-cycle' | 'books' | null;
}
