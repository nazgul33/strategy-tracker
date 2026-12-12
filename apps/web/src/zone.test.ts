import { describe, expect, it } from 'bun:test';
import { lookup } from './i18n';
import { isZone, parseZone, searchZones, timeZoneOf, zoneCode, zoneLabel, zoneNames } from './zone';

describe('parseZone', () => {
  it('keeps utc, local, ny and an IANA name', () => {
    for (const zone of ['utc', 'local', 'ny', 'Asia/Seoul']) expect(parseZone(zone)).toBe(zone);
  });
  it('stores an IANA name in its canonical form', () => {
    expect(parseZone('asia/seoul')).toBe('Asia/Seoul');
  });
  it('maps a name that is UTC to utc and one that is New York to ny', () => {
    expect(parseZone('UTC')).toBe('utc');
    expect(parseZone('etc/utc')).toBe('utc');
    expect(parseZone('america/new_york')).toBe('ny');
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

describe('zoneCode', () => {
  it('names a zone by its letters, or by its offset where the browser has none', () => {
    expect(zoneCode('Europe/Paris', new Date('2026-12-12T10:00:00Z'))).toBe('CET');
    expect(zoneCode('Europe/Paris', new Date('2026-07-01T10:00:00Z'))).toBe('CEST');
    expect(zoneCode('America/New_York', new Date('2026-12-12T10:00:00Z'))).toBe('EST');
    expect(zoneCode('Asia/Seoul', new Date('2026-12-12T10:00:00Z'))).toBe('GMT+9');
  });
});

describe('zoneLabel', () => {
  const at = new Date('2026-12-12T10:00:00Z');
  const label = (lang: 'en' | 'ko', zone: string) => zoneLabel(zone, (key) => lookup(lang, key), 'Europe/Paris', at);
  it('translates the words and leaves the codes and the IANA names alone', () => {
    expect(label('en', 'utc')).toBe('UTC');
    expect(label('ko', 'utc')).toBe('UTC');
    expect(label('en', 'local')).toBe('Local · CET');
    expect(label('ko', 'local')).toBe('현지 시간 · CET');
    expect(label('en', 'ny')).toBe('New York');
    expect(label('ko', 'ny')).toBe('뉴욕');
    expect(label('en', 'Asia/Seoul')).toBe('Asia/Seoul');
    expect(label('ko', 'Asia/Seoul')).toBe('Asia/Seoul');
  });
});

describe('zoneNames', () => {
  it('lists the zones the browser knows, without UTC', () => {
    const names = zoneNames();
    expect(names).toContain('Asia/Seoul');
    expect(names).toContain('America/New_York');
    expect(names).not.toContain('UTC');
  });
  it('is empty where the browser cannot list them', () => {
    expect(zoneNames({})).toEqual([]);
  });
});

describe('searchZones', () => {
  const names = ['Asia/Seoul', 'America/New_York', 'Europe/Paris'];
  it('gives every zone for no query', () => {
    expect(searchZones(names, '')).toEqual(names);
  });
  it('reads _ and / as spaces and ignores case', () => {
    for (const query of ['new york', 'New_York', 'america/new']) expect(searchZones(names, query)).toEqual(['America/New_York']);
    expect(searchZones(names, 'SEOUL')).toEqual(['Asia/Seoul']);
    expect(searchZones(names, 'zzz')).toEqual([]);
  });
  it('offers a typed zone when no listed name matches', () => {
    expect(searchZones([], 'Asia/Seoul')).toEqual(['Asia/Seoul']);
    expect(searchZones([], 'Mars/Phobos')).toEqual([]);
  });
  it('offers a typed zone in its canonical form', () => {
    expect(searchZones([], 'asia/seoul')).toEqual(['Asia/Seoul']);
    expect(searchZones([], 'UTC')).toEqual(['utc']);
    expect(searchZones([], 'america/new_york')).toEqual(['ny']);
  });
});
