// IB fixtures of the run page's lists: fills, corrections, cycles and the log check. Wire-shaped, pure data.
// The run is in its second cycle (started 2026-12-03); cycle 1 ended on 2026-12-02 with a loss.
import type { IbCorrectionDto, IbCycleDto, IbFillDto, IbLaterSplitDto, IbLogCheckDto } from '../api.ib.types';
import { IB_PLAN } from './ib';

export const IB_FILLS: IbFillDto[] = [
  {
    id: 12,
    side: 'buy',
    shares: 3,
    price: '718000',
    fee: 15,
    filledOn: '2026-12-08',
    source: 'manual',
    orderPrice: '718000',
    orderKind: 'main',
    dayPart: 'close',
    createdAt: '2026-12-08 21:30:00',
    cycleSeq: 2,
  },
  {
    id: 11,
    side: 'sell',
    shares: 2,
    price: '730000',
    fee: 10,
    filledOn: '2026-12-01',
    source: 'manual',
    orderPrice: null,
    orderKind: null,
    dayPart: 'close',
    createdAt: '2026-12-01 21:30:00',
    cycleSeq: 1,
  },
];

export const IB_CYCLES: IbCycleDto[] = [
  {
    id: 2,
    seq: 2,
    startDate: '2026-12-03',
    endDate: null,
    poolCents: 1_000_000,
    surplusCents: 0,
    splits: 20,
    volatilityPpm: 200_000,
    costPpm: 700,
    feesCents: 15,
    realizedCents: 0,
    ended: false,
    laterSplits: [],
  },
  {
    id: 1,
    seq: 1,
    startDate: '2026-11-02',
    endDate: '2026-12-02',
    poolCents: 800_000,
    surplusCents: 12_345,
    splits: 40,
    volatilityPpm: 150_000,
    costPpm: 250,
    feesCents: 1_234,
    realizedCents: -5_678,
    ended: true,
    laterSplits: [],
  },
];

/** A 2-for-1 split recorded for 2026-12-05, after cycle 1 ended on 2026-12-02. */
export const IB_LATER_SPLIT: IbLaterSplitDto = { effectiveOn: '2026-12-05', ratioNum: 2, ratioDen: 1 };

const correction = (over: Partial<IbCorrectionDto> & Pick<IbCorrectionDto, 'id' | 'kind' | 'effectiveOn'>): IbCorrectionDto => ({
  ratioNum: null,
  ratioDen: null,
  shares: null,
  avgPrice: null,
  amountCents: null,
  note: null,
  createdAt: '2026-12-08 10:00:00',
  cycleSeq: 2,
  answersSplit: false,
  ratioMismatch: false,
  recordedRatio: null,
  ...over,
});

/** Newest first: a 2-for-1 split that answers a recorded split, a shares-and-price fix, a withdrawal-like cash adjustment and a "no split" answer. */
export const IB_CORRECTIONS: IbCorrectionDto[] = [
  correction({ id: 4, kind: 'split', effectiveOn: '2026-12-05', ratioNum: 2, ratioDen: 1, note: 'SOXL 2 for 1', answersSplit: true }),
  correction({ id: 3, kind: 'manual', effectiveOn: '2026-12-04', shares: 190, avgPrice: '304300', note: 'matches the broker' }),
  correction({ id: 2, kind: 'cash', effectiveOn: '2026-12-03', amountCents: -1234, note: 'bank fee' }),
  correction({ id: 1, kind: 'none', effectiveOn: '2026-12-02' }),
];

/** The check of the logged morning: the star price and the cash moved, and the orders are not the same. */
export const IB_CHECK_DIFF: IbLogCheckDto = {
  same: false,
  fields: [
    { field: 'kind', logged: 'first-half', now: 'second-half' },
    { field: 'mode', logged: 'normal', now: 'reverse' },
    { field: 'cashCents', logged: '513120', now: '512000' },
    { field: 'starPrice', logged: '718100', now: '' },
    { field: 'ref.price', logged: '600000', now: '610000' },
  ],
  ordersChanged: true,
  now: {
    ...IB_PLAN,
    kind: 'second-half',
    orders: [{ side: 'buy', type: 'loc', kind: 'main', price: '719900', shares: 9, remarks: [] }],
  },
};

export const IB_CHECK_SAME: IbLogCheckDto = { same: true, fields: [], ordersChanged: false, now: IB_PLAN };
