import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { lastPriceBarsResult, priceBarsRunning } from '../src/pipeline/price-bars'
import { WED, setup } from './price-bars-job-fixture'

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
beforeEach(() => { errors = spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => errors.mockRestore())

const referenceLines = () => errors.mock.calls.map((c) => c.join(' ')).filter((l) => l.includes('[ib-reference]'))

describe('runPriceBars stores the IB reference price after the candles', () => {
  test('the reference step runs once, after the take-profit step and before the after-candles step, with the run\'s outcomes', async () => {
    const t = await setup({ mr: 'AAA' })
    t.script.gained.set('AAA', [WED])
    const events: string[] = []
    let current!: () => boolean
    t.priceBars.takeProfit = async () => { events.push('take-profit'); return 0 }
    t.priceBars.reference = async (_deps, outcomes, stillCurrent) => { events.push(`reference ${JSON.stringify(outcomes)}`); current = stillCurrent; return 0 }
    t.priceBars.afterCandles = async (_deps, gained) => { events.push(`after ${JSON.stringify(gained)}`); return 0 }
    await t.run()
    expect(events).toEqual(['take-profit', 'reference {"AAA":"stored"}', `after {"AAA":["${WED}"]}`])
    expect(current()).toBe(false) // the run is over: its token is gone
  })

  test('a reference step that throws is logged once and the after-candles step still runs; the result is unchanged', async () => {
    const a = await setup({ mr: 'AAA' })
    const clean = await a.run()

    const b = await setup({ mr: 'AAA' })
    const after: string[] = []
    b.priceBars.reference = async () => { throw new Error('the step broke') }
    b.priceBars.afterCandles = async () => { after.push('after'); return 0 }
    const result = await b.run()
    expect(result).toEqual(clean)
    expect(lastPriceBarsResult()!.result as unknown).toEqual(result)
    expect(priceBarsRunning()).toBe(false)
    expect(after).toEqual(['after'])
    expect(referenceLines()).toEqual(['[ib-reference] step failed: Error: the step broke'])
  })
})
