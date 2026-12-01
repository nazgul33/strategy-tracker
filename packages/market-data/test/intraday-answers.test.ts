import { describe, expect, test } from 'bun:test';
import { MarketDataError } from '@st/market-data';
import { fetchIntradayBars, parseIntradayBars } from '@st/market-data/intraday';
import { readFileSync } from 'node:fs';

const load = (name: string): any => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const serve = (body: unknown, status = 200): typeof fetch => (() => Promise.resolve(new Response(JSON.stringify(body), { status }))) as any;

describe('parseIntradayBars, an answer that is not what was measured', () => {
  const answer = (mutate: (r: any) => void): unknown => {
    const j = load('intraday-30m-5d');
    mutate(j.chart.result[0]);
    return j;
  };
  const whole = parseIntradayBars(load('intraday-30m-5d'), '30m');
  const DAY = '2026-11-24';

  test('no tradingPeriods gives no bar', () => {
    expect(parseIntradayBars(answer((r) => delete r.meta.tradingPeriods), '30m')).toEqual([]);
    expect(parseIntradayBars(answer((r) => (r.meta.tradingPeriods = { pre: [], regular: [], post: [] })), '30m')).toEqual([]);
    expect(parseIntradayBars(answer((r) => (r.meta.tradingPeriods = 'x')), '30m')).toEqual([]);
    expect(parseIntradayBars(answer((r) => delete r.meta), '30m')).toEqual([]);
  });

  test('tradingPeriods as a flat array of windows (the shape without includePrePost) gives no bar', () => {
    const flat = answer((r) => (r.meta.tradingPeriods = r.meta.tradingPeriods.regular.flat()));
    expect((flat as any).chart.result[0].meta.tradingPeriods[0].start).toBe(1795444200);
    expect(parseIntradayBars(flat, '30m')).toEqual([]);
  });

  test('a row exactly at the end of the last window (20:00) is dropped', () => {
    const END = 1795568400; // 2026-11-24 20:00 New York, the end of the after-market window
    const bars = parseIntradayBars(
      answer((r) => {
        r.timestamp.push(END);
        for (const key of ['open', 'high', 'low', 'close', 'volume']) r.indicators.quote[0][key].push(50);
      }),
      '30m',
    );
    expect(bars).toEqual(whole);
    expect(bars.some((b) => b.startAt === END)).toBe(false);
  });

  test('a row exactly at 09:30 is regular and the 09:00 pre-market row ends at 09:30', () => {
    const OPEN = 1795530600; // 2026-11-24 09:30 New York
    const bars = parseIntradayBars(load('intraday-30m-5d'), '30m');
    expect(bars.find((b) => b.startAt === OPEN)!.session).toBe('regular');
    const nine = bars.find((b) => b.startAt === OPEN - 1800)!;
    expect(nine.session).toBe('pre');
    expect(nine.endAt).toBe(OPEN);
  });

  test('a session with no windows gives no bar for it and the others stay', () => {
    const bars = parseIntradayBars(answer((r) => (r.meta.tradingPeriods.post = [])), '30m');
    expect(bars.some((b) => b.session === 'post')).toBe(false);
    expect(bars.length).toBe(whole.filter((b) => b.session !== 'post').length);
  });

  test('a day with no rows gives no bar for it', () => {
    const bars = parseIntradayBars(
      answer((r) => {
        const keep = r.timestamp.map((t: number) => !(t >= 1795510800 && t < 1795568400));
        for (const key of ['open', 'high', 'low', 'close', 'volume']) r.indicators.quote[0][key] = r.indicators.quote[0][key].filter((_: unknown, i: number) => keep[i]);
        r.timestamp = r.timestamp.filter((_: number, i: number) => keep[i]);
      }),
      '30m',
    );
    expect(bars.some((b) => b.tradeDate === DAY)).toBe(false);
    expect(bars.length).toBe(whole.filter((b) => b.tradeDate !== DAY).length);
  });

  test('a null in any of the four prices leaves the row out, a null volume counts as 0', () => {
    for (const key of ['open', 'high', 'low', 'close']) {
      const bars = parseIntradayBars(answer((r) => (r.indicators.quote[0][key][11] = null)), '30m');
      expect(bars.length).toBe(whole.length - 1);
      expect(bars.some((b) => b.startAt === 1795444200)).toBe(false);
    }
    const bars = parseIntradayBars(answer((r) => (r.indicators.quote[0].volume[11] = null)), '30m');
    expect(bars.find((b) => b.startAt === 1795444200)!.volume).toBe(0n);
    const zero = parseIntradayBars(answer((r) => (r.indicators.quote[0].close[11] = 0)), '30m');
    expect(zero.length).toBe(whole.length - 1);
  });

  test('a row outside every window is left out', () => {
    const bars = parseIntradayBars(
      answer((r) => {
        r.timestamp[11] = 1795444200 - 6 * 3600; // 03:30 New York, before the pre-market window
      }),
      '30m',
    );
    expect(bars.length).toBe(whole.length - 1);
  });

  test('a row off the grid is left out', () => {
    const bars = parseIntradayBars(answer((r) => (r.timestamp[12] += 60)), '30m');
    expect(bars.length).toBe(whole.length - 1);
    expect(bars.some((b) => b.startAt === 1795446000)).toBe(false);
  });

  test('rows out of order come back ascending and a repeated start keeps the last row', () => {
    const shuffled = parseIntradayBars(
      answer((r) => {
        const order = r.timestamp.map((_: number, i: number) => i).reverse();
        r.timestamp = order.map((i: number) => r.timestamp[i]);
        for (const key of ['open', 'high', 'low', 'close', 'volume']) r.indicators.quote[0][key] = order.map((i: number) => r.indicators.quote[0][key][i]);
      }),
      '30m',
    );
    expect(shuffled).toEqual(whole);
    const twice = parseIntradayBars(
      answer((r) => {
        r.timestamp.push(r.timestamp[11]);
        for (const key of ['open', 'high', 'low', 'close', 'volume']) r.indicators.quote[0][key].push(r.indicators.quote[0][key][11]);
        r.indicators.quote[0].close[r.timestamp.length - 1] = 51;
      }),
      '30m',
    );
    expect(twice.length).toBe(whole.length);
    expect(twice.find((b) => b.startAt === 1795444200)!.close).toBe(510000n);
  });

  test('an empty timestamp, missing arrays and values that are not numbers give no bar and no throw', () => {
    expect(parseIntradayBars(answer((r) => (r.timestamp = [])), '30m')).toEqual([]);
    expect(parseIntradayBars(answer((r) => delete r.timestamp), '30m')).toEqual([]);
    expect(parseIntradayBars(answer((r) => delete r.indicators), '30m')).toEqual([]);
    expect(parseIntradayBars(answer((r) => delete r.indicators.quote[0].close), '30m')).toEqual([]);
    const bars = parseIntradayBars(
      answer((r) => {
        r.timestamp[11] = null;
        r.timestamp[12] = '1795446000';
        r.indicators.quote[0].open[13] = 'x';
        r.indicators.quote[0].high[14] = NaN;
        r.indicators.quote[0].low[15] = 1e308;
      }),
      '30m',
    );
    expect(bars.length).toBe(whole.length - 5);
  });

  test('anything that is not a chart answer gives no bar', () => {
    for (const json of [null, undefined, 'x', 7, [], {}, { chart: null }, { chart: { result: [] } }, { chart: { result: [null] } }, { chart: { error: { code: 'x' }, result: null } }]) {
      expect(parseIntradayBars(json, '30m')).toEqual([]);
    }
  });
});

