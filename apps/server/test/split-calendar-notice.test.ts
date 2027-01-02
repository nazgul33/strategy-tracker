import { describe, expect, test } from 'bun:test'
import { SPLIT_HOLD_FROM } from '../src/domain/run-split-types'
import { at, listed, setup } from './split-calendar-fixture'
import { quietly } from './split-recorder-fixture'

const TOLD = 'Split calendar: AAA 2-for-1 on 2026-12-20.'

describe('the split calendar notice', () => {
  test('an upcoming entry of a run\'s ticker is told once, with the runs on it; a second run tells nothing', async () => {
    const t = await setup({ mr: 'AAA' })
    t.script.answer = [listed('AAA', '2026-12-20')]
    expect(await t.run()).toEqual({ rows: 1, announced: 1 })
    expect(t.sent).toEqual([`${TOLD} Runs on this ticker: #1 A.`])
    expect(t.f.notifications).toHaveLength(1)
    expect(t.f.notifications[0]).toMatchObject({ runId: null, chatId: 'c1' })
    expect(t.cal.rows[0]!.announcedAt).not.toBeNull()

    t.clock.now = at('17:15')
    expect(await t.run()).toEqual({ rows: 1, announced: 0 })
    expect(t.sent).toHaveLength(1)
  })

  test('the runs on the ticker are the active and paused ones of every strategy, in order', async () => {
    const t = await setup({ mr: 'AAA', vr: 'AAA' })
    t.script.answer = [listed('AAA', '2026-12-20')]
    await t.run()
    expect(t.sent).toEqual([`${TOLD} Runs on this ticker: #1 A, #${t.vrId} Q.`])
  })

  test('a ticker that is only on the owner\'s list says that no run is on it', async () => {
    const t = await setup({ owner: ['AAA'] })
    t.script.answer = [listed('AAA', '2026-12-20')]
    await t.run()
    expect(t.sent).toEqual([`${TOLD} No active or paused run trades it.`])
  })

  test('an entry of a ticker that is not tracked is not told, and is told once the ticker is tracked', async () => {
    const t = await setup({ mr: 'AAA' })
    t.script.answer = [listed('ZZZ', '2026-12-20')]
    expect(await t.run()).toEqual({ rows: 1, announced: 0 })
    expect(t.sent).toEqual([])
    t.owner.list = ['ZZZ']
    t.clock.now = at('17:15')
    expect(await t.run()).toEqual({ rows: 1, announced: 1 })
    expect(t.sent).toHaveLength(1)
  })

  test('an entry dated yesterday is not told, one dated today is, and a dismissed one is not', async () => {
    const t = await setup({ owner: ['AAA', 'BBB', 'CCC'] })
    t.script.answer = [listed('AAA', '2026-12-15'), listed('BBB', '2026-12-16'), listed('CCC', '2026-12-17')]
    t.cal.seed([{ ticker: 'CCC', effectiveOn: '2026-12-17', dismissedAt: 1 }])
    expect(await t.run()).toEqual({ rows: 3, announced: 1 })
    expect(t.sent).toEqual(['Split calendar: BBB 2-for-1 on 2026-12-16. No active or paused run trades it.'])
  })

  test('an entry that is gone is not announced', async () => {
    const t = await setup({ owner: ['AAA'] })
    t.script.answer = [listed('CCC', '2026-12-22')]
    t.cal.seed([{ ticker: 'AAA', effectiveOn: '2026-12-20', missed: 1 }])
    expect(await t.run()).toEqual({ rows: 1, announced: 0 }) // its second miss: gone
    expect(t.cal.rows[0]!.missed).toBe(2)
    expect(t.sent).toEqual([])
  })

  test('an unreadable ratio uses its own text with the raw text', async () => {
    const t = await setup({ mr: 'AAA' })
    t.script.answer = [listed('AAA', '2026-12-20', { numerator: null, denominator: null, ratioText: 'reverse 1 for 10' })]
    await t.run()
    expect(t.sent).toEqual(['Split calendar: AAA lists a split on 2026-12-20 whose ratio could not be read ("reverse 1 for 10"). Runs on this ticker: #1 A.'])
  })

  test('the text follows the digest language, the line of the runs to pause too', async () => {
    const t = await setup({ mr: 'AAA' })
    t.deps.digestLang = 'ko'
    t.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    t.script.answer = [listed('AAA', '2026-12-21')]
    await t.run()
    expect(t.sent).toEqual(['분할 일정: AAA 2026-12-21에 2대 1 분할. 이 종목의 런: #1 A. 2026-12-21에 #1 A 런은 일시정지되며, 답하거나 재개를 누를 때까지 유지됩니다.'])
  })

  test('a gone entry that was announced is told gone once; one that was never announced is not', async () => {
    const t = await setup({ owner: ['AAA', 'BBB'] })
    t.script.answer = [listed('CCC', '2026-12-22')]
    t.cal.seed([
      { ticker: 'AAA', effectiveOn: '2026-12-20', announcedAt: 1 },
      { ticker: 'BBB', effectiveOn: '2026-12-10' }, // never announced: its day had passed when it was first seen
    ])
    await t.run() // the first miss
    expect(t.sent).toEqual([])
    t.clock.now = at('17:15')
    expect(await t.run()).toEqual({ rows: 1, announced: 1 }) // the second miss: gone
    expect(t.sent).toEqual(['Split calendar: the split of AAA listed for 2026-12-20 is no longer on the list.'])
    expect(t.cal.rows.find((r) => r.ticker === 'AAA')!.goneToldAt).not.toBeNull()

    t.clock.now = at('09:15', '2026-12-17')
    await t.run()
    expect(t.sent).toHaveLength(1)
  })

  test('a gone entry is told whatever its day, and not when the owner dismissed it', async () => {
    const t = await setup({ owner: ['AAA', 'BBB'] })
    t.script.answer = [listed('CCC', '2026-12-22')]
    t.cal.seed([
      { ticker: 'AAA', effectiveOn: '2026-11-02', announcedAt: 1, missed: 2 },
      { ticker: 'BBB', effectiveOn: '2026-12-20', announcedAt: 1, missed: 2, dismissedAt: 1 },
    ])
    await t.run()
    expect(t.sent).toEqual(['Split calendar: the split of AAA listed for 2026-11-02 is no longer on the list.'])
  })

  test('a broadcast that recorded nothing leaves the mark unset, so the next read tells again', async () => {
    const t = await setup({ mr: 'AAA' })
    t.script.answer = [listed('AAA', '2026-12-20')]
    const insert = t.deps.repos.notificationRepo.insert
    t.deps.repos = { ...t.deps.repos, notificationRepo: { insert: async () => { throw new Error('db down') } } }
    await quietly(async () => expect(await t.run()).toEqual({ rows: 1, announced: 0 }))
    expect(t.cal.rows[0]!.announcedAt).toBeNull()

    t.deps.repos = { ...t.deps.repos, notificationRepo: { insert } }
    t.clock.now = at('17:15')
    expect(await t.run()).toEqual({ rows: 1, announced: 1 })
    expect(t.cal.rows[0]!.announcedAt).not.toBeNull()
  })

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

  test('a mark that cannot be written is logged and the other entries are still told', async () => {
    const t = await setup({ owner: ['AAA', 'BBB'] })
    t.script.answer = [listed('AAA', '2026-12-20'), listed('BBB', '2026-12-21')]
    const mark = t.cal.splitCalendarRepo.mark
    t.splitCalendar.repo = { ...t.cal.splitCalendarRepo, mark: async (id, what) => { if (id === 1) throw new Error('db down'); return mark(id, what) } }
    await quietly(async () => expect(await t.run()).toEqual({ rows: 2, announced: 1 }))
    expect(t.sent).toHaveLength(2)
  })

  test('a run list that cannot be read still tells, and does not claim that no run is on the ticker', async () => {
    const t = await setup({ owner: ['AAA'] })
    t.script.answer = [listed('AAA', '2026-12-20')]
    t.deps.repos = { ...t.deps.repos, runRepo: { ...t.deps.repos.runRepo, list: async () => { throw new Error('db down') } } }
    await quietly(async () => expect(await t.run()).toEqual({ rows: 1, announced: 1 }))
    expect(t.sent).toEqual([TOLD])
  })
})
