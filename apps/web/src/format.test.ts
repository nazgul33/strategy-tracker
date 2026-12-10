import { describe, expect, test } from 'bun:test';

import { costInputText, costPercentText, gapText, isoDate, isoDateTime, nyDate, nyDateTime } from './format';

// Date-only wire values must pass through untouched, and the space-separated
// naive timestamps from MySQL DATESTRINGS must never be re-rendered through
// Date (that would apply a bogus timezone shift).
describe('isoDate', () => {
  test('accepts bare date-only values', () => {
    expect(isoDate('2026-01-05')).toBe('2026-01-05');
  });

  test('accepts datetime variants and returns the date part', () => {
    expect(isoDate('2026-01-05T00:00:00.000Z')).toBe('2026-01-05');
    expect(isoDate('2026-01-05 14:30:00')).toBe('2026-01-05');
  });

  test('null or garbage renders as an em dash', () => {
    expect(isoDate(null)).toBe('—');
    expect(isoDate('bogus')).toBe('—');
  });

  test('date-shaped prefix followed by junk is rejected', () => {
    expect(isoDate('2026-01-05xyz')).toBe('—');
  });
});

describe('isoDateTime', () => {
  test('a bare date renders as the date (no fake midnight timestamp)', () => {
    expect(isoDateTime('2026-01-05')).toBe('2026-01-05');
  });

  test('naive server wall-clock values are shown as-is, not timezone-shifted', () => {
    expect(isoDateTime('2026-01-05 14:30:00')).toBe('2026-01-05 14:30');
    expect(isoDateTime('2026-01-05T14:30:00')).toBe('2026-01-05 14:30');
  });

  test('instant values are rendered as date and time in the viewer timezone', () => {
    // The viewer's offset is unknown here, so pin the shape, not the digits.
    expect(isoDateTime('2026-01-05T00:00:00.000Z')).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(isoDateTime('2026-01-05T23:30:00+09:00')).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  test('null or garbage renders as an em dash', () => {
    expect(isoDateTime(null)).toBe('—');
    expect(isoDateTime('bogus')).toBe('—');
  });
});

// gapText takes the i18n lookup, same as the pages do; a tiny stub keeps the
// formatter test free of React context.
const t = (key: string) => (key === 'fmt.gapDefault' ? 'default' : key);

describe('gapText', () => {
  test('a positive percent renders with a percent sign', () => {
    expect(gapText(2.5, t)).toBe('2.5%');
    expect(gapText(0.0001, t)).toBe('0.0001%');
    expect(gapText(100, t)).toBe('100%');
  });

  test('0 means "server decides" and shows the catalog default word', () => {
    expect(gapText(0, t)).toBe('default');
  });

  test('null or undefined renders as an em dash', () => {
    expect(gapText(null, t)).toBe('—');
    expect(gapText(undefined, t)).toBe('—');
  });
});

describe('costPercentText', () => {
  test('always shows three decimals and its own percent sign, no space', () => {
    expect(costPercentText(700)).toBe('0.070%');
    expect(costPercentText(0)).toBe('0.000%');
    expect(costPercentText(10)).toBe('0.001%');
    expect(costPercentText(1250)).toBe('0.125%');
    expect(costPercentText(1_000_000)).toBe('100.000%');
  });

  test('a fourth decimal appears only when the rate is not a multiple of 10 ppm', () => {
    expect(costPercentText(705)).toBe('0.0705%');
    expect(costPercentText(1)).toBe('0.0001%');
    expect(costPercentText(12_345)).toBe('1.2345%');
  });

  test('boundaries around a whole percent and 100%', () => {
    expect(costPercentText(9_999)).toBe('0.9999%');
    expect(costPercentText(10_001)).toBe('1.0001%');
    expect(costPercentText(1_000_005)).toBe('100.0005%');
  });

  test('a non-integer or negative rate falls back to the bare input text', () => {
    expect(costPercentText(-700)).toBe(`${costInputText(-700)}%`);
    expect(costPercentText(12.5)).toBe(`${costInputText(12.5)}%`);
  });

  test('missing or non-finite values render as an em dash', () => {
    expect(costPercentText(null)).toBe('—');
    expect(costPercentText(undefined)).toBe('—');
    expect(costPercentText(Number.NaN)).toBe('—');
  });
});

describe('costInputText', () => {
  test('is the bare three-decimal number an input holds', () => {
    expect(costInputText(700)).toBe('0.070');
    expect(costInputText(0)).toBe('0.000');
  });

  test('non-finite is blank', () => {
    expect(costInputText(Number.NaN)).toBe('');
  });
});

describe('nyDateTime', () => {
  test('an instant is shown as New York wall-clock time, in winter and in summer', () => {
    expect(nyDateTime('2026-11-09T20:30:00Z')).toBe('2026-11-09 15:30');
    expect(nyDateTime('2026-07-01T19:30:00Z')).toBe('2026-07-01 15:30');
  });

  test('the New York date can be the day before the UTC one', () => {
    expect(nyDateTime('2026-11-10T00:30:00.000Z')).toBe('2026-11-09 19:30');
  });

  test('either side of a clock change', () => {
    expect(nyDateTime('2026-11-01T05:59:00Z')).toBe('2026-11-01 01:59');
    expect(nyDateTime('2026-11-01T07:00:00Z')).toBe('2026-11-01 02:00');
    expect(nyDateTime('2026-03-08T06:59:00Z')).toBe('2026-03-08 01:59');
    expect(nyDateTime('2026-03-08T07:00:00Z')).toBe('2026-03-08 03:00');
  });

  test('midnight is 00:00, never 24:00', () => {
    expect(nyDateTime('2026-11-09T05:00:00Z')).toBe('2026-11-09 00:00');
  });

  test('null, empty and garbage render as an em dash', () => {
    expect(nyDateTime(null)).toBe('—');
    expect(nyDateTime(undefined)).toBe('—');
    expect(nyDateTime('')).toBe('—');
    expect(nyDateTime('bogus')).toBe('—');
  });

  test('a date-time with no zone is read as UTC, whatever the browser zone is', () => {
    const saved = process.env.TZ;
    try {
      process.env.TZ = 'Asia/Seoul';
      expect(nyDateTime('2026-11-09T20:30:00')).toBe('2026-11-09 15:30');
      expect(nyDateTime('2026-11-09T20:30')).toBe('2026-11-09 15:30');
      expect(nyDateTime('2026-11-09T20:30:00Z')).toBe('2026-11-09 15:30');
      expect(nyDateTime('2026-11-10T05:30:00+09:00')).toBe('2026-11-09 15:30');
    } finally {
      // the runner defaults to UTC without setting TZ, so deleting the variable would fall back to the machine's zone
      process.env.TZ = saved ?? 'Etc/UTC';
    }
  });
});

describe('nyDate', () => {
  test('the New York date of an instant, which can be the day before the UTC one; garbage is an em dash', () => {
    expect(nyDate('2026-11-10T00:30:00.000Z')).toBe('2026-11-09');
    expect(nyDate('2026-11-09T05:00:00Z')).toBe('2026-11-09');
    expect(nyDate(null)).toBe('—');
    expect(nyDate('bogus')).toBe('—');
  });
});
