import { describe, expect, test } from 'bun:test';
import type { OrderDto } from '../../api';
import { orderDays, type OrderDayCounts } from './orderDays';

function o(
  id: number,
  date: string,
  kind: OrderDto['kind'],
  bucketIdx: number,
  shares: number,
  limitPrice: string,
  status: OrderDto['status'],
): OrderDto {
  return { id, runId: 1, tradeDate: date, kind, bucketIdx, shares, limitPrice, status, skipReason: null, cancelReason: null };
}

const sell = (id: number, date: string, status: OrderDto['status'], price = '589000') =>
  o(id, date, 'sell_loc', 1, 78, price, status);

const none: OrderDayCounts = { open: 0, filled: 0, cancelled: 0, notFilled: 0, placedAgain: 0 };

/** The days reduced to what the cases check: date, row ids with their chain marks, and counts. */
const view = (orders: OrderDto[]) =>
  orderDays(orders).map((d) => ({
    date: d.date,
    ids: d.rows.map((r) => r.order.id),
    chains: d.rows.map((r) => r.chain),
    counts: d.counts,
  }));

describe('orderDays', () => {
  test('sorts newest day first and ids ascending inside a day', () => {
    const days = view([
      o(2, '2026-12-21', 'buy_loc', 2, 10, '100000', 'open'),
      o(3, '2026-12-22T00:00:00.000Z', 'buy_loc', 3, 10, '100000', 'open'),
      o(1, '2026-12-21', 'buy_loc', 1, 10, '100000', 'open'),
    ]);
    expect(days.map((d) => d.date)).toEqual(['2026-12-22', '2026-12-21']);
    expect(days.map((d) => d.ids)).toEqual([[3], [1, 2]]);
    expect(days.map((d) => d.chains)).toEqual([[null], [null, null]]);
    expect(days.map((d) => d.counts)).toEqual([
      { ...none, open: 1 },
      { ...none, open: 2 },
    ]);
  });

  test('a sell placed three days running is one chain', () => {
    const days = view([sell(1, '2026-12-14', 'stale'), sell(2, '2026-12-15', 'stale'), sell(3, '2026-12-16', 'open')]);
    expect(days).toEqual([
      {
        date: '2026-12-16',
        ids: [3],
        chains: [{ role: 'last', since: '2026-12-14', days: 3 }],
        counts: { ...none, open: 1 },
      },
      {
        date: '2026-12-15',
        ids: [2],
        chains: [{ role: 'earlier', next: '2026-12-16' }],
        counts: { ...none, placedAgain: 1 },
      },
      {
        date: '2026-12-14',
        ids: [1],
        chains: [{ role: 'earlier', next: '2026-12-15' }],
        counts: { ...none, placedAgain: 1 },
      },
    ]);
  });

  test('a gap day with no orders does not break a chain', () => {
    const days = view([sell(1, '2026-12-18', 'stale'), sell(2, '2026-12-21', 'open')]);
    expect(days.map((d) => d.chains)).toEqual([
      [{ role: 'last', since: '2026-12-18', days: 2 }],
      [{ role: 'earlier', next: '2026-12-21' }],
    ]);
  });

  test('a day on which the run has other orders but not this one breaks the chain', () => {
    const days = view([
      sell(1, '2026-12-14', 'stale'),
      o(2, '2026-12-15', 'buy_loc', 3, 10, '100000', 'stale'),
      sell(3, '2026-12-16', 'open'),
    ]);
    expect(days.map((d) => d.chains)).toEqual([[null], [null], [null]]);
    expect(days[2].date).toBe('2026-12-14');
    expect(days[2].counts).toEqual({ ...none, notFilled: 1 });
  });

  test('a filled order ends a chain and starts none', () => {
    const days = view([sell(1, '2026-12-14', 'filled'), sell(2, '2026-12-15', 'open')]);
    expect(days.map((d) => d.ids)).toEqual([[2], [1]]);
    expect(days.map((d) => d.chains)).toEqual([[null], [null]]);
    expect(days.map((d) => d.counts)).toEqual([
      { ...none, open: 1 },
      { ...none, filled: 1 },
    ]);
  });

  test('a chain ends in the filled order that repeats a stale one', () => {
    const days = view([sell(1, '2026-12-14', 'stale'), sell(2, '2026-12-15', 'filled')]);
    expect(days.map((d) => d.chains)).toEqual([
      [{ role: 'last', since: '2026-12-14', days: 2 }],
      [{ role: 'earlier', next: '2026-12-15' }],
    ]);
    expect(days.map((d) => d.counts)).toEqual([
      { ...none, filled: 1 },
      { ...none, placedAgain: 1 },
    ]);
  });

  test('of a filled order and an unfilled twin on one day, only the twin is placed again', () => {
    const days = view([sell(1, '2026-12-14', 'filled'), sell(2, '2026-12-14', 'stale'), sell(3, '2026-12-15', 'open')]);
    expect(days.map((d) => d.ids)).toEqual([[3], [1, 2]]);
    expect(days.map((d) => d.chains)).toEqual([
      [{ role: 'last', since: '2026-12-14', days: 2 }],
      [null, { role: 'earlier', next: '2026-12-15' }],
    ]);
    expect(days[1].counts).toEqual({ ...none, filled: 1, placedAgain: 1 });
  });

  test('a changed price is a new order', () => {
    const days = view([sell(1, '2026-12-14', 'stale'), sell(2, '2026-12-15', 'open', '590000')]);
    expect(days.map((d) => d.chains)).toEqual([[null], [null]]);
  });

  test('a cancelled earlier order keeps its count', () => {
    const days = view([sell(1, '2026-12-14', 'cancelled'), sell(2, '2026-12-15', 'stale')]);
    expect(days).toEqual([
      {
        date: '2026-12-15',
        ids: [2],
        chains: [{ role: 'last', since: '2026-12-14', days: 2 }],
        counts: { ...none, notFilled: 1 },
      },
      {
        date: '2026-12-14',
        ids: [1],
        chains: [{ role: 'earlier', next: '2026-12-15' }],
        counts: { ...none, cancelled: 1 },
      },
    ]);
  });

  test('twins on one day', () => {
    const market = (id: number, date: string) => o(id, date, 'market_sell', 2, 88, '0', 'stale');
    const days = view([market(1, '2026-12-21'), market(2, '2026-12-21'), market(3, '2026-12-22')]);
    expect(days.map((d) => d.ids)).toEqual([[3], [1, 2]]);
    expect(days[0].chains).toEqual([{ role: 'last', since: '2026-12-21', days: 2 }]);
    expect(days[1].chains).toEqual([
      { role: 'earlier', next: '2026-12-22' },
      { role: 'earlier', next: '2026-12-22' },
    ]);
    expect(days[1].counts).toEqual({ ...none, placedAgain: 2 });
  });

  test('no orders', () => {
    expect(orderDays([])).toEqual([]);
  });
});
