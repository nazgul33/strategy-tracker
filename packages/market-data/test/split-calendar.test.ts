import { describe, expect, test } from 'bun:test';
import { MarketDataError } from '@st/market-data';
import { fetchSplitCalendar, parseSplitCalendar, parseSplitRatio } from '@st/market-data/split-calendar';
import { readFileSync } from 'node:fs';

const load = (): any => JSON.parse(readFileSync(new URL('./fixtures/split-calendar-nasdaq.json', import.meta.url), 'utf8'));
const serve = (body: unknown, status = 200): typeof fetch => (() => Promise.resolve(new Response(JSON.stringify(body), { status }))) as any;
const failure = async (p: Promise<unknown>): Promise<any> => p.then(() => null, (e) => e);

describe('parseSplitRatio', () => {
  test('the forms of the list, in lowest terms; a percent is a stock dividend of 100 + p new shares for 100 old ones', () => {
    const cases: [string, [number, number]][] = [
      ['1 : 4', [1, 4]], ['3:1', [3, 1]], ['1:100', [1, 100]], ['2 : 15', [2, 15]], ['10 : 5', [2, 1]],
      // a decimal part is scaled by its decimals
      ['1 : 7.99', [100, 799]], ['1.5 : 1', [3, 2]], ['2.50 : 0.5', [5, 1]],
      ['5%', [21, 20]], ['0.5%', [201, 200]], ['8%', [27, 25]], [' 100% ', [2, 1]],
      // a thousands separator
      ['1 : 1,000', [1, 1000]], ['1,000 : 1', [1000, 1]], ['1 : 10,000.5', [2, 20001]],
      // the limit holds after reducing
      ['1 : 1000000', [1, 1_000_000]], ['2000000 : 4000000', [1, 2]],
    ];
    for (const [text, [numerator, denominator]] of cases) expect([text, parseSplitRatio(text)]).toEqual([text, { numerator, denominator }]);
  });

  test('another form, a zero part or a part outside 1..1_000_000 after reducing is null', () => {
    for (const text of ['abc', '', '0 : 1', '1 : 0', '-1 : 2', '1 : 2000000', '1000001 : 1', '1 : 2 : 3', '-5%', '5 %%', '1 :', ': 2', '1.2.3 : 1', '1e3 : 1', '1,5 : 1', '1,0000 : 1', '1,00 : 1']) {
      expect([text, parseSplitRatio(text)]).toEqual([text, null]);
    }
  });
});