describe('parseIntradayBars, a clock change', () => {
  const T = 'America/New_York';
  // A full day built from windows in epoch seconds: pre 04:00, regular 09:30, post 16:00 to 20:00, local time of the given offset.
  function day(utcMidnight: number, offsetHours: number) {
    const local = (h: number, m = 0) => utcMidnight / 1000 + (h - offsetHours) * 3600 + m * 60;
    const win = (start: number, end: number) => [{ start, end, timezone: T, gmtoffset: offsetHours * 3600 }];
    const windows = { pre: win(local(4), local(9, 30)), regular: win(local(9, 30), local(16)), post: win(local(16), local(20)) };
    const timestamp: number[] = [];
    for (let t = local(4); t < local(20); t += 1800) timestamp.push(t);
    return { windows, timestamp };
  }
  function body(days: Array<ReturnType<typeof day>>) {
    const timestamp = days.flatMap((d) => d.timestamp);
    const n = timestamp.length;
    const same = (v: number) => Array(n).fill(v);
    const tradingPeriods = {
      pre: days.map((d) => d.windows.pre),
      regular: days.map((d) => d.windows.regular),
      post: days.map((d) => d.windows.post),
    };
    return { chart: { result: [{ meta: { tradingPeriods }, timestamp, indicators: { quote: [{ open: same(10), high: same(11), low: same(9), close: same(10), volume: same(5) }] } }] } };
  }

  test('a summer-time day has the same counts and lengths as a winter-time day, and the Sunday of the change shifts nothing', () => {
    const winter = parseIntradayBars(body([day(Date.UTC(2026, 10, 30), -5)]), '30m');
    const summer = parseIntradayBars(body([day(Date.UTC(2026, 6, 1), -4)]), '30m');
    for (const bars of [winter, summer]) {
      expect(bars.length).toBe(11 + 13 + 8);
      expect(bars.every((b) => b.endAt - b.startAt === 1800)).toBe(true);
      expect(['pre', 'regular', 'post'].map((s) => bars.filter((b) => b.session === s).length)).toEqual([11, 13, 8]);
    }
    expect(winter[0].tradeDate).toBe('2026-11-30');
    expect(summer[0].tradeDate).toBe('2026-07-01');
    // the week of the change on 2027-03-14: Friday in winter time, Monday in summer time, one answer
    const week = parseIntradayBars(body([day(Date.UTC(2027, 2, 12), -5), day(Date.UTC(2027, 2, 15), -4)]), '30m');
    expect(week.length).toBe(64);
    expect(week.filter((b) => b.tradeDate === '2027-03-12').length).toBe(32);
    expect(week.filter((b) => b.tradeDate === '2027-03-15').length).toBe(32);
    expect(week.every((b) => b.endAt - b.startAt === 1800)).toBe(true);
    expect(week.filter((b) => b.session === 'regular').map((b) => b.startAt % 1800)).toEqual(Array(26).fill(0));
  });
});

