// Wire shapes of the fills and corrections of an IB run, and of the bodies that create a run, a fill or a correction
// (apps/server/src/domain/ib/entry-views.ts, booking.ts, corrections.ts). Re-exported from api.ib.types.ts.
import type { IbDayPartDto } from './api.ib.assumed.types';
import type { IbSettingsDto, IbSide } from './api.ib.types';

export interface IbFillDto {
  id: number;
  side: IbSide;
  shares: number;
  price: string;
  fee: number;
  filledOn: string;
  /** `assumed` for a fill booked from the assumption ("Filled as assumed"). */
  source: 'manual' | 'capture' | 'assumed' | 'broker';
  /** The price of the order the fill is for, when it is known. */
  orderPrice: string | null;
  orderKind: string | null;
  /** Where in its day the fill is. */
  dayPart: IbDayPartDto;
  createdAt: string;
  cycleSeq: number;
}

export interface IbCorrectionDto {
  id: number;
  kind: 'split' | 'manual' | 'none' | 'cash';
  effectiveOn: string;
  ratioNum: number | null;
  ratioDen: number | null;
  shares: number | null;
  avgPrice: string | null;
  amountCents: number | null;
  note: string | null;
  createdAt: string;
  cycleSeq: number;
  /** True for the current answer to a recorded split, which can be taken back. */
  answersSplit: boolean;
  /** That answer is a split whose ratio is not the recorded one. */
  ratioMismatch: boolean;
  /** The recorded ratio of the split this correction is the current answer to (any answer, not only a mismatch); null for any other correction. */
  recordedRatio: { ratioNum: number; ratioDen: number } | null;
}

/** `brokerAccountId` is the stored broker account the run trades on; left out for mPOP (screenshots). */
export type IbCreateInput = { name: string; ticker: string; poolCents: number } & Partial<IbSettingsDto> & { costPpm?: number; brokerAccountId?: number };

/** Prices and fees are USD strings ("71.80"); a blank or missing fee is left to the server (the cycle's cost rate). */
export interface IbFillInput {
  side: IbSide;
  shares: number;
  price: string;
  fee?: string;
  filledOn: string;
  orderKind?: string;
  /**
   * The fill happened after the close: only a take-profit fill of a run whose take-profit is `normal` has the box. The server places the fill
   * from it whenever it is present (true or false) and keeps a stored fill's place when it is left out, so an edit sends it only when the owner changed the box.
   */
  afterClose?: boolean;
}

/**
 * The four bodies of POST /corrections. A `split` answers the split recorded for its date, whose ratio it takes.
 * A "none" answer to a split hold may leave its date out.
 */
export type IbCorrectionInput =
  | { kind: 'split'; effectiveOn: string; note?: string }
  | { kind: 'manual'; effectiveOn: string; shares: number; avgPrice: string; amountCents?: number; note?: string }
  | { kind: 'cash'; amountCents: number; note?: string }
  | { kind: 'none'; effectiveOn?: string; note?: string };
