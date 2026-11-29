import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_VISION_TIMEOUT_SEC,
  MAX_VISION_TIMEOUT_SEC,
  MIN_VISION_TIMEOUT_SEC,
  parseVisionTimeoutSec,
  resolveVisionTimeoutMs,
} from '../src/wire/deps'

describe('vision time limit helpers', () => {
  test('the constants', () => {
    expect([DEFAULT_VISION_TIMEOUT_SEC, MIN_VISION_TIMEOUT_SEC, MAX_VISION_TIMEOUT_SEC]).toEqual([60, 5, 240])
  })

  test('parseVisionTimeoutSec takes whole seconds from 5 to 240, as a number or digits', () => {
    for (const ok of [5, 60, 240]) expect(parseVisionTimeoutSec(ok)).toBe(ok)
    expect(parseVisionTimeoutSec('5')).toBe(5)
    expect(parseVisionTimeoutSec('240')).toBe(240)
    for (const bad of [4, 241, 0, -1, 12.5, '12.5', '', ' 60', 'abc', null, undefined, true, '4', '241', '1e2', '0x10', '+60', NaN, Infinity]) {
      expect(parseVisionTimeoutSec(bad)).toBeNull()
    }
  })

  test('resolveVisionTimeoutMs: a usable setting in ms, else 60000', () => {
    expect(resolveVisionTimeoutMs('90')).toBe(90_000)
    expect(resolveVisionTimeoutMs('5')).toBe(5_000)
    for (const bad of [undefined, '', 'abc', '0', '3', '9999', '12.5']) expect(resolveVisionTimeoutMs(bad)).toBe(60_000)
  })
})
