import { describe, expect, test } from 'bun:test'
import { endsCycleAfter, horizonOf } from '../src/domain/ib/cycle-end'
import { judgeDay } from '../src/domain/ib/day-judgement'
import { fixedDayOf, storedDayOf } from '../src/domain/ib/day-plan'
import { sentOf } from '../src/domain/ib/view'
import { settleByHand } from '../src/domain/ib/settle'
import type { IbCancelBy } from '../src/domain/ib/repo-types'
import { touchesUnsettled } from '../src/wire/ib-after-candles'
import { notifyIbTakeProfit } from '../src/wire/ib-take-profit-notice'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS, assumedOf, assumedSetup, latestCycle } from './ib-assumed-fixture'
import { candlesKit, nyAt } from './ib-candles-fixture'
import { IB_TODAY, silence } from './ib-day-fixture'
import { fixedDay, holdingDay, insertLimitOnly, stateOfDay } from './ib-plan-fixture'
import { nyNow } from './ny-now-fixture'

const LIMIT = DAY_ORDERS[3]!
/** The two ways a day is cancelled, the split's day being `splitOn`. */
const causes = (splitOn: string): IbCancelBy[] => [{ cause: 'pause' }, { cause: 'split', splitOn }]

/** 100 shares held; Monday's close of $31.00 with a high of $36.50, so the main buy and the take-profit of $36.20 would fill. */
async function monday(closed = true) {
  const s = await assumedSetup()
  await s.fill('buy', 100, 315_000n, '2026-12-01')
  if (closed) await s.close(A_DAY, 310_000n, 365_000n)
  return s
}
const limitOnly = (s: Awaited<ReturnType<typeof monday>>, day: string = A_DAY) =>
  insertLimitOnly(s.f.repos, { runId: s.runId, tradeDate: day, limit: [LIMIT] })
const daysOf = async (s: Awaited<ReturnType<typeof monday>>) => assumedOf(await s.partsAt(A_NEXT)).days

/** The run page's `sent` for A_DAY against a plan of `orders` that nothing blocks. */
async function sentAgainstPlan(s: Awaited<ReturnType<typeof monday>>, orders: typeof DAY_ORDERS) {
  const [rows, mark, cycle] = await Promise.all([
    s.f.repos.ibDayPlanRepo.forDates(s.runId, [A_DAY]), s.f.repos.ibDayCancelRepo.get(s.runId, A_DAY), s.f.repos.ibCycleRepo.latest(s.runId),
  ])
  return sentOf(fixedDayOf(rows, mark, A_DAY, { plan: { blocked: null, orders }, cycleSeq: cycle!.seq }))
}

