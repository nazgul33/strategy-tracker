// assumedMarkText: the mark each order of "Edit and book" carries, from its outcome, whether the day's high reached it, and what the day stored.
import { describe, expect, it } from 'bun:test';

import type { IbAssumedRowDto } from '../../api.ib.types';
import { lookup, type Lang } from '../../i18n/catalog';
import { assumedMarkText } from './ibAssumedText';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

const DAY = { high: '612000', closePending: false };
const NO_HIGH = { high: null, closePending: false };
const PENDING = { high: null, closePending: true };
const mark = (outcome: IbAssumedRowDto['outcome'], highReached?: boolean) => ({ outcome, ...(highReached === undefined ? {} : { highReached }) });

describe('assumedMarkText', () => {
  it('words a filled and a not-filled order as how likely they filled', () => {
    expect(assumedMarkText(en, mark('filled'), DAY)).toBe('Likely filled');
    expect(assumedMarkText(en, mark('not-filled'), DAY)).toBe('Unlikely to have filled');
    expect(assumedMarkText(ko, mark('filled'), DAY)).toBe('체결 가능성 높음');
    expect(assumedMarkText(ko, mark('not-filled'), DAY)).toBe('체결 가능성 낮음');
  });

  it('words a not-placed and a booked order as their outcome', () => {
    expect(assumedMarkText(en, mark('not-placed'), DAY)).toBe('not placed (outside the acceptance range)');
    expect(assumedMarkText(en, mark('booked'), DAY)).toBe('booked by you');
    expect(assumedMarkText(ko, mark('not-placed'), DAY)).toBe('내지 않음 (주문가 허용 범위 밖)');
    expect(assumedMarkText(ko, mark('booked'), DAY)).toBe('직접 기록함');
  });

  it('words an uncertain order by what is known: the high reached it, no close, a stored high, or nothing', () => {
    expect(assumedMarkText(en, mark('uncertain', true), DAY)).toBe("Not known: the day's high reached it, but not while this order was live");
    expect(assumedMarkText(en, mark('uncertain'), DAY)).toBe('Unlikely to have filled: no stored price of the day reached it');
    expect(assumedMarkText(en, mark('uncertain', false), DAY)).toBe('Unlikely to have filled: no stored price of the day reached it');
    expect(assumedMarkText(en, mark('uncertain'), NO_HIGH)).toBe('Not known');
    expect(assumedMarkText(en, mark('uncertain'), PENDING)).toBe('Not known: the close is not stored yet');
  });

  it('puts the high reaching the order before the close not being stored', () => {
    expect(assumedMarkText(en, mark('uncertain', true), PENDING)).toBe("Not known: the day's high reached it, but not while this order was live");
  });

  it('has Korean words for each, with no key or placeholder left', () => {
    expect(assumedMarkText(ko, mark('uncertain', true), DAY)).toBe('알 수 없음: 그날 고가가 이 가격에 도달했지만, 이 주문이 걸려 있던 동안은 아님');
    expect(assumedMarkText(ko, mark('uncertain'), DAY)).toBe('체결 가능성 낮음: 그날 저장된 가격 중 도달한 것이 없음');
    expect(assumedMarkText(ko, mark('uncertain'), NO_HIGH)).toBe('알 수 없음');
    expect(assumedMarkText(ko, mark('uncertain'), PENDING)).toBe('알 수 없음: 종가가 아직 저장되지 않음');
    for (const outcome of ['filled', 'not-filled', 'uncertain', 'not-placed', 'booked'] as const) {
      for (const day of [DAY, NO_HIGH, PENDING]) expect(assumedMarkText(ko, mark(outcome), day)).not.toMatch(/[{}]|ib\./);
    }
  });
});
