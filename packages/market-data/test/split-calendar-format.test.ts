import { describe, expect, test } from 'bun:test';
import { parseSplitCalendar, parseSplitRatio } from '@st/market-data/split-calendar';

const good = (i: number) => ({ symbol: `G${i}`, ratio: '2 : 1', executionDate: '12/20/2026' });
const bad = (i: number) => ({ symbol: `B${i}`, ratio: '2 : 1', executionDate: 'soon' });
const unreadable = (i: number) => ({ symbol: `U${i}`, ratio: 'a new form', executionDate: '12/20/2026' });
const answer = (rows: unknown[]) => ({ status: { rCode: 200 }, data: { rows } });

describe('the list\'s number forms', () => {
  test('a thousands separator is read', () => {
    expect(parseSplitRatio('1 : 1,000')).toEqual({ numerator: 1, denominator: 1000 });
    expect(parseSplitRatio('1,000 : 1')).toEqual({ numerator: 1000, denominator: 1 });
    expect(parseSplitRatio('1 : 10,000.5')).toEqual({ numerator: 2, denominator: 20001 });
    expect(parseSplitRatio('1,5 : 1')).toBeNull();
    expect(parseSplitRatio('1,0000 : 1')).toBeNull();
    expect(parseSplitRatio('1,00 : 1')).toBeNull();
  });
});

describe('a mostly unreadable list', () => {
  test('ten rows with six bad is not the list; five bad is read', () => {
    const six = [...Array.from({ length: 4 }, (_, i) => good(i)), ...Array.from({ length: 6 }, (_, i) => bad(i))];
    expect(parseSplitCalendar(answer(six))).toBeNull();
    const five = [...Array.from({ length: 5 }, (_, i) => good(i)), ...Array.from({ length: 5 }, (_, i) => bad(i))];
    expect(parseSplitCalendar(answer(five))).toHaveLength(5);
  });

  test('ten rows with six unreadable ratios is not the list either', () => {
    const rows = [...Array.from({ length: 4 }, (_, i) => good(i)), ...Array.from({ length: 6 }, (_, i) => unreadable(i))];
    expect(parseSplitCalendar(answer(rows))).toBeNull();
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
