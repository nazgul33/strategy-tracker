import { expect, test } from 'bun:test'
import { toMyriadths, toMyriadthsOrNull, toShares } from '../src/numbers'

test('decimal text and numbers become myriadths, rounded half away from zero', () => {
  expect(toMyriadths('252.82')).toBe(2_528_200n)
  expect(toMyriadths(252.82)).toBe(2_528_200n)
  expect(toMyriadths('12345.6700000000')).toBe(123_456_700n)
  expect(toMyriadths('1.00005')).toBe(10_001n)
  expect(toMyriadths('1.00004999')).toBe(10_000n)
  expect(toMyriadths('-0.00005')).toBe(-1n)
  expect(toMyriadths(' 0 ')).toBe(0n)
})

test('a malformed number is a parse error', () => {
  for (const bad of ['', '1,234.00', 'abc', '1e3', '.', '5.', '-.', Number.NaN, Number.POSITIVE_INFINITY, 1e21])
    expect(() => toMyriadths(bad)).toThrow(expect.objectContaining({ kind: 'parse', code: 'bad-number' }))
  expect(toMyriadthsOrNull('')).toBeNull()
  expect(toMyriadthsOrNull(undefined)).toBeNull()
})

test('toMyriadths reads a leading dot', () => {
  expect(toMyriadths('.688')).toBe(6_880n)
  expect(toMyriadths('-.5')).toBe(-5_000n)
  expect(() => toMyriadths('.')).toThrow(expect.objectContaining({ kind: 'parse', code: 'bad-number' }))
  expect(() => toMyriadths('')).toThrow(expect.objectContaining({ kind: 'parse', code: 'bad-number' }))
})

test('shares keep the whole part and flag a fraction', () => {
  expect(toShares('10.0000000000')).toEqual({ shares: 10, fraction: false })
  expect(toShares('10.55')).toEqual({ shares: 10, fraction: true })
  expect(toShares(3)).toEqual({ shares: 3, fraction: false })
  for (const bad of ['-1', '', 'x', '9007199254740993'])
    expect(() => toShares(bad)).toThrow(expect.objectContaining({ kind: 'parse', code: 'bad-shares' }))
})
