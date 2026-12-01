import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/calendar'
import { setup } from './split-decisions-fixture'

// Today is Thursday 2026-12-10; the entry is dated 12-07, so its bound is the fifth trading day before it: Monday 11-30.
async function notSeenOf(restartedOn: string | null) {
  const t = setup()
  await t.collected('TQQQ', '2026-12-01')
  t.entry({ effectiveOn: '2026-12-07' as ISODate })
  t.bars.tickerRows.get('TQQQ')!.restartedOn = restartedOn
  const decision = (await t.load()).decisions[0]
  if (decision?.kind !== 'not-seen') throw new Error('no not-seen item')
  return decision
}

describe('a not-seen item of a ticker that was started again', () => {
  test('carries the day of the restart when it is on or after the fifth trading day before the entry\'s day', async () => {
    expect((await notSeenOf('2026-11-30')).restartedOn).toBe('2026-11-30')
    expect((await notSeenOf('2026-12-04')).restartedOn).toBe('2026-12-04')
    expect((await notSeenOf('2026-12-09')).restartedOn).toBe('2026-12-09')
  })

  test('carries none for a restart a day before that bound', async () => {
    expect((await notSeenOf('2026-11-29')).restartedOn).toBeNull()
    expect((await notSeenOf('2026-11-27')).restartedOn).toBeNull()
  })

  test('carries none for a ticker never started again', async () => {
    expect((await notSeenOf(null)).restartedOn).toBeNull()
  })
})
