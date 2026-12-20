import { describe, test, expect } from 'bun:test'
import { emptyState } from '@st/core'
import { candle } from './price-bar-fixture'
import { lastPriceBarsResult, priceBarsRunning } from '../src/pipeline/price-bars'
import { FOUR_33, NINE_03, at, names, setup } from './price-bars-job-fixture'
import { quietly } from './split-recorder-fixture'
import { deferred } from './deferred'

describe('runPriceBars, when it runs', () => {
  test('without the dependency it answers off and does nothing', async () => {
    const t = await setup({ owner: ['AAA'] })
    t.deps.priceBars = undefined
    expect(await t.run()).toBe('off')
    expect(t.calls).toEqual([])
  })

  test('a day the market is closed answers closed and fetches nothing, not even to list a ticker', async () => {
    const t = await setup({ now: at('15:03', '2026-12-25'), owner: ['AAA'], mr: 'TSLA' })
    expect(await t.run()).toBe('closed')
    expect(t.calls).toEqual([])
    expect(await t.bars.priceBarRepo.status()).toEqual([])
    expect(priceBarsRunning()).toBe(false)
  })

  test('a weekend day is closed too', async () => {
    const t = await setup({ now: at('15:03', '2026-12-19'), owner: ['AAA'] })
    expect(await t.run()).toBe('closed')
  })

  test('a call while a run is awaiting a fetch answers busy at once, and the flag is cleared when the run ends', async () => {
    const t = await setup({ owner: ['AAA'] })
    const { promise: gate, release } = deferred()
    t.script.gate = gate
    const first = t.run()
    await Promise.resolve()
    expect(priceBarsRunning()).toBe(true)
    expect(await t.run()).toBe('busy')
    release()
    expect(typeof (await first)).toBe('object')
    expect(priceBarsRunning()).toBe(false)
    expect(typeof (await t.run())).toBe('object')
    expect(t.calls.filter((c) => c[1] === '30m')).toHaveLength(2)
  })

  test('a throw inside the run does not reject, and the flag is cleared', async () => {
    const t = await setup({ owner: ['AAA'] })
    t.deps.now = () => { throw new Error('clock broke') }
    const { out } = await quietly(() => t.run())
    expect(typeof out).toBe('object')
    expect(priceBarsRunning()).toBe(false)
    t.deps.now = () => NINE_03
    expect(typeof (await t.run())).toBe('object')
  })
})

describe('runPriceBars, the tickers', () => {
  test('the live tickers come first, then the owner\'s, upper-cased and without duplicates, each with its source', async () => {
    const t = await setup({ mr: 'TSLA', vr: 'TQQQ', owner: ['tqqq', 'NVDA', 'tsla', ' nvda ', ''] })
    const res = await t.run()
    expect(t.calls.filter((c) => c[1] === '30m').map((c) => c[0])).toEqual(['TSLA', 'TQQQ', 'NVDA'])
    expect(typeof res === 'object' && res.tickers).toBe(3)
    expect((await t.bars.priceBarRepo.status()).map((r) => [r.ticker, r.source])).toEqual([['NVDA', 'owner'], ['TQQQ', 'run'], ['TSLA', 'run']])
  })

  test('a ticker that was only owner-listed and then gets a run takes the source run', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.run()
    expect((await t.bars.priceBarRepo.status()).map((r) => r.source)).toEqual(['owner'])
    t.priceBars.ownerTickers = async () => ['AAA']
    await t.f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAA', name: 'a', poolCents: 1, costPpm: 0, initialRunState: emptyState(10) })
    await t.run()
    expect((await t.bars.priceBarRepo.status()).map((r) => r.source)).toEqual(['run'])
  })

  test('an owner list that cannot be read is logged and counts as empty; the live tickers are served', async () => {
    const t = await setup({ mr: 'TSLA', owner: ['AAA'] })
    t.owner.fail = true
    const { out, logged } = await quietly(() => t.run())
    expect(logged).toBe(1)
    expect(typeof out === 'object' && out.tickers).toBe(1)
    expect(t.calls.map((c) => c[0])).toEqual(['TSLA', 'TSLA'])
  })

  test('a run list that throws is handled by liveTickers: the owner tickers are still served', async () => {
    const t = await setup({ mr: 'TSLA', owner: ['AAA'] })
    t.f.repos.runRepo.list = async () => { throw new Error('db down') }
    const { out } = await quietly(() => t.run())
    expect(typeof out === 'object' && out.tickers).toBe(1)
    expect(t.calls.map((c) => c[0])).toContain('AAA')
  })
})

