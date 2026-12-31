import type { IbOrderDto } from './api.ib.types';

/** The price a part was fixed at. `at`: epoch seconds, null when it was not kept; `candle`: only for the source `candle`. */
export interface IbPlanPriceDto {
  price: string;
  source: 'premarket' | 'regular' | 'candle' | 'last-close' | 'provisional-close';
  at: number | null;
  candle: { size: '30m' | '1h'; startAt: number } | null;
}

export interface IbFixedPartDto {
  part: 'limit' | 'close';
  /** null: the stored orders cannot be read. */
  orders: IbOrderDto[] | null;
  price: IbPlanPriceDto | null;
  /** Epoch seconds. */
  fixedAt: number;
}

/** What is fixed for the plan's day. */
export interface IbFixedDayDto {
  date: string;
  parts: IbFixedPartDto[];
  differs: ('limit' | 'close')[];
  cancelled: { cause: 'split'; splitOn: string } | { cause: 'pause' } | null;
}
