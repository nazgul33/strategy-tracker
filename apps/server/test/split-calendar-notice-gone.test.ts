import { describe, expect, test } from 'bun:test'
import { at, listed, setup } from './split-calendar-fixture'
import { addIbRun } from './ib-day-fixture'

const GONE = 'Split calendar: the split of AAA listed for 2026-12-20 is no longer on the list.'
const ORDERS = "If a run's orders waited for this split today, send them again from the run's page."
const GONE_KO = '분할 일정: 2026-12-20에 예정되어 있던 AAA의 분할이 목록에서 사라졌습니다.'
const ORDERS_KO = '오늘 이 분할을 기다리느라 런의 주문이 나가지 않았다면, 런 페이지에서 주문을 다시 보내세요.'

// AAA's entry was announced and the list drops it: the second read without it turns it gone
async function goneRead(o: Parameters<typeof setup>[0]) {
  const t = await setup(o)
  t.script.answer = [listed('CCC', '2026-12-22')]
  t.cal.seed([{ ticker: 'AAA', effectiveOn: '2026-12-20', announcedAt: 1, missed: 1 }])
  return t
}

describe('the message of an entry that turned gone', () => {
  test('says where to send the orders again when an active Infinite Buying run is on the ticker', async () => {
    const t = await goneRead({ owner: ['AAA'] })
    await addIbRun(t.f, 'AAA', 'Ib')
    await t.run()
    expect(t.sent).toEqual([`${GONE} ${ORDERS}`])
  })

  test('is the same sentence in Korean', async () => {
    const t = await goneRead({ owner: ['AAA'] })
    t.deps.digestLang = 'ko'
    await addIbRun(t.f, 'AAA', 'Ib')
    await t.run()
    expect(t.sent).toEqual([`${GONE_KO} ${ORDERS_KO}`])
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
