import { describe, expect, test } from 'bun:test'
import { listed } from './split-calendar-fixture'
import { questions, setupRefusal } from './split-calendar-refusal-fixture'

describe('the refusal question', () => {
  test('the question names five examples, tracked first, then by day, and "and N more"', async () => {
    const t = await setupRefusal({ owner: ['T9'] })
    const day = (i: number) => (i === 11 ? '2026-12-18' : i === 10 ? '2026-12-19' : '2026-12-20')
    t.cal.seed(Array.from({ length: 12 }, (_, i) => ({ ticker: `T${i}`, effectiveOn: day(i) as never, announcedAt: 1 })))
    t.script.answer = [listed('ZZZ', '2027-03-01')]
    expect((await t.quiet(() => t.run())).out).toBe('refused')
    expect(t.sends).toHaveLength(1)
    expect(t.sends[0]!.text).toContain(
      'lacks 12 of the 12 upcoming splits it listed before, for example T9 2026-12-20, T11 2026-12-18, T10 2026-12-19, T0 2026-12-20, T1 2026-12-20 and 7 more. ',
    )
  })

  test('a question that reached nobody is asked again by the next refused read', async () => {
    const t = await setupRefusal()
    t.store(10, 4)
    let down = true
    const insert = t.f.repos.notificationRepo.insert
    t.f.repos.notificationRepo.insert = async (n) => {
      if (down) throw new Error('notifications down')
      return insert(n)
    }
    expect((await t.quiet(() => t.run())).out).toBe('refused')
    const first = t.state()!
    expect(first.askedAt).toBeNull()
    expect(questions(t.sends)).toHaveLength(1) // sent to the chat, but no copy was recorded
    down = false
    expect((await t.quiet(() => t.run())).out).toBe('refused')
    expect(questions(t.sends)).toHaveLength(2)
    expect(t.state()).toMatchObject({ token: first.token, askedAt: '2026-12-16T09:15:00.000Z' })
    expect((await t.quiet(() => t.run())).out).toBe('refused')
    expect(questions(t.sends)).toHaveLength(2)
  })

  test('the daily candle message is not part of a refused read', async () => {
    const t = await setupRefusal()
    t.store(10, 4)
    await t.quiet(() => t.run())
    expect(t.sends.map((s) => s.text.startsWith('⚠️ Split calendar'))).toEqual([true])
  })
})
