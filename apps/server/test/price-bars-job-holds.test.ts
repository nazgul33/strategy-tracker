import { describe, test, expect, spyOn } from 'bun:test'
import { candle } from './price-bar-fixture'
import { FOUR_33, NINE_03, at, setup } from './price-bars-job-fixture'

const MINUTES = 60 * 1000
const later = (from: Date, minutes: number) => new Date(from.getTime() + minutes * MINUTES)

describe('runPriceBars, a ticker whose 5-day answer cannot be compared with what is stored', () => {
  for (const outcome of ['gap', 'terms-changed'] as const) {
    test(`a 30-minute answer of ${outcome} clears the mark at once, however recent it is; the next run asks 60d, and a 60d that stores marks it again`, async () => {
      const t = await setup({ owner: ['AAA'] })
      await t.seedTicker('AAA', 2, 3) // marked two days ago, newest candle three days old: nothing would unmark it
      t.script.answers.set(t.key('AAA', '30m', '5d'), outcome)

      expect(await t.run()).toMatchObject({ tickers: 1, stored: 0, failed: 0, held: 1, backfilled: 0, outcomes: { AAA: outcome } })
      expect(t.forTicker('AAA')).toEqual(['30m 5d'])
      expect(await t.markOf('AAA')).toBeNull()

      t.clock.now = later(NINE_03, 30)
      t.calls.length = 0
      expect(await t.run()).toMatchObject({ backfilled: 1, stored: 1 })
      expect(t.forTicker('AAA')).toEqual(['30m 60d'])
      expect(await t.markOf('AAA')).toBe(t.clock.now.getTime())

      t.clock.now = later(NINE_03, 60)
      t.calls.length = 0
      await t.run()
      expect(t.forTicker('AAA')).toEqual(['30m 5d'])
    })

    test(`before 08:00 the 5d is asked again and answers ${outcome} again, the mark staying cleared; at 08:00 the 60d is asked`, async () => {
      const t = await setup({ now: FOUR_33, owner: ['AAA'] })
      await t.seedTicker('AAA', 2, 3)
      t.script.answers.set(t.key('AAA', '30m', '5d'), outcome)
      await t.run()
      expect(await t.markOf('AAA')).toBeNull()

      t.clock.now = at('12:33')
      t.calls.length = 0
      expect(await t.run()).toMatchObject({ held: 1, backfilled: 0 })
      expect(t.forTicker('AAA')).toEqual(['30m 5d'])
      expect(await t.markOf('AAA')).toBeNull()

      t.clock.now = at('13:03')
      t.calls.length = 0
      await t.run()
      expect(t.forTicker('AAA')).toEqual(['30m 60d'])
    })

    test(`a 60d that answers ${outcome} too takes no place of the two, keeps the mark cleared and is asked again at the next run`, async () => {
      const t = await setup({ owner: ['AAA', 'BBB', 'CCC', 'DDD'] })
      await t.seedTicker('AAA', 30, 6)
      t.script.answers.set(t.key('AAA', '30m', '60d'), outcome)
      expect(await t.run()).toMatchObject({ backfilled: 2, held: 1 })
      expect(t.forTicker('AAA')).toEqual(['30m 60d'])
      expect(t.forTicker('BBB')).toEqual(['30m 60d', '1h 730d'])
      expect(t.forTicker('CCC')).toEqual(['30m 60d', '1h 730d'])
      expect(t.forTicker('DDD')).toEqual(['30m 5d'])
      expect(await t.markOf('AAA')).toBeNull()

      t.clock.now = later(NINE_03, 30)
      t.calls.length = 0
      await t.run()
      expect(t.forTicker('AAA')).toEqual(['30m 60d'])
    })
  }

  test('a failed answer does not clear a recent mark: only a gap or a held-terms answer does', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seedTicker('AAA', 2, 3)
    const seeded = await t.markOf('AAA')
    t.script.answers.set('AAA', 'failed')
    await t.run()
    expect(await t.markOf('AAA')).toBe(seeded)
  })

  test('a mark that cannot be cleared is logged and the outcome stands', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seedTicker('AAA', 2, 3)
    t.script.answers.set('AAA', 'gap')
    t.bars.priceBarRepo.tickers.unmark = async () => { throw new Error('connection lost') }
    const spy = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await t.run()).toMatchObject({ failed: 0, held: 1, outcomes: { AAA: 'gap' } })
      expect(spy.mock.calls.map((c) => c.join(' ')).filter((l) => l.includes('unmarking failed'))).toHaveLength(1)
    } finally { spy.mockRestore() }
  })
})

describe('runPriceBars, a ticker that is held gets no 1-hour request', () => {
  test('its 30-minute answer is stored (the hold ends in the collector), but a ticker that was held when the run began waits for the next run for its 1-hour backfill', async () => {
    const t = await setup({ owner: ['AAA', 'BBB'] })
    for (const tk of ['AAA', 'BBB']) {
      await t.bars.priceBarRepo.tickers.ensure(tk, 'owner')
      await t.bars.priceBarRepo.tickers.markBackfilled(tk, '30m')
      t.bars.rows.push({ ...candle('2026-12-16', 0), ticker: tk, barSize: '30m' })
    }
    await t.bars.priceBarRepo.tickers.hold('AAA')
    expect(await t.run()).toMatchObject({ tickers: 2, stored: 2 })
    expect(t.forTicker('AAA')).toEqual(['30m 5d'])
    expect(t.forTicker('BBB')).toEqual(['30m 5d', '1h 730d'])
  })
})
