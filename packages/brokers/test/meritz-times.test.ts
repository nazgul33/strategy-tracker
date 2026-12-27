import { expect, test } from 'bun:test'
import { meritzDateTime, meritzInstant } from '../src/meritz/times'

test('Meritz times are read as Asia/Seoul instants', () => {
  expect(meritzInstant('2026-12-18 23:40:05')).toBe(Date.parse('2026-12-18T14:40:05Z'))
  expect(meritzInstant('2026-07-01 22:30:00')).toBe(Date.parse('2026-07-01T13:30:00Z'))
  expect(meritzDateTime('20261014', '204144000')).toBe(Date.parse('2026-10-14T11:41:44Z'))
  expect(meritzDateTime('20261014', '204144')).toBe(Date.parse('2026-10-14T11:41:44Z'))
  expect(meritzDateTime('20261014', '204144123')).toBe(Date.parse('2026-10-14T11:41:44.123Z'))
})

test('text that is not a time is null', () => {
  expect(meritzInstant('')).toBeNull()
  expect(meritzInstant('2026-13-01 00:00:00')).toBeNull()
  expect(meritzInstant('2026-02-30 00:00:00')).toBeNull()
  expect(meritzInstant('2026-12-18 24:00:00')).toBeNull()
  expect(meritzInstant('2026-12-18')).toBeNull()
  expect(meritzDateTime('20261014', '000')).toBeNull()
  expect(meritzDateTime('20261014', '')).toBeNull()
  expect(meritzDateTime('', '204144000')).toBeNull()
  expect(meritzDateTime('20261314', '204144000')).toBeNull()
  expect(meritzDateTime('20261014', '2041')).toBeNull()
})
