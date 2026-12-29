import { describe, expect, test } from 'bun:test';
import type { FillDto } from '../../api';
import { fillDays, fillValueCents } from './fillDays';

function f(
  id: number,
  date: string,
  side: FillDto['side'],
  bucketIdx: number,
  shares: number,
  price: string,
  fee: number,
  source: FillDto['source'] = 'capture',
): FillDto {
  return { id, runId: 1, bucketIdx, side, ticker: 'SOXL', shares, price, fee, filledOn: date, source, createdAt: date };
}

describe('fillValueCents', () => {
  test('price times shares, half-up to the cent', () => {
    expect(fillValueCents({ price: '439200', shares: 11 })).toBe(48312);
    expect(fillValueCents({ price: '100050', shares: 1 })).toBe(1001);
    expect(fillValueCents({ price: '100049', shares: 1 })).toBe(1000);
  });
});

describe('fillDays', () => {
  test('one fill is a plain line', () => {
    const fill = f(1, '2026-12-28T00:00:00.000Z', 'buy', 6, 132, '376100', 347);
    expect(fillDays([fill])).toEqual([
      {
        date: '2026-12-28',
        lines: [
          {
            id: 1,
            bucketIdx: 6,
            side: 'buy',
            fills: [fill],
            shares: 132,
            valueCents: 496452,
            feeCents: 347,
            avgPrice: '376100',
            source: 'capture',
          },
        ],
        fillCount: 1,
        boughtShares: 132,
        boughtCents: 496452,
        soldShares: 0,
        soldCents: 0,
        feeCents: 347,
      },
    ]);
  });

  test('pieces of one day, bucket and side are one line', () => {
    const first = f(83, '2026-12-21', 'buy', 4, 11, '439200', 34);
    const second = f(85, '2026-12-21', 'buy', 4, 23, '431200', 69);
    const [day] = fillDays([second, first]);
    expect(day.lines).toHaveLength(1);
    expect(day.lines[0]).toMatchObject({
      id: 83,
      fills: [first, second],
      shares: 34,
      valueCents: 147488,
      feeCents: 103,
      avgPrice: '433800',
    });
    expect(day).toMatchObject({ fillCount: 2, boughtShares: 34, boughtCents: 147488, feeCents: 103 });
  });

  test('a buy and a sell of one bucket on one day are two lines', () => {
    const [day] = fillDays([f(1, '2026-12-21', 'buy', 4, 10, '100000', 1), f(2, '2026-12-21', 'sell', 4, 10, '110000', 1)]);
    expect(day.lines.map((l) => [l.bucketIdx, l.side, l.fills.length])).toEqual([
      [4, 'buy', 1],
      [4, 'sell', 1],
    ]);
  });

  test('sources that differ read mixed', () => {
    const [day] = fillDays([
      f(1, '2026-12-21', 'buy', 4, 10, '100000', 1, 'capture'),
      f(2, '2026-12-21', 'buy', 4, 10, '100000', 1, 'manual'),
    ]);
    expect(day.lines.map((l) => l.source)).toEqual(['mixed']);
  });

  test('days sort by date, not by id', () => {
    const days = fillDays([f(81, '2026-12-22', 'buy', 1, 1, '100000', 0), f(83, '2026-12-21', 'buy', 1, 1, '100000', 0)]);
    expect(days.map((d) => d.date)).toEqual(['2026-12-22', '2026-12-21']);
  });

  test("lines sort by their oldest fill's id", () => {
    const [day] = fillDays([
      f(9, '2026-12-21', 'buy', 1, 1, '100000', 0),
      f(5, '2026-12-21', 'buy', 2, 1, '100000', 0),
      f(3, '2026-12-21', 'buy', 1, 1, '100000', 0),
    ]);
    expect(day.lines.map((l) => l.id)).toEqual([3, 5]);
    expect(day.lines.map((l) => l.fills.map((x) => x.id))).toEqual([[3, 9], [5]]);
  });

  test('a sell adds to sold, not bought', () => {
    const [day] = fillDays([f(1, '2026-12-21', 'sell', 2, 88, '500000', 12)]);
    expect(day).toMatchObject({ boughtShares: 0, boughtCents: 0, soldShares: 88, soldCents: 440000, feeCents: 12 });
  });

  test('no fills', () => {
    expect(fillDays([])).toEqual([]);
  });
});
