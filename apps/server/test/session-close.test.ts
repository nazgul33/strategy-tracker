import { describe, test, expect } from 'bun:test'
import { askAgainUntil, passKindAt, retryUntilOf, sessionCloseOf } from '../src/domain/ib/session-close'

const FULL_DAY = '2026-12-08'
const EARLY_CLOSE_DAY = '2026-12-24'

describe('the day\'s close and the kinds of a pass', () => {
  test('sessionCloseOf and retryUntilOf: a full day and a 13:00 close', () => {
    expect(sessionCloseOf(FULL_DAY)).toBe('16:00')
    expect(retryUntilOf(FULL_DAY)).toBe('15:00')
    expect(sessionCloseOf(EARLY_CLOSE_DAY)).toBe('13:00')
    expect(retryUntilOf(EARLY_CLOSE_DAY)).toBe('12:00')
  })

  test('passKindAt on a full day', () => {
    for (const time of ['07:00', '07:30', '14:30', '14:59']) expect(passKindAt(FULL_DAY, time)).toBe('retry')
    for (const time of ['15:00', '15:07']) expect(passKindAt(FULL_DAY, time)).toBe('final')
    expect(passKindAt(FULL_DAY, '15:30')).toBe('over')
  })

  test('askAgainUntil names the last pass while one is still to come, on a full day and a 13:00 close', () => {
    expect(['04:31', '14:59', '15:00', '15:30'].map((time) => askAgainUntil(FULL_DAY, time))).toEqual(['15:00', '15:00', null, null])
    expect(['11:59', '12:00', '12:30'].map((time) => askAgainUntil(EARLY_CLOSE_DAY, time))).toEqual(['12:00', null, null])
  })

  test('passKindAt on 2026-12-24 (13:00 close)', () => {
    expect(passKindAt(EARLY_CLOSE_DAY, '11:30')).toBe('retry')
    for (const time of ['12:00', '12:29']) expect(passKindAt(EARLY_CLOSE_DAY, time)).toBe('final')
    for (const time of ['12:30', '14:30', '15:00']) expect(passKindAt(EARLY_CLOSE_DAY, time)).toBe('over')
  })
})
