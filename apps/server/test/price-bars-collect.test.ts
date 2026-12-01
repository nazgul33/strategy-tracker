import { describe, expect, spyOn, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseIntradayBars, type IntradayBar } from '@st/market-data/intraday'
import { MarketDataError } from '@st/market-data'
import { candle, startOf } from './price-bar-fixture'
import { TICKER, TODAY, setup } from './price-bars-collect-fixture'
import { quietly } from './split-recorder-fixture'

const CLOSE = 200_000n
const at = (date: string, i: number, close: bigint = CLOSE): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })
const second = (s: number) => new Date(s * 1000)

describe('collectBars, which candles are stored', () => {
  test('a forming candle is not stored, and a later call with a later clock stores it', async () => {
    // candle 0 of the day is 09:30 to 10:00 New York (14:30 to 15:00 UTC), candle 1 is 10:00 to 10:30
    const t = setup({ now: new Date('2026-12-16T15:10:00Z') })
    t.intraday.bars = [at(TODAY, 0), at(TODAY, 1)]
    expect(await t.collect()).toBe('stored')
    expect(t.stored().map((r) => r.startAt)).toEqual([startOf(TODAY, 0)])
    t.clock.now = new Date('2026-12-16T15:40:00Z')
    expect(await t.collect()).toBe('stored')
    expect(t.stored().map((r) => r.startAt)).toEqual([startOf(TODAY, 0), startOf(TODAY, 1)])
  })

  test('a candle is stored at the second it ends and not one second before', async () => {
    const t = setup({ now: second(startOf(TODAY, 1) - 1) })
    t.intraday.bars = [at(TODAY, 0)]
    await t.collect()
    expect(t.stored()).toHaveLength(0)
    t.clock.now = second(startOf(TODAY, 1))
    await t.collect()
    expect(t.stored()).toHaveLength(1)
  })

  test("today's candle is written again by a second call, yesterday's is not", async () => {
    const t = setup()
    t.intraday.bars = [at('2026-12-15', 0, 100_000n), at(TODAY, 0, 100_000n)]
    expect(await t.collect()).toBe('stored')
    // a late print moves today's candle; yesterday's answer differs by 2% (a late correction the app does not take)
    t.intraday.bars = [at('2026-12-15', 0, 102_000n), at(TODAY, 0, 103_000n)]
    expect(await t.collect()).toBe('stored')
    expect(t.stored().map((r) => [r.tradeDate, r.close])).toEqual([['2026-12-15', 100_000n], [TODAY, 103_000n]])
  })

  test('a day with a hole in it is filled by a later call, the other candles of the day staying as they are', async () => {
    const t = setup()
    t.intraday.bars = [at('2026-12-15', 0, 100_000n), at(TODAY, 0)]
    await t.collect()
    t.intraday.bars = [at('2026-12-15', 0, 101_000n), at('2026-12-15', 1, 101_000n), at(TODAY, 0)]
    await t.collect()
    expect(t.stored().map((r) => [r.tradeDate, r.startAt, r.close])).toEqual([
      ['2026-12-15', startOf('2026-12-15', 0), 100_000n], ['2026-12-15', startOf('2026-12-15', 1), 101_000n], [TODAY, startOf(TODAY, 0), CLOSE],
    ])
  })

  test('the clock is read before the request: a candle that ends while the request is out is not stored', async () => {
    const t = setup({ now: new Date('2026-12-16T14:50:00Z') })
    t.intraday.bars = [at(TODAY, 0)]
    // candle 0 ends at 15:00; the fetch answers at 15:05, and the answer still holds the candle as it was forming
    t.intraday.meanwhile = async () => { t.clock.now = new Date('2026-12-16T15:05:00Z') }
    expect(await t.collect()).toBe('stored')
    expect(t.stored()).toHaveLength(0)
    expect(await t.collect()).toBe('stored')
    expect(t.stored()).toHaveLength(1)
  })

  test('the clock is the injected one: every candle of a past answer is over for a later now', async () => {
    const t = setup({ today: '2026-12-17', now: new Date('2026-12-17T01:00:00Z') })
    t.intraday.bars = [at(TODAY, 0), at(TODAY, 12)]
    await t.collect()
    expect(t.stored()).toHaveLength(2)
  })
})

