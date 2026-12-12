import { describe, expect, it } from 'bun:test';

import { nyClock } from './format';

describe('nyClock', () => {
  it('is the New York wall-clock time as HH:MM ET in winter time', () => {
    expect(nyClock('2026-12-08T15:00:00.000Z')).toBe('10:00 ET');
    expect(nyClock('2026-12-08T22:30:00.000Z')).toBe('17:30 ET');
    expect(nyClock('2026-12-08T09:00:00.000Z')).toBe('04:00 ET');
  });

  it('is the New York wall-clock time as HH:MM ET in summer time', () => {
    expect(nyClock('2026-07-01T14:00:00.000Z')).toBe('10:00 ET');
    expect(nyClock('2026-07-01T21:30:00.000Z')).toBe('17:30 ET');
  });

  it('follows the change of offset on the day itself', () => {
    expect(nyClock('2027-03-14T06:59:00.000Z')).toBe('01:59 ET');
    expect(nyClock('2027-03-14T07:00:00.000Z')).toBe('03:00 ET');
  });

  it('is a dash for nothing or garbage', () => {
    expect(nyClock(null)).toBe('—');
    expect(nyClock('')).toBe('—');
    expect(nyClock('not a time')).toBe('—');
  });
});
