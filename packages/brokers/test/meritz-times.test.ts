import { expect, test } from 'bun:test'
import { MERITZ_TIME_ZONE, meritzDateTime, meritzInstant } from '../src/meritz/times'

test('Meritz times are read as Asia/Seoul instants', () => {
  expect(meritzInstant('2026-12-18 23:40:05')).toBe(Date.parse('2026-12-18T14:40:05Z'))
  expect(meritzInstant('2026-07-01 22:30:00')).toBe(Date.parse('2026-07-01T13:30:00Z'))
  expect(meritzDateTime('20261014', '204144000')).toBe(Date.parse('2026-10-14T11:41:44Z'))
  expect(meritzDateTime('20261014', '204144')).toBe(Date.parse('2026-10-14T11:41:44Z'))
  expect(meritzDateTime('20261014', '204144123')).toBe(Date.parse('2026-10-14T11:41:44.123Z'))
})

test('the zone constant is Asia/Seoul and agrees with Intl', () => {
  expect(MERITZ_TIME_ZONE).toBe('Asia/Seoul')
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: MERITZ_TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
  const back = (ms: number) => {
    const p = Object.fromEntries(fmt.formatToParts(ms).map((x) => [x.type, x.value]))
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`
  }
  for (const text of ['2026-12-18 23:40:05', '2026-07-01 22:30:00']) expect(back(meritzInstant(text)!)).toBe(text)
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
