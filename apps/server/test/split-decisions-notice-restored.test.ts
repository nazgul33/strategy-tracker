import { describe, expect, test } from 'bun:test'
import { NOT_SEEN, setup } from './split-decisions-notice-fixture'

describe('the message of a decision that reopens', () => {
  test('a restored entry\'s not-seen item is sent again', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    const e = t.entry('AAA', '2026-12-10')
    const told = () => t.sent.filter((m) => m === NOT_SEEN('AAA', '2-for-1', '2026-12-10')).length
    await t.run()
    expect(told()).toBe(1)
    expect(e.askedAt).not.toBeNull()

    await t.cal.splitCalendarRepo.dismiss(e.id)
    t.at('10:03', '2026-12-16')
    await t.run()
    expect(told()).toBe(1)

    await t.cal.splitCalendarRepo.restore(e.id)
    expect(e.askedAt).toBeNull()
    t.at('10:33', '2026-12-16')
    await t.run()
    expect(told()).toBe(2)
    expect(e.askedAt).not.toBeNull()
  })
})
