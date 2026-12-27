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

})

describe('collectBars, a run that goes wrong', () => {
  test('a fetch that throws answers failed, stores nothing and logs one line naming the ticker, the size and the range', async () => {
    const t = setup()
    t.seed([at('2026-12-15', 0)])
    t.intraday.fail = new MarketDataError('http', 'HTTP 429')
    const spy = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await t.collect('1h', '730d')).toBe('failed')
      expect(spy.mock.calls).toHaveLength(1)
      expect(spy.mock.calls[0].join(' ')).toContain(`${TICKER} 1h 730d`)
    } finally { spy.mockRestore() }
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

  test('anything else that throws answers failed too, not a rejection, and stores nothing', async () => {
    const boom = async () => { throw new Error('connection lost') }
    const breaks: [string, (t: ReturnType<typeof setup>) => void][] = [
      ['the store', (t) => { t.f.priceBarRepo.store = boom }],
      ['a fetch throwing what is not an Error', (t) => { t.deps.fetchIntraday = async () => { throw 'boom' } }],
      ['the split recorder', (t) => { t.deps.recordSplits = boom }],
      ['the split calendar', (t) => { t.deps.calendarFactors = boom }],
      ['providerSplitsKey', (t) => { t.f.priceBarRepo.providerSplitsKey = boom }],
      ['newestStart', (t) => { t.f.priceBarRepo.newestStart = boom }],
      // closesOn is read only when a past candle comes back, so the answer holds one
      ['closesOn', (t) => { t.f.priceBarRepo.closesOn = boom }],
    ]
    for (const [what, apply] of breaks) {
      const t = setup()
      t.seed([at('2026-12-15', 0)])
      t.intraday.bars = [at('2026-12-15', 0), at('2026-12-15', 1), at(TODAY, 0)]
      apply(t)
      expect([what, (await quietly(() => t.collect())).out]).toEqual([what, 'failed'])
      expect([what, t.stored().map((r) => r.startAt)]).toEqual([what, [startOf('2026-12-15', 0)]])
      expect([what, t.events.includes('store')]).toEqual([what, false])
    }
  })
})

describe('collectBars, a half day', () => {
  // TQQQ's answer of 2026-12-01: 2026-11-27 closed at 13:00, so its last regular candle is 12:30 to 13:00 and the after-market starts at 13:00
  const answer = parseIntradayBars(JSON.parse(readFileSync(new URL('../../../packages/market-data/test/fixtures/intraday-30m-5d.json', import.meta.url), 'utf8')), '30m')
  const last = answer.find((b) => b.tradeDate === '2026-11-27' && b.session === 'regular' && b.startAt === 1795800600)!

  test('the 12:30 candle is stored at 13:00 and not before; the after-market of the half day once it is over', async () => {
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

    t.clock.now = new Date('2026-11-27T22:00:00Z')
    await t.collect()
    const day = t.stored().filter((r) => r.tradeDate === '2026-11-27')
    expect(day.filter((r) => r.session === 'regular')).toHaveLength(7)
    expect(day.filter((r) => r.session === 'post').length).toBeGreaterThan(0)
  })
})
