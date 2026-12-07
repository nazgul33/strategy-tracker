// Assumed-day fixtures of an IB run (wire-shaped, like testing/ib.ts whose run they continue). The run sent orders on
// 2026-12-07, 08 and 09 and none of those days is booked; the order day is 2026-12-10.
import type { IbAssumedDayDto, IbAssumedRowDto, IbRunDetailDto, IbSettleResultDto } from '../api.ib.types';
import { IB_DETAIL, ibPlan } from './ib';

const row = (over: Partial<IbAssumedRowDto>): IbAssumedRowDto => ({
  side: 'buy',
  type: 'loc',
  kind: 'main',
  price: null,
  shares: 1,
  remarks: [],
  outcome: 'not-filled',
  fillPrice: null,
  feeCents: null,
  place: null,
  seen: null,
  ...over,
});

const ladder = (price: string, over: Partial<IbAssumedRowDto> = {}): IbAssumedRowDto => row({ kind: 'ladder', price, ...over });

/** The limit sell the close did not reach: uncertain, counted as not filled. */
export const IB_ROW_UNCERTAIN: IbAssumedRowDto = row({ side: 'sell', type: 'limit', kind: 'take-profit', price: '730400', shares: 6, outcome: 'uncertain' });

/**
 * 2026-12-07 closed at 60.00 with a high of 61.20: the two buys at or above the close fill at it (fees at 0.07%), three
 * ladder rows do not, the fourth was outside the acceptance range, the quarter sell does not and the take profit is uncertain.
 */
export const IB_DAY_FILLED: IbAssumedDayDto = {
  date: '2026-12-07',
  close: '600000',
  high: '612000',
  flag: null,
  open: true,
  rows: [
    row({ price: '718000', shares: 3, outcome: 'filled', fillPrice: '600000', feeCents: 13 }),
    row({ kind: 'average', price: '608600', shares: 5, outcome: 'filled', fillPrice: '600000', feeCents: 21 }),
    ladder('555500'),
    ladder('500000'),
    ladder('454500'),
    ladder('400000', { remarks: ['below-range'], outcome: 'not-placed' }),
    row({ side: 'sell', kind: 'quarter', price: '718100', shares: 2 }),
    IB_ROW_UNCERTAIN,
  ],
};

/** 2026-12-08 has no close stored: flagged, nothing assumed, no rows. */
export const IB_DAY_NO_CLOSE: IbAssumedDayDto = { date: '2026-12-08', close: null, high: null, flag: 'no-close', open: true, rows: [] };

/** 2026-12-08 as a day the books cannot carry: its rows say what the close of 55.00 implies (a market-on-close sell of 4). */
export const IB_DAY_MISFIT: IbAssumedDayDto = {
  date: '2026-12-08',
  close: '550000',
  high: null,
  flag: 'misfit',
  open: true,
  rows: [
    row({ side: 'sell', type: 'moc', kind: 'reverse-sell', shares: 4, outcome: 'filled', fillPrice: '550000', feeCents: 15 }),
    ladder('500000'),
  ],
};

/** 2026-12-09, the day before the order day, closed at 65.00 with no high stored: nothing is assumed filled, so it is not open. */
export const IB_DAY_QUIET: IbAssumedDayDto = {
  date: '2026-12-09',
  close: '650000',
  high: null,
  flag: null,
  open: false,
  rows: [row({ price: '600000', shares: 3 }), IB_ROW_UNCERTAIN],
};

export const IB_ASSUMED_DAYS: IbAssumedDayDto[] = [IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET];

/** The run detail on 2026-12-10 with the given assumed days; `pendingCount` is the number of open ones. */
export function ibAssumedDetail(days: IbAssumedDayDto[] = IB_ASSUMED_DAYS, over: Partial<IbRunDetailDto> = {}): IbRunDetailDto {
  return {
    ...IB_DETAIL,
    today: '2026-12-10',
    fillDate: '2026-12-09',
    plan: ibPlan({ date: '2026-12-10', assumedDays: days }),
    pendingCount: days.filter((d) => d.open).length,
    ...over,
  };
}

/** "Filled as assumed" through 2026-12-09: two days booked, the flagged one left. */
export const IB_SETTLE_RESULT: IbSettleResultDto = {
  days: [
    { date: '2026-12-07', fills: 2 },
    { date: '2026-12-09', fills: 0 },
  ],
  left: [{ date: '2026-12-08', flag: 'no-close' }],
  fillIds: [31, 32],
  resent: false,
  delivered: false,
};
