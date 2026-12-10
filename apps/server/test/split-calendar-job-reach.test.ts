import { describe, expect, test } from 'bun:test'
import { SPLIT_CALENDAR_READ_AT, calendarStale, fromOf } from '../src/pipeline/split-calendar'
import { FOUR_15, listed, setup } from './split-calendar-fixture'

// The job reads on 2026-12-16 at 04:15 New York; the table already holds a row, so no read is "the first".
async function askedWith(readAt: string | undefined): Promise<string | undefined> {
  const t = await setup()
  t.script.answer = [listed('AAA', '2026-12-20')]
  await t.run()
  if (readAt === undefined) delete t.f.settings[SPLIT_CALENDAR_READ_AT]
  else t.f.settings[SPLIT_CALENDAR_READ_AT] = readAt
  await t.run()
  return t.asked.at(-1)
}

describe('how far back a read asks', () => {
  test('a read time 30 days old asks from 44 days back; 300 days old asks 180; none asks 180', async () => {
    expect(await askedWith('2026-11-16T14:15:00.000Z')).toBe('2026-11-02')
    expect(await askedWith('2026-02-20T14:15:00.000Z')).toBe('2026-06-19')
    expect(await askedWith(undefined)).toBe('2026-06-19')
    expect(await askedWith('not a time')).toBe('2026-06-19')
  })

  test('a read time today asks 14 days back', async () => {
    expect(await askedWith(FOUR_15.toISOString())).toBe('2026-12-02')
  })

  test('the read time\'s day is New York\'s, not UTC\'s', () => {
    // 02:15 UTC on the 16th is 21:15 on the 15th in New York
    expect(fromOf('2026-12-16', '2026-12-16T02:15:00.000Z', false)).toBe('2026-12-01')
  })

  test('an empty table asks 180 days back whatever the read time', () => {
    expect(fromOf('2026-12-16', FOUR_15.toISOString(), true)).toBe('2026-06-19')
  })

  test('a future read time asks 14 days back', () => {
    expect(fromOf('2026-12-16', '2026-12-20T14:15:00.000Z', false)).toBe('2026-12-02')
  })
})

describe('a future read time', () => {
  test('is stale', () => {
    expect(calendarStale('2026-12-17T09:15:00Z', FOUR_15)).toBe(true)
    expect(calendarStale(FOUR_15.toISOString(), FOUR_15)).toBe(false)
  })
})
