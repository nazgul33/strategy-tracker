import { describe, test, expect } from 'bun:test'
import { idsAbove, INT_MAX } from './fresh-run-ids'

describe('idsAbove', () => {
  test('hands out the ids after the highest one, one by one', () => {
    const next = idsAbove(41)
    expect([next(), next(), next()]).toEqual([42, 43, 44])
  })

  test('throws instead of passing the INT maximum', () => {
    const next = idsAbove(INT_MAX - 1)
    expect(next()).toBe(INT_MAX)
    expect(() => next()).toThrow(/INT maximum/)
  })
})
