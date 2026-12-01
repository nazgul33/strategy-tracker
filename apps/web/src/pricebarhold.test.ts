import { describe, expect, test } from 'bun:test';

import { factorText } from './pricebarhold';

describe('factorText', () => {
  test('two decimals, a dot, no grouping', () => {
    expect(factorText(500_000)).toBe('0.50');
    expect(factorText(4_000_000)).toBe('4.00');
    expect(factorText(666_667)).toBe('0.67');
    expect(factorText(1_234_567_000)).toBe('1234.57');
  });
});
