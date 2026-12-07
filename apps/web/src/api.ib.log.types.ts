// Wire shapes of a day's log row and its check (apps/server/src/domain/ib/{day-log,log-check}.ts), re-exported by api.ib.types.ts.
import type { IbAssumedDayDto, IbEarlyDto } from './api.ib.assumed.types';
import type { IbSplitBlockDto, IbSplitMismatchDto } from './api.ib.split.types';
import type {
  IbAssumedSplitDto,
  IbExpectedSplitDto,
  IbExplainStep,
  IbLaterSplitDto,
  IbLogKind,
  IbOrderDto,
  IbPlanDto,
} from './api.ib.types';

/**
 * The plan as it was logged: without its orders and explanation, plus the cycle it belongs to.
 * `assumedSplits` is missing in a row logged before splits were assumed, `assumedDays` and `notCountedYet` in one logged before fills were, `waitingClose` in one logged before a wait for a close was told,
 * `expectedSplit` in one logged before the split calendar, `early` in one logged before the candles were read, `splitBlock` and `splitMismatches` in one
 * logged before split holds were worded.
 */
export type IbLogStateDto = Omit<
  IbPlanDto,
  'orders' | 'explain' | 'assumedSplits' | 'assumedDays' | 'notCountedYet' | 'waitingClose' | 'early' | 'expectedSplit' | 'splitBlock' | 'splitMismatches'
> & {
  cycleSeq: number;
  assumedSplits?: IbAssumedSplitDto[];
  assumedDays?: IbAssumedDayDto[];
  notCountedYet?: string | null;
  waitingClose?: string | null;
  early?: IbEarlyDto[];
  expectedSplit?: IbExpectedSplitDto | null;
  splitBlock?: IbSplitBlockDto | null;
  splitMismatches?: IbSplitMismatchDto[];
};

export interface IbLogDto {
  id: number;
  tradeDate: string;
  kind: IbLogKind;
  createdAt: string;
  engineVersion: number;
  state: IbLogStateDto;
  orders: IbOrderDto[];
  explain: IbExplainStep[];
  /** False for a row of an earlier cycle or of a closed run: the server refuses to check it (409 `ib-log-not-checkable`). */
  checkable: boolean;
  /** The later splits of the row's cycle. */
  laterSplits: IbLaterSplitDto[];
}

export interface IbLogFieldDiffDto {
  field: string;
  logged: string;
  now: string;
}

export interface IbLogCheckDto {
  same: boolean;
  fields: IbLogFieldDiffDto[];
  ordersChanged: boolean;
  now: IbPlanDto;
}
