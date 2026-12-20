import { describe, test, expect, spyOn } from 'bun:test'
import { nextTradingDay, type ISODate } from '@st/calendar'
import type { CalendarFactor } from '../src/market/price-bar-terms'
import { rangeStart } from '../src/market/price-bars'
import { listedLate } from '../src/pipeline/price-bars-late'
import { DAY, FOUR_33, NINE_03, at, setup } from './price-bars-job-fixture'

const SEEN = at('15:00').getTime() // 2026-12-16 10:00 New York
const entry = (effectiveOn: string, firstSeenAtMs?: number): CalendarFactor => ({ effectiveOn: effectiveOn as ISODate, numerator: 5, denominator: 4, firstSeenAtMs })

describe('listedLate', () => {
  test('an entry dated 2026-12-01 first seen 2026-12-16 after the mark is late; first seen at exactly the mark is not', () => {
    expect(listedLate(entry('2026-12-01', SEEN), SEEN - 1)).toBe(true)
    expect(listedLate(entry('2026-12-01', SEEN), SEEN)).toBe(false)
  })

  test('an entry first seen 2026-11-30, its day still ahead of the window, is not late', () => {
    expect(listedLate(entry('2026-12-01', at('15:00', '2026-11-30').getTime()), 0)).toBe(false)
  })

  test('dated on the trading day after rangeStart of the day first seen it is late, two trading days after it is not', () => {
    const after = nextTradingDay(rangeStart('5d', '2026-12-16'))
    expect(listedLate(entry(after, SEEN), 0)).toBe(true)
    expect(listedLate(entry(nextTradingDay(after), SEEN), 0)).toBe(false)
  })

  test('an entry with no first sight is not late', () => {
    expect(listedLate(entry('2026-12-01'), 0)).toBe(false)
  })
})

describe('runPriceBars, a split the calendar listed late', () => {
  const LATE = entry('2026-12-01', NINE_03.getTime() - 3600 * 1000)
  async function marked(factors: CalendarFactor[] | undefined, o: { now?: Date; candles?: boolean } = {}) {
    const t = await setup({ now: o.now ?? NINE_03, owner: ['AAA'] })
    await t.seedTicker('AAA', 1, o.candles === false ? null : 0)
    if (factors) t.priceBars.calendarFactors = async () => factors
    return t
  }
  const lines = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('listed late'))

  test('it unmarks before the fetch: 60d once with one log line, then 5d again because the new mark is later than the first sight', async () => {
    const t = await marked([LATE])
    const spy = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await t.run()
      expect(t.forTicker('AAA')).toEqual(['30m 60d'])
      expect(lines(spy)).toEqual(['[price-bars] a split the calendar listed late asks for 60d: AAA 2026-12-01 5-for-4'])
      expect(await t.markOf('AAA')).toBe(NINE_03.getTime())

      t.clock.now = new Date(NINE_03.getTime() + 30 * 60 * 1000)
      t.calls.length = 0
      await t.run()
      expect(t.forTicker('AAA')).toEqual(['30m 5d'])
      expect(lines(spy)).toHaveLength(1)
    } finally {
      spy.mockRestore()
    }
  })

  test('two late entries on one ticker: one unmark, one line, one 60d', async () => {
    const t = await marked([LATE, entry('2026-12-02', NINE_03.getTime() - 1800 * 1000)])
    const spy = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await t.run()
      expect(t.forTicker('AAA')).toEqual(['30m 60d'])
      expect(lines(spy)).toHaveLength(1)
    } finally {
      spy.mockRestore()
    }
  })

  test('a ticker with no stored 30-minute candle is not unmarked', async () => {
    const t = await marked([LATE], { candles: false })
    const mark = await t.markOf('AAA')
    await t.run()
    expect(t.forTicker('AAA')).toEqual(['30m 5d'])
    expect(await t.markOf('AAA')).toBe(mark)
  })

  test('a stale mark with a fresh candle and the late-entry step read the newest 30-minute candle once', async () => {
    const t = await marked([])
    t.bars.tickerRows.get('AAA')!.backfilled30mAt = NINE_03.getTime() - 6 * DAY
    const newest = t.bars.priceBarRepo.newestStart
    const reads: string[] = []
    t.bars.priceBarRepo.newestStart = async (ticker, size) => { reads.push(`${ticker} ${size}`); return newest(ticker, size) }
    await t.run()
    expect(reads).toEqual(['AAA 30m'])
    expect(t.forTicker('AAA')).toEqual(['30m 5d'])
    expect(await t.markOf('AAA')).toBe(NINE_03.getTime() - 6 * DAY)
  })

  test('before 08:00 the mark is cleared and the fetch is 5d', async () => {
    const t = await marked([LATE], { now: FOUR_33 })
    const spy = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await t.run()
    } finally {
      spy.mockRestore()
    }
    expect(t.forTicker('AAA')).toEqual(['30m 5d'])
    expect(await t.markOf('AAA')).toBeNull()
  })

  test('a calendar that throws is logged and the step skipped', async () => {
    const t = await marked(undefined)
    t.priceBars.calendarFactors = async () => { throw new Error('calendar down') }
    const spy = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await t.run()
      expect(spy.mock.calls.some((c) => String(c[0]).includes('late calendar entries not read'))).toBe(true)
    } finally {
      spy.mockRestore()
    }
    expect(t.forTicker('AAA')).toEqual(['30m 5d'])
  })

  test('without calendarFactors nothing changes', async () => {
    const t = await marked(undefined)
    await t.run()
    expect(t.forTicker('AAA')).toEqual(['30m 5d'])
    expect(await t.markOf('AAA')).not.toBeNull()
  })
})
