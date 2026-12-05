import { describe, expect, spyOn, test } from 'bun:test'
import { fetchIbReference } from '../src/domain/ib/fetch-reference'
import type { NyNow } from '../src/domain/ib/order-day'
import { orderDayPlan } from '../src/domain/ib/resend'
import { A_DAY, DAY_ORDERS, assumedSetup } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, ibRunInput, seedCloses } from './ib-day-fixture'
import { makeFakes } from './http-fakes'

const SIX: NyNow = { today: IB_TODAY, time: '06:00' }
const FIVE_PM: NyNow = { today: IB_TODAY, time: '17:00' }

async function setup(now: NyNow = SIX) {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq'))
  await seedCloses(f, 'TQQQ', [[IB_PREV, 100_000n]])
  const calls: [string, string][] = []
  const price = { value: 101_000n as bigint | null | 'throw' }
  const deps = {
    repos: f.repos, now,
    fetchPreMarketPrice: async (ticker: string, date: string) => {
      calls.push([ticker, date])
      if (price.value === 'throw') throw new Error('provider down')
      return price.value
    },
  }
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  return {
    f, runId, deps, calls, price, run,
    fetch: async () => fetchIbReference(await run(), deps),
    plan: async () => (await orderDayPlan(await run(), deps)).plan,
  }
}

/** The 04:00 candle of TQQQ on the day, as the collector stores it. */
function candle(f: Awaited<ReturnType<typeof setup>>['f'], close: bigint, day = IB_TODAY): void {
  const startAt = Date.parse(`${day}T09:00:00Z`) / 1000
  f.bars.rows.push({ startAt, endAt: startAt + 1800, tradeDate: day, session: 'pre', open: close, high: close, low: close, close, volume: 0n, ticker: 'TQQQ', barSize: '30m' })
}

describe('fetchIbReference', () => {
  test('a provisional plan and a pre-market price: stored as premarket, the plan final', async () => {
    const s = await setup()
    expect(await s.plan()).toMatchObject({ provisional: true, blocked: null })
    expect(await s.fetch()).toBe('stored')
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' }])
    expect(s.calls).toEqual([['TQQQ', IB_TODAY]])
    expect(await s.plan()).toMatchObject({ provisional: false, ref: { price: 101_000n, source: 'premarket' } })
  })

  test('no pre-market price and the day\'s 04:00 candle stored, at 06:00: stored with the candle\'s close', async () => {
    const s = await setup()
    s.price.value = null
    candle(s.f, 105_000n)
    expect(await s.fetch()).toBe('stored')
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 105_000n, source: 'premarket' }])
  })

  test('no price and no candle: no-price, nothing stored (never the last close)', async () => {
    const s = await setup()
    s.price.value = null
    expect(await s.fetch()).toBe('no-price')
    expect(s.f.ib.refs).toEqual([])
    expect(await s.plan()).toMatchObject({ provisional: true, ref: { source: 'provisional-close' } })
  })

  test('the pre-market fetch throws: no-price, logged', async () => {
    const s = await setup()
    s.price.value = 'throw'
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await s.fetch()).toBe('no-price')
      expect(errors).toHaveBeenCalled()
    } finally {
      errors.mockRestore()
    }
    expect(s.f.ib.refs).toEqual([])
  })

  test('a reference already stored: final, the stored row unchanged and nothing fetched', async () => {
    const s = await setup()
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 102_000n, source: 'premarket' })
    expect(await s.fetch()).toBe('final')
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 102_000n, source: 'premarket' }])
    expect(s.calls).toEqual([])
  })

  test('at 08:00 with only the 04:00 candle stored the press stores its close: stored', async () => {
    const s = await setup({ today: IB_TODAY, time: '08:00' })
    s.price.value = null
    candle(s.f, 105_000n)
    expect(await s.fetch()).toBe('stored')
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 105_000n, source: 'premarket' }])
    expect(s.calls).toEqual([['TQQQ', IB_TODAY]])
  })

  test('at 08:00 with a reference stored before the press: final', async () => {
    const s = await setup({ today: IB_TODAY, time: '08:00' })
    candle(s.f, 105_000n)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 102_000n, source: 'premarket' })
    expect(await s.fetch()).toBe('final')
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 102_000n, source: 'premarket' }])
  })

  test('a paused run: blocked, nothing stored or fetched', async () => {
    const s = await setup()
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    expect(await s.fetch()).toBe('blocked')
    expect(s.f.ib.refs).toEqual([])
    expect(s.calls).toEqual([])
  })

  test('a split hold (paused with a hold): blocked, nothing stored', async () => {
    const s = await setup()
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', 'split-suspected')
    await s.f.repos.ibHoldRepo.insert({ runId: s.runId, fromDate: IB_TODAY, toDate: null, reason: 'split-suspected' })
    expect(await s.fetch()).toBe('blocked')
    expect(s.f.ib.refs).toEqual([])
  })

  test('a split the calendar lists and nothing answered: blocked, nothing stored', async () => {
    const s = await setup()
    s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: IB_TODAY }])
    expect(await s.plan()).toMatchObject({ blocked: 'split-expected' })
    expect(await s.fetch()).toBe('blocked')
    expect(s.f.ib.refs).toEqual([])
    expect(s.calls).toEqual([])
  })

  test('a cycle that waits to be settled: blocked, nothing stored', async () => {
    const k = await assumedSetup()
    const sell = { ...DAY_ORDERS[2]!, shares: 100, price: null, type: 'moc' as const }
    await k.fill('buy', 100, 315_000n, '2026-12-01')
    await k.sent(A_DAY, [sell])
    await k.close(A_DAY, 320_000n)
    const calls: string[] = []
    const deps = { repos: k.f.repos, now: SIX, fetchPreMarketPrice: async (t: string) => { calls.push(t); return 101_000n } }
    const run = (await k.f.repos.ibRunRepo.get(k.runId))!
    expect((await orderDayPlan(run, deps)).plan).toMatchObject({ blocked: 'unsettled' })
    expect(await fetchIbReference(run, deps)).toBe('blocked')
    expect(k.f.ib.refs).toEqual([])
    expect(calls).toEqual([])
  })

  test('at 04:10 the 04:30 price is not taken yet: too-early, nothing fetched or stored', async () => {
    const s = await setup({ today: IB_TODAY, time: '04:10' })
    candle(s.f, 105_000n)
    expect(await s.plan()).toMatchObject({ blocked: null, provisional: true, date: IB_TODAY })
    expect(await s.fetch()).toBe('too-early')
    expect(s.f.ib.refs).toEqual([])
    expect(s.calls).toEqual([])
  })

  test('at 04:30 sharp the press goes on', async () => {
    const s = await setup({ today: IB_TODAY, time: '04:30' })
    expect(await s.fetch()).toBe('stored')
  })

  test('before 04:30 a blocked plan is still blocked and a stored reference still final', async () => {
    const s = await setup({ today: IB_TODAY, time: '04:10' })
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 102_000n, source: 'premarket' })
    expect(await s.fetch()).toBe('final')
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    expect(await s.fetch()).toBe('blocked')
  })

  test('after 16:00 the order day is tomorrow: not-today, nothing fetched', async () => {
    const s = await setup(FIVE_PM)
    await seedCloses(s.f, 'TQQQ', [[IB_TODAY, 100_000n]])
    candle(s.f, 105_000n)
    expect(await s.plan()).toMatchObject({ blocked: null, provisional: true, date: '2026-12-09' })
    expect(await s.fetch()).toBe('not-today')
    expect(s.f.ib.refs).toEqual([])
    expect(s.calls).toEqual([])
  })
})