describe('the assumption reads the stored plan', () => {
  test('two parts: the whole day is assumed', async () => {
    const s = await monday()
    await s.sent(A_DAY, DAY_ORDERS)
    s.f.ib.logs.length = 0 // the parts alone say what was sent
    const day = (await daysOf(s))[0]!
    expect(day.rows.map((r) => [r.order.kind, r.outcome])).toEqual([['main', 'filled'], ['average', 'not-filled'], ['quarter', 'not-filled'], ['take-profit', 'filled']])
    expect(day.rows[3]!.seen).toEqual({ by: 'day-high' })
  })

  test('only the limit part: the take-profit is still judged and assumed, no other order is', async () => {
    const s = await monday()
    await limitOnly(s)
    s.f.ib.logs.length = 0 // the parts alone say what was sent
    const day = (await daysOf(s))[0]!
    expect(day.rows.map((r) => [r.order.kind, r.outcome])).toEqual([['take-profit', 'filled']])
    expect(day.fills.map((x) => [x.side, x.shares, x.price])).toEqual([['sell', 75, 362_000n]])
  })

  test('no part: the day is no assumed day', async () => {
    const s = await monday()
    expect(await daysOf(s)).toEqual([])
  })

  test('the order day\'s take-profit counts early from its limit part alone', async () => {
    const s = await monday(false)
    await limitOnly(s, A_NEXT)
    candlesKit(s.f, s.runId, A_TICKER).candle(A_NEXT, '08:00', 'pre', 362_000n)
    expect(assumedOf(await s.partsAt(A_NEXT)).early).toMatchObject([{ date: A_NEXT, why: 'assumed', place: 'before-close' }])
  })

  test('a day whose close part cannot be read is bad-log', async () => {
    const s = await monday()
    await s.sent(A_DAY, 'not json')
    expect((await daysOf(s))[0]).toMatchObject({ flag: 'bad-log', rows: [], fills: [] })
  })

  test('a day with only the limit part and a settle by hand offers its one order', async () => {
    const s = await monday(false)
    await limitOnly(s)
    expect(assumedOf(await s.partsAt(A_NEXT)).closePending!.book.map((r) => [r.order.kind, r.order.shares])).toEqual([['take-profit', 75]])
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    await settleByHand(run, A_DAY, { fills: [{ side: 'sell', shares: 75, price: '36.2', fee: '0', orderKind: 'take-profit' }] }, { repos: s.f.repos, now: nyNow(A_NEXT, '10:00') })
    expect((await s.f.repos.ibFillRepo.listForRun(s.runId)).at(-1)).toMatchObject({ orderKind: 'take-profit', shares: 75, filledOn: A_DAY })
  })

  test('the not-counted-yet day needs a part; a limit part is enough', async () => {
    const s = await monday(false)
    expect(assumedOf(await s.partsAt(A_NEXT)).notCountedYet).toBeNull()
    await limitOnly(s)
    expect(assumedOf(await s.partsAt(A_NEXT)).notCountedYet).toBe(A_DAY)
  })
})

