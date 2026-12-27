import { describe, expect, it, spyOn } from 'bun:test';
import { MAX_SPLIT_PART, fetchDailyBarsAndSplits, fetchLastClose, normalizeSplitRatio } from '@st/market-data';
import { readFileSync } from 'node:fs';

// The fixture is Yahoo's answer for NVDA around its 10:1 split of 2024-06-10, trimmed.
const fixture: any = JSON.parse(readFileSync(new URL('./fixtures/chart-1d-splits.json', import.meta.url), 'utf8'));

const DAY_0607 = 1717767000;
const DAY_0610 = 1718026200;
const DAY_0611 = 1718112600;

function stub(body: unknown, seen: string[] = []): typeof fetch {
  const fetchImpl = (url: any) => {
    seen.push(String(url));
    return Promise.resolve(new Response(JSON.stringify(body)));
  };
  return fetchImpl as any;
}

function withSplits(splits: Record<string, unknown> | null): any {
  const body = JSON.parse(JSON.stringify(fixture));
  if (splits === null) delete body.chart.result[0].events;
  else body.chart.result[0].events.splits = splits;
  return body;
}

describe('split events', () => {
  it('returns the bars and the split of the fixture', async () => {
    const r = await fetchDailyBarsAndSplits('NVDA', '2024-06-07', '2024-06-12', stub(fixture));
    expect(r.bars.map((b) => b.date)).toEqual(['2024-06-07', '2024-06-10', '2024-06-11', '2024-06-12']);
    expect(r.splits).toEqual([{ date: '2024-06-10', numerator: 10, denominator: 1 }]);
  });

  it('fetchLastClose asks for split events and carries them', async () => {
    const seen: string[] = [];
    expect(await fetchLastClose('NVDA', stub(fixture, seen))).toEqual({
      date: '2024-06-12',
      close: 1_252_000n,
      high: 1_268_800n,
      splits: [{ date: '2024-06-10', numerator: 10, denominator: 1 }],
      bars: [
        { date: '2024-06-07', close: 1_208_880n, high: 1_216_920n },
        { date: '2024-06-10', close: 1_217_900n, high: 1_231_000n },
        { date: '2024-06-11', close: 1_209_100n, high: 1_228_700n },
        { date: '2024-06-12', close: 1_252_000n, high: 1_268_800n },
      ],
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('range=10d&interval=1d&events=splits');
  });

  it('no events block, or one without a splits key, means no splits and no warning', async () => {
    const dividendsOnly = JSON.parse(JSON.stringify(fixture));
    dividendsOnly.chart.result[0].events = { dividends: { [DAY_0610]: { amount: 0.01, date: DAY_0610 } } };
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const body of [withSplits(null), dividendsOnly]) {
        const r = await fetchDailyBarsAndSplits('NVDA', '2024-06-07', '2024-06-12', stub(body));
        expect(r.splits).toEqual([]);
        expect(r.bars).toHaveLength(4);
        expect((await fetchLastClose('NVDA', stub(body))).splits).toEqual([]);
      }
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('normalizeSplitRatio writes a fraction as whole numbers in lowest terms and refuses what it cannot write', () => {
    expect(normalizeSplitRatio(1.5, 1)).toEqual({ numerator: 3, denominator: 2 });
    expect(normalizeSplitRatio(10, 1)).toEqual({ numerator: 10, denominator: 1 });
    expect(normalizeSplitRatio(0.125, 1)).toEqual({ numerator: 1, denominator: 8 });
    expect(normalizeSplitRatio(1.281, 1)).toEqual({ numerator: 1281, denominator: 1000 });
    expect(normalizeSplitRatio(4, 6)).toEqual({ numerator: 2, denominator: 3 });
    expect(MAX_SPLIT_PART).toBe(1_000_000);
    for (const [n, d] of [[0, 1], [1, 0], [-2, 1], [NaN, 1], [Infinity, 1], [2, 2], [1.0000001, 1], [1_000_001, 1]]) expect(normalizeSplitRatio(n!, d!)).toBeNull();
  });

  it('a fractional split event is returned as whole numbers, events sorted by day', async () => {
    // The keys are swapped against the dates, so the order of the answer cannot come from the keys.
    const body = withSplits({
      [DAY_0607]: { date: DAY_0611, numerator: 1.5, denominator: 1, splitRatio: '3:2' },
      [DAY_0611]: { date: DAY_0607, numerator: 1, denominator: 4, splitRatio: '1:4' },
    });
    const expected = [
      { date: '2024-06-07', numerator: 1, denominator: 4 },
      { date: '2024-06-11', numerator: 3, denominator: 2 },
    ];
    expect((await fetchDailyBarsAndSplits('NVDA', '2024-06-07', '2024-06-12', stub(body))).splits).toEqual(expected);
    expect((await fetchLastClose('NVDA', stub(body))).splits).toEqual(expected);
  });

  it('skips an event it cannot use, with a warning that says which or why, and keeps the others', async () => {
    const kept = { [DAY_0611]: { date: DAY_0611, numerator: 3, denominator: 1 } };
    const cases: [Record<string, unknown>, string[]][] = [
      [{ [DAY_0607]: { date: DAY_0607, numerator: 2, denominator: 2, splitRatio: '2:2' } }, ['NVDA', '2024-06-07']],
      [{ [DAY_0610]: { date: DAY_0610, numerator: 1_000_001, denominator: 1, splitRatio: '1000001:1' } }, ['NVDA', '2024-06-10']],
      [{ [DAY_0607]: { numerator: 2, denominator: 1 } }, ['without a date']],
      [{ [DAY_0607]: { date: 1e20, numerator: 2, denominator: 1 } }, ['without a date']],
      [{ [DAY_0607]: { date: 1.5, numerator: 2, denominator: 1 } }, ['without a date']],
      [{ [DAY_0610]: { date: DAY_0610, splitRatio: '10:1' } }, ['it has no ratio']],
      [{ [DAY_0610]: { date: DAY_0610, denominator: 1 } }, ['it has no ratio']],
    ];
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const [bad, words] of cases) {
        warn.mockClear();
        const r = await fetchLastClose('NVDA', stub(withSplits({ ...bad, ...kept })));
        expect(r.splits).toEqual([{ date: '2024-06-11', numerator: 3, denominator: 1 }]);
        expect(r.close).toBe(1_252_000n);
        expect(warn).toHaveBeenCalledTimes(1);
        for (const word of words) expect(String(warn.mock.calls[0]![0])).toContain(word);
        expect(String(warn.mock.calls[0]![0])).not.toContain('undefined');
      }
    } finally {
      warn.mockRestore();
    }
  });
});
