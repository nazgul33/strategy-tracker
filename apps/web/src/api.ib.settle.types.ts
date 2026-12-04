// Wire shapes of the cycle-end refusals and the settle record of the IB routes (apps/server/src/domain/ib/cycle-end*.ts, settle*.ts).
import type { IbOrderKind, IbSide } from './api.ib.types';

/** What a write may carry: each flag goes into the body only when true. */
export interface IbAccept {
  acceptCycleEnd?: boolean;
  acceptEarlyLoss?: boolean;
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
}

/** The body of a 422 `ib-cycle-end-blocked`: the days that cannot be booked as assumed yet. */
export interface IbCycleEndBlockedDto {
  endsOn: string;
  seq: number;
  days: { date: string; why: 'flagged' | 'wait-close' | 'sale-before-close'; flag?: string }[];
}

/** The newest settle record of a run's latest cycle: what the Undo offers to take back. */
export interface IbLastSettleDto {
  id: number;
  how: 'assumed' | 'manual' | 'close';
  days: string[];
  fills: number;
  at: string;
  undoable: boolean;
  blockedBy: 'ended-cycle' | 'later-entry' | null;
}
