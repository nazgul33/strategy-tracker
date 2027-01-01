import { describe, expect, test } from 'bun:test'
import { storeReference, type ReferencePriceDeps } from '../src/domain/ib/reference-price'
import type { DayBar } from '../src/domain/repo-types'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { makeFakes } from './http-fakes'
import { makeIbFakes } from './ib-fakes'

const DAY = '2027-01-15' // winter: New York is UTC-5, so 04:00 is 09:00 UTC
const at = (iso: string) => Date.parse(iso) / 1000
const pre = (startAt: number, close: bigint, tradeDate = DAY): DayBar => ({ startAt, tradeDate, session: 'pre', high: close, close })

function setup(bars: DayBar[]) {
  const asked: [string, string[]][] = []
  const f = makeIbFakes({ priceBarRepo: { async barsOn(ticker, days) { asked.push([ticker, [...days]]); return bars } } })
  const deps = (fetched?: bigint | null | 'throw') => ({
    repos: f.repos,
    at: nyInstant(DAY, '05:00'),
    ...(fetched === undefined ? {} : {
      fetchPriceOfToday: async () => { if (fetched === 'throw') throw new Error('down'); return fetched === null ? null : priceAt(fetched) },
    }),
  })
  return { f, asked, deps }
}
const AT_04_30 = nyInstant(DAY, '04:30')
const priceAt = (price: bigint) => ({ price, at: AT_04_30, session: 'pre' as const })
const CANDLE = pre(at(`${DAY}T09:00:00Z`), 510_800n)
const referencePrice = async (deps: ReferencePriceDeps, ticker: string, day: string) => (await storeReference(deps, ticker, day))?.row ?? null

describe('storeReference\'s row: the request, then the newest finished candle of today, never the last close', () => {
  test('(a) a request price and a candle: the request wins and the candles are not asked', async () => {
    const t = setup([CANDLE])
    const row = await referencePrice(t.deps(511_000n), 'TQQQ', DAY)
    expect(row).toEqual({ ticker: 'TQQQ', tradeDate: DAY, price: 511_000n, source: 'premarket', pricedAt: AT_04_30 })
    expect(t.asked).toEqual([])
  })

  test('(b) no request price and a candle: the candle\'s close is stored as premarket, whatever the request', async () => {
    for (const fetched of [null, 'throw', 0n, undefined] as const) {
      const t = setup([CANDLE])
      const row = await referencePrice(t.deps(fetched), 'TQQQ', DAY)
      expect(row).toEqual({ ticker: 'TQQQ', tradeDate: DAY, price: 510_800n, source: 'premarket', pricedAt: AT_04_30 })
      expect(t.f.refs).toEqual([row!])
      expect(t.asked).toEqual([['TQQQ', [DAY]]])
    }
  })

  test('(c) a later pre-market candle wins over the 04:00 one; a post candle is no price', async () => {
    const post: DayBar = { ...pre(at(`${DAY}T21:00:00Z`), 1n), session: 'post' }
    const t = setup([pre(at(`${DAY}T09:30:00Z`), 511_000n), CANDLE, post])
    const row = await referencePrice({ ...t.deps(null), at: nyInstant(DAY, '17:00') }, 'TQQQ', DAY)
    expect(row).toMatchObject({ price: 511_000n, source: 'premarket', pricedAt: nyInstant(DAY, '05:00') })
  })

  test('a finished regular candle is stored as regular', async () => {
    const t = setup([CANDLE, { ...pre(at(`${DAY}T14:30:00Z`), 512_000n), session: 'regular' }])
    const row = await referencePrice({ ...t.deps(null), at: nyInstant(DAY, '10:00') }, 'TQQQ', DAY)
    expect(row).toMatchObject({ price: 512_000n, source: 'regular', pricedAt: nyInstant(DAY, '10:00') })
  })

  test('(d) a candle whose close is 0 is skipped: null, nothing stored', async () => {
    const t = setup([pre(at(`${DAY}T09:00:00Z`), 0n)])
    expect(await referencePrice(t.deps(null), 'TQQQ', DAY)).toBeNull()
    expect(t.f.refs).toEqual([])
  })

  test('a stored row stands: answered as stored, nothing written, nothing asked', async () => {
    const t = setup([CANDLE])
    await t.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: DAY, price: 500_000n, source: 'premarket' })
    let fetched = 0
    const deps = { repos: t.f.repos, fetchPriceOfToday: async () => { fetched++; return priceAt(511_000n) } }
    expect(await referencePrice(deps, 'TQQQ', DAY)).toEqual({ ticker: 'TQQQ', tradeDate: DAY, price: 500_000n, source: 'premarket', pricedAt: null })
    expect(fetched).toBe(0)
    expect(t.f.refs).toHaveLength(1)
    expect(t.asked).toEqual([])
  })

  test('no request price and no candle: null and nothing stored, with the provider asked once', async () => {
    const t = setup([])
    let asked = 0
    const deps = { repos: t.f.repos, fetchPriceOfToday: async () => { asked++; return null } }
    expect(await referencePrice(deps, 'TQQQ', DAY)).toBeNull()
    expect(t.f.refs).toEqual([])
    expect(asked).toBe(1)
  })

  test('repositories with no candles and no fetch: null, nothing stored', async () => {
    const f = makeIbFakes()
    expect(await referencePrice({ repos: { ibRefPriceRepo: f.repos.ibRefPriceRepo } }, 'TQQQ', DAY)).toBeNull()
    expect(f.refs).toEqual([])
  })

  test('(g) a candle counts from its end, in winter and in summer', async () => {
    for (const day of ['2027-01-15', '2027-07-15']) {
      const t = setup([pre(nyInstant(day, '04:00'), 510_800n, day)])
      expect(await referencePrice({ ...t.deps(null), at: nyInstant(day, '04:29') }, 'TQQQ', day)).toBeNull()
      expect(await referencePrice({ ...t.deps(null), at: nyInstant(day, '04:30') }, 'TQQQ', day)).toMatchObject({ price: 510_800n })
    }
  })
})

