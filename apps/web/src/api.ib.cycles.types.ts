// Wire shapes of an IB run's cycle view under /api/ib/runs/:id/cycles (apps/server/src/domain/ib/{cycle-days,cycle-day-detail}.ts,
// http/routes/ib-cycles.ts). Instants are ISO strings, prices myriadth strings.
import type { IbFixedDayDto, IbPlanPriceDto } from './api.ib.fixed.types';
import type { IbSimFilledDto } from './api.ib.sim.types';
import type { IbAssumedDayDto, IbAssumedFlag, IbCycleDto, IbDayKind, IbFillDto, IbLogDto, IbLogKind, IbOrderDto, IbSeenDto } from './api.ib.types';

/** A cycle as `IbCycleDto` has it plus the figures of its days; `highestT` is null for a cycle with no day that has a T. */
export interface IbRunCycleDto extends IbCycleDto {
  days: number;
  highestT: string | null;
  reverseDays: number;
}

/** What filled on a day: the cycle's booked fills dated that day, the assumption (an open assumed day of the latest cycle), the day's flag and an early take-profit. */
export interface IbRunDayFilledDto {
  booked: { bought: number; sold: number } | null;
  assumed: IbSimFilledDto | null;
  flag: IbAssumedFlag | null;
  early: { shares: number; seen: IbSeenDto } | null;
  notCountedYet: boolean;
  /** The latest cycle's order day with a stored part and no cancel: the orders are out and nothing has filled yet. */
  orderDay: boolean;
}

export interface IbRunDayDto {
  date: string;
  cycleSeq: number;
  headKind: IbLogKind | null;
  kind: IbDayKind | null;
  reverseDay: number | null;
  t: string | null;
  refPrice: string | null;
  refSource: string | null;
  close: string | null;
  /** The parts of the day's stored orders, `limit` first: when each was fixed and the price it was planned on. */
  sent: { part: 'limit' | 'close'; at: string; price: string | null; source: IbPlanPriceDto['source'] | null }[];
  /** The day's orders are void: cancelled by a split or by the owner's pause. */
  cancelled: boolean;
  filled: IbRunDayFilledDto;
  /** The books of the next trading morning. */
  shares: number;
  avg: string | null;
  cashCents: number;
}

export interface IbRunDayDetailDto {
  date: string;
  cycleSeq: number;
  /** Every row of the day, ascending id. */
  rows: (IbLogDto & { at: string })[];
  /** The row shown first: the newest sent row, else the newest. */
  headId: number | null;
  assumed: IbAssumedDayDto | null;
  /** The assumed day is open: it is settled on the Pending tab. */
  open: boolean;
  fills: IbFillDto[];
  notCountedYet: boolean;
  /** The day's stored parts and cancel mark, `differs` always empty; null with neither. */
  fixed: IbFixedDayDto | null;
  /** The day's cancelled order lists, `fixedAt` in epoch seconds; absent from an older server. */
  voided?: IbVoidedListDto[];
}

export interface IbVoidedListDto {
  n: number;
  fixedAt: number;
  orders: IbOrderDto[];
}
