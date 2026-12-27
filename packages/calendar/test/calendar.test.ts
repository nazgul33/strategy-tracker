import { test, expect } from 'bun:test';
import { addDays, dayInfo, isCoveredYear, isTradingDay, prevTradingDay, nextTradingDay, calendarCrossCheck } from '@st/calendar';

test('addDays crosses month, leap-day and year boundaries', () => {
  expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
  expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
  expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  expect(addDays('2026-03-08', 1)).toBe('2026-03-09');
});

test('dayInfo: weekends and holidays are closed, an ordinary day is open, early closes carry the time', () => {
  // date, open, early close
  const days = [
    ['2026-11-07', false, undefined], // Saturday
    ['2026-11-26', false, undefined], // Thanksgiving
    ['2026-07-03', false, undefined],
    ['2026-11-11', true, undefined], // Veterans Day
    ['2026-07-02', true, undefined],
    ['2026-11-27', true, '13:00'],
    ['2027-12-31', true, undefined],
    ['2024-12-25', false, undefined],
    ['2024-11-28', false, undefined],
    ['2024-07-04', false, undefined],
    ['2024-12-24', true, '13:00'],
    ['2025-01-09', false, undefined], // the one-off closure for President Carter
  ] as const;
  expect(days.map(([date]) => [date, dayInfo(date).open, dayInfo(date).earlyCloseET])).toEqual(days.map((d) => [...d]));
  expect(dayInfo('2026-11-07').holidayName).toBeUndefined();
  expect(dayInfo('2026-11-26').holidayName!.en).toBe('Thanksgiving');
  expect(isTradingDay('2025-01-09')).toBe(false);
});

test('the previous and the next trading day skip weekends and holidays, across a year too', () => {
  expect(prevTradingDay('2026-11-09')).toBe('2026-11-06');
  expect(prevTradingDay('2026-11-27')).toBe('2026-11-25');
  expect(nextTradingDay('2026-11-26')).toBe('2026-11-27');
  expect(nextTradingDay('2024-12-24')).toBe('2024-12-26');
  expect(prevTradingDay('2025-01-02')).toBe('2024-12-31');
});

test('weekday consistency', () => {
  for (const y of ['2024','2025','2026','2027']) {
    for (const h of (require('../src/nyse-data').NYSE_YEARS[y].holidays)) {
      const wd = new Date(h.date + 'T12:00:00Z').getUTCDay();
      expect(wd).not.toBe(0);
      expect(wd).not.toBe(6);
      expect(dayInfo(h.date).open).toBe(false);
    }
  }
});

test('crosscheck garbage', async () => {
  const r = await calendarCrossCheck('2026-11-07', (async () => ({ ok: false, json: async () => { throw new Error('x'); } })) as any);
  expect(r.agree).toBe(true);
  expect(r.error).toBeDefined();
});

test('crosscheck ok', async () => {
  const r = await calendarCrossCheck('2026-11-07', (async () => ({ ok: true, json: async () => ({ tradingDay: false }) })) as any);
  expect(r.remoteOpen).toBe(false);
  expect(r.agree).toBe(dayInfo('2026-11-07').open === false);
});

test.each([
  ['tradingDay', '2026-11-11', false],
  ['is_trading_day', '2026-11-11', false],
  ['tradingDay', '2026-11-26', true],
  ['is_trading_day', '2026-11-26', true],
])('crosscheck disagrees: %s on %s answers open=%p', async (key, date, remoteOpen) => {
  const r = await calendarCrossCheck(date, (async () => ({ ok: true, json: async () => ({ [key]: remoteOpen }) })) as any);
  expect(r).toEqual({ agree: false, remoteOpen });
});

test('isCoveredYear: 2024 and 2028 true, 2029 false', () => {
  expect(isCoveredYear('2024')).toBe(true);
  expect(isCoveredYear('2028')).toBe(true);
  expect(isCoveredYear('2029')).toBe(false);
  expect(isCoveredYear('toString')).toBe(false);
});
