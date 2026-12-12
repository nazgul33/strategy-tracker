import { describe, expect, it } from 'bun:test';
import { isZone, parseZone, timeZoneOf } from './zone';

describe('parseZone', () => {
  it('keeps utc, local, ny and an IANA name', () => {
    for (const zone of ['utc', 'local', 'ny', 'Asia/Seoul']) expect(parseZone(zone)).toBe(zone);
  });
  it('answers utc for nothing or a name that is no zone', () => {
    for (const stored of [null, '', 'Mars/Phobos', 'seoul']) expect(parseZone(stored)).toBe('utc');
  });
});

describe('timeZoneOf', () => {
  it('maps each setting to an Intl time zone', () => {
    expect(timeZoneOf('utc')).toBe('UTC');
    expect(timeZoneOf('ny')).toBe('America/New_York');
    expect(timeZoneOf('local', 'Europe/Paris')).toBe('Europe/Paris');
    expect(timeZoneOf('Asia/Seoul')).toBe('Asia/Seoul');
  });
});

describe('isZone', () => {
  it('accepts a name Intl knows and refuses one it does not', () => {
    expect(isZone('Europe/Paris')).toBe(true);
    expect(isZone('Mars/Phobos')).toBe(false);
  });
});