describe('parseSplitCalendar on the recorded answer', () => {
  const rows = parseSplitCalendar(load())!;
  const of = (symbol: string) => rows.find((r) => r.symbol === symbol);

  test('the forms of the live answer; 12/1/2026 and 12/01/2026 are the same day', () => {
    expect(of('QID')).toMatchObject({ effectiveOn: '2026-12-01', numerator: 1, denominator: 4, ratioText: '1 : 4' });
    expect(of('CBSH')).toMatchObject({ effectiveOn: '2026-12-01', numerator: 21, denominator: 20, ratioText: '5%' });
    expect(of('DDC')).toMatchObject({ numerator: 100, denominator: 799, ratioText: '1 : 7.99', effectiveOn: '2026-11-30' });
    expect(of('SITM')).toMatchObject({ numerator: 3, denominator: 1, ratioText: '3:1', effectiveOn: '2026-12-07' });
    expect(of('MYND')).toMatchObject({ numerator: 2, denominator: 15 });
  });

  test('an unreadable ratio keeps its text with both parts null; one over the limit too', () => {
    expect(of('HANDX')).toEqual({ symbol: 'HANDX', effectiveOn: '2026-12-10', numerator: null, denominator: null, ratioText: 'reverse' });
    expect(of('HANDY')).toMatchObject({ numerator: null, denominator: null, ratioText: '1 : 2000000' });
  });

  test('a row with no symbol or an unreadable date is left out', () => {
    expect(rows.some((r) => r.ratioText === '1 : 2' && r.effectiveOn === '2026-12-10')).toBe(false);
    expect(of('HANDZ')).toBeUndefined();
    expect(rows.length).toBe(load().data.rows.length - 2);
  });

  test('dates that are not real calendar days are left out', () => {
    const answer = (executionDate: string) => ({ data: { rows: [{ symbol: 'A', name: 'a', ratio: '1 : 2', executionDate }, { symbol: 'B', name: 'b', ratio: '1 : 2', executionDate: '12/2/2026' }] }, status: { rCode: 200 } });
    for (const d of ['2/29/2027', '13/1/2026', '0/5/2026', '12/32/2026', '12-1-2026', '2026-12-01', '', '12/1/26']) {
      expect(parseSplitCalendar(answer(d))!.map((r) => r.symbol)).toEqual(['B']);
    }
    expect(parseSplitCalendar(answer('2/29/2028'))!.map((r) => r.effectiveOn)).toEqual(['2028-02-29', '2026-12-02']);
  });

  test('a row that is not an object or has a missing or non-text field is left out', () => {
    const body = {
      data: {
        rows: [
          null,
          'x',
          { symbol: 5, ratio: '1 : 2', executionDate: '12/2/2026' },
          { symbol: 'C', ratio: 3, executionDate: '12/2/2026' },
          { symbol: 'E', ratio: '1 : 2' },
          { symbol: 'F', ratio: '1 : 2', executionDate: null },
          { symbol: 'D', ratio: '1 : 2', executionDate: '12/2/2026' },
        ],
      },
      status: { rCode: 200 },
    };
    expect(parseSplitCalendar(body)!.map((r) => r.symbol)).toEqual(['D']);
  });

  test('a row that is no split (1 for 1) is left out; a list of such rows is not complete', () => {
    const row = (symbol: string, ratio: string) => ({ symbol, name: symbol, ratio, executionDate: '12/2/2026' });
    const body = (rows: unknown[]) => ({ data: { rows }, status: { rCode: 200 } });
    expect(parseSplitCalendar(body([row('A', '2 : 2'), row('B', '0%'), row('C', '1 : 2')]))!.map((r) => r.symbol)).toEqual(['C']);
    expect(parseSplitCalendar(body([row('A', '2 : 2'), row('B', '0%')]))).toBeNull();
  });

  test('ratioText is cut to 32 characters and a symbol of more than 16 is left out', () => {
    const long = '1 : 2' + ' '.repeat(40) + 'x';
    const body = {
      data: {
        rows: [
          { symbol: 'A', ratio: long, executionDate: '12/2/2026' },
          { symbol: 'ABCDEFGHIJKLMNOPQ', ratio: '1 : 2', executionDate: '12/2/2026' },
          { symbol: '  abcdefghijklmnop  ', ratio: '1 : 2', executionDate: '12/2/2026' },
        ],
      },
      status: { rCode: 200 },
    };
    const rows = parseSplitCalendar(body)!;
    expect(rows.map((r) => r.symbol)).toEqual(['A', 'ABCDEFGHIJKLMNOP']);
    expect(rows[0]!.ratioText).toBe(long.slice(0, 32));
    expect(rows[0]!.ratioText.length).toBe(32);
    expect(rows[0]).toMatchObject({ numerator: null, denominator: null });
  });
});

const good = (i: number) => ({ symbol: `G${i}`, ratio: '2 : 1', executionDate: '12/20/2026' });
const bad = (i: number) => ({ symbol: `B${i}`, ratio: '2 : 1', executionDate: 'soon' });
const unreadable = (i: number) => ({ symbol: `U${i}`, ratio: 'a new form', executionDate: '12/20/2026' });
const answer = (rows: unknown[]) => ({ status: { rCode: 200 }, data: { rows } });

describe('a mostly unreadable list', () => {
  test('ten rows with six bad is not the list; five bad is read', () => {
    const six = [...Array.from({ length: 4 }, (_, i) => good(i)), ...Array.from({ length: 6 }, (_, i) => bad(i))];
    expect(parseSplitCalendar(answer(six))).toBeNull();
    const five = [...Array.from({ length: 5 }, (_, i) => good(i)), ...Array.from({ length: 5 }, (_, i) => bad(i))];
    expect(parseSplitCalendar(answer(five))).toHaveLength(5);
  });

  test('every kind of bad row counts toward the check', () => {
    const kinds = [{ symbol: 1, ratio: '2 : 1', executionDate: '12/20/2026' }, { symbol: '  ', ratio: '2 : 1', executionDate: '12/20/2026' },
      { symbol: 'X', ratio: '2 : 1', executionDate: '13/40/2026' }, { symbol: 'X', ratio: 7, executionDate: '12/20/2026' }, unreadable(1), null];
    const rows = [...Array.from({ length: 4 }, (_, i) => good(i)), ...kinds];
    expect(parseSplitCalendar(answer(rows))).toBeNull();
  });

  test('nine rows all bad but one are read as now', () => {
    expect(parseSplitCalendar(answer([good(1), ...Array.from({ length: 8 }, (_, i) => bad(i))]))).toEqual([expect.objectContaining({ symbol: 'G1' })]);
    // a ratio that cannot be read is kept with no ratio, as before
    const rows = [good(1), ...Array.from({ length: 8 }, (_, i) => unreadable(i))];
    expect(parseSplitCalendar(answer(rows))).toEqual([expect.objectContaining({ symbol: 'G1' }), ...Array.from({ length: 8 }, (_, i) => expect.objectContaining({ symbol: `U${i}`, numerator: null }))]);
  });

  test('a 1-for-1 row and an over-long symbol are not bad', () => {
    const rows = [
      ...Array.from({ length: 4 }, (_, i) => good(i)),
      ...Array.from({ length: 3 }, (_, i) => ({ symbol: `ONE${i}`, ratio: '1 : 1', executionDate: '12/20/2026' })),
      ...Array.from({ length: 3 }, (_, i) => ({ symbol: `A_VERY_LONG_SYMBOL_${i}`, ratio: '2 : 1', executionDate: '12/20/2026' })),
    ];
    expect(parseSplitCalendar(answer(rows))?.map((r) => r.symbol)).toEqual(['G0', 'G1', 'G2', 'G3']);
  });
});