describe('runPriceBars, a ticker that goes wrong', () => {
  test('a failed answer, a collector that throws and a repository that throws do not stop the next ticker', async () => {
    const t = await setup({ owner: ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'] })
    t.script.answers.set('AAA', 'failed')
    t.script.throws.add('BBB')
    const ensure = t.bars.priceBarRepo.tickers.ensure
    t.bars.priceBarRepo.tickers.ensure = async (ticker, source) => {
      if (ticker === 'CCC') throw new Error('connection lost')
      return ensure(ticker, source)
    }
    t.script.answers.set('EEE', 'terms-changed')
    const { out } = await quietly(() => t.run())
    expect(out).toEqual({ tickers: 5, stored: 1, failed: 3, held: 1, backfilled: 1, outcomes: { AAA: 'failed', BBB: 'failed', CCC: 'failed', DDD: 'stored', EEE: 'terms-changed' } })
    expect(t.calls.filter((c) => c[1] === '30m').map((c) => c[0])).toEqual(['AAA', 'BBB', 'DDD', 'EEE'])
  })

  test('split-pending, splits-changed and terms-changed are held, and a ticker that is held does not count as stored', async () => {
    const t = await setup({ owner: ['AAA', 'BBB', 'CCC'] })
    t.script.answers.set('AAA', 'split-pending')
    t.script.answers.set('BBB', 'splits-changed')
    t.script.answers.set('CCC', 'terms-changed')
    expect(await t.run()).toMatchObject({ tickers: 3, stored: 0, failed: 0, held: 3, backfilled: 0 })
  })

  test('no-data counts with failed, and is neither stored nor held', async () => {
    const t = await setup({ owner: ['AAA', 'BBB'] })
    t.script.answers.set('AAA', 'no-data')
    expect(await t.run()).toMatchObject({ tickers: 2, stored: 1, failed: 1, held: 0, outcomes: { AAA: 'no-data', BBB: 'stored' } })
  })

  test('the last result is kept, with the time of the run', async () => {
    const t = await setup({ owner: ['AAA'] })
    t.script.answers.set('AAA', 'terms-changed')
    const res = await t.run()
    if (typeof res === 'string') throw new Error(res)
    expect(lastPriceBarsResult()).toEqual({ at: NINE_03, result: res })
    t.deps.now = () => at('15:03', '2026-12-25')
    expect(await t.run()).toBe('closed')
    expect(lastPriceBarsResult()?.result).toBe(res)
  })
})

describe('runPriceBars, backfills (Review Focus 5)', () => {
  test('ten new tickers at 09:03: two are backfilled in both sizes, the other eight get 5d; the next run backfills two more', async () => {
    const tickers = names(10)
    const t = await setup({ owner: tickers })
    const first = await t.run()
    expect(first).toMatchObject({ tickers: 10, stored: 10, backfilled: 2 })
    expect(t.forTicker('T01')).toEqual(['30m 60d', '1h 730d'])
    expect(t.forTicker('T02')).toEqual(['30m 60d', '1h 730d'])
    for (const tk of tickers.slice(2)) expect(t.forTicker(tk)).toEqual(['30m 5d'])
    expect(await t.marks()).toMatchObject({ T01: [true, true], T02: [true, true], T03: [false, false], T10: [false, false] })

    t.calls.length = 0
    expect(await t.run()).toMatchObject({ tickers: 10, stored: 10, backfilled: 2 })
    expect(t.forTicker('T01')).toEqual(['30m 5d'])
    expect(t.forTicker('T02')).toEqual(['30m 5d'])
    expect(t.forTicker('T03')).toEqual(['30m 60d', '1h 730d'])
    expect(t.forTicker('T04')).toEqual(['30m 60d', '1h 730d'])
    for (const tk of tickers.slice(4)) expect(t.forTicker(tk)).toEqual(['30m 5d'])
    expect(await t.marks()).toMatchObject({ T03: [true, true], T04: [true, true], T05: [false, false] })
  })

  test('at 04:33 and at 07:59 none is backfilled, at 08:00 two are', async () => {
    for (const [now, expected] of [[FOUR_33, 0], [at('12:59'), 0], [at('13:00'), 2]] as const) {
      const t = await setup({ now, owner: names(4) })
      expect(await t.run()).toMatchObject({ tickers: 4, stored: 4, backfilled: expected })
      expect(t.calls.filter((c) => c[2] !== '5d')).toHaveLength(expected * 2)
      expect(Object.values(await t.marks()).filter((m) => m[0]).length).toBe(expected)
    }
  })

  test('a ticker whose newest candle is 6 days old and whose mark is 30 days old gets 60d again, one of 4 days does not', async () => {
    const t = await setup({ owner: ['OLD', 'NEW'] })
    // the marks are 30 days old, so that the newest candle is the only difference
    await t.seedTicker('OLD', 30, 6)
    await t.seedTicker('NEW', 30, 4)
    await t.run()
    expect(t.forTicker('OLD')).toEqual(['30m 60d'])
    expect(t.forTicker('NEW')).toEqual(['30m 5d'])
    expect(t.calls.filter((c) => c[1] === '1h')).toEqual([])
  })

  test('a backfilled ticker with no candle at all and a mark of 30 days counts as old', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seedTicker('AAA', 30, null)
    await t.run()
    expect(t.forTicker('AAA')).toEqual(['30m 60d'])
  })

  test('markBackfilled follows only an answer of stored: a held or failed backfill leaves the ticker open and is tried again', async () => {
    const t = await setup({ owner: ['AAA', 'BBB'] })
    t.script.answers.set(t.key('AAA', '30m', '60d'), 'split-pending')
    t.script.answers.set(t.key('BBB', '1h', '730d'), 'failed')
    await quietly(() => t.run())
    expect(await t.marks()).toEqual({ AAA: [false, false], BBB: [true, false] })
    // the 1h request of a ticker whose 30-minute backfill was held is not made at all
    expect(t.forTicker('AAA')).toEqual(['30m 60d'])
    expect(t.forTicker('BBB')).toEqual(['30m 60d', '1h 730d'])

    t.script.answers.clear()
    t.calls.length = 0
    await t.run()
    expect(t.forTicker('AAA')).toEqual(['30m 60d', '1h 730d'])
    expect(t.forTicker('BBB')).toEqual(['30m 5d', '1h 730d'])
    expect(await t.marks()).toEqual({ AAA: [true, true], BBB: [true, true] })
  })

  test('a backfill that did not store uses up no place of the two', async () => {
    const t = await setup({ owner: ['AAA', 'BBB', 'CCC', 'DDD'] })
    t.script.answers.set(t.key('AAA', '30m', '60d'), 'failed')
    const res = await quietly(() => t.run())
    expect(res.out).toMatchObject({ backfilled: 2, failed: 1 })
    expect(t.forTicker('BBB')).toEqual(['30m 60d', '1h 730d'])
    expect(t.forTicker('CCC')).toEqual(['30m 60d', '1h 730d'])
    expect(t.forTicker('DDD')).toEqual(['30m 5d'])
  })

  test('a ticker whose 30-minute data is current but whose 1-hour backfill is open takes that backfill, within the two', async () => {
    const t = await setup({ owner: ['AAA', 'BBB', 'CCC'] })
    for (const tk of ['AAA', 'BBB', 'CCC']) {
      await t.bars.priceBarRepo.tickers.ensure(tk, 'owner')
      await t.bars.priceBarRepo.tickers.markBackfilled(tk, '30m')
      t.bars.rows.push({ ...candle('2026-12-16', 0), ticker: tk, barSize: '30m' })
    }
    expect(await t.run()).toMatchObject({ backfilled: 2 })
    expect(t.forTicker('AAA')).toEqual(['30m 5d', '1h 730d'])
    expect(t.forTicker('BBB')).toEqual(['30m 5d', '1h 730d'])
    expect(t.forTicker('CCC')).toEqual(['30m 5d'])
  })
})
