import { describe, expect, test } from 'bun:test';
import { type IntradayBar, finishedBars, parseIntradayBars } from '@st/market-data/intraday';
import { readFileSync } from 'node:fs';

const load = (name: string): any => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const count = (bars: IntradayBar[], date: string, session: string) => bars.filter((b) => b.tradeDate === date && b.session === session).length;

// TQQQ, recorded 2026-12-01 with includePrePost=true: trading days 2026-11-23, 24, 25, 27 (a 13:00 close) and 30.
describe('parseIntradayBars, the 30-minute fixture', () => {
  const bars = parseIntradayBars(load('intraday-30m-5d'), '30m');

  test('a full day has 11 pre-market, 13 regular and the after-market bars the answer holds', () => {
    expect(count(bars, '2026-11-24', 'pre')).toBe(11);
    expect(count(bars, '2026-11-24', 'regular')).toBe(13);
    expect(count(bars, '2026-11-24', 'post')).toBe(6);
    expect(count(bars, '2026-11-30', 'post')).toBe(8);
    expect(bars.length).toBe(30 + 30 + 30 + 26 + 32);
  });

  test('every bar lasts 30 minutes and starts on its window grid, ascending', () => {
    const tp = load('intraday-30m-5d').chart.result[0].meta.tradingPeriods;
    const starts = (s: string) => tp[s].map((d: any) => d[0].start as number);
    for (const b of bars) expect(b.endAt - b.startAt).toBe(1800);
    for (const b of bars) {
      const windowStarts: number[] = starts(b.session).filter((s: number) => s <= b.startAt);
      expect((b.startAt - Math.max(...windowStarts)) % 1800).toBe(0);
    }
    for (let i = 1; i < bars.length; i++) expect(bars[i].startAt).toBeGreaterThan(bars[i - 1].startAt);
  });

  test('the first bar is the 04:00 pre-market one with its prices in myriadths and no volume', () => {
    expect(bars[0]).toEqual({
      startAt: 1795424400,
      endAt: 1795426200,
      tradeDate: '2026-11-23',
      session: 'pre',
      open: 450400n,
      high: bars[0].high,
      low: bars[0].low,
      close: 452800n,
      volume: 0n,
    });
    const first = bars.find((b) => b.session === 'regular')!;
    expect(first.volume).toBe(56387581n);
  });

  test('the off-grid row at the end of the answer is left out', () => {
    expect(bars.some((b) => b.startAt === 1796086797)).toBe(false);
    expect(bars.at(-1)!.startAt).toBe(1796085000);
  });

  test('the half day: the 12:30 regular bar ends at 13:00 and the after-market starts at 13:00', () => {
    const day = bars.filter((b) => b.tradeDate === '2026-11-27');
    const regular = day.filter((b) => b.session === 'regular');
    expect(regular.length).toBe(7);
    expect(regular.at(-1)!.startAt).toBe(1795800600);
    expect(regular.at(-1)!.endAt - regular.at(-1)!.startAt).toBe(1800);
    expect(regular.at(-1)!.endAt).toBe(1795802400);
    const post = day.filter((b) => b.session === 'post');
    expect(post[0].startAt).toBe(1795802400);
    expect(post.length).toBe(8);
  });
});

describe('parseIntradayBars, the 1-hour fixture', () => {
  const bars = parseIntradayBars(load('intraday-1h-halfday'), '1h');

  test('the 09:00 pre-market bar ends at 09:30', () => {
    const pre = bars.filter((b) => b.tradeDate === '2026-11-24' && b.session === 'pre');
    expect(pre.length).toBe(6);
    expect(pre.at(-1)!.startAt).toBe(1795528800);
    expect(pre.at(-1)!.endAt).toBe(1795530600);
  });

  test('a full day: regular bars from 09:30 on the hour, the last one lasts 30 minutes', () => {
    const regular = bars.filter((b) => b.tradeDate === '2026-11-24' && b.session === 'regular');
    expect(regular.map((b) => b.endAt - b.startAt)).toEqual([3600, 3600, 3600, 3600, 3600, 3600, 1800]);
    expect(regular[0].startAt).toBe(1795530600);
  });

  // On the half day the provider sends the 12:30 row of the 1-hour grid (the half hour before the 13:00 close) with
  // nulls in every field, in every answer recorded; the row is left out like any row with no price.
  test('the half day: the 12:30 row is all nulls and gives no bar, the after-market starts at 13:00', () => {
    const day = bars.filter((b) => b.tradeDate === '2026-11-27');
    const regular = day.filter((b) => b.session === 'regular');
    expect(load('intraday-1h-halfday').chart.result[0].indicators.quote[0].close[57]).toBeNull();
    expect(regular.map((b) => b.endAt - b.startAt)).toEqual([3600, 3600, 3600]);
    expect(day.find((b) => b.session === 'post')!.startAt).toBe(1795802400);
  });

  test('the half day with that row filled in by hand: its bar ends at 13:00', () => {
    const body = load('intraday-1h-halfday');
    const q = body.chart.result[0].indicators.quote[0];
    for (const key of ['open', 'high', 'low', 'close']) q[key][57] = 48.7;
    q.volume[57] = 1000;
    const day = parseIntradayBars(body, '1h').filter((b) => b.tradeDate === '2026-11-27' && b.session === 'regular');
    expect(day.map((b) => b.endAt - b.startAt)).toEqual([3600, 3600, 3600, 1800]);
    expect(day.at(-1)!.startAt).toBe(1795800600);
    expect(day.at(-1)!.endAt).toBe(1795802400);
  });
});

describe('finishedBars, the live fixture', () => {
  // intraday-30m-live.json is the 30-minute recording with two rows put in by hand after the last row of the half day
  // (2026-11-27 16:30): the grid row of 17:00 (1795816800) and an off-grid row 437 seconds into it, all four prices equal.
  const bars = parseIntradayBars(load('intraday-30m-live'), '30m');
  const forming = bars.find((b) => b.startAt === 1795816800)!;

  test('the forming grid row is parsed and the off-grid row is not', () => {
    expect(forming.session).toBe('post');
    expect(forming.tradeDate).toBe('2026-11-27');
    expect(forming.endAt).toBe(1795818600);
    expect(bars.some((b) => b.startAt === 1795817237)).toBe(false);
    expect(bars.length).toBe(parseIntradayBars(load('intraday-30m-5d'), '30m').length + 1);
  });

  test('it is not finished inside its window and is finished at its end', () => {
    const inside = new Date((forming.startAt + 437) * 1000);
    expect(finishedBars(bars, inside).some((b) => b.startAt === forming.startAt)).toBe(false);
    expect(finishedBars(bars, new Date((forming.endAt - 1) * 1000)).some((b) => b.startAt === forming.startAt)).toBe(false);
    expect(finishedBars(bars, new Date(forming.endAt * 1000)).some((b) => b.startAt === forming.startAt)).toBe(true);
  });

  test('the bars before it are finished and the ones after it are not', () => {
    const now = new Date((forming.startAt + 437) * 1000);
    const done = finishedBars(bars, now);
    expect(done.length).toBe(bars.filter((b) => b.startAt < forming.startAt).length);
    expect(done.every((b) => b.endAt * 1000 <= now.getTime())).toBe(true);
  });
});
