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

  test('fetchLastClose returns last non-null', async () => {
    const ts1 = Math.floor(Date.UTC(2026, 1, 2, 14, 30) / 1000);
    const ts2 = Math.floor(Date.UTC(2026, 1, 3, 14, 30) / 1000);
    const body = {
      chart: {
        result: [
          {
            timestamp: [ts1, ts2],
            indicators: { quote: [{ open: [1, 2], high: [1, 2], low: [1, 2], close: [10.0, 20.0] }] },
          },
        ],
      },
    };
    const fetchImpl = (url: any) => {
      expect(String(url)).toContain('range=10d&interval=1d&events=splits');
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    };
    const r = await fetchLastClose('AAPL', fetchImpl as any);
    expect(r.close).toBe(200000n);
  });

  test('fetchLastClose returns the high of the last bar', async () => {
    const r = await fetchLastClose('NVDA', serve(splitsFixture()));
    expect(r.date).toBe('2024-06-12');
    expect(r.close).toBe(1_252_000n);
    expect(r.high).toBe(1_268_800n);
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

  test('no-data error', async () => {
    const body = { chart: { error: { code: 'Not Found Data' } } };
    const fetchImpl = () => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    await expect(fetchDailyBars('X', '2026-02-01', '2026-02-05', fetchImpl as any)).rejects.toBeInstanceOf(MarketDataError);
    try {
      await fetchDailyBars('X', '2026-02-01', '2026-02-05', fetchImpl as any);
    } catch (e: any) {
      expect(e.kind).toBe('no-data');
    }
    // empty result
    const body2 = { chart: { result: [] } };
    const fetchImpl2 = () => Promise.resolve(new Response(JSON.stringify(body2), { status: 200 }));
    await expect(fetchLastClose('X', fetchImpl2 as any)).rejects.toMatchObject({ kind: 'no-data' });
  });

  test('http error', async () => {
    const fetchImpl = () => Promise.resolve(new Response('err', { status: 500 }));
    await expect(fetchDailyBars('X', '2026-02-01', '2026-02-05', fetchImpl as any)).rejects.toMatchObject({ kind: 'http' });
    await expect(fetchLastClose('X', fetchImpl as any)).rejects.toMatchObject({ kind: 'http' });
  });

  test('a 400 whose error says the data does not exist for the range is no-data', async () => {
    const body = `{"chart":{"result":null,"error":{"code":"Bad Request","description":"Data doesn't exist for startDate = 1420070400, endDate = 1451606400"}}}`;
    const fetchImpl = () => Promise.resolve(new Response(body, { status: 400 }));
    await expect(fetchDailyBars('ABNB', '2015-01-01', '2015-12-31', fetchImpl as any)).rejects.toMatchObject({ kind: 'no-data' });
  });

  test('any other non-OK response is still an http error', async () => {
    const respond = (body: string, status: number) => () => Promise.resolve(new Response(body, { status }));
    const badInterval = `{"chart":{"result":null,"error":{"code":"Bad Request","description":"Invalid input - interval=1d is not supported"}}}`;
    await expect(fetchDailyBars('X', '2026-02-01', '2026-02-05', respond(badInterval, 400) as any)).rejects.toMatchObject({ kind: 'http' });
    await expect(fetchDailyBars('X', '2026-02-01', '2026-02-05', respond('upstream down', 500) as any)).rejects.toMatchObject({ kind: 'http' });
    await expect(fetchDailyBars('X', '2026-02-01', '2026-02-05', respond('<html>Not Found</html>', 404) as any)).rejects.toMatchObject({ kind: 'http' });
  });

  test("Yahoo's 404 for an unknown or delisted symbol is no-data, for bars and for the last close", async () => {
    const notFound = `{"chart":{"result":null,"error":{"code":"Not Found","description":"No data found, symbol may be delisted"}}}`;
    const fetchImpl = () => Promise.resolve(new Response(notFound, { status: 404 }));
    await expect(fetchDailyBars('ZZZZQ', '2026-02-01', '2026-02-05', fetchImpl as any)).rejects.toMatchObject({ kind: 'no-data' });
    await expect(fetchLastClose('ZZZZQ', fetchImpl as any)).rejects.toMatchObject({ kind: 'no-data' });
  });

  test('the no-data exemptions stay narrow: last close keeps a 400 as http, and "Not Found" only rescues a 404', async () => {
    // fetchLastClose asks for the last 10 days, so a "the range predates listing" 400 is a real failure there
    const notListed = `{"chart":{"result":null,"error":{"code":"Bad Request","description":"Data doesn't exist for startDate = 1420070400, endDate = 1451606400"}}}`;
    const lastCloseFetch = () => Promise.resolve(new Response(notListed, { status: 400 }));
    await expect(fetchLastClose('ABNB', lastCloseFetch as any)).rejects.toMatchObject({ kind: 'http' });
    // the "Not Found" body is only an answer about the symbol on a 404, not on a server error
    const notFound = `{"chart":{"result":null,"error":{"code":"Not Found","description":"No data found, symbol may be delisted"}}}`;
    const serve500 = () => Promise.resolve(new Response(notFound, { status: 500 }));
    await expect(fetchLastClose('X', serve500 as any)).rejects.toMatchObject({ kind: 'http' });
    await expect(fetchDailyBars('X', '2026-02-01', '2026-02-05', serve500 as any)).rejects.toMatchObject({ kind: 'http' });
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
