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

  test('the price is the last close above 0 of the bars from 04:00 to 04:30', async () => {
    const cases: [Array<[number, number, number | null]>, bigint | null][] = [
      [[[4, 0, 10], [4, 29, null], [4, 30, null], [4, 31, 99], [9, 30, 98]], 100000n],
      [[[3, 59, 7], [4, 31, 99]], null],
      [[[4, 0, 10], [4, 29, 0], [4, 30, -1]], 100000n],
      [[[4, 30, 0]], null],
      [[], null],
    ];
    for (const [times, price] of cases) expect([times, await fetchPreMarketPrice('X', DATE, answer(bars(times)) as any)]).toEqual([times, price]);
  });

  test('another day, a chart error, a failed request and an unreadable body are null', async () => {
    const withResult = clone();
    withResult.chart.error = { code: 'Internal', description: 'boom' };
    const cases: [string, string, () => Promise<Response>][] = [
      ['the day before the fixture', '2026-11-26', answer(fixture)],
      ['the day after the fixture', '2026-11-28', answer(fixture)],
      ['a chart error', DATE, answer({ chart: { result: null, error: { code: 'Not Found', description: 'No data found' } } })],
      ['a chart error beside a result', DATE, answer(withResult)],
      ['an HTTP 500', DATE, answer('upstream down', 500)],
      ['a fetch that rejects', DATE, () => Promise.reject(new TypeError('Failed to fetch'))],
      ['an HTML body', DATE, answer('<html>Too Many Requests</html>')],
      ['no quote arrays', DATE, answer({ chart: { error: null, result: [{ timestamp: [1795946400], indicators: {} }] } })],
    ];
    for (const [name, date, fetchImpl] of cases) expect([name, await fetchPreMarketPrice('TQQQ', date, fetchImpl as any)]).toEqual([name, null]);
  });
});
