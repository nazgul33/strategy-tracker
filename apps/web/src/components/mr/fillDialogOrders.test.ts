import { describe, expect, it } from 'bun:test';
import type { HeldBucketDto, OrderDto } from '../../api.types';
import { withDayOrders } from './fillDialogOrders';

const order = (over: Partial<OrderDto>): OrderDto => ({
  id: 1,
  runId: 7,
  tradeDate: '2026-11-06',
  kind: 'sell_loc',
  bucketIdx: 0,
  limitPrice: '985000',
  shares: 10,
  status: 'open',
  skipReason: null,
  cancelReason: null,
  ...over,
});

const HELD: HeldBucketDto[] = [
  { index: 0, shares: 10, buyPrice: '965000', boughtOn: '2026-11-02' },
  { index: 2, shares: 7 },
];

describe('withDayOrders', () => {
  it("adds each bucket's sell target and stop", () => {
    const orders = [order({}), order({ id: 2, kind: 'stop_sell', limitPrice: '900000' }), order({ id: 3, bucketIdx: 2, limitPrice: '910000' })];
    expect(withDayOrders(HELD, orders)).toEqual([
      { ...HELD[0], target: '985000', stop: '900000' },
      { ...HELD[1], target: '910000', stop: null },
    ]);
  });

  it('leaves a bucket with no order of that kind without it, and never marks an order match', () => {
    const [first] = withDayOrders(HELD, [order({ kind: 'buy_loc' }), order({ id: 2, kind: 'market_sell' })]);
    expect(first).toEqual({ ...HELD[0], target: null, stop: null });
    expect('matchesOrder' in first!).toBe(false);
  });

  it('reads only open and stale orders, the lowest id of several, as the server picks the order a typed fill flips', () => {
    const orders = [
      order({ id: 1, status: 'filled', limitPrice: '1' }),
      order({ id: 2, status: 'cancelled', limitPrice: '2' }),
      order({ id: 3, status: 'stale', limitPrice: '3' }),
      order({ id: 4, status: 'open', limitPrice: '4' }),
      order({ id: 5, status: 'open', limitPrice: '5' }),
    ];
    expect(withDayOrders(HELD, orders)[0]!.target).toBe('3');
    expect(withDayOrders(HELD, orders.filter((o) => o.id !== 3))[0]!.target).toBe('4');
  });

  it('shows the lowest-id target of two for one bucket on one day, in any list order (the order the server shows a typed row; see mr-pending-buckets.test.ts)', () => {
    const orders = [order({ id: 8, limitPrice: '990000' }), order({ id: 6, limitPrice: '985000' })];
    expect(withDayOrders(HELD, orders)[0]!.target).toBe('985000');
    expect(withDayOrders(HELD, [...orders].reverse())[0]!.target).toBe('985000');
  });
});
