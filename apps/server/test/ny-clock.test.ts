import { expect, test } from 'bun:test'
import { etClock } from '../src/domain/ny-time'

test('etClock is New York HH:MM:SS', () => {
  expect(etClock(new Date('2026-12-18T14:40:05Z'))).toBe('09:40:05')
  expect(etClock(new Date('2026-07-01T13:30:00Z'))).toBe('09:30:00')
  expect(etClock(new Date('2026-12-19T05:00:00Z'))).toBe('00:00:00')
})