describe('storeReference', () => {
  test('storedNow is true only for the call whose insert wrote the row', async () => {
    const t = setup([])
    const first = await storeReference(t.deps(511_000n), 'TQQQ', DAY)
    const want = { ticker: 'TQQQ', tradeDate: DAY, price: 511_000n, source: 'premarket' as const, pricedAt: AT_04_30 }
    expect(first).toEqual({ row: want, storedNow: true })
    let asked = 0
    const second = await storeReference({ repos: t.f.repos, fetchPriceOfToday: async () => { asked++; return priceAt(600_000n) } }, 'TQQQ', DAY)
    expect(second).toEqual({ row: want, storedNow: false })
    expect(asked).toBe(0)
  })

  test('two calls at once store one row and exactly one says storedNow', async () => {
    const t = setup([])
    const [a, b] = await Promise.all([storeReference(t.deps(511_000n), 'TQQQ', DAY), storeReference(t.deps(511_000n), 'TQQQ', DAY)])
    expect([a!.storedNow, b!.storedNow].sort()).toEqual([false, true])
    expect(t.f.refs).toHaveLength(1)
  })
})

describe('any price of today', () => {
  const stored = (f: ReturnType<typeof makeFakes>, day: string, time: string, close: bigint) => {
    const startAt = nyInstant(day, time)
    f.bars.rows.push({ startAt, endAt: startAt + 1800, tradeDate: day, session: 'pre', open: close, high: close, low: close, close, volume: 0n, ticker: 'TQQQ', barSize: '30m' })
  }

  test('a price of any minute of today is stored with its source and moment', async () => {
    const f = makeFakes()
    const at = nyInstant('2026-12-08', '10:12')
    const r = await storeReference({ repos: f.repos, fetchPriceOfToday: async () => ({ price: 99_000n, at, session: 'regular' }) }, 'TQQQ', '2026-12-08')
    expect(r).toEqual({ row: { ticker: 'TQQQ', tradeDate: '2026-12-08', price: 99_000n, source: 'regular', pricedAt: at }, storedNow: true })
  })

  test('without a provider price the newest finished candle of today is taken', async () => {
    const f = makeFakes()
    stored(f, '2026-12-08', '04:00', 98_000n)
    stored(f, '2026-12-08', '07:30', 99_500n)
    stored(f, '2026-12-08', '08:00', 99_900n) // still running at 08:03
    const r = await storeReference({ repos: f.repos, fetchPriceOfToday: async () => null, at: nyInstant('2026-12-08', '08:03') }, 'TQQQ', '2026-12-08')
    expect(r!.row).toMatchObject({ price: 99_500n, source: 'premarket', pricedAt: nyInstant('2026-12-08', '08:00') })
  })

  test('yesterday\'s candles and the last close are no price of today', async () => {
    const f = makeFakes()
    stored(f, '2026-12-07', '04:00', 98_000n)
    await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-12-07', close: 100_000n }])
    expect(await storeReference({ repos: f.repos, fetchPriceOfToday: async () => null }, 'TQQQ', '2026-12-08')).toBeNull()
    expect(f.ib.refs).toEqual([])
  })

  test('the stored price is never replaced', async () => {
    const f = makeFakes()
    await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: '2026-12-08', price: 98_000n, source: 'premarket', pricedAt: null })
    const r = await storeReference({ repos: f.repos, fetchPriceOfToday: async () => { throw new Error('not asked') } }, 'TQQQ', '2026-12-08')
    expect(r).toMatchObject({ row: { price: 98_000n }, storedNow: false })
  })
})
