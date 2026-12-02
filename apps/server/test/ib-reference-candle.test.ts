import { describe, expect, test } from 'bun:test'
import { candleReferenceOpen, referencePrice } from '../src/domain/ib/reference-price'
import type { DayBar } from '../src/domain/repo-types'
import { makeIbFakes } from './ib-fakes'

const DAY = '2027-01-15' // winter: New York is UTC-5, so 04:00 is 09:00 UTC
const at = (iso: string) => Date.parse(iso) / 1000
const pre = (startAt: number, close: bigint, tradeDate = DAY): DayBar => ({ startAt, tradeDate, session: 'pre', high: close, close })

function setup(bars: DayBar[]) {
  const asked: [string, string[]][] = []
  const f = makeIbFakes({ priceBarRepo: { async barsOn(ticker, days) { asked.push([ticker, [...days]]); return bars } } })
  const deps = (fetched?: bigint | null | 'throw') => ({
    repos: f.repos,
    ...(fetched === undefined ? {} : { fetchPreMarketPrice: async () => { if (fetched === 'throw') throw new Error('down'); return fetched } }),
  })
  return { f, asked, deps }
}
const CANDLE = pre(at(`${DAY}T09:00:00Z`), 510_800n)

describe('referencePrice: the stored 04:00 candle between the request and the last close', () => {
  test('(a) a request price and a candle: the request wins and the candles are not asked', async () => {
    const t = setup([CANDLE])
    const row = await referencePrice(t.deps(511_000n), 'TQQQ', DAY, 500_000n)
    expect(row).toEqual({ ticker: 'TQQQ', tradeDate: DAY, price: 511_000n, source: 'premarket' })
    expect(t.asked).toEqual([])
  })

  test('(b) no request price and a candle: the candle\'s close is stored as premarket, whatever the last close', async () => {
    for (const fetched of [null, 'throw', 0n, undefined] as const) {
      const t = setup([CANDLE])
      const row = await referencePrice(t.deps(fetched), 'TQQQ', DAY, 500_000n)
      expect(row).toEqual({ ticker: 'TQQQ', tradeDate: DAY, price: 510_800n, source: 'premarket' })
      expect(t.f.refs).toEqual([row])
      expect(t.asked).toEqual([['TQQQ', [DAY]]])
    }
  })

  test('(c) only a pre-market candle that starts at 04:30: the last close', async () => {
    const t = setup([pre(at(`${DAY}T09:30:00Z`), 510_800n), { ...pre(at(`${DAY}T09:00:00Z`), 510_800n), session: 'regular' }])
    expect(await referencePrice(t.deps(null), 'TQQQ', DAY, 500_000n)).toEqual({ ticker: 'TQQQ', tradeDate: DAY, price: 500_000n, source: 'last-close' })
  })

  test('(d) a candle whose close is 0 is skipped', async () => {
    const t = setup([pre(at(`${DAY}T09:00:00Z`), 0n)])
    expect(await referencePrice(t.deps(null), 'TQQQ', DAY, 500_000n)).toMatchObject({ price: 500_000n, source: 'last-close' })
  })

  test('(e) a stored last-close row stands: nothing is written, nothing is asked', async () => {
    const t = setup([CANDLE])
    await t.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: DAY, price: 500_000n, source: 'last-close' })
    expect(await referencePrice(t.deps(511_000n), 'TQQQ', DAY, 400_000n)).toEqual({ ticker: 'TQQQ', tradeDate: DAY, price: 500_000n, source: 'last-close' })
    expect(t.f.refs).toHaveLength(1)
    expect(t.asked).toEqual([])
  })

  test('(f) no last close, no request price and no candle: null and nothing stored', async () => {
    const t = setup([])
    expect(await referencePrice(t.deps(null), 'TQQQ', DAY, null)).toBeNull()
    expect(t.f.refs).toEqual([])
  })

  test('with no last close the candle still answers', async () => {
    const t = setup([CANDLE])
    expect(await referencePrice(t.deps(null), 'TQQQ', DAY, null)).toMatchObject({ price: 510_800n, source: 'premarket' })
  })

  test('repositories with no candles are as before', async () => {
    const f = makeIbFakes()
    const row = await referencePrice({ repos: { ibRefPriceRepo: f.repos.ibRefPriceRepo } }, 'TQQQ', DAY, 500_000n)
    expect(row).toMatchObject({ price: 500_000n, source: 'last-close' })
  })

  test('(g) the 04:00 instant of a winter day is 09:00 UTC and of a summer day 08:00 UTC', async () => {
    const winter = setup([pre(at('2027-01-15T08:00:00Z'), 1n), pre(at('2027-01-15T09:00:00Z'), 510_800n)])
    expect(await referencePrice(winter.deps(null), 'TQQQ', '2027-01-15', 500_000n)).toMatchObject({ price: 510_800n })
    const summerDay = '2027-07-15'
    const summer = setup([pre(at(`${summerDay}T09:00:00Z`), 1n, summerDay), pre(at(`${summerDay}T08:00:00Z`), 520_000n, summerDay)])
    expect(await referencePrice(summer.deps(null), 'TQQQ', summerDay, 500_000n)).toMatchObject({ price: 520_000n })
    const wrong = setup([pre(at(`${summerDay}T09:00:00Z`), 1n, summerDay)])
    expect(await referencePrice(wrong.deps(null), 'TQQQ', summerDay, 500_000n)).toMatchObject({ source: 'last-close' })
  })
})

describe('candleReferenceOpen', () => {
  test('(h) false at 07:29:59 New York, true at 07:30:00, winter and summer', () => {
    expect(candleReferenceOpen(new Date('2027-01-15T12:29:59Z'))).toBe(false)
    expect(candleReferenceOpen(new Date('2027-01-15T12:30:00Z'))).toBe(true)
    expect(candleReferenceOpen(new Date('2027-07-15T11:29:59Z'))).toBe(false)
    expect(candleReferenceOpen(new Date('2027-07-15T11:30:00Z'))).toBe(true)
  })
})
