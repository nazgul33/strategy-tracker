import { describe, expect, it, test } from 'bun:test';

import { costInputText, costPercentText, gapText, isoDate, isoDateTime, nyClock, nyDate, nyDateTime } from './format';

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
  it('reads a plain server stamp as UTC and shows it in the given zone', () => {
    expect(isoDateTime('2026-12-11 23:03:02', 'UTC')).toBe('2026-12-11 23:03');
    expect(isoDateTime('2026-12-11 23:03:02', 'Europe/Paris')).toBe('2026-12-12 00:03');
    expect(isoDateTime('2026-12-11 23:03:02', 'America/New_York')).toBe('2026-12-11 18:03');
    expect(isoDateTime('2026-12-11 23:03:02', 'Asia/Seoul')).toBe('2026-12-12 08:03');
  });
  it('never shifts a bare date, in any zone', () => {
    for (const zone of ['UTC', 'Europe/Paris', 'America/New_York', 'Asia/Seoul', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'])
      expect(isoDateTime('2026-12-11', zone)).toBe('2026-12-11');
  });
  it('reads every form of one instant alike', () => {
    for (const iso of ['2026-12-11 23:03:02', '2026-12-11T23:03:02', '2026-12-11T23:03', '2026-12-11 23:03:02.500',
      '2026-12-11T23:03:02Z', '2026-12-11T23:03:02.000Z', '2026-12-12T08:03:02+09:00', '2026-12-11T18:03:02-05:00'])
      expect(isoDateTime(iso, 'Europe/Paris')).toBe('2026-12-12 00:03');
  });
  it('follows the daylight saving time of the zone', () => {
    expect(isoDateTime('2026-03-29 00:30:00', 'Europe/Paris')).toBe('2026-03-29 01:30');
    expect(isoDateTime('2026-03-29 01:30:00', 'Europe/Paris')).toBe('2026-03-29 03:30');
    expect(isoDateTime('2026-11-01 05:30:00', 'America/New_York')).toBe('2026-11-01 01:30');
    expect(isoDateTime('2026-11-01 06:30:00', 'America/New_York')).toBe('2026-11-01 01:30');
  });
  it('shows a dash for nothing or garbage, and UTC for a zone that is none', () => {
    for (const iso of [null, undefined, '', 'bogus']) expect(isoDateTime(iso, 'UTC')).toBe('—');
    expect(isoDateTime('2026-12-11 23:03:02', 'Mars/Phobos')).toBe('2026-12-11 23:03');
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
    expect(nyDateTime('2026-11-09T20:30:00Z')).toBe('2026-11-09 15:30 ET');
    expect(nyDateTime('2026-07-01T19:30:00Z')).toBe('2026-07-01 15:30 ET');
  });

  test('the New York date can be the day before the UTC one', () => {
    expect(nyDateTime('2026-11-10T00:30:00.000Z')).toBe('2026-11-09 19:30 ET');
  });

  test('either side of a clock change', () => {
    expect(nyDateTime('2026-11-01T05:59:00Z')).toBe('2026-11-01 01:59 ET');
    expect(nyDateTime('2026-11-01T07:00:00Z')).toBe('2026-11-01 02:00 ET');
    expect(nyDateTime('2026-03-08T06:59:00Z')).toBe('2026-03-08 01:59 ET');
    expect(nyDateTime('2026-03-08T07:00:00Z')).toBe('2026-03-08 03:00 ET');
  });

  test('midnight is 00:00, never 24:00', () => {
    expect(nyDateTime('2026-11-09T05:00:00Z')).toBe('2026-11-09 00:00 ET');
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
      expect(nyDateTime('2026-11-09T20:30:00')).toBe('2026-11-09 15:30 ET');
      expect(nyDateTime('2026-11-09T20:30')).toBe('2026-11-09 15:30 ET');
      expect(nyDateTime('2026-11-09T20:30:00Z')).toBe('2026-11-09 15:30 ET');
      expect(nyDateTime('2026-11-10T05:30:00+09:00')).toBe('2026-11-09 15:30 ET');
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

describe('nyClock', () => {
  it('is the New York wall-clock time as HH:MM ET in winter time', () => {
    expect(nyClock('2026-12-08T15:00:00.000Z')).toBe('10:00 ET');
    expect(nyClock('2026-12-08T22:30:00.000Z')).toBe('17:30 ET');
    expect(nyClock('2026-12-08T09:00:00.000Z')).toBe('04:00 ET');
  });

  it('is a dash for nothing', () => {
    expect(nyClock(null)).toBe('—');
  });
});
