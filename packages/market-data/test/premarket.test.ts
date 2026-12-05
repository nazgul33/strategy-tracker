import { describe, expect, test } from 'bun:test';
import { fetchPreMarketPrice } from '@st/market-data';
import { readFileSync } from 'node:fs';

const fixture: any = JSON.parse(readFileSync(new URL('./fixtures/chart-1m-prepost.json', import.meta.url), 'utf8'));

// The fixture is a TQQQ one-minute recording of 2026-11-27: bar i is stamped 04:00 + i minutes New York.
const DATE = '2026-11-27';
const BAR_0430 = 30;

function clone(): any {
  return JSON.parse(JSON.stringify(fixture));
}

function answer(body: unknown, status = 200) {
  return () => Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
}

function bars(times: Array<[number, number, number | null]>) {
  // [hour, minute, close] on 2026-11-27 New York (EST, UTC-5)
  return {
    chart: {
      error: null,
      result: [
        {
          timestamp: times.map(([h, m]) => Math.floor(Date.UTC(2026, 10, 27, h + 5, m) / 1000)),
          indicators: { quote: [{ close: times.map(([, , c]) => c) }] },
        },
      ],
    },
  };
}

describe('fetchPreMarketPrice', () => {
  test('the fixture answers the close of the bar stamped 04:30', async () => {
    expect(fixture.chart.result[0].indicators.quote[0].close[BAR_0430]).toBe(49.02);
    expect(await fetchPreMarketPrice('TQQQ', DATE, answer(fixture) as any)).toBe(490200n);
  });

  test('in summer the bar stamped 04:30 New York is the one at 08:30 UTC', async () => {
    // 2027-07-15 is EDT (UTC-4): a bar stamped h:m New York is h + 4 UTC.
    const summer = {
      chart: {
        error: null,
        result: [
          {
            timestamp: [[4, 29], [4, 30], [4, 31]].map(([h, m]) => Date.UTC(2027, 6, 15, h! + 4, m!) / 1000),
            indicators: { quote: [{ close: [48, 49.02, 50] }] },
          },
        ],
      },
    };
    expect(await fetchPreMarketPrice('TQQQ', '2027-07-15', answer(summer) as any)).toBe(490200n);
  });

  test('the request is the one-minute chart with pre and post market data', async () => {
    let seen = '';
    const fetchImpl = (url: any) => {
      seen = String(url);
      return answer(fixture)();
    };
    await fetchPreMarketPrice('TQQQ', DATE, fetchImpl as any);
    expect(seen).toBe('https://query1.finance.yahoo.com/v8/finance/chart/TQQQ?interval=1m&includePrePost=true&range=1d');
    await fetchPreMarketPrice('BRK-B', DATE, fetchImpl as any);
    expect(seen).toContain('/chart/BRK-B?');
    await fetchPreMarketPrice('A B', DATE, fetchImpl as any);
    expect(seen).toContain('/chart/A%20B?');
  });

  test('a null close at 04:30 falls back to the 04:29 bar', async () => {
    const body = clone();
    body.chart.result[0].indicators.quote[0].close[BAR_0430] = null;
    expect(await fetchPreMarketPrice('TQQQ', DATE, answer(body) as any)).toBe(490700n);
  });

  test('closes after 04:30 are ignored', async () => {
    const body = bars([
      [4, 0, 10],
      [4, 29, null],
      [4, 30, null],
      [4, 31, 99],
      [9, 30, 98],
    ]);
    expect(await fetchPreMarketPrice('X', DATE, answer(body) as any)).toBe(100000n);
  });

  test('bars before 04:00 are ignored', async () => {
    const body = bars([
      [3, 59, 7],
      [4, 31, 99],
    ]);
    expect(await fetchPreMarketPrice('X', DATE, answer(body) as any)).toBeNull();
  });

  test('the fixture asked for the day before or after its date is null', async () => {
    expect(await fetchPreMarketPrice('TQQQ', '2026-11-26', answer(fixture) as any)).toBeNull();
    expect(await fetchPreMarketPrice('TQQQ', '2026-11-28', answer(fixture) as any)).toBeNull();
  });

  test('a bar whose close is not above 0 is skipped', async () => {
    const body = bars([
      [4, 0, 10],
      [4, 29, 0],
      [4, 30, -1],
    ]);
    expect(await fetchPreMarketPrice('X', DATE, answer(body) as any)).toBe(100000n);
    expect(await fetchPreMarketPrice('X', DATE, answer(bars([[4, 30, 0]])) as any)).toBeNull();
  });

  test('bars only from 09:30 are null', async () => {
    const body = bars([
      [9, 30, 50],
      [9, 31, 51],
    ]);
    expect(await fetchPreMarketPrice('X', DATE, answer(body) as any)).toBeNull();
  });

  test('an empty timestamp list is null', async () => {
    const body = bars([]);
    expect(await fetchPreMarketPrice('X', DATE, answer(body) as any)).toBeNull();
  });

  test('a chart error is null', async () => {
    const body = { chart: { result: null, error: { code: 'Not Found', description: 'No data found' } } };
    expect(await fetchPreMarketPrice('X', DATE, answer(body) as any)).toBeNull();
    const withResult = clone();
    withResult.chart.error = { code: 'Internal', description: 'boom' };
    expect(await fetchPreMarketPrice('X', DATE, answer(withResult) as any)).toBeNull();
  });

  test('an HTTP 500 is null', async () => {
    expect(await fetchPreMarketPrice('X', DATE, answer('upstream down', 500) as any)).toBeNull();
  });

  test('a fetch that rejects is null', async () => {
    const fetchImpl = () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await fetchPreMarketPrice('X', DATE, fetchImpl as any)).toBeNull();
  });

  test('a fetch that throws at once is null', async () => {
    const fetchImpl = () => {
      throw new Error('sync failure');
    };
    expect(await fetchPreMarketPrice('X', DATE, fetchImpl as any)).toBeNull();
  });

  test('an HTML body is null', async () => {
    expect(await fetchPreMarketPrice('X', DATE, answer('<html>Too Many Requests</html>') as any)).toBeNull();
  });

  test('a response with no quote arrays is null', async () => {
    const body = { chart: { error: null, result: [{ timestamp: [1795946400], indicators: {} }] } };
    expect(await fetchPreMarketPrice('X', DATE, answer(body) as any)).toBeNull();
  });
});
