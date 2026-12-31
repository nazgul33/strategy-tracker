import { describe, expect, test } from 'bun:test';
import { fetchPriceOfToday } from '@st/market-data';
import { readFileSync } from 'node:fs';

const fixture: any = JSON.parse(readFileSync(new URL('./fixtures/chart-1m-prepost.json', import.meta.url), 'utf8'));

// The fixture is a TQQQ one-minute recording of 2026-11-27: bar i is stamped 04:00 + i minutes New York.
const DATE = '2026-11-27';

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

const at = (h: number, m: number) => Math.floor(Date.UTC(2026, 10, 27, h + 5, m) / 1000);

describe('fetchPriceOfToday', () => {
  test('the newest pre-market minute of the day answers, whatever its hour', async () => {
    const json = bars([[4, 10, 49], [7, 41, 49.5], [8, 2, 49.75]]);
    expect(await fetchPriceOfToday('TQQQ', DATE, answer(json) as any)).toEqual({ price: 497_500n, at: at(8, 2), session: 'pre' });
  });

  test('a minute from 09:30 on is a regular-session price', async () => {
    const json = bars([[9, 29, 49], [9, 30, 50]]);
    expect(await fetchPriceOfToday('TQQQ', DATE, answer(json) as any)).toEqual({ price: 500_000n, at: at(9, 30), session: 'regular' });
  });

  test('a minute before 04:00, from 16:00 on or of another day is no price of today', async () => {
    expect(await fetchPriceOfToday('TQQQ', DATE, answer(bars([[3, 59, 49], [16, 0, 50]])) as any)).toBeNull();
    expect(await fetchPriceOfToday('TQQQ', '2026-11-30', answer(bars([[8, 0, 49]])) as any)).toBeNull();
  });

  test('a null, zero or unreadable close is passed over for the minute before it', async () => {
    expect(await fetchPriceOfToday('TQQQ', DATE, answer(bars([[8, 0, 49], [8, 1, null], [8, 2, 0]])) as any)).toEqual({ price: 490_000n, at: at(8, 0), session: 'pre' });
  });

  test('a newest row stamped mid-minute answers with the start of its minute', async () => {
    const json = bars([[8, 1, 49], [8, 2, 49.5]]);
    json.chart.result[0]!.timestamp[1] = at(8, 2) + 37;
    expect(await fetchPriceOfToday('TQQQ', DATE, answer(json) as any)).toEqual({ price: 495_000n, at: at(8, 2), session: 'pre' });
  });

  test('in summer the bar stamped 08:30 UTC is a pre-market one', async () => {
    // 2027-07-15 is EDT (UTC-4): a bar stamped h:m New York is h + 4 UTC.
    const ts = Date.UTC(2027, 6, 15, 8, 30) / 1000;
    const summer = { chart: { error: null, result: [{ timestamp: [ts], indicators: { quote: [{ close: [49.02] }] } }] } };
    expect(await fetchPriceOfToday('TQQQ', '2027-07-15', answer(summer) as any)).toEqual({ price: 490_200n, at: ts, session: 'pre' });
  });

  test('the request is the one-minute chart with pre and post market data', async () => {
    let seen = '';
    const fetchImpl = (url: any) => {
      seen = String(url);
      return answer(fixture)();
    };
    await fetchPriceOfToday('TQQQ', DATE, fetchImpl as any);
    expect(seen).toBe('https://query1.finance.yahoo.com/v8/finance/chart/TQQQ?interval=1m&includePrePost=true&range=1d');
    await fetchPriceOfToday('BRK-B', DATE, fetchImpl as any);
    expect(seen).toContain('/chart/BRK-B?');
    await fetchPriceOfToday('A B', DATE, fetchImpl as any);
    expect(seen).toContain('/chart/A%20B?');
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
    for (const [name, date, fetchImpl] of cases) expect([name, await fetchPriceOfToday('TQQQ', date, fetchImpl as any)]).toEqual([name, null]);
  });
});
