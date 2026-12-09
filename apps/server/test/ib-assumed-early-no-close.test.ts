import { describe, expect, spyOn, test } from 'bun:test'
import { feeCents } from '@st/core/money'
import { ASSUMED_FILL_ID_BASE } from '../src/domain/ib/assumed'
import { ensureCycle } from '../src/domain/ib/cycles'
import { earlyViews } from '../src/domain/ib/assumed-views'
import { A_COST_PPM, A_DAY, A_NEXT, A_START, DAY_ORDERS, assumedOf, assumedRun, order } from './ib-assumed-fixture'
import { candlesKit, nyAt } from './ib-candles-fixture'
import { makeFakes } from './http-fakes'

// DAY_ORDERS: the main buy of 12 at 31.40 and a take-profit limit sell of 75 at 36.20. The no-close day D1 is Monday 2026-12-07; the day
// after it (2026-12-08) has orders sent and no close either, so it is the day not counted yet when the order day is Wednesday 2026-12-09.
const D1 = A_DAY
const D2 = A_NEXT
const ORDER_DAY = '2026-12-09'
const TP_PRICE = 362_000n
const REACHED = 363_000n

async function setup() {
  const f = makeFakes()
  const runId = await assumedRun(f)
  const k = candlesKit(f, runId, 'TQQQ')
  await k.fill('buy', 100, 315_000n, A_START)
  await k.sentAt(D1, '04:30', DAY_ORDERS)
  await k.sentAt(D2, '04:30', [order('buy', 'loc', 'main', 314_000n, 12)])
  k.candle(D1, '10:00', 'regular', REACHED)
  return { f, runId, ...k }
}

describe('the take-profit of a no-close day', () => {
  test('a no-close day\'s candle-seen take-profit is assumed and counts', async () => {
    const s = await setup()
    const a = assumedOf(await s.partsAt(ORDER_DAY))
    expect(a.notCountedYet).toBe(D2)
    expect(a.days.map((d) => [d.date, d.flag, d.fills])).toEqual([[D1, 'no-close', []]])
    expect(a.early).toEqual([{
      date: D1, order: DAY_ORDERS[3]!, seen: { by: 'candle', startAt: nyAt(D1, '10:00'), session: 'regular' }, place: 'before-close', why: 'assumed',
      fill: { id: ASSUMED_FILL_ID_BASE, side: 'sell', shares: 75, price: TP_PRICE, feeCents: feeCents(TP_PRICE, 75, A_COST_PPM), filledOn: D1, place: 'before-close' },
    }])
    expect(earlyViews(a).map((e) => [e.date, e.why])).toEqual([[D1, 'assumed']])
  })

  test('a no-close day\'s early sale is dropped the same way', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const s = await setup()
      await s.close('2026-12-04', 310_000n)
      s.candle(D1, '10:30', 'regular', 3_630_000n)
      expect(assumedOf(await s.partsAt(ORDER_DAY)).early).toEqual([])
    } finally {
      log.mockRestore()
    }
  })

  test('misfit when the books do not hold', async () => {
    const s = await setup()
    await s.fill('sell', 50, 330_000n, '2026-12-04')
    const a = assumedOf(await s.partsAt(ORDER_DAY))
    expect(a.days.map((d) => [d.date, d.flag])).toEqual([[D1, 'no-close']])
    expect(a.early).toMatchObject([{ date: D1, why: 'misfit', fill: null, order: DAY_ORDERS[3] }])
  })

  test('it stays when the day stops being the newest finished day, and when the close is stored the day is judged as any day', async () => {
    const s = await setup()
    await s.sentAt(ORDER_DAY, '04:30', [order('buy', 'loc', 'main', 314_000n, 12)])
    const later = assumedOf(await s.partsAt('2026-12-10'))
    expect(later.notCountedYet).toBe(ORDER_DAY)
    expect(later.early).toMatchObject([{ date: D1, why: 'assumed' }])
    expect(later.days.find((d) => d.date === D1)!.flag).toBe('no-close')

    await s.close(D1, 310_200n, 370_000n)
    const judged = assumedOf(await s.partsAt(ORDER_DAY))
    expect(judged.early).toEqual([])
    const day = judged.days.find((d) => d.date === D1)!
    expect(day.flag).toBeNull()
    expect(day.fills.map((f) => [f.side, f.shares, f.place])).toEqual([['sell', 75, 'before-close'], ['buy', 12, 'close']])
  })

  test('a booked take-profit fill of the day stands in for it, and a mark settles the day', async () => {
    const s = await setup()
    const typed = await s.fill('sell', 75, 362_500n, D1, 'take-profit')
    expect(assumedOf(await s.partsAt(ORDER_DAY)).early).toMatchObject([{ date: D1, why: 'booked', fill: null }])
    await s.f.repos.ibFillRepo.deleteById(s.runId, typed)
    await s.mark(D1)
    const a = assumedOf(await s.partsAt(ORDER_DAY))
    expect(a.early).toEqual([])
    expect(a.days).toEqual([])
  })

  test('the plan waits unsettled when it sells the cycle out', async () => {
    const f = makeFakes()
    const runId = await assumedRun(f)
    const k = candlesKit(f, runId, 'TQQQ')
    await k.fill('buy', 10, 300_000n, A_START)
    await k.sentAt(D1, '04:30', [order('sell', 'limit', 'take-profit', 340_000n, 10)])
    k.candle(D1, '10:00', 'regular', 341_000n)
    const run = (await f.repos.ibRunRepo.get(runId))!
    const r = await ensureCycle(run, f.repos, ORDER_DAY)
    expect(assumedOf(r.parts).days.map((d) => [d.date, d.flag])).toEqual([[D1, 'no-close']])
    expect(assumedOf(r.parts).early).toMatchObject([{ date: D1, why: 'assumed' }])
    expect(r.waiting).toBe(true)
    expect(r.waitingClose).toBeNull()
    expect(r.cycle.seq).toBe(1)
    expect(f.ib.cycles).toHaveLength(1)
    expect(r.morning).toMatchObject({ kind: 'cycle-ended', books: { shares: 0 } })
  })
})
