import { describe, expect, it } from 'bun:test';

import { nyClock } from './format';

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
