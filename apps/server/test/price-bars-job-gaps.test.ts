import { describe, test, expect, spyOn } from 'bun:test'
import { FOUR_33, NINE_03, DAY, names, setup } from './price-bars-job-fixture'
import { quietly } from './split-recorder-fixture'

const MINUTES = 60 * 1000

describe('runPriceBars, a ticker that fell behind keeps waiting for its backfill', () => {
  test('a backfilled ticker with a 6-day gap: 5d at 04:33 clears its mark, and the 60d comes at 09:03 although the 5d has made it current', async () => {
    const t = await setup({ now: FOUR_33, owner: ['AAA'] })
    await t.seedTicker('AAA', 30, 6)
    const seeded = await t.markOf('AAA')
    expect(seeded).not.toBeNull()

    await t.run()
    expect(t.forTicker('AAA')).toEqual(['30m 5d'])
    expect(await t.markOf('AAA')).toBeNull()
    expect((await t.bars.priceBarRepo.tickers.get('AAA'))?.backfilled1h).toBe(true)
    // the 5d fetch left a fresh candle: the newest candle no longer says the ticker is behind
    expect(await t.bars.priceBarRepo.newestStart('AAA', '30m')).toBeGreaterThan(FOUR_33.getTime() / 1000 - 3600)

    t.clock.now = NINE_03
    t.calls.length = 0
    expect(await t.run()).toMatchObject({ backfilled: 1 })
    expect(t.forTicker('AAA')).toEqual(['30m 60d'])
    expect(await t.markOf('AAA')).toBe(NINE_03.getTime())

    t.clock.now = new Date(NINE_03.getTime() + 30 * MINUTES)
    t.calls.length = 0
    await t.run()
    expect(t.forTicker('AAA')).toEqual(['30m 5d'])
  })

  test('ten such tickers after an outage: two are healed by each run from 09:03, the others get 5d and wait, and none is forgotten', async () => {
    const tickers = names(10)
    const t = await setup({ owner: tickers })
    for (const tk of tickers) await t.seedTicker(tk, 30, 6)

    const healed: string[][] = []
    for (let run = 0; run < 6; run++) {
      t.calls.length = 0
      await t.run()
      healed.push(tickers.filter((tk) => t.forTicker(tk).includes('30m 60d')))
      for (const tk of tickers) {
        if (!t.forTicker(tk).includes('30m 60d')) expect(t.forTicker(tk)).toEqual(['30m 5d'])
      }
      t.clock.now = new Date(t.clock.now.getTime() + 30 * MINUTES)
    }
    expect(healed).toEqual([['T01', 'T02'], ['T03', 'T04'], ['T05', 'T06'], ['T07', 'T08'], ['T09', 'T10'], []])
    for (const tk of tickers) expect(await t.markOf(tk)).not.toBeNull()
  })

  test('the first run of the outage leaves the eight that did not get 60d unmarked, and the two that did marked again', async () => {
    const tickers = names(10)
    const t = await setup({ owner: tickers })
    for (const tk of tickers) await t.seedTicker(tk, 30, 6)
    await t.run()
    expect(await t.markOf('T01')).toBe(NINE_03.getTime())
    expect(await t.markOf('T02')).toBe(NINE_03.getTime())
    for (const tk of tickers.slice(2)) expect(await t.markOf(tk)).toBeNull()
  })

  test('a ticker marked 2 days ago whose newest candle is old is left alone: 5d, the mark untouched', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seedTicker('AAA', 2, 20)
    const seeded = await t.markOf('AAA')
    await t.run()
    expect(t.forTicker('AAA')).toEqual(['30m 5d'])
    expect(await t.markOf('AAA')).toBe(seeded)
  })

  test('a mark of exactly 5 days is not older than 5 days', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seedTicker('AAA', 5, 20)
    await t.run()
    expect(t.forTicker('AAA')).toEqual(['30m 5d'])
  })
})

describe('runPriceBars, a suspended ticker', () => {
  test('its 60d stores nothing new: it is retried once in 5 days, takes a place only then, and holds off no other ticker', async () => {
    const t = await setup({ owner: ['SUS', 'AAA', 'BBB', 'CCC'] })
    await t.seedTicker('SUS', 30, 20)
    t.script.silent.add('SUS')

    expect(await t.run()).toMatchObject({ backfilled: 2 })
    expect(t.forTicker('SUS')).toEqual(['30m 60d'])
    expect(t.forTicker('AAA')).toEqual(['30m 60d', '1h 730d'])
    expect(t.forTicker('BBB')).toEqual(['30m 5d'])
    expect(await t.markOf('SUS')).toBe(NINE_03.getTime())

    // the next run: SUS is stale but marked a moment ago, so it gets 5d and takes no place; BBB and CCC are backfilled
    t.clock.now = new Date(NINE_03.getTime() + 30 * MINUTES)
    t.calls.length = 0
    expect(await t.run()).toMatchObject({ backfilled: 2 })
    expect(t.forTicker('SUS')).toEqual(['30m 5d'])
    expect(t.forTicker('BBB')).toEqual(['30m 60d', '1h 730d'])
    expect(t.forTicker('CCC')).toEqual(['30m 60d', '1h 730d'])
    expect(await t.markOf('SUS')).toBe(NINE_03.getTime())
  })

  test('6 days on its mark is old: it is unmarked and gets its 60d once more, then waits again', async () => {
    const t = await setup({ owner: ['SUS'] })
    await t.seedTicker('SUS', 30, 20)
    t.script.silent.add('SUS')
    await t.run()
    const later = new Date(NINE_03.getTime() + 6 * DAY)
    t.clock.now = later
    t.calls.length = 0
    await t.run()
    expect(t.forTicker('SUS')).toEqual(['30m 60d'])
    expect(await t.markOf('SUS')).toBe(later.getTime())
    t.clock.now = new Date(later.getTime() + 30 * MINUTES)
    t.calls.length = 0
    await t.run()
    expect(t.forTicker('SUS')).toEqual(['30m 5d'])
  })
})

describe('runPriceBars, a mark that cannot be written', () => {
  test('a throw from markBackfilled after a stored backfill is logged on its own: the ticker stays stored and counted, unmarked', async () => {
    const t = await setup({ owner: ['AAA', 'BBB'] })
    const mark = t.bars.priceBarRepo.tickers.markBackfilled
    t.bars.priceBarRepo.tickers.markBackfilled = async (ticker, size) => {
      if ((ticker === 'AAA' && size === '30m') || (ticker === 'BBB' && size === '1h')) throw new Error('connection lost')
      return mark(ticker, size)
    }
    const { out, logged } = await quietly(() => t.run())
    expect(out).toEqual({ tickers: 2, stored: 2, failed: 0, held: 0, backfilled: 2, outcomes: { AAA: 'stored', BBB: 'stored' } })
    expect(logged).toBe(2)
    expect(t.forTicker('AAA')).toEqual(['30m 60d', '1h 730d'])
    expect(await t.marks()).toEqual({ AAA: [false, true], BBB: [true, false] })
  })

  test('a false answer from markBackfilled (the ticker\'s row is gone) is logged in one line', async () => {
    const t = await setup({ owner: ['AAA'] })
    t.bars.priceBarRepo.tickers.markBackfilled = async () => false
    const spy = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await t.run()).toMatchObject({ tickers: 1, stored: 1, failed: 0, backfilled: 1 })
      expect(spy.mock.calls.map((c) => c.join(' ')).filter((l) => l.includes('AAA'))).toHaveLength(2)
      expect(spy.mock.calls[0].join(' ')).toContain('AAA 30m')
    } finally { spy.mockRestore() }
  })
})
