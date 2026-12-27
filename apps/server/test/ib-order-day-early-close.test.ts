import { describe, expect, test } from 'bun:test'
import { fillDay, orderDay, sessionCloseOf } from '../src/domain/ib/order-day'
import { nyNow } from './ny-now-fixture'

describe('the order day on an early-close day (2026-11-27 closes at 13:00)', () => {
  test('on 2026-11-27 (13:00 close) the order day is the day at 12:59 and 2026-11-30 at 13:00', () => {
    expect(sessionCloseOf('2026-11-27')).toBe('13:00')
    expect(orderDay(nyNow('2026-11-27', '12:59'))).toBe('2026-11-27')
    expect(orderDay(nyNow('2026-11-27', '13:00'))).toBe('2026-11-30')
  })

  test('fillDay the reverse: 2026-11-25 at 12:59, 2026-11-27 at 13:00', () => {
    expect(fillDay(nyNow('2026-11-27', '12:59'))).toBe('2026-11-25')
    expect(fillDay(nyNow('2026-11-27', '13:00'))).toBe('2026-11-27')
  })
})
