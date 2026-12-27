import { describe, expect, test } from 'bun:test'
import { SPLIT_CALENDAR_READ_AT, calendarStale, runSplitCalendar } from '../src/pipeline/split-calendar'
import { FOUR_15, at, listed, setup } from './split-calendar-fixture'
import { quietly } from './split-recorder-fixture'

describe('the split calendar job', () => {
  test('the first run asks from 180 days back, a later one from 14, and applies each complete answer', async () => {
    const t = await setup()
    t.script.answer = [listed('AAA', '2026-12-20'), listed('BBB', '2026-12-21')]
    expect(await t.run()).toEqual({ rows: 2, announced: 0 })
    expect(t.asked).toEqual(['2026-06-19'])
    expect(t.cal.rows.map((r) => r.ticker)).toEqual(['AAA', 'BBB'])

    t.clock.now = at('17:15')
    expect(await t.run()).toEqual({ rows: 2, announced: 0 })
    expect(t.asked).toEqual(['2026-06-19', '2026-12-02'])
  })

  test('the 14 days are counted from New York\'s date, not from UTC\'s', async () => {
    const t = await setup({ now: at('02:15', '2026-12-17') }) // 21:15 on the 16th in New York
    t.script.answer = [listed('AAA', '2026-12-20')]
    await t.run()
    t.clock.now = at('02:15', '2026-12-17')
    await t.run()
    expect(t.asked).toEqual(['2026-06-19', '2026-12-02'])
  })

  test('the read time is the job\'s instant, stored after the answer was applied', async () => {
    const t = await setup()
    t.script.answer = [listed('AAA', '2026-12-20')]
    await t.run()
    expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBe(FOUR_15.toISOString())
    t.clock.now = at('17:15')
    await t.run()
    expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBe(at('17:15').toISOString())
  })

  test('a fetch that throws answers failed, applies nothing and stores no read time', async () => {
    const t = await setup()
    t.script.answer = [listed('AAA', '2026-12-20')]
    await t.run()
    const before = t.f.settings[SPLIT_CALENDAR_READ_AT]
    t.clock.now = at('17:15')
    t.script.fail = true
    t.script.answer = []
    await quietly(async () => expect(await t.run()).toBe('failed'))
    expect(t.cal.rows.map((r) => [r.ticker, r.missed])).toEqual([['AAA', 0]])
    expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBe(before)
  })

  test('without DayDeps.splitCalendar it answers off', async () => {
    const t = await setup()
    t.deps.splitCalendar = undefined
    expect(await runSplitCalendar(t.deps)).toBe('off')
    expect(t.asked).toEqual([])
  })

  test('a repository that throws is caught: the answer is failed and no read time is stored', async () => {
    const t = await setup()
    t.script.answer = [listed('AAA', '2026-12-20')]
    t.splitCalendar.repo = { ...t.cal.splitCalendarRepo, applyAnswer: async () => { throw new Error('db down') } }
    await quietly(async () => expect(await t.run()).toBe('failed'))
    expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBeUndefined()

    t.splitCalendar.repo = { ...t.cal.splitCalendarRepo, isEmpty: async () => { throw new Error('db down') } }
    await quietly(async () => expect(await t.run()).toBe('failed'))
  })

  test('a read time that cannot be stored is logged and the run still tells', async () => {
    const t = await setup({ mr: 'AAA' })
    t.script.answer = [listed('AAA', '2026-12-20')]
    t.splitCalendar.settings = { getAll: async () => ({}), set: async () => { throw new Error('settings down') } }
    await quietly(async () => expect(await t.run()).toEqual({ rows: 1, announced: 1 }))
    expect(t.sent).toHaveLength(1)
  })
})

describe('calendarStale', () => {
  const now = new Date('2026-12-16T12:00:00Z')
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600 * 1000).toISOString()

  test('stale when the last complete read is more than two days old, or there was none', () => {
    expect(calendarStale(hoursAgo(0), now)).toBe(false)
    expect(calendarStale(hoursAgo(47), now)).toBe(false)
    expect(calendarStale(hoursAgo(48), now)).toBe(false)
    expect(calendarStale(hoursAgo(49), now)).toBe(true)
    expect(calendarStale(undefined, now)).toBe(true)
  })

  test('a value that is not a time counts as none; a read time in the future is stale', () => {
    expect(calendarStale('', now)).toBe(true)
    expect(calendarStale('yesterday', now)).toBe(true)
    expect(calendarStale(hoursAgo(-24), now)).toBe(true)
  })
})
