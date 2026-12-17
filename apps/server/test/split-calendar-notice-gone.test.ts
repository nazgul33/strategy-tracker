import { describe, expect, test } from 'bun:test'
import { notifySplitCalendar } from '../src/wire/split-calendar-notice'
import { at, listed, setup } from './split-calendar-fixture'
import { addIbRun } from './ib-day-fixture'

const GONE = 'Split calendar: the split of AAA listed for 2026-12-20 is no longer on the list.'
const GONE_KO = '분할 일정: 2026-12-20에 예정되어 있던 AAA의 분할이 목록에서 사라졌습니다.'

// AAA's entry was announced and the list drops it: the second read without it turns it gone
async function goneRead(o: Parameters<typeof setup>[0]) {
  const t = await setup(o)
  t.script.answer = [listed('CCC', '2026-12-22')]
  t.cal.seed([{ ticker: 'AAA', effectiveOn: '2026-12-20', announcedAt: 1, missed: 1 }])
  return t
}

describe('the message of an entry that turned gone', () => {
  test('adds no line when no run on the ticker was sent', async () => {
    const t = await goneRead({ owner: ['AAA'] })
    await addIbRun(t.f, 'AAA', 'Ib')
    await t.run()
    expect(t.sent).toEqual([GONE])
  })

  test('is the same plain message in Korean', async () => {
    const t = await goneRead({ owner: ['AAA'] })
    t.deps.digestLang = 'ko'
    await addIbRun(t.f, 'AAA', 'Ib')
    await t.run()
    expect(t.sent).toEqual([GONE_KO])
  })

  test('names the runs the read sent, in both languages, only on their ticker', async () => {
    const sent = new Map([['AAA', [{ id: 3, name: 'Ib' }, { id: 5, name: 'Two' }]]])
    const gone = async (o: Parameters<typeof goneRead>[0]) => {
      const t = await goneRead(o)
      t.cal.rows[0]!.missed = 2
      return t
    }
    const en = await gone({ owner: ['AAA'] })
    expect(await notifySplitCalendar(en.deps, '2026-12-16', sent)).toBe(1)
    expect(en.sent).toEqual([`${GONE} The orders of #3 Ib, #5 Two that had not gone out yet today were sent.`])

    const ko = await gone({ owner: ['AAA'] })
    ko.deps.digestLang = 'ko'
    expect(await notifySplitCalendar(ko.deps, '2026-12-16', sent)).toBe(1)
    expect(ko.sent).toEqual([`${GONE_KO} 오늘 아직 나가지 않았던 #3 Ib, #5 Two의 주문을 보냈습니다.`])

    const other = await gone({ owner: ['AAA'] })
    await notifySplitCalendar(other.deps, '2026-12-16', new Map([['BBB', [{ id: 3, name: 'Ib' }]]]))
    expect(other.sent).toEqual([GONE])
  })

  test('two entries of one ticker gone in one read: only the first names the runs sent', async () => {
    const t = await setup({ owner: ['AAA'] })
    t.script.answer = [listed('CCC', '2026-12-24')]
    t.cal.seed([
      { ticker: 'AAA', effectiveOn: '2026-12-20', announcedAt: 1, missed: 2 },
      { ticker: 'AAA', effectiveOn: '2026-12-22', announcedAt: 1, missed: 2 },
    ])
    expect(await notifySplitCalendar(t.deps, '2026-12-16', new Map([['AAA', [{ id: 3, name: 'Ib' }]]]))).toBe(2)
    expect(t.sent).toEqual([
      `${GONE} The orders of #3 Ib that had not gone out yet today were sent.`,
      'Split calendar: the split of AAA listed for 2026-12-22 is no longer on the list.',
    ])
  })

  test('is the plain message for a paused Infinite Buying run, for other strategies\' runs and for a ticker with no run', async () => {
    const paused = await goneRead({ owner: ['AAA'] })
    await paused.f.repos.ibRunRepo.updateStatus(await addIbRun(paused.f, 'AAA', 'Ib'), 'paused', null)
    await paused.run()
    expect(paused.sent).toEqual([GONE])

    const others = await goneRead({ mr: 'AAA', vr: 'AAA' })
    await others.run()
    expect(others.sent).toEqual([GONE])

    const none = await goneRead({ owner: ['AAA'] })
    await none.run()
    expect(none.sent).toEqual([GONE])
  })

  test('is the plain message for another ticker\'s active Infinite Buying run, and for a closed one', async () => {
    const t = await goneRead({ owner: ['AAA'] })
    await addIbRun(t.f, 'BBB', 'Other')
    const closed = await addIbRun(t.f, 'AAA', 'Closed')
    await t.f.repos.ibRunRepo.updateStatus(closed, 'closed', null)
    await t.run()
    expect(t.sent).toEqual([GONE])
  })

  test('an entry that is told gone is not told again, whatever runs there are', async () => {
    const t = await goneRead({ owner: ['AAA'] })
    await addIbRun(t.f, 'AAA', 'Ib')
    await t.run()
    t.clock.now = at('17:15')
    await t.run()
    expect(t.sent).toHaveLength(1)
  })
})

describe('an entry that is back on the list after it was gone', () => {
  const seedGone = (t: Awaited<ReturnType<typeof setup>>, day: string) =>
    t.cal.seed([{ ticker: 'AAA', effectiveOn: day, announcedAt: 1, goneToldAt: 1, missed: 2 }])[0]!

  test('is announced again when its day is today or later, once', async () => {
    const t = await setup({ owner: ['AAA'] })
    const e = seedGone(t, '2026-12-20')
    t.script.answer = [listed('AAA', '2026-12-20')]
    expect(await t.run()).toEqual({ rows: 1, announced: 1 })
    expect(t.sent).toEqual(['Split calendar: AAA 2-for-1 on 2026-12-20. No active or paused run trades it.'])
    expect(e).toMatchObject({ missed: 0, goneToldAt: null })
    expect(e.announcedAt).not.toBeNull()

    t.clock.now = at('17:15')
    expect(await t.run()).toEqual({ rows: 1, announced: 0 })
    expect(t.sent).toHaveLength(1)
  })

  test('is not announced when its day has passed', async () => {
    const t = await setup({ owner: ['AAA'] })
    seedGone(t, '2026-12-15')
    t.script.answer = [listed('AAA', '2026-12-15')]
    expect(await t.run()).toEqual({ rows: 1, announced: 0 })
    expect(t.sent).toEqual([])
  })

  test('is told gone again when it goes again', async () => {
    const t = await setup({ owner: ['AAA'] })
    seedGone(t, '2026-12-20')
    t.script.answer = [listed('AAA', '2026-12-20')]
    await t.run()
    t.script.answer = [listed('CCC', '2026-12-22')]
    t.clock.now = at('17:15')
    await t.run()
    t.clock.now = at('09:15', '2026-12-17')
    await t.run()
    expect(t.sent).toEqual(['Split calendar: AAA 2-for-1 on 2026-12-20. No active or paused run trades it.', GONE])
  })
})
