import { describe, expect, test } from 'bun:test';

import { factorText, holdHint } from './pricebarhold';

describe('holdHint', () => {
  test('a factor within 2% of 1/n is an n-for-1 split', () => {
    expect(holdHint(500_000)).toEqual({ kind: 'split', n: 2 });
    expect(holdHint(250_000)).toEqual({ kind: 'split', n: 4 });
    expect(holdHint(510_000)).toEqual({ kind: 'split', n: 2 });
    expect(holdHint(10_000)).toEqual({ kind: 'split', n: 100 });
  });

  test('a factor within 2% of n is a 1-for-n reverse split', () => {
    expect(holdHint(4_000_000)).toEqual({ kind: 'reverse', n: 4 });
    expect(holdHint(2_040_000)).toEqual({ kind: 'reverse', n: 2 });
    expect(holdHint(100_000_000)).toEqual({ kind: 'reverse', n: 100 });
  });

  test('nothing when the factor is not close to one of them, n is out of 2..100 or the factor is not known', () => {
    expect(holdHint(666_667)).toBeNull();
    expect(holdHint(530_000)).toBeNull();
    expect(holdHint(1_500_000)).toBeNull();
    expect(holdHint(1_000_000)).toBeNull();
    expect(holdHint(5_000)).toBeNull();
    expect(holdHint(101_000_000)).toBeNull();
    expect(holdHint(0)).toBeNull();
    expect(holdHint(null)).toBeNull();
  });
});

describe('factorText', () => {
  test('two decimals, a dot, no grouping', () => {
    expect(factorText(500_000)).toBe('0.50');
    expect(factorText(4_000_000)).toBe('4.00');
    expect(factorText(666_667)).toBe('0.67');
    expect(factorText(1_234_567_000)).toBe('1234.57');
  });
});