describe('collectBars, a run that goes wrong', () => {
  test('a fetch that throws answers failed, stores nothing and logs the ticker once', async () => {
    const t = setup()
    t.seed([at('2026-12-15', 0)])
    t.intraday.fail = new MarketDataError('http', 'HTTP 429')
    const { out, logged } = await quietly(() => t.collect())
    expect(out).toBe('failed')
    expect(logged).toBe(1)
    expect(t.closes()).toEqual([CLOSE])
    expect(t.events).toEqual(['fetch'])
  })

  test('an intraday request the provider answers with no data for the symbol is no-data, logged once; the stored candles and a hold are left as they are', async () => {
    const t = setup()
    t.seed([at('2026-12-15', 0)])
    await t.f.priceBarRepo.tickers.hold(TICKER)
    t.intraday.fail = new MarketDataError('no-data')
    const { out, logged } = await quietly(() => t.collect())
    expect(out).toBe('no-data')
    expect(logged).toBe(1)
    expect(t.closes()).toEqual([CLOSE])
    expect((await t.f.priceBarRepo.tickers.get(TICKER))?.held).toBe(true)
  })

  test('the log line names the ticker, the size and the range', async () => {
    const t = setup()
    t.intraday.fail = new MarketDataError('http', 'HTTP 429')
    const spy = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await t.collect('1h', '730d')
      expect(spy.mock.calls[0].join(' ')).toContain(`${TICKER} 1h 730d`)
    } finally { spy.mockRestore() }
  })

  test('a repository that throws answers failed too, and a throw that is not an Error as well', async () => {
    const t = setup()
    t.intraday.bars = [at(TODAY, 0)]
    t.f.priceBarRepo.store = async () => { throw new Error('connection lost') }
    expect((await quietly(() => t.collect())).out).toBe('failed')
    const u = setup()
    u.deps.fetchIntraday = async () => { throw 'boom' }
    expect((await quietly(() => u.collect())).out).toBe('failed')
  })

  test('a split recorder that throws answers failed, not a rejection', async () => {
    const t = setup()
    t.intraday.bars = [at(TODAY, 0)]
    t.intraday.splits = [{ date: TODAY, numerator: 2, denominator: 1 }]
    t.deps.recordSplits = async () => { throw new Error('recorder broke') }
    expect((await quietly(() => t.collect())).out).toBe('failed')
    expect(t.stored()).toEqual([])
  })

  test('a daily splits request that throws answers failed before the intraday request', async () => {
    const t = setup()
    t.seed([at('2026-09-17', 0)])
    t.daily.fail = new MarketDataError('http', 'HTTP 500')
    expect((await quietly(() => t.collect())).out).toBe('failed')
    expect(t.intraday.calls).toEqual([])
    expect(t.stored().map((r) => [r.tradeDate, r.close])).toEqual([['2026-09-17', CLOSE]])
  })

  test('a repository read that throws answers failed and stores nothing: providerSplitsKey, newestStart and closesOn', async () => {
    for (const method of ['providerSplitsKey', 'newestStart', 'closesOn'] as const) {
      const t = setup()
      t.seed([at('2026-12-15', 0)])
      // closesOn is read only when a past candle comes back, so the answer holds one
      t.intraday.bars = [at('2026-12-15', 0), at('2026-12-15', 1), at(TODAY, 0)]
      t.f.priceBarRepo[method] = async () => { throw new Error(`${method} broke`) }
      expect((await quietly(() => t.collect())).out).toBe('failed')
      expect(t.stored().map((r) => r.startAt)).toEqual([startOf('2026-12-15', 0)])
      expect(t.events).not.toContain('store')
    }
  })
})

describe('collectBars, a half day', () => {
  // TQQQ's answer of 2026-12-01: 2026-11-27 closed at 13:00, so its last regular candle is 12:30 to 13:00 and the after-market starts at 13:00
  const answer = parseIntradayBars(JSON.parse(readFileSync(new URL('../../../packages/market-data/test/fixtures/intraday-30m-5d.json', import.meta.url), 'utf8')), '30m')
  const last = answer.find((b) => b.tradeDate === '2026-11-27' && b.session === 'regular' && b.startAt === 1795800600)!

  test('the 12:30 candle is stored at 13:00 and not before', async () => {
    expect(last.endAt).toBe(1795802400)
    const t = setup({ today: '2026-11-27', now: second(last.endAt - 1) })
    t.intraday.bars = answer
    expect(await t.collect()).toBe('stored')
    expect(t.stored().some((r) => r.startAt === last.startAt)).toBe(false)
    expect(t.stored().filter((r) => r.tradeDate === '2026-11-27').every((r) => r.endAt <= last.endAt - 1)).toBe(true)
    t.clock.now = second(last.endAt)
    expect(await t.collect()).toBe('stored')
    expect(t.stored().some((r) => r.startAt === last.startAt)).toBe(true)
    // the after-market candle that starts at 13:00 is not over yet
    expect(t.stored().some((r) => r.startAt === last.endAt)).toBe(false)
  })

  test('the after-market of the half day is stored once it is over', async () => {
    const t = setup({ today: '2026-11-27', now: new Date('2026-11-27T22:00:00Z') })
    t.intraday.bars = answer
    await t.collect()
    const day = t.stored().filter((r) => r.tradeDate === '2026-11-27')
    expect(day.filter((r) => r.session === 'regular')).toHaveLength(7)
    expect(day.filter((r) => r.session === 'post').length).toBeGreaterThan(0)
  })
})