describe('parseSplitCalendar, an answer that is not the list', () => {
  const rows = [{ symbol: 'A', name: 'a', ratio: '1 : 2', executionDate: '12/2/2026' }];
  test('null for anything but a complete answer', () => {
    expect(parseSplitCalendar({})).toBeNull();
    expect(parseSplitCalendar(null)).toBeNull();
    expect(parseSplitCalendar('<html>Access Denied</html>')).toBeNull();
    expect(parseSplitCalendar({ data: { rows: [] }, status: { rCode: 200 } })).toBeNull();
    expect(parseSplitCalendar({ data: { rows: [] } })).toBeNull();
    expect(parseSplitCalendar({ data: null, status: { rCode: 200 } })).toBeNull();
    expect(parseSplitCalendar({ data: { rows: 'x' }, status: { rCode: 200 } })).toBeNull();
    expect(parseSplitCalendar({ data: { rows }, status: { rCode: 400 } })).toBeNull();
    expect(parseSplitCalendar({ data: { rows }, status: null })).toBeNull();
    expect(parseSplitCalendar({ data: { rows }, status: { rCode: '200' } })).toBeNull();
  });
});

describe('fetchSplitCalendar', () => {
  test('asks the list with the browser-like headers and a time limit', async () => {
    const seen: Array<{ url: unknown; init?: RequestInit }> = [];
    const fetchImpl = ((url: unknown, init?: RequestInit) => {
      seen.push({ url, init });
      return Promise.resolve(new Response(JSON.stringify(load())));
    }) as any;
    const rows = await fetchSplitCalendar('2026-11-17', fetchImpl);
    expect(rows.length).toBe(load().data.rows.length - 2);
    expect(seen.length).toBe(1);
    expect(seen[0]!.url).toBe('https://api.nasdaq.com/api/calendar/splits?date=2026-11-17');
    const headers = new Headers(seen[0]!.init?.headers);
    expect(headers.get('user-agent')).toMatch(/Mozilla\/5\.0/);
    expect(headers.get('accept')).toBe('application/json, text/plain, */*');
    expect(headers.get('accept-language')).toBe('en-US,en;q=0.9');
    expect(headers.get('origin')).toBe('https://www.nasdaq.com');
    expect(headers.get('referer')).toBe('https://www.nasdaq.com/');
    expect(headers.get('sec-fetch-dest')).toBe('empty');
    expect(headers.get('sec-fetch-mode')).toBe('cors');
    expect(headers.get('sec-fetch-site')).toBe('same-site');
    expect(seen[0]!.init?.signal).toBeInstanceOf(AbortSignal);
  });

  test('a row dated before the asked day is left out', async () => {
    const rows = await fetchSplitCalendar('2026-12-01', serve(load()));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.effectiveOn >= '2026-12-01')).toBe(true);
    expect(rows.some((r) => r.symbol === 'QID')).toBe(true);
    expect(rows.some((r) => r.symbol === 'DDC')).toBe(false);
  });

  test('an answer with no row from the asked day on is not a complete answer', async () => {
    const error = await failure(fetchSplitCalendar('2027-01-01', serve(load())));
    expect(error).toBeInstanceOf(MarketDataError);
    expect(error.kind).toBe('http');
    const lastDay = parseSplitCalendar(load())!.map((r) => r.effectiveOn).sort().pop()!;
    expect((await fetchSplitCalendar(lastDay, serve(load()))).length).toBeGreaterThan(0);
  });

  test('a 403, a body that is not JSON, an empty list and an error status are MarketDataError http', async () => {
    const cases: typeof fetch[] = [
      serve({ error: 'forbidden' }, 403),
      (() => Promise.resolve(new Response('<html>Access Denied</html>'))) as any,
      serve({ data: { rows: [] }, status: { rCode: 200 } }),
      serve({ data: { rows: [{ symbol: 'A', ratio: '1 : 2', executionDate: '12/2/2026' }] }, status: { rCode: 500 } }),
    ];
    for (const fetchImpl of cases) {
      const error = await failure(fetchSplitCalendar('2026-11-17', fetchImpl));
      expect(error).toBeInstanceOf(MarketDataError);
      expect(error.kind).toBe('http');
    }
  });
});
