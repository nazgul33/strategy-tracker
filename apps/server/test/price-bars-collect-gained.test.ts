import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import type { IntradayBar } from '@st/market-data/intraday'
import { lastPriceBarsResult, priceBarsRunning } from '../src/pipeline/price-bars'
import { makePriceBarsDeps } from '../src/wire/price-bars'
import { makePriceBarFakes } from './price-bar-fakes'
import { candle } from './price-bar-fixture'
import { TICKER, TODAY, setup } from './price-bars-collect-fixture'
import { WED, setup as setupJob } from './price-bars-job-fixture'
import { makeSplitCalendarFake } from './split-calendar-fakes'

const CLOSE = 200_000n
const MON = '2026-12-14'
const TUE = '2026-12-15'
const at = (date: string, i: number, close: bigint = CLOSE): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })

// A ticker stored up to today: the first candle of each of the two days before and of today, as an earlier run left them.
function stored() {
  const t = setup()
  t.seed([at(MON, 0), at(TUE, 0), at(TODAY, 0)])
  const reports: [string, string[]][] = []
  t.deps.onGained = (ticker, dates) => { reports.push([ticker, dates]) }
  return { ...t, reports }
}

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
beforeEach(() => { errors = spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => errors.mockRestore())

describe('collectBars says which past days gained candles', () => {
  test('a 60-day answer that fills two missing candles of one day and one of another: one report, the two dates ascending', async () => {
    const t = stored()
    t.intraday.bars = [at(TUE, 0), at(TUE, 1), at(MON, 0), at(MON, 1), at(MON, 2), at(TODAY, 0), at(TODAY, 1)]
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(t.reports).toEqual([[TICKER, [MON, TUE]]])
    expect(t.stored()).toHaveLength(7) // the three candles seeded, three of the past days and today's second candle
  })

  test('an answer that adds only candles of today, or none, reports nothing', async () => {
    const t = stored()
    t.intraday.bars = [at(MON, 0), at(TUE, 0), at(TODAY, 0), at(TODAY, 1), at(TODAY, 2)]
    expect(await t.collect()).toBe('stored')
    t.intraday.bars = []
    expect(await t.collect()).toBe('stored')
    expect(t.reports).toEqual([])
  })

  test('the first answer for a ticker with nothing stored reports every past day it holds, never today', async () => {
    const t = setup()
    const reports: string[][] = []
    t.deps.onGained = (_ticker, dates) => { reports.push(dates) }
    t.intraday.bars = [at(TUE, 0), at(MON, 0), at(TODAY, 0)]
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(reports).toEqual([[MON, TUE]])
  })

  test('a candle of a past day that is stored already is not gained, a rewritten candle of today is not either', async () => {
    const t = stored()
    t.intraday.bars = [at(MON, 0, CLOSE + 1_000n), at(TUE, 0), at(TODAY, 0, CLOSE + 1_000n)]
    expect(await t.collect()).toBe('stored')
    expect(t.reports).toEqual([])
  })

  test('terms-changed, gap, a failed fetch and a pending split report nothing', async () => {
    const changed = stored()
    changed.seed([at(MON, 1)]) // three stored candles come back changed: fewer than MIN_DIFFERED are revisions
    changed.intraday.bars = [at(MON, 0, 2n * CLOSE), at(MON, 1, 2n * CLOSE), at(TUE, 0, 2n * CLOSE), at(TODAY, 0, 2n * CLOSE)]
    expect(await changed.collect('30m', '60d')).toBe('terms-changed')

    const gap = setup()
    gap.seed([at('2026-12-01', 0)])
    const gaps: unknown[] = []
    gap.deps.onGained = (...args) => { gaps.push(args) }
    gap.intraday.bars = [at(MON, 0), at(TUE, 0)]
    expect(await gap.collect()).toBe('gap')

    const failed = stored()
    failed.intraday.fail = new Error('provider down')
    expect(await failed.collect()).toBe('failed')

    const pending = stored()
    pending.recorder.mode = 'pending'
    pending.intraday.splits = [{ date: TUE, numerator: 2, denominator: 1 }]
    pending.intraday.bars = [at(MON, 1)]
    expect(await pending.collect()).toBe('split-pending')

    expect([changed.reports, gaps, failed.reports, pending.reports]).toEqual([[], [], [], []])
  })

  test('a store that is refused (splits changed meanwhile) reports nothing', async () => {
    const t = stored()
    t.intraday.bars = [at(MON, 1), at(TODAY, 0)]
    t.intraday.meanwhile = async () => { t.f.priceSplits.push({ ticker: TICKER, effectiveOn: TUE, numerator: 2, denominator: 1, source: 'provider', recordedAt: '' }) }
    expect(await t.collect()).toBe('splits-changed')
    expect(t.reports).toEqual([])
  })

  test('a 1-hour answer reports nothing', async () => {
    const t = stored()
    t.intraday.bars = [at(MON, 1), at(TUE, 1)]
    expect(await t.collect('1h', '730d')).toBe('stored')
    expect(t.reports).toEqual([])
  })

  test('a callback that throws is logged and changes neither the outcome nor what is stored', async () => {
    const t = stored()
    t.deps.onGained = () => { throw new Error('the callback broke') }
    t.intraday.bars = [at(MON, 1), at(TODAY, 0)]
    expect(await t.collect()).toBe('stored')
    expect(t.stored().filter((r) => r.tradeDate === MON)).toHaveLength(2)
    expect(errors.mock.calls.map((c) => c.join(' ')).filter((l) => l.includes('[price-bars] gained days not reported'))).toHaveLength(1)
  })

  test('the wired collector hands the callback of the call to the collector', async () => {
    const f = makePriceBarFakes()
    const body = readFileSync(new URL('../../../packages/market-data/test/fixtures/intraday-30m-5d.json', import.meta.url), 'utf8')
    const deps = makePriceBarsDeps({
      repos: { priceBarRepo: f.priceBarRepo, priceSplitRepo: f.priceSplitRepo, splitCalendarRepo: makeSplitCalendarFake().splitCalendarRepo, settingsRepo: { getAll: async () => ({}), set: async () => {} } },
      recordSplits: async () => ({ recorded: 0, pending: 0 }),
      today: () => '2026-12-01',
      now: () => new Date('2026-12-01T22:00:00Z'),
      fetchImpl: (async (_url: string | URL | Request) => new Response(body)) as typeof fetch,
    })
    const calls: [string, string[]][] = []
    expect(await deps.collect('TQQQ', '30m', '5d', (ticker, dates) => calls.push([ticker, dates]))).toBe('stored')
    expect(calls).toHaveLength(1)
    const [[ticker, dates]] = calls as [[string, string[]]]
    expect(ticker).toBe('TQQQ')
    expect(dates.length).toBeGreaterThan(0)
    expect(dates).toEqual([...new Set(dates)].sort())
    expect(dates.every((d) => d < '2026-12-01')).toBe(true)
    // a call with no callback is as before
    expect(await deps.collect('TQQQ', '30m', '5d')).toBe('stored')
  })
})

describe('runPriceBars collects the reports of a run', () => {
  test('the result has the gained days of the ticker that reported and no key for the others; a run with none has no gained at all', async () => {
    const t = await setupJob({ mr: 'AAA', owner: ['BBB'] })
    t.script.gained.set('AAA', [MON, TUE])
    const result = await t.run()
    expect(typeof result).toBe('object')
    expect((result as { gained?: unknown }).gained).toEqual({ AAA: [MON, TUE] })
    expect(Object.keys((result as { outcomes: object }).outcomes).sort()).toEqual(['AAA', 'BBB'])

    t.script.gained.clear()
    t.clock.now = new Date(t.clock.now.getTime() + 30 * 60 * 1000)
    expect((await t.run() as { gained?: unknown }).gained).toBeUndefined()
  })

  test('a ticker whose outcome is not stored is not in it', async () => {
    const t = await setupJob({ mr: 'AAA', owner: ['BBB'] })
    t.script.gained.set('AAA', [MON])
    t.script.answers.set('AAA', 'gap')
    expect((await t.run() as { gained?: unknown }).gained).toBeUndefined()
  })

  test('the step after the candles is called once, after the take-profit step, with the gained days and a callback that says the run is current', async () => {
    const t = await setupJob({ mr: 'AAA' })
    t.script.gained.set('AAA', [MON])
    const events: string[] = []
    let current!: () => boolean
    t.priceBars.takeProfit = async () => { events.push('take-profit'); return 0 }
    t.priceBars.afterCandles = async (_deps, gained, stillCurrent) => { events.push(`after ${JSON.stringify(gained)}`); current = stillCurrent; return 0 }
    await t.run()
    expect(events).toEqual(['take-profit', `after {"AAA":["${MON}"]}`])
    expect(current()).toBe(false) // the run is over: its token is gone
    t.clock.now = new Date(t.clock.now.getTime() + 30 * 60 * 1000)
    t.script.gained.clear()
    await t.run()
    expect(events.at(-1)).toBe('after {}')
  })

  test('a step that throws is logged once and changes neither the result nor the newest result', async () => {
    const a = await setupJob({ mr: 'AAA' })
    a.script.gained.set('AAA', [WED])
    const clean = await a.run()

    const b = await setupJob({ mr: 'AAA' })
    b.script.gained.set('AAA', [WED])
    b.priceBars.afterCandles = async () => { throw new Error('the step broke') }
    const result = await b.run()
    expect(result).toEqual(clean)
    expect(lastPriceBarsResult()!.result as unknown).toEqual(result)
    expect(priceBarsRunning()).toBe(false)
    expect(errors.mock.calls.map((c) => c.join(' ')).filter((l) => l.includes('[ib-after-candles]'))).toEqual(['[ib-after-candles] step failed: Error: the step broke'])
  })
})
