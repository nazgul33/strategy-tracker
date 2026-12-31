import { describe, expect, test } from 'bun:test'
import { markCancelled } from '../src/domain/ib/cancel-day'
import { headOf } from '../src/domain/ib/cycle-days'
import { loadIbParts } from '../src/domain/ib/load'
import { runIbMorning } from '../src/pipeline/ib-day'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { noticeBooksChanged } from '../src/wire/ib-after-write'
import { order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, ibFill, silence } from './ib-day-fixture'
import { cycleDaysOf, fixedDay, holdingDay, insertLimitOnly } from './ib-plan-fixture'

describe('what was sent on a day is read from its stored parts', () => {
  const AT = nyInstant(IB_TODAY, '04:30')
  const TAKE_PROFIT = order('sell', 'limit', 'take-profit', 115_000n, 8)
  const part = (name: 'limit' | 'close') => ({ part: name, at: AT, price: 101_000n, source: 'premarket' as const })
  /** The days of the cycle of index `at`, as a reader of `IB_TODAY` sees them. */
  const daysOf = async (d: Awaited<ReturnType<typeof holdingDay>>, at = 0) => {
    const parts = await loadIbParts((await d.f.repos.ibRunRepo.get(d.runId))!, d.f.repos, IB_TODAY)
    return cycleDaysOf(d.f.repos, d.runId, parts, parts.cycles[at]!)
  }
  const todayOf = async (d: Awaited<ReturnType<typeof holdingDay>>) => (await daysOf(d)).find((x) => x.date === IB_TODAY)!

  test('a day with two parts lists both moments; a resent message adds none', async () => {
    const d = await fixedDay()
    expect((await todayOf(d)).sent).toEqual([part('limit'), part('close')])
    d.at('11:00')
    expect((await d.req('POST', `/api/ib/runs/${d.runId}/resend`)).status).toBe(200)
    const day = await todayOf(d)
    expect(day.headKind).toBe('resend')
    expect(day.sent).toEqual([part('limit'), part('close')])
  })

  test('a day fixed by one morning send: every other field reads as it did from the log rows', async () => {
    const d = await fixedDay()
    expect(await todayOf(d)).toEqual({
      date: IB_TODAY, cycleSeq: 1, headKind: 'morning', kind: 'first-half', reverseDay: 0, t: '1.000', refPrice: 101_000n, refSource: 'premarket', close: null,
      cancelled: false, sent: [part('limit'), part('close')],
      filled: { booked: null, assumed: null, flag: null, early: null, notCountedYet: false, orderDay: true },
      shares: 10, avg: 100_000n, cashCents: 190_000,
    })
  })

  test('a day with only the limit part, and one with none', async () => {
    const d = await holdingDay()
    await insertLimitOnly(d.f.repos, { runId: d.runId, tradeDate: IB_TODAY, limit: [TAKE_PROFIT], price: { price: 101_000n, source: 'premarket', at: AT, candle: null } })
    const limitDay = await todayOf(d)
    expect(limitDay.sent.map((x) => x.part)).toEqual(['limit'])
    // The log row holds no reference here: the limit part's is the day's.
    expect(limitDay).toMatchObject({ refPrice: 101_000n, refSource: 'premarket' })

    const skipped = await holdingDay({ premarket: null })
    const off = silence()
    try {
      await runIbMorning(skipped.deps, { kind: 'early' })
    } finally {
      off()
    }
    expect(await todayOf(skipped)).toMatchObject({ sent: [], headKind: 'skipped', cancelled: false })
  })

  test('the order day with a part has its orders out; a cancelled one has not', async () => {
    const d = await fixedDay()
    expect((await todayOf(d)).filled.orderDay).toBe(true)
    const logged = (await markCancelled(d.f.repos, d.runId, IB_TODAY, { cause: 'pause' }))!
    logged.turn!.done()
    const cancelledDay = await todayOf(d)
    expect(cancelledDay).toMatchObject({ cancelled: true, filled: { orderDay: false } })
    expect(cancelledDay.sent).toEqual([part('limit'), part('close')])
    expect(cancelledDay.headKind).toBe('morning')
  })

  test('a notice after the orders does not become the day\'s head', async () => {
    expect(headOf([{ id: 1, kind: 'morning' }, { id: 2, kind: 'changed' }])!.id).toBe(1)
    expect(headOf([{ id: 1, kind: 'skipped' }, { id: 2, kind: 'cancelled' }])!.id).toBe(1)
    expect(headOf([{ id: 1, kind: 'changed' }, { id: 2, kind: 'cancelled' }])!.id).toBe(2)
  })

  test('a day whose notice came from the next cycle\'s plan is in one cycle only', async () => {
    const d = await fixedDay()
    await ibFill(d.f, d.runId, 'sell', 10, 115_000n, IB_PREV)
    expect(await noticeBooksChanged(d.run, d.after)).toBe(true)
    expect(d.f.ib.logs.at(-1)!.kind).toBe('changed')
    const [daysOf1, daysOf2] = [await daysOf(d, 0), await daysOf(d, 1)]
    expect([daysOf1.map((x) => x.date).includes(IB_TODAY), daysOf2.map((x) => x.date).includes(IB_TODAY)]).toEqual([true, false])
  })
})
