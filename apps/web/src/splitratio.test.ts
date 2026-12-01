import { describe, expect, test } from 'bun:test';

import { lookup } from './i18n/catalog';
import { ratioWords } from './splitratio';

const en = (key: string, params?: Record<string, string | number>) => lookup('en', key, params);
const ko = (key: string, params?: Record<string, string | number>) => lookup('ko', key, params);

describe('ratioWords', () => {
  test('a readable ratio is n-for-d in English and n대 d 분할 in Korean', () => {
    const ratio = { numerator: 3, denominator: 2, ratioText: '3 : 2' };
    expect(ratioWords(en, ratio)).toBe('3-for-2');
    expect(ratioWords(ko, ratio)).toBe('3대 2 분할');
  });

  test('a reverse split reads as it is given', () => {
    expect(ratioWords(en, { numerator: 1, denominator: 10, ratioText: '1:10' })).toBe('1-for-10');
  });

  test('a ratio that could not be read is its text as given, in quotes, in both languages', () => {
    const ratio = { numerator: null, denominator: null, ratioText: 'Special dividend' };
    expect(ratioWords(en, ratio)).toBe('"Special dividend"');
    expect(ratioWords(ko, ratio)).toBe('"Special dividend"');
  });

  test('a text that looks like a placeholder is shown literally', () => {
    expect(ratioWords(en, { numerator: null, denominator: null, ratioText: '{n}' })).toBe('"{n}"');
  });

  test('one part null is unreadable: the text is shown', () => {
    expect(ratioWords(en, { numerator: 2, denominator: null, ratioText: '2 :' })).toBe('"2 :"');
  });
});
