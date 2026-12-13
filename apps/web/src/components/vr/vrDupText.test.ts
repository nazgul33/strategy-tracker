import { describe, expect, test } from 'bun:test';

import { lookup } from '../../i18n/catalog';
import { vrDupText } from './vrDupText';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);
const ko = (k: string, p?: Record<string, string | number>) => lookup('ko', k, p);
const of = (kind: string | null, over: Record<string, unknown> = {}) => ({
  dupPrice: '443900',
  dupOf: { price: '443900', kind, on: '2026-12-08', shares: 3, orderPrice: '443900', ...over },
}) as Parameters<typeof vrDupText>[1];

describe('vrDupText: one text per kind of mark', () => {
  test('booked, waiting and rejected name the entry with its shares, price, day and order price', () => {
    expect(vrDupText(en, of('booked'))).toBe('possible duplicate of a booked fill: 3 @ $44.39 on 2026-12-08 (order price $44.39)');
    expect(vrDupText(en, of('waiting'))).toBe('possible duplicate of a waiting row: 3 @ $44.39 on 2026-12-08 (order price $44.39)');
    expect(vrDupText(en, of('rejected', { orderPrice: null }))).toBe('possible duplicate of a rejected row: 3 @ $44.39 on 2026-12-08');
  });

  test('a twin names the other row of the screenshot', () => {
    expect(vrDupText(en, of('twin'))).toBe('possible duplicate of another row of this screenshot: 3 @ $44.39 (order price $44.39)');
  });

  test('near-day names the entry of another day; impossible names the price beyond its own order price', () => {
    expect(vrDupText(en, of('near-day'))).toBe('the same fill is booked, waiting or rejected on another day (2026-12-08): 3 @ $44.39 (order price $44.39). Check the date');
    expect(vrDupText(en, of('impossible', { price: '445000', orderPrice: '443900' }))).toBe('the price $44.50 is beyond its own order price $44.39. Check the price');
  });

  test('a row stored before kinds were kept, or one without dupOf, keeps the old text', () => {
    const old = 'possible duplicate of a fill at $44.39 (booked, waiting or rejected)';
    expect(vrDupText(en, of(null, { on: null, shares: null, orderPrice: null }))).toBe(old);
    expect(vrDupText(en, { dupPrice: '443900', dupOf: null })).toBe(old);
    expect(vrDupText(en, { dupPrice: '443900' })).toBe(old);
  });

  test('no mark, no text', () => {
    expect(vrDupText(en, { dupPrice: null, dupOf: null })).toBeNull();
  });

  test('Korean reads for every kind with no placeholder left', () => {
    for (const kind of ['booked', 'waiting', 'rejected', 'twin', 'near-day', 'impossible', null]) {
      const text = vrDupText(ko, of(kind))!;
      expect(text).not.toContain('{');
      expect(text).not.toBe(vrDupText(en, of(kind)));
    }
  });
});
