// Fixtures of an IB run's cycle view, as the mockup's view B draws it: cycle 3 running, cycles 2 and 1 ended. Wire-shaped, pure data.
import type { IbRunCycleDto, IbRunDayDetailDto, IbRunDayDto } from '../api.ib.cycles.types';
import type { IbAssumedDayDto } from '../api.ib.types';
import { IB_ORDERS, ibLog } from './ib';

const cycle = (seq: number, over: Partial<IbRunCycleDto>): IbRunCycleDto => ({
  id: seq,
  seq,
  startDate: '2026-06-01',
  endDate: null,
  poolCents: 1_000_000,
  surplusCents: 0,
  splits: 20,
  volatilityPpm: 200_000,
  costPpm: 700,
  feesCents: 0,
  realizedCents: 0,
  ended: false,
  laterSplits: [],
  days: 0,
  highestT: null,
  reverseDays: 0,
  ...over,
});

/** Newest first. */
export const IB_RUN_CYCLES: IbRunCycleDto[] = [
  cycle(3, { startDate: '2026-10-21', days: 29, highestT: '6.214', feesCents: 410 }),
  cycle(2, { startDate: '2026-08-04', endDate: '2026-10-20', days: 55, highestT: '17.905', feesCents: 2_460, realizedCents: 103_315, ended: true }),
  cycle(1, { startDate: '2026-06-01', endDate: '2026-08-03', days: 44, highestT: '8.117', feesCents: 1_520, realizedCents: 38_890, ended: true }),
];

/** The two parts of a day, fixed at `limitAt` and `closeAt`. */
const parts = (limitAt: string, closeAt: string = limitAt): IbRunDayDto['sent'] =>
  (['limit', 'close'] as const).map((part) => ({ part, at: part === 'limit' ? limitAt : closeAt, price: '384000', source: 'premarket' }));

const day = (date: string, over: Partial<IbRunDayDto>): IbRunDayDto => ({
  date,
  cycleSeq: 3,
  headKind: 'morning',
  kind: 'first-half',
  reverseDay: null,
  t: '5.301',
  refPrice: '384000',
  refSource: 'premarket',
  close: '381000',
  sent: parts('2026-12-01T09:30:00.000Z'),
  cancelled: false,
  filled: { booked: null, assumed: null, flag: null, early: null, notCountedYet: false, orderDay: false },
  shares: 41,
  avg: '378900',
  cashCents: 844_531,
  ...over,
});

const NONE = { booked: null, assumed: null, flag: null, early: null, notCountedYet: false, orderDay: false };

/** Cycle 3's days, newest first. */
export const IB_RUN_DAYS: IbRunDayDto[] = [
  day('2026-12-02', { t: '6.214', refPrice: '380200', close: null, filled: { ...NONE, notCountedYet: true } }),
  day('2026-12-01', {
    headKind: 'resend',
    // A day sent before the stored plan, sent again with other close orders.
    sent: parts('2026-12-01T09:30:00.000Z', '2026-12-01T16:00:00.000Z'),
    filled: { ...NONE, assumed: { bought: 6, sold: 0, takeProfit: null } },
  }),
  day('2026-11-30', { t: '4.388', refPrice: '377500', close: '372000', shares: 35, avg: '378600', cashCents: 867_407, filled: { ...NONE, booked: { bought: 6, sold: 0 } } }),
];

const ASSUMED_DAY: IbAssumedDayDto = {
  date: '2026-12-01',
  close: '381000',
  high: '385000',
  flag: null,
  open: true,
  rows: IB_ORDERS.map((o, i) => ({
    ...o,
    outcome: i === 0 ? ('filled' as const) : ('not-filled' as const),
    fillPrice: i === 0 ? '381000' : null,
    feeCents: i === 0 ? 5 : null,
    place: i === 0 ? ('close' as const) : null,
    seen: null,
  })),
};

// The resend carried other orders than the morning row: one ladder row fewer.
const MORNING = ibLog({ id: 31, tradeDate: '2026-12-01', kind: 'morning', createdAt: '2026-12-01 04:30:00', orders: IB_ORDERS.filter((_, i) => i !== 4) });
const RESEND = ibLog({ id: 32, tradeDate: '2026-12-01', kind: 'resend', createdAt: '2026-12-01 11:00:00' });

/** 2026-12-01 of cycle 3: the 04:30 row and the 11:00 resend (the head), an open assumed day. */
export const IB_RUN_DAY_DETAIL: IbRunDayDetailDto = {
  date: '2026-12-01',
  cycleSeq: 3,
  rows: [
    { ...MORNING, at: '2026-12-01T09:30:00.000Z' },
    { ...RESEND, at: '2026-12-01T16:00:00.000Z' },
  ],
  headId: 32,
  assumed: ASSUMED_DAY,
  open: true,
  fills: [],
  notCountedYet: false,
  fixed: null,
};