describe('fetchIntradayBars', () => {
  test('asks for the interval and range with pre and post market data and the split events', async () => {
    let seen = '';
    const fetchImpl = ((url: unknown) => {
      seen = String(url);
      return Promise.resolve(new Response(JSON.stringify(load('intraday-1h-halfday'))));
    }) as any;
    const { bars, splits } = await fetchIntradayBars('TQQQ', '1h', '60d', fetchImpl);
    expect(seen).toBe('https://query1.finance.yahoo.com/v8/finance/chart/TQQQ?interval=1h&range=60d&includePrePost=true&events=splits');
    expect(bars.length).toBe(parseIntradayBars(load('intraday-1h-halfday'), '1h').length);
    expect(splits).toEqual([]);
  });

  test('the split events of the answer come back', async () => {
    const body = load('intraday-30m-5d');
    body.chart.result[0].events = { splits: { '1795444200': { date: 1795444200, numerator: 2, denominator: 1 } } };
    const { splits } = await fetchIntradayBars('TQQQ', '30m', '5d', serve(body));
    expect(splits).toEqual([{ date: '2026-11-23', numerator: 2, denominator: 1 }]);
  });

  test('a result with no timestamp (a symbol the provider knows that has no candle in the range, FRCB as recorded) is an answer with no candle, not an unknown symbol', async () => {
    const body = load('intraday-30m-no-rows');
    expect(body.chart.result[0].timestamp).toBeUndefined();
    expect(body.chart.result[0].meta.symbol).toBe('FRCB');
    expect(await fetchIntradayBars('FRCB', '30m', '5d', serve(body))).toEqual({ bars: [], splits: [] });
    // its splits are parsed as always
    body.chart.result[0].events = { splits: { '1795444200': { date: 1795444200, numerator: 1, denominator: 10 } } };
    expect(await fetchIntradayBars('FRCB', '30m', '5d', serve(body))).toEqual({ bars: [], splits: [{ date: '2026-11-23', numerator: 1, denominator: 10 }] });
  });

  test('a 200 with no result at all, or an empty result list, stays an unknown symbol', async () => {
    const kind = async (body: unknown) => ((await fetchIntradayBars('ZZZX', '30m', '5d', serve(body)).catch((e) => e)) as MarketDataError).kind;
    expect(await kind({ chart: { result: null, error: null } })).toBe('no-data');
    expect(await kind({ chart: { result: [], error: null } })).toBe('no-data');
    expect(await kind({ chart: {} })).toBe('no-data');
    expect(await kind({})).toBe('no-data');
  });

  test('errors are the ones of the daily fetches', async () => {
    const kind = async (f: typeof fetch) => ((await fetchIntradayBars('TQQQ', '30m', '5d', f).catch((e) => e)) as MarketDataError).kind;
    expect(await kind(serve({ chart: { result: null, error: { code: 'Not Found' } } }, 404))).toBe('no-data');
    expect(await kind(serve({}, 500))).toBe('http');
    expect(await kind(serve({ chart: { result: null, error: { code: 'x', description: 'y' } } }))).toBe('no-data');
    expect(await kind((() => Promise.reject(new Error('down'))) as any)).toBe('http');
    expect(await kind((() => Promise.resolve(new Response('<html>'))) as any)).toBe('http');
  });
});