describe('the other readers of a day', () => {
  test('a day with no limit part has no judgement, though its price was reached', () => {
    const day = storedDayOf(A_DAY, 1, DAY_ORDERS, nyAt(A_DAY, '04:30'), null)
    const bars = [{ startAt: nyAt(A_DAY, '10:00'), tradeDate: A_DAY, session: 'regular' as const, high: 370_000n, close: 365_000n }]
    const judged = judgeDay({ date: A_DAY, day: { limit: null, orders: day.close!.orders }, bars, stored: { close: 365_000n, high: 370_000n }, priceSplits: [], ticker: 'TQQQ', before: null })
    expect(judged).toEqual({ orders: day.close!.orders!, judgement: null, candles: 'used' })
  })

  test('the run page compares the plan with the parts: none, then the limit part alone, then both', async () => {
    const s = await monday()
    const against = async (orders = DAY_ORDERS) => sentAgainstPlan(s, orders)
    expect(await against()).toBe('none')
    await limitOnly(s)
    expect(await against()).toBe('same')
    expect(await against(DAY_ORDERS.map((o) => (o.kind === 'take-profit' ? { ...o, shares: 1 } : o)))).toBe('differs')
    await s.f.repos.ibDayCancelRepo.put(s.runId, A_DAY, { cause: 'pause' })
    expect(await against()).toBe('none')
  })

  test('the run page says orders fixed for an earlier cycle differ, equal as they are', async () => {
    const s = await monday()
    await s.sent(A_DAY, DAY_ORDERS)
    const first = (await s.f.repos.ibCycleRepo.latest(s.runId))!
    await s.f.repos.ibCycleRepo.open({ ...first, seq: 2, startDate: A_DAY })
    expect(await sentAgainstPlan(s, DAY_ORDERS)).toBe('differs')
  })

  test('the take-profit is told from the parts: both and the limit part alone; not for a cancelled day, which gets no mark', async () => {
    const restore = silence()
    try {
      const at = nyInstant(IB_TODAY, '10:00')
      const reached = async (d: Awaited<ReturnType<typeof holdingDay>>) => {
        d.f.bars.rows.push({ startAt: at, endAt: at + 1800, tradeDate: IB_TODAY, session: 'regular', open: 115_000n, high: 115_000n, low: 115_000n, close: 115_000n, volume: 0n, ticker: 'TQQQ', barSize: '30m' })
        d.at('10:33')
        return [await notifyIbTakeProfit(d.deps), await d.f.repos.ibDayNoticeRepo.has(d.runId, IB_TODAY, 'take-profit')]
      }
      expect(await reached(await fixedDay())).toEqual([1, true])
      const limit = await holdingDay()
      await insertLimitOnly(limit.f.repos, {
        runId: limit.runId, tradeDate: IB_TODAY, state: await stateOfDay(limit.run, limit.plans),
        limit: [{ side: 'sell', type: 'limit', kind: 'take-profit', price: 115_000n, shares: 8, remarks: [] }],
      })
      expect(await reached(limit)).toEqual([1, true])
      expect(await reached(await holdingDay())).toEqual([0, false])
      for (const by of causes(IB_TODAY)) {
        const cancelled = await fixedDay()
        await cancelled.f.repos.ibDayCancelRepo.put(cancelled.runId, IB_TODAY, by)
        expect(await reached(cancelled)).toEqual([0, false])
      }
    } finally {
      restore()
    }
  })

  test('touchesUnsettled looks at the parts, and a cancelled day is no day with orders', async () => {
    for (const by of causes(IB_TODAY)) {
      const d = await holdingDay()
      const touched = () => touchesUnsettled(d.run, d.deps, { ...d.plans, now: nyNow('2026-12-09', '10:00') }, new Set([IB_TODAY]))
      expect(await touched()).toBe(false)
      await insertLimitOnly(d.f.repos, { runId: d.runId, tradeDate: IB_TODAY, limit: [LIMIT] })
      expect(await touched()).toBe(true)
      await d.f.repos.ibDayCancelRepo.put(d.runId, IB_TODAY, by)
      expect(await touched()).toBe(false)
    }
  })

  test('a told take-profit the prices no longer show is taken back, and not once its day is cancelled', async () => {
    const restore = silence()
    try {
      const at = nyInstant(IB_TODAY, '10:00')
      for (const by of [null, ...causes(IB_TODAY)]) {
        const d = await fixedDay()
        d.f.bars.rows.push({ startAt: at, endAt: at + 1800, tradeDate: IB_TODAY, session: 'regular', open: 115_000n, high: 115_000n, low: 115_000n, close: 115_000n, volume: 0n, ticker: 'TQQQ', barSize: '30m' })
        d.at('10:33')
        expect(await notifyIbTakeProfit(d.deps)).toBe(1)
        d.f.bars.rows.length = 0
        if (by !== null) await d.f.repos.ibDayCancelRepo.put(d.runId, IB_TODAY, by)
        const before = d.sent.length
        await notifyIbTakeProfit(d.deps)
        expect([d.sent.length - before, await d.f.repos.ibDayNoticeRepo.has(d.runId, IB_TODAY, 'take-profit')]).toEqual(by === null ? [1, false] : [0, true])
      }
    } finally {
      restore()
    }
  })

  test('a cycle end waits for the close of an order day with a part, and neither waits for nor leaves behind a cancelled day', async () => {
    const LATER = '2026-12-09'
    for (const by of causes(A_NEXT)) {
      const s = await monday(false)
      await limitOnly(s, A_NEXT)
      await s.fill('sell', 100, 340_000n, A_NEXT, 'take-profit')
      const end = async () => {
        const parts = await s.partsAt(A_NEXT)
        return endsCycleAfter(parts, latestCycle(parts), horizonOf(A_NEXT, [A_NEXT]), null)
      }
      expect(await end()).toMatchObject({ blocked: { days: [{ date: A_NEXT, why: 'wait-close' }] } })
      await s.f.repos.ibDayCancelRepo.put(s.runId, A_NEXT, by)
      await limitOnly(s, LATER)
      expect(await end()).toMatchObject({ ends: { leaves: [LATER] } })
      await s.f.repos.ibDayCancelRepo.put(s.runId, LATER, by)
      expect(await end()).toMatchObject({ ends: { leaves: [] } })
    }
  })
})
