import { describe, expect, test } from 'bun:test';
import { MarketDataError, fetchDailyBars, fetchLastClose } from '@st/market-data';
import { readFileSync } from 'node:fs';

// Yahoo's answer for NVDA from 2024-06-07 through 2024-06-12, trimmed; a fresh copy per call.
const splitsFixture = (): any => JSON.parse(readFileSync(new URL('./fixtures/chart-1d-splits.json', import.meta.url), 'utf8'));
const serve = (body: unknown): typeof fetch => (() => Promise.resolve(new Response(JSON.stringify(body)))) as any;

describe('market-data yahoo', () => {
  test('fetchDailyBars maps bars with tz edge and skips null', async () => {
    const ts1 = Math.floor(Date.UTC(2026, 1, 2, 14, 30) / 1000);
    const ts2 = Math.floor(Date.UTC(2026, 1, 3, 3, 0) / 1000);
    const ts3 = Math.floor(Date.UTC(2026, 1, 3, 14, 30) / 1000);
    const body = {
      chart: {
        result: [
          {
            timestamp: [ts1, ts2, ts3],
            indicators: {
              quote: [
                {
                  open: [100, 101, 102],
                  high: [105, 106, 107],
                  low: [99, 100, 101],
                  close: [352.0, 353.0, null],
                },
              ],
            },
          },
        ],
      },
    };
    const fetchImpl = (url: any) => {
      expect(String(url)).toContain('period1=');
      expect(String(url)).toContain('period2=');
      expect(String(url)).toContain('interval=1d&events=splits');
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    };
    const bars = await fetchDailyBars('AAPL', '2026-02-01', '2026-02-05', fetchImpl as any);
    expect(bars.length).toBe(2);
    expect(bars[0]).toEqual({
      date: '2026-02-02',
      open: 1000000n,
      high: 1050000n,
      low: 990000n,
      close: 3520000n,
    });
    expect(bars[1].date).toBe('2026-02-02');
  });

  test('the high is null when the bar has none', async () => {
    const nullHigh = splitsFixture();
    nullHigh.chart.result[0].indicators.quote[0].high[3] = null;
    const noHighs = splitsFixture();
    delete noHighs.chart.result[0].indicators.quote[0].high;
    const notANumber = splitsFixture();
    notANumber.chart.result[0].indicators.quote[0].high[3] = 'NaN';
    for (const body of [nullHigh, noHighs, notANumber]) {
      const r = await fetchLastClose('NVDA', serve(body));
      expect(r.close).toBe(1_252_000n);
      expect(r.high).toBeNull();
    }
  });

  test('the high is read from the bar the close is read from', async () => {
    const body = splitsFixture();
    body.chart.result[0].indicators.quote[0].close[3] = null;
    const r = await fetchLastClose('NVDA', serve(body));
    expect(r.date).toBe('2024-06-11');
    expect(r.close).toBe(1_209_100n);
    expect(r.high).toBe(1_228_700n);
  });

  test('a failed answer is no-data only when it speaks of the symbol or the range, else http', async () => {
    const error = (code: string, description?: string) => JSON.stringify({ chart: { result: null, error: { code, ...(description ? { description } : {}) } } });
    const notFound = error('Not Found', 'No data found, symbol may be delisted');
    const noRange = error('Bad Request', "Data doesn't exist for startDate = 1420070400, endDate = 1451606400");
    const daily = (f: typeof fetch) => fetchDailyBars('X', '2026-02-01', '2026-02-05', f);
    const last = (f: typeof fetch) => fetchLastClose('X', f);
    const cases: [fetcher: typeof daily | typeof last, status: number, body: string, kind: 'no-data' | 'http'][] = [
      [daily, 200, error('Not Found Data'), 'no-data'],
      [last, 200, '{"chart":{"result":[]}}', 'no-data'],
      [daily, 400, noRange, 'no-data'],
      // fetchLastClose asks for the last 10 days, so a "the range predates listing" 400 is a real failure there
      [last, 400, noRange, 'http'],
      [daily, 404, notFound, 'no-data'],
      [last, 404, notFound, 'no-data'],
      // the "Not Found" body is only an answer about the symbol on a 404
      [daily, 500, notFound, 'http'],
      [last, 500, notFound, 'http'],
      [daily, 400, error('Bad Request', 'Invalid input - interval=1d is not supported'), 'http'],
      [daily, 404, '<html>Not Found</html>', 'http'],
      [daily, 500, 'err', 'http'],
      [last, 500, 'err', 'http'],
    ];
    for (const [fetcher, status, body, kind] of cases) {
      const e = await fetcher((() => Promise.resolve(new Response(body, { status }))) as any).then(() => null, (x) => x);
      expect(e).toBeInstanceOf(MarketDataError);
      expect([status, body, e.kind]).toEqual([status, body, kind]);
    }
  });

  test('a provider that cannot be reached is an http error carrying the cause', async () => {
    const fetchImpl = () => Promise.reject(new TypeError('Failed to fetch'));
    const err = await fetchDailyBars('X', '2026-02-01', '2026-02-05', fetchImpl as any).catch((e) => e);
    expect(err).toBeInstanceOf(MarketDataError);
    expect(err).toMatchObject({ kind: 'http' });
    expect(err.message).toContain('Failed to fetch');
    await expect(fetchLastClose('X', fetchImpl as any)).rejects.toMatchObject({ kind: 'http' });
  });
});
