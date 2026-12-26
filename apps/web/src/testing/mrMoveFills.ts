import type { BucketDto, FillDto } from '../api.types';

// Four buckets (indexes 0-3, shown as 1-4): 0 holds 10 sh, 1 holds 40 sh, 2 is empty, 3 is in force-sell.
export const MOVE_BUCKETS: BucketDto[] = [
  { index: 0, state: 'held', shares: 10, buyPrice: '3402300', buyFeeCents: 102, filledOn: '2026-11-11' },
  { index: 1, state: 'held', shares: 40, buyPrice: '3000000', buyFeeCents: 90, filledOn: '2026-11-10' },
  { index: 2, state: 'empty', shares: 0, buyPrice: null, buyFeeCents: 0, filledOn: null },
  { index: 3, state: 'force_sell', shares: 5, buyPrice: '2900000', buyFeeCents: 40, filledOn: '2026-10-01' },
];

const fill = (id: number, bucketIdx: number, side: 'buy' | 'sell', shares: number, price: string, fee: number, filledOn: string): FillDto => ({
  id,
  runId: 7,
  ticker: 'QQQ',
  side,
  bucketIdx,
  shares,
  price,
  fee,
  source: 'manual',
  filledOn,
  createdAt: `${filledOn}T15:30:00Z`,
});

// Id order is the server's; bucket 0's rows are out of date order on purpose (id 5 is older than id 3).
export const MOVE_FILLS: FillDto[] = [
  fill(1, 1, 'buy', 40, '3000000', 90, '2026-11-10'),
  fill(3, 0, 'sell', 10, '3500000', 105, '2026-11-13'),
  fill(5, 0, 'buy', 20, '3402300', 102, '2026-11-11'),
  fill(6, 3, 'buy', 5, '2900000', 40, '2026-10-01'),
];
