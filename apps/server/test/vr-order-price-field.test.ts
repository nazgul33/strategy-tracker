import { describe, test, expect } from 'bun:test'
import { DomainError } from '@st/core'
import { parseOrderPriceField } from '../src/domain/vr/order-price-field'
import { requireOpenVrRun } from '../src/domain/vr/closed'

const code = (f: () => unknown): string | undefined => {
  try { f() } catch (e) { return e instanceof DomainError ? e.kind : `other:${String(e)}` }
  return undefined
}

describe('parseOrderPriceField', () => {
  test('undefined means absent', () => {
    expect(parseOrderPriceField(undefined)).toBeUndefined()
  })

  test('null, empty and zero clear the price', () => {
    for (const v of [null, '', '  ', 0, '0', '0.0000', '0.00']) expect(parseOrderPriceField(v)).toBeNull()
  })

  test('a positive USD string or number gives myriadths', () => {
    expect(parseOrderPriceField('44.39')).toBe(443_900n)
    expect(parseOrderPriceField(' 44.39 ')).toBe(443_900n)
    expect(parseOrderPriceField(44.39)).toBe(443_900n)
    expect(parseOrderPriceField('1')).toBe(10_000n)
    expect(parseOrderPriceField(0.0001)).toBe(1n)
  })

  test('anything else is invalid-order-price', () => {
    for (const v of ['-1', -1, '-0', '-0.00', ' -0 ', -0, -0.5, 'abc', '1e30', 1e30, NaN, Infinity, true, {}, [], '1.23456', '--1', '4,4']) {
      expect(code(() => parseOrderPriceField(v))).toBe('invalid-order-price')
    }
  })

  test('a value above the safe integer range is invalid-order-price', () => {
    const max = BigInt(Number.MAX_SAFE_INTEGER)
    expect(code(() => parseOrderPriceField(`${max / 10_000n}.${String(max % 10_000n).padStart(4, '0')}`))).toBeUndefined()
    expect(code(() => parseOrderPriceField(`${max / 10_000n}.${String((max % 10_000n) + 1n).padStart(4, '0')}`))).toBe('invalid-order-price')
    expect(code(() => parseOrderPriceField('99999999999999999999'))).toBe('invalid-order-price')
  })
})

describe('requireOpenVrRun', () => {
  test('refuses a closed run with run-closed', () => {
    expect(code(() => requireOpenVrRun({ status: 'closed' }))).toBe('run-closed')
  })
  test('lets an active or paused run through', () => {
    expect(code(() => requireOpenVrRun({ status: 'active' }))).toBeUndefined()
    expect(code(() => requireOpenVrRun({ status: 'paused' }))).toBeUndefined()
  })
})
