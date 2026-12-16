import { describe, expect, test } from 'bun:test';

import { limitDecimals, ungroupUsd, usdToCents } from './usd';

describe('limitDecimals', () => {
  test('keeps up to two decimals', () => {
    expect(limitDecimals('42', '4')).toBe('42');
    expect(limitDecimals('42.', '42')).toBe('42.');
    expect(limitDecimals('42.0', '42.')).toBe('42.0');
    expect(limitDecimals('42.03', '42.0')).toBe('42.03');
    expect(limitDecimals('', '4')).toBe('');
  });

  test('a keystroke adding a third decimal is dropped', () => {
    expect(limitDecimals('42.031', '42.03')).toBe('42.03');
    expect(limitDecimals('42.053', '42.03')).toBe('42.03');
  });

  test('a leading dot, a trailing dot and a minus sign', () => {
    expect(limitDecimals('.', '')).toBe('.');
    expect(limitDecimals('.05', '.0')).toBe('.05');
    expect(limitDecimals('.051', '.05')).toBe('.05');
    expect(limitDecimals('-', '')).toBe('-');
    expect(limitDecimals('-1.', '-1')).toBe('-1.');
    expect(limitDecimals('-1.234', '-1.23')).toBe('-1.23');
  });

  test('a prefilled longer value may be shortened but not lengthened', () => {
    expect(limitDecimals('42.031', '42.0312')).toBe('42.031');
    expect(limitDecimals('42.03', '42.031')).toBe('42.03');
    expect(limitDecimals('42.03121', '42.0312')).toBe('42.0312');
    expect(limitDecimals('42.0312', '42.0312')).toBe('42.0312');
  });

  test('a paste is cut after its first two decimals', () => {
    expect(limitDecimals('42.0312', '')).toBe('42.03');
    expect(limitDecimals('7.12345', '42.0312')).toBe('7.12');
    expect(limitDecimals('.9999', '')).toBe('.99');
    expect(limitDecimals('123456', '')).toBe('123456');
  });

  test('non-numeric text is counted by characters after the first dot', () => {
    expect(limitDecimals('12.3a', '12.3')).toBe('12.3a');
    expect(limitDecimals('12.34a', '12.34')).toBe('12.34');
    expect(limitDecimals('abc', '')).toBe('abc');
  });

  test('the limit can be changed', () => {
    expect(limitDecimals('1.2345', '1.234', 4)).toBe('1.2345');
    expect(limitDecimals('1.23456', '1.2345', 4)).toBe('1.2345');
  });
});

describe('ungroupUsd', () => {
  test('strips only well-formed grouping', () => {
    expect(ungroupUsd(' 12,345,678.90 ')).toBe('12345678.90');
    expect(ungroupUsd('1,000.00')).toBe('1000.00');
    expect(ungroupUsd('1,00')).toBe('1,00');
    expect(ungroupUsd('12,34.00')).toBe('12,34.00');
  });

  test('a leading group longer than three digits is not grouping', () => {
    expect(ungroupUsd('1234,567')).toBe('1234,567');
    expect(usdToCents('1234,567')).toBeNull();
    expect(ungroupUsd('1,234,567.89')).toBe('1234567.89');
  });
});

// Users naturally type comma-grouped amounts ("1,000"); core's parseUsd
// rejects commas, so the web layer strips standard grouping before parsing.
describe('usdToCents', () => {
  test('accepts comma-grouped amounts', () => {
    expect(usdToCents('1,000')).toBe(100000);
    expect(usdToCents('12,345,678.90')).toBe(1234567890);
  });

  test('rejects malformed grouping', () => {
    expect(usdToCents('1,00')).toBeNull();
  });

  test('plain amounts keep working', () => {
    expect(usdToCents('12.345')).toBe(1235);
    expect(usdToCents('bogus')).toBeNull();
  });
});
