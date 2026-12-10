import { describe, expect, test } from 'bun:test'
import { at, listed, setup } from './split-calendar-fixture'
import { quietly } from './split-recorder-fixture'

describe('the split calendar notice after a failed read', () => {
  test('a failed read still tells an untold entry a failed broadcast left', async () => {
    const t = await setup({ mr: 'AAA' })
    t.script.answer = [listed('AAA', '2026-12-20')]
    const insert = t.deps.repos.notificationRepo.insert
    t.deps.repos = { ...t.deps.repos, notificationRepo: { insert: async () => { throw new Error('db down') } } }
    await quietly(async () => expect(await t.run()).toEqual({ rows: 1, announced: 0 }))
    expect(t.cal.rows[0]!.announcedAt).toBeNull()
    expect(t.sent).toHaveLength(1) // sent to the chat, but no copy was recorded: nothing is marked

    t.deps.repos = { ...t.deps.repos, notificationRepo: { insert } }
    t.clock.now = at('17:15')
    t.script.fail = true
    await quietly(async () => expect(await t.run()).toBe('failed'))
    expect(t.asked).toHaveLength(2) // the failing fetch is the only request
    expect(t.sent).toHaveLength(2)
    expect(t.sent[1]).toBe('Split calendar: AAA 2-for-1 on 2026-12-20. Runs on this ticker: #1 A.')
    expect(t.f.notifications).toHaveLength(1)
    expect(t.cal.rows[0]!.announcedAt).not.toBeNull()

    t.clock.now = at('09:15', '2026-12-17')
    await quietly(async () => expect(await t.run()).toBe('failed'))
    expect(t.sent).toHaveLength(2)
  })

  test('a failed read applies nothing and stores no read time, though it tells', async () => {
    const t = await setup({ owner: ['AAA'] })
    t.cal.seed([{ ticker: 'AAA', effectiveOn: '2026-12-20' }])
    t.script.fail = true
    await quietly(async () => expect(await t.run()).toBe('failed'))
    expect(t.sent).toHaveLength(1)
    expect(t.cal.rows[0]!.missed).toBe(0)
    expect(Object.keys(t.f.settings)).not.toContain('splitCalendarReadAt')
  })
})
