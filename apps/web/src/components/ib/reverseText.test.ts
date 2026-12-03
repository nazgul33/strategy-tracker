import { describe, expect, it } from 'bun:test';

import { parseReverseText, reverseFitsSplits, reverseInputText } from './reverseText';

describe('parseReverseText', () => {
  it('reads tenths', () => {
    expect(parseReverseText('17.5')).toBe(175);
    expect(parseReverseText('17')).toBe(170);
    expect(parseReverseText(' 9.9 ')).toBe(99);
    expect(parseReverseText('0.5')).toBe(5);
  });

  it('reads an empty field as the default', () => {
    expect(parseReverseText('')).toBeNull();
    expect(parseReverseText('  ')).toBeNull();
  });

  it('refuses a second decimal, a sign, text and four digits', () => {
    for (const text of ['17.55', '-1', 'abc', '17.', '.5', '1000', '1,5']) expect(parseReverseText(text)).toBe('invalid');
  });
});

describe('reverseInputText', () => {
  it('shows one decimal, or nothing', () => {
    expect(reverseInputText(175)).toBe('17.5');
    expect(reverseInputText(170)).toBe('17.0');
    expect(reverseInputText(5)).toBe('0.5');
    expect(reverseInputText(null)).toBe('');
    expect(reverseInputText(undefined)).toBe('');
  });
});

describe('reverseFitsSplits', () => {
  it('is half the splits up to one tenth below the splits', () => {
    expect(reverseFitsSplits(100, 20)).toBe(true);
    expect(reverseFitsSplits(199, 20)).toBe(true);
    expect(reverseFitsSplits(99, 20)).toBe(false);
    expect(reverseFitsSplits(200, 20)).toBe(false);
    expect(reverseFitsSplits(300, 40)).toBe(true);
    expect(reverseFitsSplits(399, 40)).toBe(true);
    expect(reverseFitsSplits(400, 40)).toBe(false);
  });
});
