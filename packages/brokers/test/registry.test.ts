import { expect, test } from 'bun:test'
import { MERITZ_INFO } from '../src/meritz/info'
import { defaultRegistry, isPlatformId, makeRegistry, mpopPlatform } from '../src/registry'

test('the default registry holds Meritz and mPOP', () => {
  expect(defaultRegistry().list().map((p) => p.info.id)).toEqual(['meritz', 'mpop'])
})

test('withOrders lists only Meritz', () => {
  const reg = defaultRegistry()
  expect(reg.withOrders().map((p) => p.info.id)).toEqual(['meritz'])
  expect(reg.get('mpop')?.open).toBeUndefined()
  expect(typeof reg.get('meritz')?.open).toBe('function')
  expect(reg.get('nope')).toBeNull()
})

test('MERITZ_INFO pins the values', () => {
  expect(MERITZ_INFO.credentials.map((c) => c.key)).toEqual(['appKey', 'appSecret', 'macAddress'])
  expect(MERITZ_INFO.credentials.map((c) => c.secret)).toEqual([true, true, false])
  expect(MERITZ_INFO.orders?.cutoffBeforeCloseMin).toBe(30)
})

test('a duplicate id throws', () => {
  expect(() => makeRegistry([mpopPlatform, mpopPlatform])).toThrow('duplicate platform mpop')
})

test('isPlatformId', () => {
  expect(isPlatformId('meritz')).toBe(true)
  expect(isPlatformId('fake')).toBe(false)
  expect(isPlatformId(1)).toBe(false)
})
